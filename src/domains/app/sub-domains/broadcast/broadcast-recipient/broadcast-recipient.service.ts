import { randomInt } from 'node:crypto';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import { env } from '@/shared/config/env.config.js';
import type {
  ChannelBroadcastMessageResultInput,
  ChannelPortDatabaseHandle,
  ChannelSendingPort,
  ChannelSendingPorts,
} from '@/domains/app/app.channel-ports.js';
import type { ChannelAccountChannel } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type { ChannelAccountEntitlementService } from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import {
  messageVersionCount,
  uploadPublicIdsOf,
} from '@/domains/app/sub-domains/automation/automation-message-version.util.js';
import {
  type AutomationRandomSource,
  pickVersionNumber,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run-step.util.js';
import {
  cancelBroadcastForInvalidAudience,
  resolveBroadcastAutomationsOrCancel,
} from '@/domains/app/sub-domains/broadcast/broadcast-automation-check.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { BROADCAST_ACTIVE_STATUSES } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import {
  BROADCAST_AUDIENCE_PIECE_SIZE,
  type BroadcastRecipientStatus,
  broadcastMessageStepPath,
} from './broadcast-recipient.constants.js';
import {
  type BroadcastNumbersChange,
  type BroadcastRecipientParentRow,
  BroadcastRecipientRepository,
  type BroadcastRecipientRow,
} from './broadcast-recipient.repository.js';
import type {
  BroadcastAudiencePieceInput,
  BroadcastAudiencePieceResult,
  BroadcastChatOpenedOutcome,
  BroadcastRecipientKey,
  BroadcastRecipientSkipInput,
} from './broadcast-recipient.types.js';

/** The broadcast number a recipient's settled status adds 1 to (`unknown` counts in none, BC8). */
const NUMBER_OF_STATUS: Readonly<
  Record<Exclude<BroadcastRecipientStatus, 'waiting'>, keyof BroadcastNumbersChange | null>
> = {
  sent: 'sent',
  skipped: 'skipped',
  failed: 'failed',
  unknown: null,
};

/**
 * The result that moves her on to the next message (plan §30.14 step 11): `sent`, or a `no_reply`
 * message skipped `replied` because she answered first (feat-automation-messages AS7) — that one
 * still counts as skipped and is never a failure.
 */
function isMoveOnResult({
  result,
  reason,
}: Pick<ChannelBroadcastMessageResultInput, 'result' | 'reason'>): boolean {
  return result === 'sent' || (result === 'skipped' && reason === 'replied');
}

/**
 * The version a recipient's message sends (feat-automation-messages M-D21, AS9): her one draw when
 * the message has that many versions, else version 1; empty when she drew none (no message of the
 * broadcast has two or more versions).
 */
function versionNumberOfMessage({
  message,
  drawnVersionNumber,
}: {
  message: BroadcastRecipientParentRow['messages'][number];
  drawnVersionNumber: number | null;
}): number | null {
  if (drawnVersionNumber === null) return null;
  return drawnVersionNumber <= messageVersionCount(message) ? drawnVersionNumber : 1;
}

/** Counts each id of a list (one broadcast's rows moved together). */
function countByBroadcast(broadcastIds: readonly number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const broadcastId of broadcastIds) {
    counts.set(broadcastId, (counts.get(broadcastId) ?? 0) + 1);
  }
  return counts;
}

