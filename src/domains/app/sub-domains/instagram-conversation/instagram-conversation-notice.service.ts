import { withSavepoint } from '@/infrastructure/database/transaction.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { buildNotificationThrottleSlotKey } from '@/shared/constants/notification.constants.js';
import {
  contactChatWindowEndsAt,
  contactChatWindowStartedAt,
} from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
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
 * How far back the window-closing check's first read looks at `now` (CV10, fix-automation-leftovers
 * L-D7): the longer of the two windows, so a conversation whose only open window is an ad window
 * (7 days) is still found.
 *
 * @remarks
 * Pure; exported for the unit test and the check's first read — a superset the organization's own
 * read narrows to the exact closing condition.
 */
export function instagramConversationClosingWindowLookback(now: Date): Date {
  return new Date(now.getTime() - Math.max(CONTACT_CHAT_WINDOW_MS, CONTACT_AD_CHAT_WINDOW_MS));
}

/**
 * The team inbox's two notices (feat-instagram-inbox CV10, ROUTE row R12): a new DM, and a
 * conversation whose window (24-hour or ad) is closing — each to the conversation's holder while she is an
 * active member, else to the `contact:update` holders, each person by their own choices.
 *
 * @remarks
 * - **Algorithm:** one read of the subject, then one `notifyOrganizationKind` per conversation;
 *   the new message by the conversation and its 15-minute slot (`instagram-conversation-new-message:<igcv_…>:<slot>`, NT5), the
 *   window by the conversation and the start of the window that ends last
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
   * Algorithm: the subject read on the intake's handle, then the notice, keyed by the conversation
   * and the 15-minute slot of `now` — so a burst of DMs sends one email per slot (NT5). Failure
   * modes: none thrown — logged with ids only. Side effects: the notice.
   */
  async tellNewMessage({
    scope,
    databaseHandle,
    organizationId,
    conversationId,
    messagePublicId,
    now = new Date(),
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: RequestScopedPostgresDatabase;
    organizationId: number;
    conversationId: number;
    messagePublicId: string;
    /** The DM's arrival; picks the 15-minute slot of the notice's key (NT5). */
    now?: Date;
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
          dedupeKey: `instagram-conversation-new-message:${subject.public_id}:${buildNotificationThrottleSlotKey(now)}`,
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
          at: now,
          limit: INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE,
        });
        let notifiedCount = 0;
        for (const row of rows) {
          const windowTimes = {
            lastDirectMessageReceivedAt: row.last_direct_message_received_at,
            adConversationStartedAt: row.ad_conversation_started_at,
          };
          const startedAt = contactChatWindowStartedAt(windowTimes);
          const endsAt = contactChatWindowEndsAt(windowTimes);
          if (startedAt === null || endsAt === null) continue;
          const notified = await notifyOrganizationKind({
            scope,
            type: 'instagram.conversation_window_closing',
            copy: noticeCopy({ key: 'instagramConversationWindowClosing', subject: row }),
            dedupeKey: `instagram-conversation-window-closing:${row.public_id}:${startedAt.toISOString()}`,
            actionPath: `${INSTAGRAM_INBOX_FRONTEND_PATH}/${row.public_id}`,
            subjectUserId: row.holder_user_id,
            data: {
              instagram_conversation_id: row.public_id,
              window_ends_at: endsAt.toISOString(),
            },
          });
          if (!notified.deduplicated) notifiedCount += notified.createdCount;
        }
        return { checkedCount: rows.length, notifiedCount };
      },
    });
  }
}
