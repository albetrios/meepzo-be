import i18next from 'i18next';
import type {
  AutomationMessage,
  AutomationSteps,
} from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import { messageVersionOf } from '@/domains/app/sub-domains/automation/automation-message-version.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { buildAutomationButtonPayload } from '@/domains/app/sub-domains/automation/automation-run/automation-run-button-payload.util.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  type InstagramMessageRecipient,
  type InstagramOutgoingMessage,
  type MetaGraphUsageRecorder,
  readInstagramComment,
  sendInstagramMessage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { buildBroadcastButtonPayload } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient-button-payload.util.js';
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { InstagramMediaRepository } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import type { InstagramAttachmentFilePort } from './instagram-attachment/instagram-attachment.types.js';
import {
  composeInstagramMessage,
  type InstagramComposeInput,
  isSkippedAsReplied,
  listTrackableInstagramLinks,
} from './instagram-outgoing-message/instagram-outgoing-message-compose.util.js';
import type {
  TrackedLinkEnsureInput,
  TrackedLinkEnsurePort,
} from '@/domains/app/sub-domains/tracked-link/tracked-link.types.js';
import { fingerprintInstagramPayload } from './instagram-outgoing-message/instagram-outgoing-message.util.js';
import { withoutTrailingSlashes } from '@/shared/utils/text/trailing-slash.util.js';
import type { InstagramOutgoingMessageRow } from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import type { InstagramOutgoingMessageReason } from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import type {
  InstagramSendAccess,
  InstagramSendClaimStep,
  InstagramSendComposition,
} from './instagram-sending.types.js';

/** Graph's invalid-parameter code and the two subcodes that may mean "the comment is gone" (§33.7). */
const INVALID_PARAMETER_CODE = 100;
const COMMENT_MAYBE_GONE_SUBCODES: ReadonlySet<number> = new Set([33, 2_534_025]);

/** The request id the lanes' Meta calls carry (no HTTP request behind a ticket). */
const SEND_REQUEST_ID = 'instagram-send';

/** The English default texts (`AUTOMATION_MESSAGE_KEYS`), translated by the worker's i18next. */
function translateDefault(key: string): string {
  return i18next.t(key, { lng: 'en' });
}

/**
 * Whether a Meta error may mean the comment is gone (100/33, 100/2534025 — plan §33.7 rule 1).
 *
 * @remarks
 * Pure.
 */
export function isCommentMaybeGoneError(error: unknown): error is MetaGraphApiError {
  return (
    error instanceof MetaGraphApiError &&
    error.instagramErrorCode === INVALID_PARAMETER_CODE &&
    error.instagramErrorSubcode !== null &&
    COMMENT_MAYBE_GONE_SUBCODES.has(error.instagramErrorSubcode)
  );
}

/**
 * The comment check before a `deleted_comment` (plan §33.7, R42's carry-over): on 100/33 or
 * 100/2534025 the comment is read once — gone or hidden, the error stays (`comment_gone` →
 * `skipped` · `deleted_comment`, never "in a row"); still there, the error becomes Graph's plain
 * 100 (`bad_text`). Any other error, or a read that fails some other way, is the call's as is.
 *
 * @remarks
 * Algorithm: runs `call`; on a maybe-gone error one `GET /{comment_id}`. Failure modes: rethrows
 * the call's error (or its bad-text form). Side effects: the call, and at most one read.
 */
export async function callWithCommentCheck<T>({
  access,
  instagramCommentId,
  recordUsage,
  call,
}: {
  access: InstagramSendAccess;
  instagramCommentId: string;
  recordUsage: MetaGraphUsageRecorder | undefined;
  call: () => Promise<T>;
}): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!isCommentMaybeGoneError(error)) throw error;
    let isStillThere = false;
    try {
      const comment = await readInstagramComment({
        encryptedAccessToken: access.encryptedAccessToken ?? '',
        instagramCommentId,
        requestId: SEND_REQUEST_ID,
        recordUsage,
      });
      isStillThere = !comment.isHidden;
    } catch {
      isStillThere = false;
    }
    if (!isStillThere) throw error;
    throw new MetaGraphApiError({
      errorClass: error.errorClass,
      category: error.category,
      ...(error.status === undefined ? {} : { httpStatus: error.status }),
      details: {
        code: INVALID_PARAMETER_CODE,
        subcode: null,
        type: error.instagramErrorType,
        fbtraceId: error.fbtraceId,
      },
      cause: error,
      fallbackMessage: 'Instagram refused the text: the comment is still there',
    });
  }
}

