import type {
  AnalyticsDayCountAdd,
  AnalyticsDayCountPort,
} from '@/domains/app/app.channel-ports.js';
import { MILLISECONDS_PER_SECOND } from '@/shared/constants/ttl.constants.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramAccountExtensionService } from '@/domains/app/sub-domains/instagram-account/instagram-account-extension.service.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { contactChatWindowEndsAt } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import {
  type InstagramOutgoingMessage,
  type InstagramSenderAction,
  sendInstagramMessage,
  sendInstagramReaction,
  sendInstagramSenderAction,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { instagramUnavailableError } from '@/domains/app/sub-domains/instagram-account/instagram-account-error.util.js';
import type { InstagramAccountSettingsService } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import type { InstagramAttachmentService } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.service.js';
import type { InstagramAttachmentFilePort } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.types.js';
import { isInstagramChatWindowOpen } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { InstagramSendBreakPort } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { classifyInstagramSendError } from '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js';
import type { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import {
  APP_UNTESTED_META_FEATURES,
  INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { InstagramSendAccess } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { INSTAGRAM_CONVERSATION_PREVIEW_MAX_CHARACTERS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import {
  type InstagramConversationChange,
  InstagramConversationRepository,
  type InstagramConversationRow,
  type InstagramConversationViewRow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';
import {
  InstagramConversationMessageRepository,
  type InstagramConversationMessageRow,
  type InstagramConversationMessageViewRow,
} from './instagram-conversation-message.repository.js';
import { serializeInstagramConversationMessage } from './instagram-conversation-message.serializer.js';
import {
  boundedSentContent,
  conversationMessagePreview,
  tapPublicIdsOf,
} from './instagram-conversation-message.util.js';
import { INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS } from './instagram-conversation-message.constants.js';
import type {
  InstagramConversationMessageListInput,
  InstagramConversationMessageOutput,
  InstagramConversationMessagePageOutput,
  InstagramConversationMessageRecorder,
  InstagramConversationMessageTapNames,
  InstagramMessageReactionInput,
  InstagramTeamReplyInput,
  InstagramTeamReplyRetryInput,
  RecordInboundConversationMessageInput,
  RecordInstagramAppConversationMessageInput,
  RecordSentConversationMessageInput,
  ApplyConversationMessageChangeInput,
  AppliedConversationMessageChange,
  InstagramInboundFilePort,
  InboundConversationMessageFileCopy,
} from './instagram-conversation-message.types.js';
import { InstagramConversationNoticeService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.js';

import { AUTOMATION_MESSAGE_TEXT_MAX_BYTES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { SavedReplyRepository } from '@/domains/app/sub-domains/saved-reply/saved-reply.repository.js';
import { savedReplyNotFoundError } from '@/domains/app/sub-domains/saved-reply/saved-reply.service.js';
import { fillSavedReplyPlaceholders } from '@/domains/app/sub-domains/saved-reply/saved-reply-placeholder.util.js';
import {
  downloadInstagramInboundFile,
  type InstagramInboundFileDownload,
} from './instagram-inbound-file.util.js';
import type { InstagramConversationMessageAttachment } from './instagram-conversation-message.schema.js';

/** The account stops a team reply refuses on (I-D10): the login, the access, the shared account. */
const TEAM_REPLY_STOP_REASONS: ReadonlySet<string> = new Set([
  'login_expired',
  'access_off',
  'account_not_shared',
]);

/**
 * Meta's answers that mean "Meta is down or busy": `503 instagram_unavailable`. All but
 * `no_answer` mean nothing reached Meta; `no_answer` (a timeout, a cut connection, an answer we
 * cannot read) may have been delivered — {@link MAYBE_DELIVERED_GROUPS}.
 */
const UNAVAILABLE_GROUPS: ReadonlySet<string> = new Set([
  'never_connected',
  'no_answer',
  'try_later',
  'too_fast',
  'app_limit',
]);

/**
 * Meta's answers after which the reply may have been delivered (D17's "maybe sent"): route 165
 * answers the reply saved `failed` with this reason as a `200`, so the idempotency key replays it
 * and a retry never sends it twice — the paced sender's `unknown` rule.
 */
const MAYBE_DELIVERED_GROUPS: ReadonlySet<string> = new Set(['no_answer']);

/**
 * The failure reasons a retry (A4 IX4) re-sends only with `confirm_resend`: Meta's "maybe sent"
 * answer, and `worker_lost` — the inbox upkeep (WC-12) settled a reply left `sending`, so the call
 * may have reached Meta before the request ended (the paced sender never resends it either).
 */
const RETRY_CONFIRM_REASONS: ReadonlySet<string> = new Set([
  ...MAYBE_DELIVERED_GROUPS,
  'worker_lost',
]);

/** A team reply whose file reached Meta but whose text did not: `sent`, with this reason. */
const TEXT_NOT_SENT_REASON = 'text_not_sent';

/** Whether a file of her message still waits for its copy: on Meta's link, not copied, not refused. */
function isCopyPending(attachment: InstagramConversationMessageAttachment): boolean {
  return (
    attachment.upload_id === null &&
    attachment.meta_url !== null &&
    (attachment.copy_refused_at ?? null) === null
  );
}

/** How often a team reply's settlement is tried once Meta answered (see `settleTeamReply`). */
const TEAM_REPLY_SETTLE_ATTEMPTS = 2;

/** What a team reply's Meta outcome saves on its row (CV5). */
/** The kinds of file a team reply sends to Meta. */
type TeamReplyFileKind = 'image' | 'audio' | 'file';

interface TeamReplySettlement {
  sendStatus: 'sent' | 'failed';
  metaMessageId: string | null;
  failureReason: string | null;
}

/** How long an outbound `sending` team reply counts as ours when its echo comes first (CV5). */
const TEAM_REPLY_ECHO_GRACE_MILLISECONDS = 2 * 60 * 1000;

/** The request id of every direct inbox call to Meta (tracing only). */
const INBOX_REQUEST_ID = 'instagram-inbox';

/**
 * The Meta calls of the team inbox — replaceable in tests.
 *
 * @remarks
 * Notes: the client's own `sendInstagramMessage`, `sendInstagramSenderAction` and
 * `sendInstagramReaction` by default; every call goes through `metaGraphCircuit` there.
 */
export interface InstagramConversationMetaClient {
  sendMessage: typeof sendInstagramMessage;
  sendSenderAction: typeof sendInstagramSenderAction;
  sendReaction: typeof sendInstagramReaction;
}

/**
 * The services the message service reads (wired in the app container).
 *
 * @remarks
 * Notes: the send core's own access, lane and break services — a team reply uses their guards but
 * no lane, no pacing and no month count (I-D10).
 */
export interface InstagramConversationMessageServiceDependencies {
  organizationService: Pick<
    OrganizationService,
    'requireOrganizationByPublicId' | 'resolveUserNamesByInternalIds'
  >;
  sendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  laneService: Pick<InstagramSendLaneService, 'readActiveStop'>;
  breakPort: InstagramSendBreakPort;
  attachmentService: Pick<InstagramAttachmentService, 'findOrUploadAttachment'>;
  /** The upload domain's usable-file read — the file's type before its Meta upload. */
  filePort: InstagramAttachmentFilePort;
  settingsService: Pick<InstagramAccountSettingsService, 'findSettings'>;
  metaClient?: InstagramConversationMetaClient | undefined;
  /**
   * The upload domain's store of copied DM files (WC-6 — ROUTE row R11): the copy, route 164's read
   * links, an unsend's removal; absent → files stay on Meta's link.
   */
  inboundFilePort?: InstagramInboundFilePort | undefined;
  /** Downloads a DM file's Meta link (tests replace it); default {@link downloadInstagramInboundFile}. */
  downloadInboundFile?:
    | ((input: { url: string }) => Promise<InstagramInboundFileDownload>)
    | undefined;
  /**
   * The analytics day counts (feat-instagram-insights AN1, WC-4): her message, our sent DM and a
   * team response add to the account's day in the commit that stores them; absent → nothing.
   */
  dayCounts?: AnalyticsDayCountPort | undefined;
  /**
   * The account's routing fact (fix-loose-ends R2, never-silent D-1): a team reply Meta refuses with
   * 100 / 2534037 records it, as the send core's refusals do; absent → nothing.
   */
  routingPort?: Pick<InstagramAccountExtensionService, 'recordRoutingOwnedElsewhere'> | undefined;
}

/** `404 instagram_conversation_not_found` (2.9). */
function conversationNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation').withReason('instagram_conversation_not_found');
}

/** `404 instagram_conversation_message_not_found` (2.B.9). */
function messageNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation message').withReason(
    'instagram_conversation_message_not_found',
  );
}

/**
 * `409 instagram_message_not_retryable` (A4 routes-final § 3.9): not a failed team reply, already
 * `sending` again, or its file no longer usable.
 */
function messageNotRetryableError(): ConflictError {
  return new ConflictError('errors:instagramMessageNotRetryable').withReason(
    'instagram_message_not_retryable',
  );
}

/**
 * `409 instagram_message_maybe_delivered` (A4 IX4): the reply failed with `no_answer` or
 * `worker_lost` — Meta may have delivered it — and the body did not say `confirm_resend: true`.
 */
function messageMaybeDeliveredError(): ConflictError {
  return new ConflictError('errors:instagramMessageMaybeDelivered').withReason(
    'instagram_message_maybe_delivered',
  );
}

/** `409 instagram_conversation_window_closed` with the window's end (2.B.9). */
function windowClosedError(windowEndsAt: Date | null): ConflictError {
  return new ConflictError('errors:instagramConversationWindowClosed')
    .withReason('instagram_conversation_window_closed')
    .withFields({ window_ends_at: windowEndsAt?.toISOString() ?? null });
}

/** `409 instagram_account_sending_stopped` with the stop's reason (2.B.9, I-D10). */
function sendingStoppedError(stopReason: string): ConflictError {
  return new ConflictError('errors:instagramAccountSendingStopped')
    .withReason('instagram_account_sending_stopped')
    .withFields({ stop_reason: stopReason });
}

/** `429 meta_usage_wait` with `Retry-After` (2.B.9, I-D10). */
function metaUsageWaitError(waitUntil: Date | null): RateLimitedError {
  const seconds =
    waitUntil === null ? 60 : Math.max(1, Math.ceil((waitUntil.getTime() - Date.now()) / 1000));
  return new RateLimitedError('errors:metaUsageWait')
    .withReason('meta_usage_wait')
    .withRetryAfter(seconds);
}

/** `403 membership_required` — an API key holds no membership, so it cannot reply as a member. */
function membershipRequiredError(): ForbiddenError {
  return new ForbiddenError('errors:forbidden').withReason('membership_required');
}

/**
 * Her window's end (I-D12): her last DM, story reply or tap + 24 h, or her ad-started first message +
 * 7 days (feat-automation-health AW3), or `null` when she never wrote.
 */
function windowEndOf(conversation: InstagramConversationViewRow): Date | null {
  return contactChatWindowEndsAt({
    lastDirectMessageReceivedAt: conversation.last_direct_message_received_at,
    adConversationStartedAt: conversation.ad_conversation_started_at,
  });
}

/**
 * The team inbox's messages (feat-instagram-inbox routes-final § 2.B, ROUTE row R8): route 164's
 * thread, route 165's team reply sent directly and the retry of a failed one (A4 route 7), route
 * 166's reaction, route 163's typing, route 162's mark seen on open — and the one writer the webhook intake and the sender's result save call
 * (K1, {@link InstagramConversationMessageRecorder}).
 *
 * @remarks
 * - **Algorithm:** a direct call (163, 165, 166) reads the guards first — the team check, the
 *   conversation, her 24-hour window (I-D12), the account's hard stops (`login_expired`,
 *   `access_off`, `account_not_shared`), Meta's usage (I-D10) — then, for 165, saves the reply
 *   `sending` with the conversation's change in one unit, calls Meta after the commit and saves
 *   `sent` / `failed` in a second unit. Meta's id of the sent reply is what its echo is matched by.
 * - **Failure modes:** `404 instagram_conversation_not_found` /
 *   `instagram_conversation_message_not_found`; `409 instagram_conversation_window_closed` (+
 *   `window_ends_at`); `409 instagram_account_sending_stopped` (+ `stop_reason`); `429
 *   meta_usage_wait` (+ `Retry-After`); `503 instagram_unavailable` (the reply saved `failed`);
 *   `403 membership_required` for an API key replying; `400 invalid_field` for an unusable upload or
 *   an unknown `reply_to_message_id`.
 * - **Side effects:** message and conversation rows; Meta calls; a `190` breaks the connection and
 *   `account_not_shared` the account (the send core's break port).
 * - **Notes:** team replies never count against the plan's monthly limit (I-D10); message text never
 *   reaches a log (K2). The Instagram-app takeover, edits, unsent messages and read receipts are
 *   ROUTE row R11's.
 */
export class InstagramConversationMessageService implements InstagramConversationMessageRecorder {
  private readonly metaClient: InstagramConversationMetaClient;

  /** The team inbox's notices (CV10, ROUTE row R12) — stateless, owned here. */
  private readonly notice = new InstagramConversationNoticeService();

  constructor(private readonly dependencies: InstagramConversationMessageServiceDependencies) {
    this.metaClient = dependencies.metaClient ?? {
      sendMessage: sendInstagramMessage,
      sendSenderAction: sendInstagramSenderAction,
      sendReaction: sendInstagramReaction,
    };
  }

  /**
   * One page of a conversation's messages, newest first (route 164).
   *
   * @remarks
   * Algorithm: one unit — the read check, the conversation (404), the keyset page, the names its
   * taps show (A4 IX5). Failure modes: `404 instagram_conversation_not_found`, `404
   * team_organization_required`. Side effects: none.
   */
  async listMessages({
    scope,
    conversationPublicId,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversationPublicId: string;
    query: InstagramConversationMessageListInput;
  }): Promise<InstagramConversationMessagePageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: false });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const page = await new InstagramConversationMessageRepository().list({
          organizationId,
          conversationId: conversation.id,
          query: {
            kind: query.kind,
            senderType: query.senderType,
            limit: query.limit,
            after: query.after,
          },
        });
        const now = new Date();
        const copyLinks = await this.readCopyLinks({
          organizationId,
          organizationPublicId: scope.organizationPublicId,
          rows: page.items,
        });
        const named = await this.nameSenders(page.items);
        const tapNames = await this.readTapNames({ organizationId, rows: page.items });
        return {
          items: named.map((row) =>
            serializeInstagramConversationMessage({
              row,
              now,
              copy_links: copyLinks,
              tap_names: tapNames,
            }),
          ),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      },
    });
  }

  /**
   * A team member's reply, sent directly (route 165, I-D9, I-D10, CV5, CV6).
   *
   * @remarks
   * Algorithm: the guards (see the class); the file's Meta id (kept or uploaded); one unit saving the
   * reply `sending` with the conversation's change — `waiting_on_contact`, `last_team_message_at`,
   * the response times, auto-assigned to the replier when nobody holds it (CV6); Meta's send after
   * the commit (a file, then the text); a second unit saving `sent` with Meta's id or `failed`.
   * Failure modes: as the class lists — a send that reached nothing answers `503` (Meta down or busy,
   * the reply `failed`) or `409` (a stop it found). Once any part may have reached Meta the reply
   * comes back as a `200` the idempotency key replays — `failed` `no_answer` (maybe delivered, never
   * resent), `sent` `text_not_sent` (the file went, the text did not) — and a database failure after
   * Meta answered is logged, never answered (see `settleTeamReply`). Side effects: one message row,
   * the conversation row, Meta calls.
   */
  async sendTeamReply({
    caller,
    conversationPublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    input: InstagramTeamReplyInput;
  }): Promise<InstagramConversationMessageOutput> {
    const { scope } = caller;
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const membershipId = await this.findCallerMembershipId({ organizationId, caller });
        if (membershipId === null) throw membershipRequiredError();
        this.assertWindowOpen(conversation);
        const reply = await this.resolveReplyParts({ organizationId, conversation, input });
        return { organizationId, conversation, membershipId, ...reply };
      },
    });
    const access = await this.readGuardedAccess({ scope, conversation: prepared.conversation });
    const file =
      input.uploadPublicId === undefined
        ? null
        : await this.resolveFile({ scope, access, uploadPublicId: input.uploadPublicId });
    const sentAt = new Date();
    const saved = await withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const conversationRepository = new InstagramConversationRepository();
        const locked = await conversationRepository.findViewByPublicId({
          organizationId: prepared.organizationId,
          conversationPublicId,
          lock: true,
        });
        if (locked === null) throw conversationNotFoundError();
        const message = await new InstagramConversationMessageRepository().insert({
          public_id: generatePublicId('instagramConversationMessage'),
          organization_id: prepared.organizationId,
          instagram_conversation_id: locked.id,
          channel_account_id: locked.channel_account_id,
          contact_id: locked.contact_id,
          sender_type: 'team_member',
          kind: file === null ? 'text' : file.kind,
          text: prepared.text,
          attachments:
            file === null
              ? []
              : [
                  {
                    type: file.kind,
                    upload_id: input.uploadPublicId ?? null,
                    meta_url: null,
                    meta_url_expires_at: null,
                  },
                ],
          reply_to_meta_message_id: prepared.replyToMetaMessageId,
          sent_by_membership_id: prepared.membershipId,
          send_status: 'sending',
          sent_at: sentAt,
        });
        if (message === null) throw new Error('instagram_team_reply_not_saved');
        await this.recordSavedReplyUse({ ...prepared, usedAt: sentAt });
        await this.countTeamResponse({ databaseHandle, conversation: locked, sentAt });
        await conversationRepository.update({
          organizationId: prepared.organizationId,
          conversationId: locked.id,
          change: teamReplyChange({
            conversation: locked,
            membershipId: prepared.membershipId,
            text: prepared.text,
            sentAt,
          }),
        });
        return message;
      },
    });
    let textFailure: unknown = null;
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        const result = await this.sendReplyToMeta({
          access,
          recipientInstagramUserId: prepared.conversation.contact_instagram_user_id ?? '',
          text: prepared.text,
          file,
          replyToMetaMessageId: prepared.replyToMetaMessageId,
          recordUsage,
        });
        textFailure = result.textFailure;
        return result.metaMessageId;
      },
    });
    const settlement = await this.settlementOf({ scope, access, outcome, textFailure });
    const isSettled = await this.settleTeamReply({
      scope,
      key: { organizationId: prepared.organizationId, messageId: saved.id, sentAt },
      settlement,
    });
    // Nothing reached Meta: the error (503, or 409 for a stop it found). Anything that may have
    // reached Meta answers the reply as a cacheable 200 — the same key replays it, never resends.
    if (
      outcome.kind === 'failed' &&
      outcome.error !== null &&
      !MAYBE_DELIVERED_GROUPS.has(outcome.group)
    ) {
      throw outcome.error;
    }
    return this.readTeamReplyAnswer({
      scope,
      organizationId: prepared.organizationId,
      conversationId: prepared.conversation.id,
      saved,
      settlement,
      isSettled,
    });
  }

  /**
   * What a team reply's Meta outcome saves (CV5): `sent` with Meta's id; `sent` with the file's id
   * and `text_not_sent` when the file went but the text did not (the text's failure read once, for
   * its connection or account break); else `failed` with the outcome's group.
   */
  private async settlementOf({
    scope,
    access,
    outcome,
    textFailure,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    outcome: Awaited<ReturnType<InstagramConversationMessageService['callMeta']>>;
    textFailure: unknown;
  }): Promise<TeamReplySettlement> {
    if (outcome.kind === 'failed') {
      return { sendStatus: 'failed', metaMessageId: null, failureReason: outcome.group };
    }
    if (textFailure === null) {
      return { sendStatus: 'sent', metaMessageId: outcome.metaMessageId, failureReason: null };
    }
    await this.readFailure({ scope, access, error: textFailure });
    return {
      sendStatus: 'sent',
      metaMessageId: outcome.metaMessageId,
      failureReason: TEXT_NOT_SENT_REASON,
    };
  }

  /**
   * Saves a team reply's settlement once Meta answered — retried once; a database failure here is
   * logged and never reaches the client (Meta may already hold the reply, so a `5xx` that frees the
   * idempotency key would let a retry send it twice). `false` when it could not be saved: the row
   * stays `sending` until her echo settles it or the inbox upkeep does (WC-12).
   */
  private async settleTeamReply({
    scope,
    key,
    settlement,
    restoreSentAt,
    afterSettled,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: { organizationId: number; messageId: number; sentAt: Date };
    settlement: TeamReplySettlement;
    /** A failed retry's original `sent_at`, put back (A4 IX3). */
    restoreSentAt?: Date | undefined;
    /** Run in the settlement's unit once it settled the row (a retry's newest message). */
    afterSettled?: (() => Promise<void>) | undefined;
  }): Promise<boolean> {
    for (let attempt = 1; attempt <= TEAM_REPLY_SETTLE_ATTEMPTS; attempt += 1) {
      try {
        await withAppDatabaseContext({
          scope,
          callback: async () => {
            const isFinished = await new InstagramConversationMessageRepository().finishTeamReply({
              ...key,
              ...settlement,
              restoreSentAt,
            });
            if (isFinished) await afterSettled?.();
          },
        });
        return true;
      } catch (error) {
        logger.error(
          {
            organizationPublicId: scope.organizationPublicId,
            attempt,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.team_reply_settle_failed',
        );
      }
    }
    return false;
  }

  /**
   * Route 165's answer: the reply read back with its member's name, or — when the settlement could
   * not be saved or the read fails — the reply as built in memory (never an error, see
   * {@link settleTeamReply}).
   */
  private async readTeamReplyAnswer({
    scope,
    organizationId,
    conversationId,
    saved,
    settlement,
    isSettled,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    conversationId: number;
    saved: InstagramConversationMessageRow;
    settlement: TeamReplySettlement;
    isSettled: boolean;
  }): Promise<InstagramConversationMessageOutput> {
    if (isSettled) {
      try {
        return await withAppDatabaseContext({
          scope,
          callback: async () => {
            const row = await new InstagramConversationMessageRepository().findViewByPublicId({
              organizationId,
              conversationId,
              messagePublicId: saved.public_id,
            });
            if (row === null) throw messageNotFoundError();
            const [named] = await this.nameSenders([row]);
            return serializeInstagramConversationMessage({
              row: named ?? { ...row, sent_by_first_name: null, sent_by_last_name: null },
              now: new Date(),
            });
          },
        });
      } catch (error) {
        logger.error(
          {
            organizationPublicId: scope.organizationPublicId,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.team_reply_read_failed',
        );
      }
    }
    return serializeInstagramConversationMessage({
      row: {
        ...saved,
        send_status: settlement.sendStatus,
        meta_message_id: settlement.metaMessageId,
        failure_reason: settlement.failureReason,
        automation_public_id: null,
        automation_name: null,
        broadcast_public_id: null,
        broadcast_name: null,
        sent_by_membership_public_id: null,
        sent_by_user_id: null,
        reply_to_public_id: null,
        sent_by_first_name: null,
        sent_by_last_name: null,
      },
      now: new Date(),
    });
  }

  /**
   * Re-sends a failed team reply (A4 routes-final § 3 route 7, IX3, IX4): the same message, the same
   * way — its stored text, file and the message it answers — on the same row and id.
   *
   * @remarks
   * - **Algorithm:** a read unit — the write check (`422` personal organization), the conversation
   *   and the message (`404`), a failed team reply (`409 instagram_message_not_retryable`), a
   *   `no_answer` or `worker_lost` failure only with `confirm_resend`
   *   (`409 instagram_message_maybe_delivered`), her
   *   24-hour window (`409 instagram_conversation_window_closed`); the account guards and the file's
   *   Meta id as for a reply; one guarded update takes the row (`sending`, `sent_at` = the retry
   *   time — of two retries at once only one takes it, the other `409`); Meta's send after the
   *   commit; the settlement as a reply's — `sent` keeps the retry time and moves the conversation's
   *   newest message, `failed` puts `sent_at` back.
   * - **Failure modes:** as a reply: nothing reached Meta → `503 instagram_unavailable` or the stop's
   *   `409` (the row `failed` again, with its reason); maybe reached Meta → the `200` the key
   *   replays (`failed` `no_answer`).
   * - **Side effects:** the message row and the conversation's newest message; Meta calls. No second
   *   message, no response count, no saved-reply use, no assignment — the first try did those.
   * - **Notes:** an API key may retry (the reply keeps its member).
   */
  async retryTeamReply({
    caller,
    conversationPublicId,
    messagePublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    messagePublicId: string;
    input: InstagramTeamReplyRetryInput;
  }): Promise<InstagramConversationMessageOutput> {
    const { scope } = caller;
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const message = await new InstagramConversationMessageRepository().findViewByPublicId({
          organizationId,
          conversationId: conversation.id,
          messagePublicId,
        });
        if (message === null) throw messageNotFoundError();
        if (message.sender_type !== 'team_member' || message.send_status !== 'failed') {
          throw messageNotRetryableError();
        }
        if (
          message.failure_reason !== null &&
          RETRY_CONFIRM_REASONS.has(message.failure_reason) &&
          !input.confirmResend
        ) {
          throw messageMaybeDeliveredError();
        }
        this.assertWindowOpen(conversation);
        return { organizationId, conversation, message };
      },
    });
    const { organizationId, conversation, message } = prepared;
    const access = await this.readGuardedAccess({ scope, conversation });
    const file = await this.resolveRetryFile({ scope, access, message });
    const retryAt = new Date();
    const claimed = await withAppDatabaseContext({
      scope,
      callback: () =>
        new InstagramConversationMessageRepository().claimFailedTeamReply({
          organizationId,
          conversationId: conversation.id,
          messageId: message.id,
          sentAt: message.sent_at,
          failureReason: message.failure_reason,
          retryAt,
        }),
    });
    if (claimed === null) throw messageNotRetryableError();
    let textFailure: unknown = null;
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        const result = await this.sendReplyToMeta({
          access,
          recipientInstagramUserId: conversation.contact_instagram_user_id ?? '',
          text: message.text,
          file,
          replyToMetaMessageId: message.reply_to_meta_message_id,
          recordUsage,
        });
        textFailure = result.textFailure;
        return result.metaMessageId;
      },
    });
    const settlement = await this.settlementOf({ scope, access, outcome, textFailure });
    const isSent = settlement.sendStatus === 'sent';
    const isSettled = await this.settleTeamReply({
      scope,
      key: { organizationId, messageId: claimed.id, sentAt: retryAt },
      settlement,
      ...(isSent ? {} : { restoreSentAt: message.sent_at }),
      ...(isSent
        ? {
            afterSettled: () =>
              this.moveNewestMessageToRetry({
                organizationId,
                conversationPublicId,
                text: message.text,
                sentAt: retryAt,
              }),
          }
        : {}),
    });
    if (
      outcome.kind === 'failed' &&
      outcome.error !== null &&
      !MAYBE_DELIVERED_GROUPS.has(outcome.group)
    ) {
      throw outcome.error;
    }
    return this.readTeamReplyAnswer({
      scope,
      organizationId,
      conversationId: conversation.id,
      saved: { ...claimed, sent_at: isSent ? retryAt : message.sent_at },
      settlement,
      isSettled,
    });
  }

  /**
   * A retried reply's file (A4 IX3): its stored upload's Meta id, kept or uploaded as for a reply;
   * `null` for a text reply. A file no longer usable is `409 instagram_message_not_retryable` — the
   * reply can no longer be sent the same way.
   */
  private async resolveRetryFile({
    scope,
    access,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    message: InstagramConversationMessageViewRow;
  }): Promise<{ attachmentId: string; kind: TeamReplyFileKind } | null> {
    if (message.kind === 'text') return null;
    const uploadPublicId = message.attachments[0]?.upload_id ?? null;
    if (uploadPublicId === null) throw messageNotRetryableError();
    return this.resolveFile({
      scope,
      access,
      uploadPublicId,
      unusableError: messageNotRetryableError,
    });
  }

  /**
   * A retry that went through is the conversation's newest message at its retry time (A4 IX3 —
   * the thread order she saw): the newest-message columns only, in the settlement's unit.
   */
  private async moveNewestMessageToRetry({
    organizationId,
    conversationPublicId,
    text,
    sentAt,
  }: {
    organizationId: number;
    conversationPublicId: string;
    text: string | null;
    sentAt: Date;
  }): Promise<void> {
    const conversations = new InstagramConversationRepository();
    const locked = await conversations.findViewByPublicId({
      organizationId,
      conversationPublicId,
      lock: true,
    });
    if (locked === null) return;
    await conversations.update({
      organizationId,
      conversationId: locked.id,
      change: newestMessageChange({
        conversation: locked,
        sentAt,
        senderType: 'team_member',
        text,
      }),
    });
  }

  /**
   * Reacts to one of her messages, or takes the reaction back (route 166) — sent to Meta only;
   * nothing is stored.
   *
   * @remarks
   * Algorithm: the write check, the conversation, her message with Meta's id (404 otherwise), the
   * window, the account guards, Meta's call. Failure modes: as the class lists. Side effects: one
   * Meta call. Notes: ⚠️ Meta's reaction set is owner test I1.
   */
  async reactToMessage({
    caller,
    conversationPublicId,
    messagePublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    messagePublicId: string;
    input: InstagramMessageReactionInput;
  }): Promise<InstagramConversationMessageOutput> {
    const { scope } = caller;
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const message = await new InstagramConversationMessageRepository().findViewByPublicId({
          organizationId,
          conversationId: conversation.id,
          messagePublicId,
        });
        if (!message?.meta_message_id || message.is_unsent) {
          throw messageNotFoundError();
        }
        this.assertWindowOpen(conversation);
        return { conversation, message, metaMessageId: message.meta_message_id };
      },
    });
    const access = await this.readGuardedAccess({ scope, conversation: prepared.conversation });
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        await this.metaClient.sendReaction({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramUserId: access.instagramUserId,
          recipientInstagramUserId: prepared.conversation.contact_instagram_user_id ?? '',
          metaMessageId: prepared.metaMessageId,
          reaction: input.reaction,
          requestId: INBOX_REQUEST_ID,
          recordUsage,
        });
        return null;
      },
    });
    if (outcome.kind === 'failed') throw outcome.error ?? instagramUnavailableError(undefined);
    const [named] = await this.nameSenders([prepared.message]);
    const tapNames = await withAppDatabaseContext({
      scope,
      callback: () =>
        this.readTapNames({
          organizationId: prepared.conversation.organization_id,
          rows: [prepared.message],
        }),
    });
    // Without its files' links: a key on route 166 is optional, and Meta's signed link must never
    // sit in the idempotency cache (route 164 serves the links).
    const withoutLinks = {
      ...prepared.message,
      attachments: prepared.message.attachments.map((attachment) => ({
        ...attachment,
        meta_url: null,
        meta_url_expires_at: null,
      })),
    };
    return serializeInstagramConversationMessage({
      row: named
        ? { ...named, attachments: withoutLinks.attachments }
        : { ...withoutLinks, sent_by_first_name: null, sent_by_last_name: null },
      now: new Date(),
      tap_names: tapNames,
    });
  }

  /**
   * Sends the typing indicator to her (route 163) ⚠️ owner test I1.
   *
   * @remarks
   * Algorithm: the write check, the conversation, the window (`409` + `window_ends_at`), the
   * account guards, Meta's `typing_on`. Failure modes: as the class lists. Side effects: one Meta
   * call; nothing is stored.
   */
  async sendTyping({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<void> {
    const { scope } = caller;
    const conversation = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const row = await this.readConversation({ organizationId, conversationPublicId });
        this.assertWindowOpen(row);
        return row;
      },
    });
    await this.sendSenderActionGuarded({ scope, conversation, action: 'typing_on' });
  }

  /**
   * Meta's `mark_seen` after route 162 marked a conversation read — only when the account's
   * `is_mark_seen_on_open_enabled` is on (CV8, a plan-gated setting) and Meta's test of the feature
   * passed (`APP_UNTESTED_META_FEATURES`, P36) and her window is open. Best-effort: a refusal or a
   * failed call is logged, never answered (the read is already saved).
   *
   * @remarks
   * Algorithm: the settings read, the gates, the account guards, Meta's `mark_seen`. Failure modes:
   * none thrown. Side effects: at most one Meta call.
   */
  async sendMarkSeenOnOpen({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<'sent' | 'off' | 'failed'> {
    if (APP_UNTESTED_META_FEATURES.includes('mark_seen')) return 'off';
    try {
      const settings = await this.dependencies.settingsService.findSettings({
        scope,
        channelAccount: {
          organizationId: conversation.organization_id,
          channelAccountId: conversation.channel_account_id,
        },
      });
      if (settings?.is_mark_seen_on_open_enabled !== true) return 'off';
      if (!isWindowOpen(conversation)) return 'off';
      await this.sendSenderActionGuarded({ scope, conversation, action: 'mark_seen' });
      return 'sent';
    } catch (error) {
      logger.warn(
        {
          instagramConversationPublicId: conversation.public_id,
          failure: describeMetaGraphError(error),
        },
        'app.instagram_conversation.mark_seen_failed',
      );
      return 'failed';
    }
  }

  /**
   * The intake's write of one inbound message, in its event transaction (CVC2, K1): once per Meta
   * id; her conversation created lazily (CV2) and moved — unread + 1; when it is her newest message,
   * `waiting_on_us`, a closed or snoozed one reopened, the newest message.
   *
   * @remarks
   * Algorithm: the Meta-id look-up (a repeat stores nothing), the conversation lock-or-create, the
   * insert, the conversation's change. Failure modes: a database error rolls the event back. Side
   * effects: one message row and the conversation row; answers the file copy for after the commit
   * (WC-6, R11). Notes: a reaction is stored as a `reaction` message; like every kind in
   * `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS` it neither counts as unread nor moves the state —
   * the same list route 162's recount leaves out. A late message — sent before the conversation's
   * newest message, processed after it — is stored and counted unread but leaves the state and the
   * snooze as they are (fix-late-inbound-reopen).
   */
  async recordInboundMessage(
    input: RecordInboundConversationMessageInput,
  ): Promise<InboundConversationMessageFileCopy | null> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    if (input.message.metaMessageId !== null) {
      const existing = await messages.findIdByMetaMessageId({
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        metaMessageId: input.message.metaMessageId,
      });
      if (existing !== null) return null;
    }
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: 'contact',
    });
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: input.contactId,
      sender_type: 'contact',
      kind: input.message.kind,
      text: input.message.text,
      attachments: input.message.attachments,
      reply_to_meta_message_id: input.message.replyToMetaMessageId,
      reaction: input.message.reaction,
      // A button, starter or quick-reply tap's raw payload (A4 IX5) — read back as a typed `tap`.
      tap_payload: input.message.tapPayload ?? null,
      meta_message_id: input.message.metaMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return null;
    const isUncounted = INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS.includes(input.message.kind);
    if (!isUncounted) {
      await this.dependencies.dayCounts?.({
        databaseHandle: input.databaseHandle,
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        contactId: input.contactId,
        counts: { replies_received: 1 },
      });
      await this.countAutomationReply({ input, conversation, messages });
    }
    // Only her newest message moves the state and wakes a snooze: a late one (sent before the
    // conversation's newest message) is stored and counted unread, and changes neither.
    const isNewest = isNewestMessage({ conversation, sentAt: input.sentAt });
    const change: InstagramConversationChange = isUncounted
      ? {}
      : {
          ...(isNewest ? { state: 'waiting_on_us', snoozed_until: null } : {}),
          unread_count: conversation.unread_count + 1,
        };
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: {
        ...change,
        ...newestMessageChange({
          conversation,
          sentAt: input.sentAt,
          senderType: 'contact',
          text: input.message.text,
        }),
      },
    });
    // The new-message notice (CV10, R12) — not for an uncounted kind (a reaction); a notice never
    // undoes the write.
    if (!isUncounted && input.noticeScope !== undefined) {
      await this.notice.tellNewMessage({
        scope: input.noticeScope,
        databaseHandle: input.databaseHandle,
        organizationId: input.organizationId,
        conversationId: conversation.id,
        messagePublicId: inserted.public_id,
      });
    }
    const hasFileToCopy = inserted.attachments.some(
      (attachment) => attachment.meta_url !== null && attachment.upload_id === null,
    );
    return hasFileToCopy ? { messagePublicId: inserted.public_id, sentAt: inserted.sent_at } : null;
  }

  /**
   * The intake's write of an echo the account sent from the Instagram app (CV4) — a message of
   * `sender_type: instagram_app`, unless it is ours (a team reply's echo matched by Meta's id, or one
   * still `sending` in the last two minutes) — and the Instagram app takes the conversation unless a
   * team member holds it (CV4, ROUTE row R11).
   *
   * @remarks
   * Algorithm: the Meta-id look-up, her live contact (none → nothing stored), the lock-or-create,
   * the in-flight team reply check, the insert, the newest message. Failure modes: a database error rolls the event back. Side effects: one
   * message row and the conversation row.
   */
  async recordInstagramAppMessage(
    input: RecordInstagramAppConversationMessageInput,
  ): Promise<void> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    const existing = await messages.findIdByMetaMessageId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      metaMessageId: input.metaMessageId,
    });
    if (existing !== null) return;
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const contactId = await conversations.findLiveContactId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactInstagramUserId: input.contactInstagramUserId,
    });
    if (contactId === null) return;
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: 'instagram_app',
    });
    const isOurTeamReply = await messages.matchTeamReplyEcho({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      since: new Date(input.sentAt.getTime() - TEAM_REPLY_ECHO_GRACE_MILLISECONDS),
      metaMessageId: input.metaMessageId,
    });
    if (isOurTeamReply) return;
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: contactId,
      sender_type: 'instagram_app',
      kind: 'text',
      text: input.text,
      meta_message_id: input.metaMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return;
    // The takeover (CV4, WC-4 — ROUTE row R11): the owner typed in the Instagram app, so every
    // automation DM to her waits; a member's hold stays theirs, and each new app message refreshes
    // the Instagram app's hold (the 24-hour idle release reads `taken_at`).
    const takeover: InstagramConversationChange =
      conversation.taken_by === 'team_member'
        ? {}
        : { taken_by: 'instagram_app', taken_by_membership_id: null, taken_at: input.sentAt };
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: {
        ...takeover,
        ...newestMessageChange({
          conversation,
          sentAt: input.sentAt,
          senderType: 'instagram_app',
          text: input.text,
        }),
      },
    });
  }

  /**
   * The sender's result save writing what it sent (CVC2, K1): an automation's or a broadcast's DM,
   * in the save's unit — once per Meta id.
   *
   * @remarks
   * Algorithm: the Meta-id look-up, the lock-or-create, the insert with the copies and what it sent
   * beyond the text (`sent_content`, A4 IX1 — dropped to `null` past the 16 KB check, so the save
   * never fails on it), the newest message. Failure modes: a database error rolls the result save
   * back. Side effects: one message row and the conversation row.
   */
  async recordSentMessage(input: RecordSentConversationMessageInput): Promise<void> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    if (input.metaMessageId !== null) {
      const existing = await messages.findIdByMetaMessageId({
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        metaMessageId: input.metaMessageId,
      });
      if (existing !== null) return;
    }
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: input.senderType,
    });
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: input.contactId,
      sender_type: input.senderType,
      kind: input.kind,
      text: input.text,
      attachments:
        input.uploadPublicId === null
          ? []
          : [
              {
                type: input.kind,
                upload_id: input.uploadPublicId,
                meta_url: null,
                meta_url_expires_at: null,
              },
            ],
      // What we sent beyond the text (A4 IX1): written here only, from the composer's content.
      sent_content: boundedSentContent(input.sentContent),
      meta_message_id: input.metaMessageId,
      automation_id: input.automationId,
      automation_run_id: input.automationRunId,
      broadcast_id: input.broadcastId,
      instagram_outgoing_message_id: input.instagramOutgoingMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return;
    await this.dependencies.dayCounts?.({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      automationId: input.automationId,
      broadcastId: input.broadcastId,
      automationRun:
        input.automationRunId === null ||
        input.automationRunStartedAt === null ||
        input.automationRunStartedAt === undefined
          ? null
          : { id: input.automationRunId, startedAt: input.automationRunStartedAt },
      counts: { dms_sent: 1 },
    });
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: newestMessageChange({
        conversation,
        sentAt: input.sentAt,
        senderType: input.senderType,
        text: input.text,
      }),
    });
  }

  /**
   * The intake's write of a change to a message the inbox holds, in its event transaction (WC-2,
   * CV9, K1 — ROUTE row R11): her edit replaces the text; her unsend erases the text and the files;
   * her read receipt marks our messages up to that one seen.
   *
   * @remarks
   * Algorithm: the message by Meta's id (none → nothing; a change to a message the inbox never held
   * — before the connect, I-D11 — is dropped); then the change, and the conversation's `updated_at`
   * so route 157's poll sees it. Failure modes: a database error rolls the event back. Side effects:
   * the message row, the conversation row; an unsend answers our copies' upload ids for the caller
   * to remove after the commit. Never logs the text (K2).
   */
  async applyMessageChange(
    input: ApplyConversationMessageChangeInput,
  ): Promise<AppliedConversationMessageChange> {
    const none: AppliedConversationMessageChange = {
      isApplied: false,
      uploadPublicIdsToDelete: [],
    };
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    const found = await messages.findIdByMetaMessageId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      metaMessageId: input.change.metaMessageId,
    });
    if (found === null) return none;
    const row = await messages.findById({
      organizationId: input.organizationId,
      messageId: found.id,
      sentAt: found.sent_at,
    });
    if (row === null) return none;
    const key = { organizationId: input.organizationId, messageId: row.id, sentAt: row.sent_at };
    let result: AppliedConversationMessageChange;
    if (input.change.type === 'edit') {
      const isApplied = await messages.applyEdit({
        ...key,
        text: input.change.text,
        editedAt: input.occurredAt,
      });
      result = { isApplied, uploadPublicIdsToDelete: [] };
    } else if (input.change.type === 'unsent') {
      const attachments = await messages.applyUnsent(key);
      result =
        attachments === null
          ? none
          : {
              isApplied: true,
              uploadPublicIdsToDelete: attachments
                .map((attachment) => attachment.upload_id)
                .filter((uploadId): uploadId is string => uploadId !== null),
            };
    } else {
      const marked = await messages.markSeenUpTo({
        organizationId: input.organizationId,
        conversationId: row.instagram_conversation_id,
        upToSentAt: row.sent_at,
        seenAt: input.occurredAt,
      });
      result = { isApplied: marked > 0, uploadPublicIdsToDelete: [] };
    }
    if (result.isApplied) {
      await new InstagramConversationRepository(input.databaseHandle).update({
        organizationId: input.organizationId,
        conversationId: row.instagram_conversation_id,
        change: {},
      });
    }
    return result;
  }

  /**
   * Removes our copies of an unsent message's files (WC-2 — R11) or of a lost copy race, after the
   * caller's commit; best-effort: a failure is logged and the 12-month retention removes what is left.
   *
   * @remarks
   * Algorithm: one unit through the caller's database slot tombstones the rows and answers their
   * keys; then, outside any unit, the objects are deleted — the database never waits on S3 (the
   * inbox pre-merge review). Failure modes: none thrown. Side effects: row tombstones, object
   * DELETEs.
   */
  async deleteCopiedFiles({
    scope,
    organizationId,
    uploadPublicIds,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    uploadPublicIds: readonly string[];
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<void> {
    const port = this.dependencies.inboundFilePort;
    if (port === undefined || uploadPublicIds.length === 0) return;
    try {
      const fileKeys = await runInDatabaseSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: () =>
            port.tombstoneInboundMessageFiles({
              organizationId,
              organizationPublicId: scope.organizationPublicId,
              uploadPublicIds,
            }),
        }),
      );
      await port.deleteInboundMessageObjects(fileKeys);
    } catch (error) {
      logger.warn(
        {
          error,
          organizationPublicId: scope.organizationPublicId,
          fileCount: uploadPublicIds.length,
        },
        'app.instagram_conversation.copy_delete_failed',
      );
    }
  }

  /**
   * The copy job's work for one message (WC-6, I-D7 — ROUTE row R11): each of her files still on
   * Meta's link is downloaded and stored as an `instagram-inbound-media` upload, and the message
   * keeps our copy's upload id.
   *
   * @remarks
   * - **Algorithm:** a read unit (the message — gone or unsent → `skipped`); outside any unit, each
   *   file with a live Meta link and no copy is downloaded and stored through the upload port; a
   *   write unit merges the copies into the message's current files (an unsend in between keeps
   *   the message empty and the new copies are removed).
   * - **Failure modes:** an expired or refused link leaves that file on Meta's link (`partial`); a
   *   network or storage error propagates (the job retries; files already stored keep their ids
   *   only once the write unit runs — a retry stores them again, the duplicates are never linked).
   * - **Side effects:** downloads, object PUTs and upload rows; the message's `attachments`.
   * - **Notes:** never logs a link or the bytes (K2). Without the port → `skipped`.
   */
  async copyInboundFiles({
    scope,
    messagePublicId,
    sentAt,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    messagePublicId: string;
    sentAt: Date;
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<'copied' | 'partial' | 'skipped'> {
    const port = this.dependencies.inboundFilePort;
    if (port === undefined) return 'skipped';
    const read = await runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: async () => {
          const organization =
            await this.dependencies.organizationService.requireOrganizationByPublicId(
              scope.organizationPublicId,
            );
          const row = await new InstagramConversationMessageRepository().findByPublicId({
            organizationId: organization.id,
            publicId: messagePublicId,
            sentAt,
          });
          return { organizationId: organization.id, row };
        },
      }),
    );
    if (read.row === null || read.row.is_unsent) return 'skipped';
    const { copies, refused, isPartial } = await this.copyMessageFiles({
      scope,
      port,
      attachments: read.row.attachments,
      runInDatabaseSlot,
    });
    if (copies.size === 0 && refused.size === 0) return isPartial ? 'partial' : 'skipped';
    const isWritten = await runInDatabaseSlot(() =>
      this.writeCopiedFiles({
        scope,
        organizationId: read.organizationId,
        messagePublicId,
        sentAt,
        copies,
        refused,
      }),
    );
    if (!isWritten) {
      await this.deleteCopiedFiles({
        scope,
        organizationId: read.organizationId,
        uploadPublicIds: [...copies.values()],
        runInDatabaseSlot,
      });
      return 'skipped';
    }
    return isPartial ? 'partial' : 'copied';
  }

  /**
   * The copy job's downloads (WC-6): each file still on a live Meta link and not copied yet is
   * downloaded and stored; `isPartial` when one was expired or refused. Outside any database unit.
   */
  private async copyMessageFiles({
    scope,
    port,
    attachments,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    port: InstagramInboundFilePort;
    attachments: readonly InstagramConversationMessageAttachment[];
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<{ copies: Map<number, string>; refused: Set<number>; isPartial: boolean }> {
    const now = new Date();
    const copies = new Map<number, string>();
    const refused = new Set<number>();
    let isPartial = false;
    for (const [index, attachment] of attachments.entries()) {
      if (!isCopyPending(attachment)) continue;
      const expiresAt =
        attachment.meta_url_expires_at === null ? null : new Date(attachment.meta_url_expires_at);
      if (expiresAt !== null && expiresAt <= now) {
        isPartial = true;
        continue;
      }
      const copy = await this.copyOneFile({
        scope,
        port,
        url: attachment.meta_url ?? '',
        runInDatabaseSlot,
      });
      if (copy.kind === 'stored') copies.set(index, copy.uploadPublicId);
      else {
        // Refused for good (host, size, type, content): recorded, so the upkeep never re-adds it.
        refused.add(index);
        isPartial = true;
      }
    }
    return { copies, refused, isPartial };
  }

  /**
   * The copy job's write (WC-6): the copies merged into the message's current files, in one unit;
   * `false` when the message is gone or was unsent meanwhile.
   */
  private async writeCopiedFiles({
    scope,
    organizationId,
    messagePublicId,
    sentAt,
    copies,
    refused,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    messagePublicId: string;
    sentAt: Date;
    copies: ReadonlyMap<number, string>;
    refused: ReadonlySet<number>;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const messages = new InstagramConversationMessageRepository();
        const current = await messages.findByPublicId({
          organizationId,
          publicId: messagePublicId,
          sentAt,
        });
        if (current === null || current.is_unsent) return false;
        const attachments: InstagramConversationMessageAttachment[] = current.attachments.map(
          (attachment, index) => ({
            ...attachment,
            upload_id: attachment.upload_id ?? copies.get(index) ?? null,
            ...(refused.has(index) && attachment.upload_id === null
              ? { copy_refused_at: new Date().toISOString() }
              : {}),
          }),
        );
        return messages.setAttachments({
          organizationId,
          messageId: current.id,
          sentAt,
          attachments,
        });
      },
    });
  }

  /** One file's download and store; `null` when the link or the file is refused. */
  private async copyOneFile({
    scope,
    port,
    url,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    port: InstagramInboundFilePort;
    url: string;
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<{ kind: 'stored'; uploadPublicId: string } | { kind: 'refused' }> {
    const download = this.dependencies.downloadInboundFile ?? downloadInstagramInboundFile;
    const file = await download({ url });
    if (file.kind === 'refused') {
      logger.info(
        { organizationPublicId: scope.organizationPublicId, reason: file.reason },
        'app.instagram_conversation.copy_refused',
      );
      return { kind: 'refused' };
    }
    const stored = await port.storeInboundMessageFile({
      scope,
      contentType: file.contentType,
      body: file.body,
      runInDatabaseSlot,
    });
    if (stored.kind === 'refused') {
      logger.info(
        { organizationPublicId: scope.organizationPublicId, reason: stored.reason },
        'app.instagram_conversation.copy_refused',
      );
      return { kind: 'refused' };
    }
    return { kind: 'stored', uploadPublicId: stored.uploadPublicId };
  }

  /**
   * The rows with their sending members' names — one resolver call for the page (`auth.users` is
   * FORCE RLS: a join under the organization context would show only the caller's own name).
   */
  private async nameSenders<TRow extends InstagramConversationMessageViewRow>(
    rows: readonly TRow[],
  ): Promise<
    Array<TRow & { sent_by_first_name: string | null; sent_by_last_name: string | null }>
  > {
    const userIds = rows
      .map((row) => row.sent_by_user_id)
      .filter((userId): userId is number => userId !== null);
    const names =
      await this.dependencies.organizationService.resolveUserNamesByInternalIds(userIds);
    return rows.map((row) => {
      const name = row.sent_by_user_id === null ? undefined : names.get(row.sent_by_user_id);
      return {
        ...row,
        sent_by_first_name: name?.first_name ?? null,
        sent_by_last_name: name?.last_name ?? null,
      };
    });
  }

  /** The names the rows' taps show (A4 IX5), inside the caller's unit — none read when no tap names one. */
  private readTapNames({
    organizationId,
    rows,
  }: {
    organizationId: number;
    rows: readonly { tap_payload: string | null }[];
  }): Promise<InstagramConversationMessageTapNames> {
    const { automationPublicIds, broadcastPublicIds } = tapPublicIdsOf(rows);
    return new InstagramConversationMessageRepository().findTapNames({
      organizationId,
      automationPublicIds,
      broadcastPublicIds,
    });
  }

  /** Route 164's links to our copies, by upload id, inside the caller's unit (R11). */
  private async readCopyLinks({
    organizationId,
    organizationPublicId,
    rows,
  }: {
    organizationId: number;
    organizationPublicId: string;
    rows: readonly { attachments: InstagramConversationMessageAttachment[]; is_unsent: boolean }[];
  }): Promise<Map<string, string>> {
    const port = this.dependencies.inboundFilePort;
    const uploadPublicIds = rows.flatMap((row) =>
      row.is_unsent
        ? []
        : row.attachments
            .map((attachment) => attachment.upload_id)
            .filter((uploadId): uploadId is string => uploadId !== null),
    );
    if (port === undefined || uploadPublicIds.length === 0) return new Map();
    return port.createInboundMessageFileReadUrls({
      organizationId,
      organizationPublicId,
      uploadPublicIds,
    });
  }

  /** The account's send access after the guards: stops (`409`), not sendable (`409`), usage (`429`). */
  private async readGuardedAccess({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<InstagramSendAccess> {
    const access = await this.dependencies.sendAccessService.readSendAccess({
      scope,
      channelAccountPublicId: conversation.channel_account_public_id,
    });
    const stop = await this.dependencies.laneService.readActiveStop({
      scope,
      organizationId: conversation.organization_id,
      channelAccountId: conversation.channel_account_id,
    });
    if (stop !== null && TEAM_REPLY_STOP_REASONS.has(stop.reason)) {
      throw sendingStoppedError(stop.reason);
    }
    if (!access.isSendable || access.encryptedAccessToken === null) {
      throw sendingStoppedError('login_expired');
    }
    const pace = await this.dependencies.sendAccessService.readSendPace({ scope, access });
    if (pace.pace === 'wait') throw metaUsageWaitError(pace.waitUntil);
    return access;
  }

  /** The file's Meta id and kind for a reply (`400` for an unusable upload, unless told otherwise). */
  private async resolveFile({
    scope,
    access,
    uploadPublicId,
    unusableError,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    uploadPublicId: string;
    /** The error for a file no longer usable; default the reply's `400` on `upload_id`. */
    unusableError?: (() => Error) | undefined;
  }): Promise<{ attachmentId: string; kind: TeamReplyFileKind }> {
    const unusable =
      unusableError ??
      (() =>
        fieldValidationError({
          field: 'upload_id',
          messageKey: 'errors:validation.instagramConversationUpload',
        }));
    const usable = await this.dependencies.filePort.findUsableMessageFile({
      scope,
      uploadPublicId,
    });
    const kind =
      usable === null ? undefined : INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE[usable.content_type];
    if (kind === undefined) throw unusable();
    const outcome = await this.dependencies.attachmentService.findOrUploadAttachment({
      scope,
      access,
      uploadPublicId,
      requestId: INBOX_REQUEST_ID,
    });
    if (outcome.status === 'ready') return { attachmentId: outcome.attachmentId, kind };
    if (outcome.status === 'unusable') throw unusable();
    if (outcome.status === 'not_sendable') throw sendingStoppedError('login_expired');
    if (outcome.status === 'usage_wait') throw metaUsageWaitError(outcome.waitUntil);
    throw (
      (await this.readFailure({ scope, access, error: outcome.error })).error ??
      instagramUnavailableError(undefined)
    );
  }

  /** A reply's Meta sends: the file first, then the text, each one message (Meta takes one or the other). */
  private async sendReplyToMeta({
    access,
    recipientInstagramUserId,
    text,
    file,
    replyToMetaMessageId,
    recordUsage,
  }: {
    access: InstagramSendAccess;
    recipientInstagramUserId: string;
    text: string | null;
    file: { attachmentId: string; kind: TeamReplyFileKind } | null;
    replyToMetaMessageId: string | null;
    recordUsage: ReturnType<InstagramSendAccessService['buildUsageRecorder']>;
  }): Promise<{ metaMessageId: string | null; textFailure: unknown }> {
    const send = (message: InstagramOutgoingMessage) =>
      this.metaClient.sendMessage({
        encryptedAccessToken: access.encryptedAccessToken ?? '',
        instagramUserId: access.instagramUserId,
        recipient: { id: recipientInstagramUserId },
        message,
        requestId: INBOX_REQUEST_ID,
        recordUsage,
      });
    const replyTo =
      replyToMetaMessageId === null ? {} : { reply_to: { mid: replyToMetaMessageId } };
    let lastId: string | null = null;
    if (file !== null) {
      const sent = await send({
        attachment: { type: file.kind, payload: { attachment_id: file.attachmentId } },
        ...replyTo,
      });
      lastId = sent.messageId;
    }
    if (text !== null && text.length > 0) {
      try {
        const sent = await send({ text, ...(file === null ? replyTo : {}) });
        lastId = sent.messageId ?? lastId;
      } catch (error) {
        // The file already reached her: the reply is delivered in part, never a failure to retry.
        if (file === null) throw error;
        return { metaMessageId: lastId, textFailure: error };
      }
    }
    return { metaMessageId: lastId, textFailure: null };
  }

  /**
   * The reply's parts read from the body: Meta's id of the message it answers (`reply_to_message_id`,
   * one of this conversation's with Meta's id, else `400`); its text — the typed one, or with
   * `saved_reply_id` the saved reply's when none is typed, `{first_name}` and `{username}` filled from
   * her (routes-final § 3 SR4, SR6); and the saved reply's internal id, whose use the commit counts.
   */
  private async resolveReplyParts({
    organizationId,
    conversation,
    input,
  }: {
    organizationId: number;
    conversation: InstagramConversationViewRow;
    input: InstagramTeamReplyInput;
  }): Promise<{
    replyToMetaMessageId: string | null;
    text: string | null;
    savedReplyId: number | null;
  }> {
    let replyToMetaMessageId: string | null = null;
    if (input.replyToMessagePublicId !== undefined) {
      const repliedTo = await new InstagramConversationMessageRepository().findViewByPublicId({
        organizationId,
        conversationId: conversation.id,
        messagePublicId: input.replyToMessagePublicId,
      });
      if (!repliedTo?.meta_message_id) {
        throw fieldValidationError({
          field: 'reply_to_message_id',
          messageKey: 'errors:validation.instagramConversationReplyTo',
        });
      }
      replyToMetaMessageId = repliedTo.meta_message_id;
    }
    if (input.savedReplyPublicId === undefined) {
      return { replyToMetaMessageId, text: input.text ?? null, savedReplyId: null };
    }
    const savedReply = await new SavedReplyRepository().findByPublicId({
      organizationId,
      savedReplyPublicId: input.savedReplyPublicId,
    });
    if (savedReply === null) throw savedReplyNotFoundError();
    const text = fillSavedReplyPlaceholders({
      text: input.text ?? savedReply.text,
      fullName: conversation.contact_full_name,
      username: conversation.contact_username,
      maxBytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES,
    });
    if (text.trim().length === 0) {
      throw fieldValidationError({
        field: 'text',
        messageKey: 'errors:validation.instagramConversationReplyText',
        messageParams: { bytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES },
      });
    }
    return { replyToMetaMessageId, text, savedReplyId: savedReply.id };
  }

  /**
   * Her message right after an automation's DM is that automation's `replied` (feat-automation-health
   * AO2), in the intake's commit — nothing when the conversation's last message was not an
   * automation's.
   */
  private async countAutomationReply({
    input,
    conversation,
    messages,
  }: {
    input: RecordInboundConversationMessageInput;
    conversation: { id: number; last_message_sender_type: string; last_message_at: Date };
    messages: InstagramConversationMessageRepository;
  }): Promise<void> {
    if (this.dependencies.dayCounts === undefined) return;
    if (conversation.last_message_sender_type !== 'automation') return;
    const automationId = await messages.findNewestAutomationId({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      lastMessageAt: conversation.last_message_at,
    });
    if (automationId === null) return;
    await this.dependencies.dayCounts({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      automationId,
      counts: {},
      outcomes: [{ outcome: 'replied', reason: '' }],
    });
  }

  /**
   * A team reply answering her (she wrote last) is one response on the account's day, timed from
   * her newest message (feat-instagram-insights AN1, WC-4) — in the reply's commit.
   */
  private async countTeamResponse({
    databaseHandle,
    conversation,
    sentAt,
  }: {
    databaseHandle: AnalyticsDayCountAdd['databaseHandle'];
    conversation: InstagramConversationViewRow;
    sentAt: Date;
  }): Promise<void> {
    if (conversation.last_message_sender_type !== 'contact') return;
    const waitedMilliseconds = sentAt.getTime() - conversation.last_message_at.getTime();
    await this.dependencies.dayCounts?.({
      databaseHandle,
      organizationId: conversation.organization_id,
      channelAccountId: conversation.channel_account_id,
      contactId: conversation.contact_id,
      counts: {
        responses: 1,
        response_seconds_total: Math.max(
          0,
          Math.floor(waitedMilliseconds / MILLISECONDS_PER_SECOND),
        ),
      },
    });
  }

  /** Counts a saved reply's use in the reply's commit (SR4) — nothing when the reply used none. */
  private async recordSavedReplyUse({
    organizationId,
    savedReplyId,
    usedAt,
  }: {
    organizationId: number;
    savedReplyId: number | null;
    usedAt: Date;
  }): Promise<void> {
    if (savedReplyId === null) return;
    await new SavedReplyRepository().recordUse({ organizationId, savedReplyId, usedAt });
  }

  /** A sender action through the account guards (163, 162). */
  private async sendSenderActionGuarded({
    scope,
    conversation,
    action,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
    action: InstagramSenderAction;
  }): Promise<void> {
    const access = await this.readGuardedAccess({ scope, conversation });
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        await this.metaClient.sendSenderAction({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramUserId: access.instagramUserId,
          recipientInstagramUserId: conversation.contact_instagram_user_id ?? '',
          action,
          requestId: INBOX_REQUEST_ID,
          recordUsage,
        });
        return null;
      },
    });
    if (outcome.kind === 'failed') throw outcome.error ?? instagramUnavailableError(undefined);
  }

  /** One Meta call and its reading: `sent` with Meta's id, or `failed` with its group and error. */
  private async callMeta({
    scope,
    access,
    call,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    call: (
      recordUsage: ReturnType<InstagramSendAccessService['buildUsageRecorder']>,
    ) => Promise<string | null>;
  }): Promise<
    | { kind: 'sent'; metaMessageId: string | null }
    | { kind: 'failed'; group: string; error: Error | null }
  > {
    try {
      const metaMessageId = await call(
        this.dependencies.sendAccessService.buildUsageRecorder({ scope, access }),
      );
      return { kind: 'sent', metaMessageId };
    } catch (error) {
      const failure = await this.readFailure({ scope, access, error });
      return { kind: 'failed', group: failure.group, error: failure.error };
    }
  }

  /**
   * A failed Meta call read once (SN5's groups): a `190` breaks the connection, `account_not_shared`
   * the account (both `409`); Meta down or busy is `503`; anything else is the reply's own failure
   * (no error — the route answers the `failed` reply).
   */
  private async readFailure({
    scope,
    access,
    error,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    error: unknown;
  }): Promise<{ group: string; error: Error | null }> {
    const reading = classifyInstagramSendError({ error, channel: 'direct' });
    if (reading.group === 'login_expired') {
      await this.dependencies.breakPort.markConnectionBroken({
        scope,
        channelConnection: access.channelConnection,
        lastCheckError: describeMetaGraphError(error),
        requestId: INBOX_REQUEST_ID,
      });
      return { group: reading.group, error: sendingStoppedError('login_expired') };
    }
    if (reading.group === 'account_not_shared') {
      await this.dependencies.breakPort.markAccountBroken({
        scope,
        ...access.channelAccount,
        requestId: INBOX_REQUEST_ID,
        stopReason: 'account_not_shared',
      });
      return { group: reading.group, error: sendingStoppedError('account_not_shared') };
    }
    if (reading.group === 'access_off') {
      return { group: reading.group, error: sendingStoppedError('access_off') };
    }
    if (reading.group === 'conversation_owned_elsewhere') {
      await this.recordRoutingOwnedElsewhere({ scope, access });
      return { group: reading.group, error: null };
    }
    if (UNAVAILABLE_GROUPS.has(reading.group)) {
      const retryAfterSeconds =
        reading.retryAfterMilliseconds === null
          ? undefined
          : Math.max(1, Math.ceil(reading.retryAfterMilliseconds / 1000));
      return { group: reading.group, error: instagramUnavailableError(retryAfterSeconds) };
    }
    return { group: reading.group, error: null };
  }

  /**
   * The account's routing fact after Meta refused a team reply with 100 / 2534037 (fix-loose-ends
   * R2): best effort — a failure is logged and the reply's answer stays as it was.
   */
  private async recordRoutingOwnedElsewhere({
    scope,
    access,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
  }): Promise<void> {
    const routingPort = this.dependencies.routingPort;
    if (routingPort === undefined) return;
    try {
      await routingPort.recordRoutingOwnedElsewhere({
        scope,
        channelAccount: access.channelAccount,
        at: new Date(),
      });
    } catch (error) {
      logger.warn(
        { error, requestId: INBOX_REQUEST_ID },
        'app.instagram_conversation.team_reply.routing_fact_failed',
      );
    }
  }

  /** `409 instagram_conversation_window_closed` unless her 24-hour window is open. */
  private assertWindowOpen(conversation: InstagramConversationViewRow): void {
    if (!isWindowOpen(conversation)) {
      throw windowClosedError(windowEndOf(conversation));
    }
  }

  /** The organization's internal id after the team check (a read's `404`, a write's `422`). */
  private async requireTeamOrganizationId({
    scope,
    isWrite,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    isWrite: boolean;
  }): Promise<number> {
    const organization = await this.dependencies.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    return organization.id;
  }

  /** The conversation's view row, or `404 instagram_conversation_not_found`. */
  private async readConversation({
    organizationId,
    conversationPublicId,
  }: {
    organizationId: number;
    conversationPublicId: string;
  }): Promise<InstagramConversationViewRow> {
    const row = await new InstagramConversationRepository().findViewByPublicId({
      organizationId,
      conversationPublicId,
    });
    if (row === null) throw conversationNotFoundError();
    return row;
  }

  /** The caller's active membership here, or `null` (an API key, or no membership). */
  private findCallerMembershipId({
    organizationId,
    caller,
  }: {
    organizationId: number;
    caller: InstagramConversationCaller;
  }): Promise<number | null> {
    if (caller.userPublicId === null) return Promise.resolve(null);
    return new InstagramConversationRepository().findActiveMembershipIdOfUser({
      organizationId,
      userPublicId: caller.userPublicId,
    });
  }
}