/**
 * The recipients of broadcasts (feat-instagram-dm-sending routes-final § 7.C — BC16–BC18; ROUTE row
 * R23): the audience build's pieces, the "when her chat opens" row, each result of a broadcast
 * message, the skips of her erasure, pause, a cancel or a move down, and her first reply — every
 * move with the broadcast's numbers in the same commit. Messages go through the account's channel's
 * `ChannelSendingPort` only (BC18): this service names no channel and never picks a lane.
 *
 * @remarks
 * - **Algorithm:** a recipient is made `waiting` with `INSERT … ON CONFLICT DO NOTHING` on the
 *   once-per-person key, and its first message is saved through the port in the same commit (7.C.10
 *   — a recipient never waits without a message); a message the port refuses at once settles the
 *   recipient `skipped` with the port's reason. A `skip_in_automation` broadcast's build makes a
 *   contact who holds an open run `skipped` · `in_automation` instead, with no message
 *   (feat-audience BR1); the "when her chat opens" hold is unchanged whatever the flag (BR4). A result (`recordMessageResult`) moves the recipient
 *   only for message 1 (its status is her first message's, plan §19.19) and saves message N + 1
 *   after a `sent` N while the broadcast is active and not deleted (plan §30.14 step 11, B-09),
 *   `not_before` from that message's `wait_minutes`.
 * - **Failure modes:** a broadcast whose channel has no sending port throws (the caller's commit
 *   rolls back, the job retries); a `skipped` or `failed` result without a reason throws (a
 *   channel's bug); database errors roll the caller's commit back.
 * - **Side effects:** writes `app.broadcast_recipients`, the numbers of `app.broadcasts`, and — via
 *   the port — the channel's waiting messages. Nothing is queued here: the `broadcast-audience` task
 *   chaining the pieces is ROUTE row R46's, the end duty's cancelled settle and intake's
 *   `handleChatOpened` R47's, the reply hook R38's, the 90-day clean-up R50's.
 * - **Notes:** `matched` grows with the recipients a piece makes (plan §30.14 step 3) — the
 *   `in_automation` ones too, so the totals match the count's `skipped_in_automation`; a "when her
 *   chat opens" broadcast's `matched` is the segment count's (BC10, R46). `version_number` is her
 *   one version draw (feat-automation-messages M-D21, AS9): drawn when she is made, only when some
 *   message has two or more versions and the plan has `message_versions` (else 1, as a run's
 *   draw), and sent by every message — a message with fewer versions sends version 1. A `no_reply`
 *   message skipped `replied` moves her on like `sent` (AS7).
 */
export class BroadcastRecipientService {
  /** The one condition language (feat-audience BS2): the strict re-read, the references, the SQL. */
  private readonly conditionService: BroadcastSegmentConditionService;

  constructor(
    private readonly options: {
      /** One sending port per channel (AU35) — the app container's record, shared with the engine. */
      sendingPorts: ChannelSendingPorts;
      /**
       * The plan read for the `message_versions` switch of the version draw (M-D21); absent (a unit
       * test), every recipient sends version 1.
       */
      entitlementService?: ChannelAccountEntitlementService | undefined;
      /** The version draw's random source — injected so a test fixes every draw. */
      drawInteger?: AutomationRandomSource | undefined;
      /**
       * The condition service the app container shares (feat-audience BRC1); absent (a unit test), a
       * fresh one — it is stateless.
       */
      conditionService?: BroadcastSegmentConditionService;
    },
  ) {
    this.conditionService = options.conditionService ?? new BroadcastSegmentConditionService();
  }