/**
 * The sending account's Instagram username — the follow ask's profile button: the stored
 * `username` of the Instagram extension of the message's own channel account (never another
 * account of the organization), as stored; never the channel account's display name, which is the
 * label `@<username>` (fix-profile-button-link F-D1, F-D11). `null` when the account has no
 * Instagram row or its profile was erased (F-D12). Reads inside the caller's unit.
 */
async function readSendingAccountUsername({
  organizationId,
  channelAccountId,
}: {
  organizationId: number;
  channelAccountId: number;
}): Promise<string | null> {
  const [instagramAccount] = await new InstagramAccountRepository().findByChannelAccountIds({
    organizationId,
    channelAccountIds: [channelAccountId],
  });
  return instagramAccount?.username ?? null;
}

/** No card picture links — a message without card pictures. */
const NO_CARD_IMAGE_URLS: ReadonlyMap<string, string> = new Map();

/** Without the upload domain's file read (a unit test) every file reads as not usable. */
const NO_FILE_PORT: InstagramAttachmentFilePort = { findUsableMessageFile: async () => null };

/** A composition that never goes, with its reason. */
function skipOf(reason: InstagramOutgoingMessageReason): InstagramSendComposition {
  return { kind: 'skip', reason };
}

/** Whether the row's version of a list message shares the account's newest post (AS4). */
function isNewestPost({
  message,
  versionNumber,
}: {
  message: AutomationMessage | undefined;
  versionNumber: number | null;
}): boolean {
  if (message === undefined) return false;
  const version = messageVersionOf({ message, versionNumber: versionNumber ?? 1 });
  return version?.kind === 'post' && version.media_id === 'newest';
}

/**
 * The Meta call of a run's DM — a private reply to her comment or a direct message — composed from
 * the automation, her and the account read at the last moment (feat-instagram-dm-sending routes-final
 * § 6.B.10, plan §24.4, §28.1 step 10; ROUTE row R43, the slow lane — the fast lane (R44) composes
 * its direct messages here too).
 *
 * @remarks
 * - **Algorithm:** one read unit — the automation (also deleted), the run (its comment and public
 *   id), her (name, Instagram id), the account's username, the account's newest post only for a
 *   `post` of `newest`; the card pictures' links (feat-automation-messages AS5, outside the unit —
 *   the upload domain's own read); then {@link composeInstagramMessage}. The call sends it (an email or phone
 *   question is plain text — fix-meta-unified-login F2); a private reply's maybe-gone comment is
 *   checked ({@link callWithCommentCheck}). A `no_reply` list message she answered first is
 *   skipped `replied` ({@link isSkippedAsReplied}, feat-automation-messages AS6) — at compose and
 *   again inside the claim.
 * - **Failure modes:** a read error propagates (the core retries it inside the send); the call
 *   throws Meta's error as is.
 * - **Side effects:** reads; the call's Meta requests.
 * - **Notes:** no text is ever stored on the outgoing message (D53) — only Meta's message id comes
 *   back; the composition carries the buttons, quick replies or cards sent (`content`, A4 IX1) for
 *   the result save to write to the inbox message.
 */

export class InstagramSendComposeService {
  constructor(
    private readonly options: {
      translate?: ((key: string) => string) | undefined;
      /**
       * The upload domain's usable-file read (`UploadService.findUsableMessageFile`) — the card
       * pictures' presigned GET links (feat-automation-messages AS5, M-D22); absent in a unit test,
       * where every card goes without its picture.
       */
      filePort?: InstagramAttachmentFilePort | undefined;
      /**
       * Link tracking (A4 TL4, TL5): the tracked-link maker and the redirect's base URL
       * (`LINK_REDIRECT_BASE_URL`) — given only when that variable is set; absent, every owner URL
       * is sent as typed.
       */
      trackedLinks?: { port: TrackedLinkEnsurePort; baseUrl: string } | undefined;
    } = {},
  ) {}

