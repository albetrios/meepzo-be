import { withSavepoint } from '@/infrastructure/database/transaction.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
  INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS,
  INSTAGRAM_INBOX_FRONTEND_PATH,
} from './instagram-conversation-notice.constants.js';
import {
  type InstagramConversationNoticeSubject,
  InstagramConversationNoticeRepository,
} from './instagram-conversation-notice.repository.js';

/** The copy key of a notice about one contact: a named one, or the fallback without a username. */
function noticeCopy({
  key,
  subject,
}: {
  key: 'instagramConversationNewMessage' | 'instagramConversationWindowClosing';
  subject: InstagramConversationNoticeSubject;
}): { key: string; values?: Record<string, string> } {
  return subject.contact_username === null
    ? { key: `${key}Unnamed` }
    : { key, values: { username: subject.contact_username } };
}

/**
 * The window a notice's check reads at `now` (CV10): her window started in `(startedAfter,
 * startedBefore]` → it ends within {@link INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS}
 * and has not ended yet.
 *
 * @remarks
 * Pure; exported for the unit test and the check's first read. The window is
 * `CONTACT_CHAT_WINDOW_MS` (23 h 45 m), the senders' own rule (I-D12).
 */
export function instagramConversationClosingWindowBounds(now: Date): {
  startedAfter: Date;
  startedBefore: Date;
} {
  const startedAfter = new Date(now.getTime() - CONTACT_CHAT_WINDOW_MS);
  return {
    startedAfter,
    startedBefore: new Date(
      startedAfter.getTime() + INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS,
    ),
  };
}

/**
 * The team inbox's two notices (feat-instagram-inbox CV10, ROUTE row R12): a new DM, and a
 * conversation whose 24-hour window is closing — each to the conversation's holder while she is an
 * active member, else to the `contact:update` holders, each person by their own choices.
 *
 * @remarks
 * - **Algorithm:** one read of the subject, then one `notifyOrganizationKind` per conversation;
 *   the new message is keyed by the message (`instagram-conversation-new-message:<igcm_…>`), the
 *   window by the conversation and the window's start
 *   (`instagram-conversation-window-closing:<igcv_…>:<start>`) — once per window.
 * - **Failure modes:** the new-message notice is caught and logged (a notice never undoes the
 *   message's write); the window check's errors propagate to its job.
 * - **Side effects:** notification and outbox rows; mail jobs.
 * - **Notes:** the copy names the contact's username only — never the message text (K2).
 */
export class InstagramConversationNoticeService {
  /**
   * Tells the holder (else the editors) of a new DM, inside the intake's unit of work.
   *
   * @remarks
   * Algorithm: the subject read on the intake's handle, then the notice. Failure modes: none thrown
   * — logged with ids only. Side effects: the notice.
   */
  async tellNewMessage({
    scope,
    databaseHandle,
    organizationId,
    conversationId,
    messagePublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: RequestScopedPostgresDatabase;
    organizationId: number;
    conversationId: number;
    messagePublicId: string;
  }): Promise<void> {
    try {
      // In a savepoint of the intake's transaction: a failed statement here rolls back to it and
      // never aborts the inbound write around it (the inbox pre-merge review).
      await withSavepoint(async () => {
        const subject = await new InstagramConversationNoticeRepository(databaseHandle).findSubject(
          {
            organizationId,
            conversationId,
          },
        );
        if (subject === null) return;
        await notifyOrganizationKind({
          scope,
          type: 'instagram.conversation_new_message',
          copy: noticeCopy({ key: 'instagramConversationNewMessage', subject }),
          dedupeKey: `instagram-conversation-new-message:${messagePublicId}`,
          actionPath: `${INSTAGRAM_INBOX_FRONTEND_PATH}/${subject.public_id}`,
          subjectUserId: subject.holder_user_id,
          data: { instagram_conversation_id: subject.public_id },
        });
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: scope.organizationPublicId,
          messagePublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_conversation.new_message_notice_failed',
      );
    }
  }

  /**
   * Tells each held conversation of the organization whose window is closing, once per window.
   *
   * @remarks
   * Algorithm: one unit in the job's scope — the organization's closing windows (at most
   * {@link INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE}), then one notice each. Failure modes:
   * propagates. Side effects: the notices. Returns how many conversations were read and how many
   * people were told now.
   */
  async tellClosingWindows({
    scope,
    now = new Date(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    now?: Date;
  }): Promise<{ checkedCount: number; notifiedCount: number }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const rows = await new InstagramConversationNoticeRepository().listClosingWindows({
          organizationPublicId: scope.organizationPublicId,
          ...instagramConversationClosingWindowBounds(now),
          limit: INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
        });
        let notifiedCount = 0;
        for (const row of rows) {
          const notified = await notifyOrganizationKind({
            scope,
            type: 'instagram.conversation_window_closing',
            copy: noticeCopy({ key: 'instagramConversationWindowClosing', subject: row }),
            dedupeKey: `instagram-conversation-window-closing:${row.public_id}:${row.last_direct_message_received_at.toISOString()}`,
            actionPath: `${INSTAGRAM_INBOX_FRONTEND_PATH}/${row.public_id}`,
            subjectUserId: row.holder_user_id,
            data: {
              instagram_conversation_id: row.public_id,
              window_ends_at: new Date(
                row.last_direct_message_received_at.getTime() + CONTACT_CHAT_WINDOW_MS,
              ).toISOString(),
            },
          });
          if (!notified.deduplicated) notifiedCount += notified.createdCount;
        }
        return { checkedCount: rows.length, notifiedCount };
      },
    });
  }
}