  /**
   * Each new contact's one version draw (feat-automation-messages M-D21, AS9): none when no message
   * of the broadcast has two or more versions; else one pick per contact over the most versions a
   * message has, gated by the plan's `message_versions` as a run's draw ({@link pickVersionNumber})
   * — without a scope or a plan read, version 1.
   */
  private async drawVersionNumbers({
    broadcast,
    scope,
    contactIds,
  }: {
    broadcast: BroadcastRecipientParentRow;
    scope: OrganizationPrincipalDatabaseScope | undefined;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, number>> {
    const versionNumbers = new Map<number, number>();
    const count = Math.max(1, ...broadcast.messages.map(messageVersionCount));
    if (count < 2 || contactIds.length === 0) return versionNumbers;
    const { entitlementService } = this.options;
    const entitlement =
      scope === undefined || entitlementService === undefined
        ? null
        : await entitlementService.resolve({ organizationPublicId: scope.organizationPublicId });
    const drawInteger = this.options.drawInteger ?? ((maxExclusive) => randomInt(maxExclusive));
    for (const contactId of contactIds) {
      versionNumbers.set(
        contactId,
        entitlement === null ? 1 : pickVersionNumber({ count, entitlement, drawInteger }),
      );
    }
    return versionNumbers;
  }

  /** The port of the broadcast's channel — a channel without one is a wiring error. */
  private portOf(broadcast: BroadcastRecipientParentRow): ChannelSendingPort {
    const port = this.options.sendingPorts[broadcast.channel as ChannelAccountChannel];
    if (port === undefined) {
      throw new Error(`broadcast recipient: no sending port wired for "${broadcast.channel}"`);
    }
    return port;
  }

  /**
   * Saves a broadcast's message `messageNumber` for her through the port. Answers the port's skip
   * reason, or `null` when the message waits.
   */
  private async saveMessage({
    databaseHandle,
    broadcast,
    recipient,
    messageNumber,
    now,
  }: {
    databaseHandle: ChannelPortDatabaseHandle;
    broadcast: BroadcastRecipientParentRow;
    recipient: BroadcastRecipientRow;
    messageNumber: number;
    now: Date;
  }): Promise<string | null> {
    const message = broadcast.messages[messageNumber - 1];
    if (message === undefined) return null;
    const versionNumber = versionNumberOfMessage({
      message,
      drawnVersionNumber: recipient.version_number,
    });
    const saved = await this.portOf(broadcast).saveWaitingMessage({
      databaseHandle,
      organizationId: broadcast.organization_id,
      channelAccountId: broadcast.channel_account_id,
      contactId: recipient.contact_id,
      source: {
        broadcastId: broadcast.id,
        broadcastRecipientId: recipient.id,
        broadcastRecipientCreatedAt: recipient.created_at,
      },
      step: 'broadcast',
      messageNumber,
      versionNumber,
      wordingNumber: null,
      messageKind: message.kind,
      content: {
        stepPath: broadcastMessageStepPath(messageNumber),
        uploadPublicIds: uploadPublicIdsOf({ message, versionNumber: versionNumber ?? 1 }),
      },
      notBefore:
        message.wait_minutes > 0 ? new Date(now.getTime() + message.wait_minutes * 60_000) : null,
      triggerOccurredAt: recipient.created_at,
      answersEventId: null,
    });
    return saved.status === 'skipped' ? saved.reason : null;
  }

  /**
   * Saves message 1 for each new recipient; a message the port refuses at once settles its recipient
   * `skipped` with the port's reason. Answers how many were skipped.
   */
  private async saveFirstMessages({
    databaseHandle,
    broadcast,
    recipients,
  }: {
    databaseHandle: ChannelPortDatabaseHandle;
    broadcast: BroadcastRecipientParentRow;
    recipients: readonly BroadcastRecipientRow[];
  }): Promise<number> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const now = new Date();
    let skippedCount = 0;
    for (const recipient of recipients) {
      const skipReason = await this.saveMessage({
        databaseHandle,
        broadcast,
        recipient,
        messageNumber: 1,
        now,
      });
      if (skipReason === null) continue;
      const settled = await repository.settleWaiting({
        key: {
          organizationId: broadcast.organization_id,
          broadcastId: broadcast.id,
          contactId: recipient.contact_id,
        },
        status: 'skipped',
        reason: skipReason,
        at: now,
      });
      if (settled !== null) skippedCount += 1;
    }
    return skippedCount;
  }

  /**
   * One piece of a `sending` broadcast's audience (WC-40 — the `broadcast-audience` task of ROUTE row
   * R46 calls it piece after piece): up to 500 matching contacts whose chat is open now, after the
   * cursor, each made a `waiting` recipient with message 1 — or, when the broadcast's
   * `skip_in_automation` is on and she holds an open automation run now, a `skipped` ·
   * `in_automation` recipient with no message (feat-audience BR1, AU-D10) — in the caller's commit;
   * `matched` grows by the rows made, `skipped` by the skipped ones. A second build makes no second
   * row (the once-per-person key).
   *
   * @remarks
   * Algorithm: the broadcast locked by public id; not `sending` (cancelled, done, deleted) → an empty
   * last piece; the cursor's contact resolved (its public id → id; gone → from the start); its copy
   * of the conditions re-read strictly through the condition service (feat-audience BRC1, BS4 — one
   * that no longer reads cancels the broadcast `audience_invalid` and builds nothing, BC5) and
   * resolved against the account's automations (one gone → `automation_gone`, B-08) and custom
   * properties (one gone → `audience_invalid`, feat-audience AU-D30); the audience
   * SQL built by the condition service; the piece read with each contact's open-run mark (the
   * contact folder's one definition, `contactHoldsOpenRunSql` — BR4), split by the flag, inserted on
   * conflict (`insertWaiting`, `insertSkipped`), the messages saved for the waiting ones, the numbers
   * moved; a short piece is the last — the "audience built" mark (7.A.10) set in the same commit
   * (R46). Only `now` and `scheduled` broadcasts reach `sending`, so the flag never touches a
   * `when_chat_opens` one (BC3, AU-D11); the cursor is the piece's last contact of either kind and
   * the piece size is unchanged (BR3); a run that starts after her row was made does not stop her
   * message (BR2 — the sending lane is not changed, BC6). With `RESUME_SWEEPS_ENABLED`
   * (fix-dm-engine-hardening R12, BC1) the row is the outbox: a broadcast already built gives an
   * empty last piece; once a piece has committed, the row's `audience_cursor` replaces the job's (a
   * resumed or repeated piece starts where the last commit ended and redoes nothing); the piece
   * commits `audience_cursor` and `audience_piece_at` with its recipients. Failure modes: no sending
   * port for its channel throws; an unreadable tree or a gone automation cancels the broadcast and
   * answers an empty last piece. Side effects: recipients, messages, `matched`, `skipped`,
   * `audience_built_at`; with `RESUME_SWEEPS_ENABLED`, `audience_cursor` and `audience_piece_at`;
   * the cancel. Notes: the result's `createdCount` and `skippedCount` both count the
   * `in_automation` rows, so the lane is woken only when a waiting row was made.
   */
  async buildAudiencePiece({
    databaseHandle,
    scope,
    broadcastPublicId,
    afterContactPublicId,
  }: BroadcastAudiencePieceInput): Promise<BroadcastAudiencePieceResult> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const broadcast = await repository.lockLiveBroadcastByPublicId(broadcastPublicId);
    if (broadcast === null || broadcast.status !== 'sending' || broadcast.conditions === null) {
      return {
        createdCount: 0,
        skippedCount: 0,
        lastContactPublicId: afterContactPublicId,
        isLastPiece: true,
        channelAccount: null,
      };
    }
    const isRowBacked = env.RESUME_SWEEPS_ENABLED;
    const progress = isRowBacked
      ? await repository.readAudienceProgress({
          organizationId: broadcast.organization_id,
          broadcastId: broadcast.id,
        })
      : null;
    if (progress?.audience_built_at != null) {
      return {
        createdCount: 0,
        skippedCount: 0,
        lastContactPublicId: progress.audience_cursor,
        isLastPiece: true,
        channelAccount: null,
      };
    }
    const startAfterContactPublicId =
      progress?.audience_piece_at != null ? progress.audience_cursor : afterContactPublicId;
    const afterContactId =
      startAfterContactPublicId === null
        ? 0
        : ((await repository.findContactIdByPublicId({
            organizationId: broadcast.organization_id,
            contactPublicId: startAfterContactPublicId,
          })) ?? 0);
    const stopped = {
      createdCount: 0,
      skippedCount: 0,
      lastContactPublicId: startAfterContactPublicId,
      isLastPiece: true,
      channelAccount: null,
    };
    // Its copy of the conditions re-read strictly (feat-audience BS4): one that no longer reads
    // cancels the broadcast `audience_invalid` — never a wider audience (BC5).
    const conditions = this.conditionService.readStoredConditions(broadcast.conditions);
    if (conditions === null) {
      await cancelBroadcastForInvalidAudience({
        databaseHandle,
        organizationId: broadcast.organization_id,
        broadcastId: broadcast.id,
      });
      return stopped;
    }
    const references = await resolveBroadcastAutomationsOrCancel({
      databaseHandle,
      scope,
      conditionService: this.conditionService,
      organizationId: broadcast.organization_id,
      channelAccountId: broadcast.channel_account_id,
      broadcastId: broadcast.id,
      conditions,
    });
    // An automation or custom property it names is gone: cancelled and told (B-08, AU-D30) —
    // build nothing more.
    if (references === null) return stopped;
    const contacts = await repository.listAudiencePiece({
      where: this.conditionService.buildAudienceSql({
        organizationId: broadcast.organization_id,
        channelAccountId: broadcast.channel_account_id,
        conditions,
        references,
      }),
      afterContactId,
      limit: BROADCAST_AUDIENCE_PIECE_SIZE,
    });
    // The skip (feat-audience BR1, AU-D10): with the flag on, a matched contact who holds an open
    // run now is recorded `skipped` · `in_automation` with no message; the others wait as before.
    const isSkipped = (contact: { is_in_automation: boolean }): boolean =>
      broadcast.skip_in_automation && contact.is_in_automation;
    const contactIds = contacts
      .filter((contact) => !isSkipped(contact))
      .map((contact) => contact.id);
    const recipients = await repository.insertWaiting({
      organizationId: broadcast.organization_id,
      channelAccountId: broadcast.channel_account_id,
      broadcastId: broadcast.id,
      contactIds,
      versionNumbers: await this.drawVersionNumbers({ broadcast, scope, contactIds }),
    });
    const skippedInAutomation = await repository.insertSkipped({
      organizationId: broadcast.organization_id,
      channelAccountId: broadcast.channel_account_id,
      broadcastId: broadcast.id,
      contactIds: contacts.filter(isSkipped).map((contact) => contact.id),
      reason: 'in_automation',
    });
    const createdCount = recipients.length + skippedInAutomation.length;
    const skippedCount =
      (await this.saveFirstMessages({ databaseHandle, broadcast, recipients })) +
      skippedInAutomation.length;
    await repository.addToBroadcastNumbers({
      organizationId: broadcast.organization_id,
      broadcastId: broadcast.id,
      change: { matched: createdCount, skipped: skippedCount },
    });
    const isLastPiece = contacts.length < BROADCAST_AUDIENCE_PIECE_SIZE;
    const lastContactPublicId = contacts.at(-1)?.public_id ?? startAfterContactPublicId;
    if (isRowBacked) {
      await repository.commitAudiencePiece({
        organizationId: broadcast.organization_id,
        broadcastId: broadcast.id,
        cursor: lastContactPublicId,
      });
    }
    if (isLastPiece) {
      await repository.markAudienceBuilt({
        organizationId: broadcast.organization_id,
        broadcastId: broadcast.id,
      });
    }
    return {
      createdCount,
      skippedCount,
      lastContactPublicId,
      isLastPiece,
      channelAccount: {
        organizationId: broadcast.organization_id,
        channelAccountId: broadcast.channel_account_id,
      },
    };
  }