  /**
   * The owner URLs' swap for one message (A4 TL4, TL5): its trackable URLs listed by slot, their
   * links made (or found) before the Meta call, and the `linkFor` that puts `<base>/l/<code>` in
   * their place.
   *
   * @remarks
   * Algorithm: no tracking configured, or no trackable URL → `undefined` (sent as typed). Failure
   * modes: the link write's error propagates, so the send is retried as for a failed compose read —
   * a message never goes out with a link that has no row. Side effects: writes `app.tracked_links`.
   */
  private async trackOwnerLinks({
    scope,
    message,
    composeInput,
    source,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
    composeInput: InstagramComposeInput;
    source: TrackedLinkEnsureInput['source'];
  }): Promise<InstagramComposeInput['linkFor']> {
    const tracking = this.options.trackedLinks;
    if (tracking === undefined) return undefined;
    const links = listTrackableInstagramLinks(composeInput);
    if (links.length === 0) return undefined;
    const codes = await tracking.port.ensureTrackedLinks({
      scope,
      input: {
        organizationId: message.organization_id,
        channelAccountId: message.channel_account_id,
        messagePublicId: message.public_id,
        contactId: message.contact_id,
        source,
        links: links.map((link) => ({ slot: link.slot, targetUrl: link.url })),
      },
    });
    const baseUrl = withoutTrailingSlashes(tracking.baseUrl);
    return ({ slot, url }) => {
      const code = codes.get(slot);
      return code === undefined ? url : `${baseUrl}/l/${code}`;
    };
  }

  /**
   * The links of the card pictures the row's version sends (feat-automation-messages AS5, M-D22):
   * each card's `image_upload_id` read through the upload domain's usable-file read — its 15-minute
   * presigned GET, made now, at send time. An upload that is no longer usable (deleted since
   * go-live, not confirmed, another organization's or purpose) or is not an image is left out with
   * a warning, so its card goes without the picture and its other fields still go.
   *
   * @remarks
   * Algorithm: only a `message` / `broadcast` row whose version is `cards`; each distinct upload
   * read once. Failure modes: a read or presign error propagates (as the other compose reads).
   * Side effects: reads; a warning log per unusable picture.
   */
  private async readCardImageUrls({
    scope,
    message,
    steps,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
    steps: AutomationSteps;
  }): Promise<ReadonlyMap<string, string>> {
    if (message.message_type !== 'message' && message.message_type !== 'broadcast') {
      return NO_CARD_IMAGE_URLS;
    }
    const listMessage = steps.messages?.[(message.message_number ?? 1) - 1];
    const version =
      listMessage === undefined
        ? null
        : messageVersionOf({ message: listMessage, versionNumber: message.version_number ?? 1 });
    if (version?.kind !== 'cards') return NO_CARD_IMAGE_URLS;
    const uploadPublicIds = [
      ...new Set(version.cards.flatMap((card) => card.image_upload_id ?? [])),
    ];
    if (uploadPublicIds.length === 0) return NO_CARD_IMAGE_URLS;
    const filePort = this.options.filePort ?? NO_FILE_PORT;
    const links = new Map<string, string>();
    for (const uploadPublicId of uploadPublicIds) {
      const file = await filePort.findUsableMessageFile({ scope, uploadPublicId });
      if (file?.content_type.startsWith('image/') === true) {
        links.set(uploadPublicId, file.download_url);
        continue;
      }
      logger.warn(
        {
          event: 'instagram_send.card_image_unusable',
          outgoing_message_public_id: message.public_id,
          upload_public_id: uploadPublicId,
        },
        'A card picture is no longer usable: the card is sent without it',
      );
    }
    return links;
  }