/** Whether her 24-hour window is open now (I-D12, 23 h 45 m). */
function isWindowOpen(conversation: InstagramConversationViewRow): boolean {
  return isInstagramChatWindowOpen({
    lastDirectMessageReceivedAt: conversation.last_direct_message_received_at,
    adConversationStartedAt: conversation.ad_conversation_started_at,
    now: new Date(),
  });
}

/**
 * Whether a message sent at `sentAt` is the conversation's newest — at or after its newest message
 * (the same instant counts as newest). The one rule for the newest-message columns and for the state
 * an inbound message moves.
 */
function isNewestMessage({
  conversation,
  sentAt,
}: {
  conversation: Pick<InstagramConversationRow, 'last_message_at'>;
  sentAt: Date;
}): boolean {
  return sentAt >= conversation.last_message_at;
}

/** The newest-message columns when `sentAt` is at or after the conversation's newest message. */
function newestMessageChange({
  conversation,
  sentAt,
  senderType,
  text,
}: {
  conversation: InstagramConversationRow;
  sentAt: Date;
  senderType: string;
  text: string | null;
}): InstagramConversationChange {
  if (!isNewestMessage({ conversation, sentAt })) return {};
  return {
    last_message_at: sentAt,
    last_message_sender_type: senderType,
    last_message_preview: conversationMessagePreview({
      text,
      maxCharacters: INSTAGRAM_CONVERSATION_PREVIEW_MAX_CHARACTERS,
    }),
  };
}

/** A team reply's change of its conversation (CV5, CV6): waiting on her, the times, auto-assigned. */
function teamReplyChange({
  conversation,
  membershipId,
  text,
  sentAt,
}: {
  conversation: InstagramConversationViewRow;
  membershipId: number;
  text: string | null;
  sentAt: Date;
}): InstagramConversationChange {
  const isNobodyHolding = conversation.taken_by === null;
  return {
    ...newestMessageChange({ conversation, sentAt, senderType: 'team_member', text }),
    state: 'waiting_on_contact',
    snoozed_until: null,
    last_team_message_at: sentAt,
    last_response_at: sentAt,
    ...(conversation.first_response_at === null ? { first_response_at: sentAt } : {}),
    ...(isNobodyHolding
      ? { taken_by: 'team_member', taken_by_membership_id: membershipId, taken_at: sentAt }
      : {}),
  };
}