  /**
   * "When her chat opens" (BC17 — intake's `handleChatOpened`, ROUTE row R47, calls it in its event
   * commit once it decided she matches): her recipient row of an active broadcast with message 1, or
   * her `skipped` · `owner_chat` row put back to `waiting` with a new message 1; a row already there
   * otherwise is left as it is.
   *
   * @remarks
   * Algorithm: the broadcast read — with `RESUME_SWEEPS_ENABLED` locked `FOR SHARE` and its
   * `ends_at` re-checked under the lock (fix-dm-engine-hardening R12, BC2: the end duty's `markDone`
   * locks it `FOR UPDATE` first, so a broadcast never ends while she is being added); not active, or
   * past its end → `unchanged`; the insert on conflict, else the reopen (`skipped` − 1). Failure modes: no sending port throws. Side effects: the row, its
   * message, `skipped`. Notes: the reopened recipient's message is a new row — the port reuses a
   * place only for a run's messages; the `owner_chat` message stays `skipped`.
   */
  async addChatOpenedRecipient({
    databaseHandle,
    scope,
    organizationId,
    broadcastId,
    contactId,
  }: BroadcastRecipientKey & {
    databaseHandle: ChannelPortDatabaseHandle;
    /** The caller's scope — the plan read of her version draw (M-D21); absent, version 1. */
    scope?: OrganizationPrincipalDatabaseScope | undefined;
  }): Promise<BroadcastChatOpenedOutcome> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const broadcast = env.RESUME_SWEEPS_ENABLED
      ? await repository.lockBroadcastForChatOpened({ organizationId, broadcastId })
      : await repository.findBroadcast({ organizationId, broadcastId });
    if (
      broadcast === null ||
      !(BROADCAST_ACTIVE_STATUSES as readonly string[]).includes(broadcast.status) ||
      ('is_within_end' in broadcast && !broadcast.is_within_end)
    ) {
      return 'unchanged';
    }
    const [created] = await repository.insertWaiting({
      organizationId,
      channelAccountId: broadcast.channel_account_id,
      broadcastId,
      contactIds: [contactId],
      versionNumbers: await this.drawVersionNumbers({ broadcast, scope, contactIds: [contactId] }),
    });
    const recipient =
      created ?? (await repository.reopenOwnerChat({ organizationId, broadcastId, contactId }));
    if (recipient === null) return 'unchanged';
    const skippedCount = await this.saveFirstMessages({
      databaseHandle,
      broadcast,
      recipients: [recipient],
    });
    const change = skippedCount - (created === undefined ? 1 : 0);
    await repository.addToBroadcastNumbers({
      organizationId,
      broadcastId,
      change: { skipped: change },
    });
    return created === undefined ? 'reopened' : 'created';
  }

  /**
   * The "when her chat opens" hook (BC17, AC-9.6, AC-21.4, AC-21.5 — intake calls it in her
   * message's commit after the run engine, the run engine in the commit that ends her run): of the
   * account's `waiting_for_chats` broadcasts still inside their days whose copy of the audience she
   * matches, the oldest gets her recipient row through {@link addChatOpenedRecipient} — only when
   * no run of hers is open, no broadcast of hers is waiting and the owner has not typed to her in
   * the last 6 hours. Answers 1 when a row was made or put back, else 0.
   *
   * @remarks
   * Algorithm: the three holds first (the owner's chat, an open-run key — the one definition,
   * `contactHoldsOpenRunSql`, a wait whatever the broadcast's `skip_in_automation`, feat-audience
   * BC3, BR4 — a waiting recipient of hers), then the waiting broadcasts oldest first — each one's copy of the tree re-read strictly
   * (one that no longer reads is passed over with a warning, feat-audience WC-8) — each matched by
   * the audience read over her one contact, until one takes her (the 24-hour gap holds the others
   * for now). Failure modes: no sending
   * port throws (the event's unit rolls back and intake retries). Side effects: recipients, their
   * message 1, the broadcasts' `skipped`.
   */
  async handleChatOpened({
    databaseHandle,
    scope,
    organizationId,
    channelAccountId,
    contactId,
    isOwnerChatting,
  }: {
    databaseHandle: ChannelPortDatabaseHandle;
    /** The caller's own scope (intake's job, or the run's unit) — for a broadcast's stop notice. */
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    contactId: number;
    isOwnerChatting: boolean;
  }): Promise<number> {
    if (isOwnerChatting) return 0;
    const repository = new BroadcastRecipientRepository(databaseHandle);
    if (await repository.hasOpenRun({ organizationId, contactId })) return 0;
    // One broadcast at a time (plan §27.15 rule 5): a waiting one of hers goes first.
    if (await repository.hasWaitingRecipient({ organizationId, contactId })) return 0;
    const waiting = await new BroadcastRepository(databaseHandle).listWaitingForChats({
      organizationId,
      channelAccountId,
    });
    for (const broadcast of waiting) {
      if (broadcast.conditions === null) continue;
      const conditions = this.conditionService.readStoredConditions(broadcast.conditions);
      if (conditions === null) {
        // Its copy no longer reads (feat-audience BS4, WC-8): passed over — never her message's
        // failure; the end duty ends it at its end time. She may match the next one.
        logger.warn(
          { organizationId, broadcastId: broadcast.id },
          'app.broadcast.chat_opened_conditions_unreadable',
        );
        continue;
      }
      const references = await resolveBroadcastAutomationsOrCancel({
        databaseHandle,
        scope,
        conditionService: this.conditionService,
        organizationId,
        channelAccountId,
        broadcastId: broadcast.id,
        conditions,
      });
      // An automation or custom property it names is gone: cancelled and told (B-08, AU-D30) —
      // she is not added.
      if (references === null) continue;
      const [match] = await repository.listAudiencePiece({
        where: this.conditionService.buildAudienceSql({
          organizationId,
          channelAccountId,
          conditions,
          references,
        }),
        afterContactId: contactId - 1,
        limit: 1,
      });
      if (match?.id !== contactId) continue;
      const outcome = await this.addChatOpenedRecipient({
        databaseHandle,
        scope,
        organizationId,
        broadcastId: broadcast.id,
        contactId,
      });
      // The oldest matching broadcast only; the 24-hour gap holds the others for now.
      if (outcome !== 'unchanged') return 1;
    }
    return 0;
  }

  /**
   * A broadcast message's final result (BC17, BC18 — the outbound seam's way back, called by the
   * channel's result save in its commit): message 1 settles her `waiting` recipient (`sent` with
   * `sent_at`, `skipped`, `failed`, `unknown`) — or her `unknown` one with `sent`, its message proved
   * sent late (fix-instagram-automation-test-run SN4) — and adds 1 to the broadcast's `sent`,
   * `skipped` or `failed`; a `sent` message N — or one skipped `replied`, a `no_reply` message she
   * answered first (feat-automation-messages AS7; counted `skipped`, never a failure) — saves
   * message N + 1 while the broadcast is active (`scheduled`, `sending`, `waiting_for_chats`) and
   * not deleted (B-09). A repeat changes nothing (keyed by her status).
   *
   * @remarks
   * Algorithm: the broadcast read, the guarded settle, the numbers, the next message. Failure modes:
   * `skipped` / `failed` without a reason throws. Side effects: the recipient, the numbers, the next
   * message. Notes: her `last_broadcast_at` is the channel's result save's (7.3; Instagram's at R42);
   * a repeat of message N ≥ 2 never arrives — the channel's result save answers a settled message
   * before it calls here, and a late proof reports only the unit whose guarded write moved it.
   */
  async recordMessageResult(input: ChannelBroadcastMessageResultInput): Promise<void> {
    if ((input.result === 'skipped' || input.result === 'failed') && input.reason === null) {
      throw new Error(`broadcast recipient: a ${input.result} result needs a reason`);
    }
    const repository = new BroadcastRecipientRepository(input.databaseHandle);
    const key = {
      organizationId: input.organizationId,
      broadcastId: input.broadcastId,
      contactId: input.contactId,
    };
    const broadcast = await repository.findBroadcast(key);
    if (broadcast === null) return;
    if (input.messageNumber === 1) {
      const settled = await repository.settleWaiting({
        key,
        status: input.result,
        reason: input.reason,
        at: input.occurredAt,
      });
      // A repeat of message 1's result changes nothing — and saves no second message 2.
      if (settled === null) return;
      const number = NUMBER_OF_STATUS[input.result];
      if (number !== null) {
        await repository.addToBroadcastNumbers({
          organizationId: input.organizationId,
          broadcastId: input.broadcastId,
          change: { [number]: 1 },
        });
      }
    }
    // The next message only while the broadcast still runs and is not deleted (B-09, B-D3): a
    // late result of an ended, cancelled or deleted one saves nothing more. A delete needs an
    // inactive status today; the deleted check holds even if that rule changes.
    if (
      !isMoveOnResult(input) ||
      broadcast.deleted_at !== null ||
      !(BROADCAST_ACTIVE_STATUSES as readonly string[]).includes(broadcast.status)
    ) {
      return;
    }
    const recipient = await repository.find(key);
    if (recipient === null) return;
    await this.saveMessage({
      databaseHandle: input.databaseHandle,
      broadcast,
      recipient,
      messageNumber: input.messageNumber + 1,
      now: input.occurredAt,
    });
  }

  /**
   * Her `waiting` recipients of every broadcast `skipped` with the reason — her erasure
   * (`contact_deleted`, CT8) or her pause (`contact_excluded`, `opted_out`, CTC4) — each broadcast's
   * `skipped` + its count, in the caller's commit. Answers how many.
   *
   * @remarks
   * Algorithm: one guarded update, then the numbers per broadcast. Failure modes: none of its own.
   * Side effects: the rows and the numbers. Notes: her waiting messages are the ports' own steps.
   */
  async skipContactWaitingRecipients({
    databaseHandle,
    organizationId,
    reason,
    contactId,
  }: BroadcastRecipientSkipInput & { contactId: number }): Promise<number> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const broadcastIds = await repository.skipWaitingOfContact({
      organizationId,
      contactId,
      reason,
    });
    for (const [broadcastId, count] of countByBroadcast(broadcastIds)) {
      await repository.addToBroadcastNumbers({
        organizationId,
        broadcastId,
        change: { skipped: count },
      });
    }
    return broadcastIds.length;
  }

  /**
   * Up to `limit` `waiting` recipients of a cancelled broadcast `skipped` (`broadcast_cancelled` or
   * `plan_feature_off`) and its `skipped` + their count — the end duty's piece (WC-29, ROUTE row R47,
   * which cancels their waiting messages through the port). Answers how many.
   *
   * @remarks
   * Algorithm: one guarded update over a piece, then the numbers. Failure modes: none of its own.
   * Side effects: the rows and the number.
   */
  async skipBroadcastWaitingRecipients({
    databaseHandle,
    organizationId,
    reason,
    broadcastId,
    limit,
  }: BroadcastRecipientSkipInput & { broadcastId: number; limit: number }): Promise<number> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const count = await repository.skipWaitingOfBroadcast({
      organizationId,
      broadcastId,
      reason,
      limit,
    });
    await repository.addToBroadcastNumbers({
      organizationId,
      broadcastId,
      change: { skipped: count },
    });
    return count;
  }

  /**
   * Her first message after a broadcast went (BC17 — intake, ROUTE row R38, in her message's
   * commit): `replied_at` on each of her `sent` recipients that has none, and that broadcast's
   * `replies` + 1 — once per recipient. Answers how many.
   *
   * @remarks
   * Algorithm: one guarded update, then the numbers. Failure modes: none of its own. Side effects:
   * the rows and `replies`.
   */
  async recordContactReply({
    databaseHandle,
    organizationId,
    contactId,
    repliedAt,
  }: {
    databaseHandle?: ChannelPortDatabaseHandle | undefined;
    organizationId: number;
    contactId: number;
    repliedAt: Date;
  }): Promise<number> {
    const repository = new BroadcastRecipientRepository(databaseHandle);
    const broadcastIds = await repository.recordReply({ organizationId, contactId, repliedAt });
    for (const [broadcastId, count] of countByBroadcast(broadcastIds)) {
      await repository.addToBroadcastNumbers({
        organizationId,
        broadcastId,
        change: { replies: count },
      });
    }
    return broadcastIds.length;
  }

  /**
   * A tap on a broadcast message's button or quick reply (§ 7.A.10 — intake's, in the tap's unit):
   * the broadcast it names and the automation its "start automation" button starts, read before
   * the run engine; `null` when the broadcast is gone or another organization's.
   *
   * @remarks
   * Algorithm: one read on the caller's handle. Failure modes: database errors roll the caller's
   * unit back. Side effects: none — `taps` is {@link BroadcastRecipientService.recordBroadcastTap}'s.
   */
  async findBroadcastTap({
    databaseHandle,
    organizationId,
    broadcastPublicId,
  }: {
    databaseHandle: ChannelPortDatabaseHandle;
    organizationId: number;
    broadcastPublicId: string;
  }): Promise<{ broadcastId: number; startAutomationPublicId: string | null } | null> {
    return new BroadcastRecipientRepository(databaseHandle).findTapTarget({
      organizationId,
      broadcastPublicId,
    });
  }

  /**
   * Adds 1 to a broadcast's `taps` (§ 7.A.10, BC8) — intake's, after the run engine, in the tap's
   * unit (the one lock order: contact → automation → runs, then the broadcast).
   *
   * @remarks
   * Algorithm: one guarded `UPDATE`. Failure modes: database errors roll the caller's unit back.
   * Side effects: the broadcast's `taps`. Notes: the event is final once, so a tap counts once.
   */
  async recordBroadcastTap({
    databaseHandle,
    organizationId,
    broadcastId,
  }: {
    databaseHandle: ChannelPortDatabaseHandle;
    organizationId: number;
    broadcastId: number;
  }): Promise<void> {
    await new BroadcastRecipientRepository(databaseHandle).addToBroadcastNumbers({
      organizationId,
      broadcastId,
      change: { taps: 1 },
    });
  }
}