  /**
   * One run DM's composition (see the class).
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: as the class says. Side effects: reads only.
   */
  async composeDirectMessage({
    scope,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
  }): Promise<InstagramSendComposition> {
    if (message.automation_id === null || message.automation_run_id === null) {
      return skipOf('automation_deleted');
    }
    const automationId = message.automation_id;
    const runId = message.automation_run_id;
    const read = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const key = { organizationId: message.organization_id };
        const automation = await new AutomationRepository().findByIdIncludingDeleted({
          ...key,
          automationId,
        });
        const run = await new AutomationRunRepository().findByKey({
          ...key,
          runId,
          runStartedAt: message.automation_run_started_at,
        });
        const contact = await new ContactRepository().findLiveById({
          ...key,
          contactId: message.contact_id,
        });
        const accountUsername = await readSendingAccountUsername({
          ...key,
          channelAccountId: message.channel_account_id,
        });
        const listMessage = automation?.steps.messages?.[(message.message_number ?? 1) - 1];
        const newestMediaId =
          message.message_type === 'message' &&
          isNewestPost({ message: listMessage, versionNumber: message.version_number })
            ? await new InstagramMediaRepository().findNewestInstagramMediaId({
                ...key,
                channelAccountId: message.channel_account_id,
              })
            : null;
        return { automation, run, contact, accountUsername, newestMediaId };
      },
    });
    const { automation, run, contact } = read;
    if (automation === null || automation.deleted_at !== null || run === null) {
      return skipOf('automation_deleted');
    }
    if (contact === null) return skipOf('contact_deleted');
    let recipient: InstagramMessageRecipient;
    if (message.channel === 'private_reply') {
      if (run.trigger_instagram_comment_id === null) return skipOf('deleted_comment');
      recipient = { comment_id: run.trigger_instagram_comment_id };
    } else {
      if (contact.instagram_user_id === null) return skipOf('contact_deleted');
      recipient = { id: contact.instagram_user_id };
    }
    // AS6: a `no_reply` list message she answered first is skipped — the run moves on (AS7).
    if (
      isSkippedAsReplied({
        message,
        steps: automation.steps,
        lastDirectMessageReceivedAt: contact.last_direct_message_received_at,
      })
    ) {
      return skipOf('replied');
    }
    const cardImageUrls = await this.readCardImageUrls({
      scope,
      message,
      steps: automation.steps,
    });
    const composeInput: InstagramComposeInput = {
      message,
      steps: automation.steps,
      contactName: contact.full_name ?? contact.username,
      accountUsername: read.accountUsername,
      buttonPayload: buildAutomationButtonPayload({
        automationPublicId: automation.public_id,
        runPublicId: run.public_id,
        messagePublicId: message.public_id,
      }),
      newestMediaId: read.newestMediaId,
      translate: this.options.translate ?? translateDefault,
      cardImageUrls,
    };
    const linkFor = await this.trackOwnerLinks({
      scope,
      message,
      composeInput,
      source: { kind: 'automation', automationId, automationRunPublicId: run.public_id },
    });
    const composed = composeInstagramMessage({ ...composeInput, linkFor });
    if (composed.kind === 'skip') return skipOf(composed.reason);
    const key = { organizationId: message.organization_id };
    return this.sendComposed({
      composed,
      recipient,
      commentId: 'comment_id' in recipient ? recipient.comment_id : null,
      recipientInstagramUserId: contact.instagram_user_id,
      claimStep: async () => {
        // SNM1: what may have changed since compose, read again inside the claim.
        const automationNow = await new AutomationRepository().findByIdIncludingDeleted({
          ...key,
          automationId,
        });
        if (automationNow === null || automationNow.deleted_at !== null) {
          return 'automation_deleted';
        }
        const contactNow = await new ContactRepository().findLiveById({
          ...key,
          contactId: message.contact_id,
        });
        if (contactNow === null) return 'contact_deleted';
        // AS6: her DM or tap may have come since compose.
        return isSkippedAsReplied({
          message,
          steps: automationNow.steps,
          lastDirectMessageReceivedAt: contactNow.last_direct_message_received_at,
        })
          ? 'replied'
          : null;
      },
    });
  }

  /**
   * One broadcast message's composition (plan §30.14 step 9, ROUTE row R45): a normal DM to her
   * Instagram id inside her window (no message tag), its content the broadcast's message N read at
   * the last moment (the automation's message-list shape, BC8), its buttons carrying
   * `<brc_…>::<igm_…>` (§ 7.A.10).
   *
   * @remarks
   * Algorithm: one read unit — the broadcast (deleted ones too), her, the account's username, the
   * newest post for a `post` of `newest` — then {@link composeInstagramMessage}. Failure modes: a
   * read error propagates; the call throws Meta's error as is. Side effects: reads; the call's Meta
   * request. Notes: a broadcast or message gone → `skipped` · `cancelled_by_owner`; she erased →
   * `contact_deleted`; a `no_reply` message she answered first → `replied` (feat-automation-messages
   * AS6), at compose and again inside the claim.
   */
  async composeBroadcastMessage({
    scope,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
  }): Promise<InstagramSendComposition> {
    const broadcastId = message.broadcast_id;
    if (broadcastId === null) return skipOf('cancelled_by_owner');
    const read = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const key = { organizationId: message.organization_id };
        const broadcast = await new BroadcastRecipientRepository().findBroadcast({
          ...key,
          broadcastId,
        });
        const contact = await new ContactRepository().findLiveById({
          ...key,
          contactId: message.contact_id,
        });
        const accountUsername = await readSendingAccountUsername({
          ...key,
          channelAccountId: message.channel_account_id,
        });
        const listMessage = broadcast?.messages[(message.message_number ?? 1) - 1];
        const newestMediaId = isNewestPost({
          message: listMessage,
          versionNumber: message.version_number,
        })
          ? await new InstagramMediaRepository().findNewestInstagramMediaId({
              ...key,
              channelAccountId: message.channel_account_id,
            })
          : null;
        return { broadcast, contact, accountUsername, newestMediaId };
      },
    });
    const { broadcast, contact } = read;
    if (broadcast === null) return skipOf('cancelled_by_owner');
    if (!contact?.instagram_user_id) return skipOf('contact_deleted');
    // AS6: a `no_reply` broadcast message she answered first is skipped — the broadcast moves on (AS7).
    if (
      isSkippedAsReplied({
        message,
        steps: { messages: broadcast.messages },
        lastDirectMessageReceivedAt: contact.last_direct_message_received_at,
      })
    ) {
      return skipOf('replied');
    }
    const cardImageUrls = await this.readCardImageUrls({
      scope,
      message,
      steps: { messages: broadcast.messages },
    });
    const composeInput: InstagramComposeInput = {
      message,
      steps: { messages: broadcast.messages },
      contactName: contact.full_name ?? contact.username,
      accountUsername: read.accountUsername,
      buttonPayload: buildBroadcastButtonPayload({
        broadcastPublicId: broadcast.public_id,
        messagePublicId: message.public_id,
      }),
      newestMediaId: read.newestMediaId,
      translate: this.options.translate ?? translateDefault,
      cardImageUrls,
    };
    const linkFor = await this.trackOwnerLinks({
      scope,
      message,
      composeInput,
      source: { kind: 'broadcast', broadcastId },
    });
    const composed = composeInstagramMessage({ ...composeInput, linkFor });
    if (composed.kind === 'skip') return skipOf(composed.reason);
    const key = { organizationId: message.organization_id };
    return this.sendComposed({
      composed,
      recipient: { id: contact.instagram_user_id },
      commentId: null,
      recipientInstagramUserId: contact.instagram_user_id,
      claimStep: async () => {
        // SNM1: the broadcast and her, read again inside the claim.
        const broadcastNow = await new BroadcastRecipientRepository().findBroadcast({
          ...key,
          broadcastId,
        });
        if (broadcastNow === null) return 'cancelled_by_owner';
        const contactNow = await new ContactRepository().findLiveById({
          ...key,
          contactId: message.contact_id,
        });
        if (!contactNow?.instagram_user_id) return 'contact_deleted';
        // AS6: her DM or tap may have come since compose.
        return isSkippedAsReplied({
          message,
          steps: { messages: broadcastNow.messages },
          lastDirectMessageReceivedAt: contactNow.last_direct_message_received_at,
        })
          ? 'replied'
          : null;
      },
    });
  }

  /**
   * The call of a composed message: the send, its plain-text fallback, a private reply's comment
   * check — with the claim's re-checks and the payload fingerprint (her id, the first form's text
   * and attachment type; SNM4, A3).
   */
  private sendComposed({
    composed,
    recipient,
    commentId,
    recipientInstagramUserId,
    claimStep,
  }: {
    composed: Extract<ReturnType<typeof composeInstagramMessage>, { kind: 'send' }>;
    recipient: InstagramMessageRecipient;
    commentId: string | null;
    recipientInstagramUserId: string | null;
    /** The claim's re-checks — only with the fence on (with it off nothing re-reads, as before). */
    claimStep: InstagramSendClaimStep;
  }): InstagramSendComposition {
    const shape = composed.build(null);
    return {
      kind: 'send',
      uploadPublicId: composed.uploadPublicId,
      // What the inbox keeps of it (A4 IX1): the composer's own content, no second read.
      content: composed.content,
      claimStep: env.SEND_FENCE_ENABLED ? claimStep : undefined,
      payloadFingerprint:
        recipientInstagramUserId === null
          ? null
          : fingerprintInstagramPayload({
              recipientInstagramUserId,
              text: shape.text ?? null,
              attachmentType: shape.attachment?.type ?? null,
            }),
      call: async ({ access, attachmentId, recordUsage }) => {
        const send = (outgoing: InstagramOutgoingMessage) =>
          sendInstagramMessage({
            encryptedAccessToken: access.encryptedAccessToken ?? '',
            instagramUserId: access.instagramUserId,
            recipient,
            message: outgoing,
            requestId: SEND_REQUEST_ID,
            recordUsage,
          });
        const outgoing = composed.build(attachmentId);
        const sendComposed = () => send(outgoing);
        const sent =
          commentId === null
            ? await sendComposed()
            : await callWithCommentCheck({
                access,
                instagramCommentId: commentId,
                recordUsage,
                call: sendComposed,
              });
        return { instagramMessageId: sent.messageId, sentText: outgoing.text ?? null };
      },
    };
  }
}
