import { env } from '@/shared/config/env.config.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { MetaUsagePace } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
import {
  hideInstagramComment,
  replyToInstagramComment,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import {
  AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_DEFAULT,
  AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import type { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { INSTAGRAM_COMMENT_REPLY_EXPIRY_MILLISECONDS } from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  type InstagramOutgoingMessagePickCandidate,
  type InstagramReplyPacedCandidate,
  InstagramOutgoingMessageRepository,
} from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import type { InstagramOutgoingMessageService } from './instagram-outgoing-message/instagram-outgoing-message.service.js';
import { callWithCommentCheck } from './instagram-send-compose.service.js';
import type { InstagramSendLaneRow } from './instagram-send-lane.repository.js';
import {
  type InstagramPaceRandom,
  pickReplyLineNumber,
  replyBoxMilliseconds,
  replyBoxOffsetMilliseconds,
} from './instagram-send-pace.util.js';
import { REPLY_LANE_SETTINGS, SLOW_LANE_SETTINGS } from './instagram-sending.constants.js';
import type {
  InstagramSendCall,
  InstagramSendClaimStep,
  InstagramSendComposition,
  InstagramSendLaneRules,
  InstagramSendLaneTarget,
  InstagramSendLimits,
  InstagramSendMessageKey,
  InstagramSendNextTurn,
  InstagramSendPick,
  InstagramSendResult,
} from './instagram-sending.types.js';

/** The request id the reply lane's Meta calls carry. */
const REPLY_REQUEST_ID = 'instagram-reply';

/** A hide's composition: the comment hidden (a gone one checked), no Meta id, the claim's check. */
function hideCommentComposition({
  commentId,
  claimStep,
}: {
  commentId: string;
  claimStep: InstagramSendClaimStep | undefined;
}): InstagramSendComposition {
  return {
    kind: 'send',
    uploadPublicId: null,
    claimStep,
    call: async ({ access, recordUsage }) => {
      await callWithCommentCheck({
        access,
        instagramCommentId: commentId,
        recordUsage,
        call: () =>
          hideInstagramComment({
            encryptedAccessToken: access.encryptedAccessToken ?? '',
            instagramCommentId: commentId,
            requestId: REPLY_REQUEST_ID,
            recordUsage,
          }),
      });
      return { instagramMessageId: null };
    },
  };
}

/** A public reply's call: its text (picked by the claim step) under the comment, a gone one checked. */
function replyCallOf({
  commentId,
  textOf,
}: {
  commentId: string;
  textOf: () => string;
}): InstagramSendCall {
  return async ({ access, recordUsage }) => {
    const text = textOf();
    const reply = await callWithCommentCheck({
      access,
      instagramCommentId: commentId,
      recordUsage,
      call: () =>
        replyToInstagramComment({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramCommentId: commentId,
          text,
          requestId: REPLY_REQUEST_ID,
          recordUsage,
        }),
    });
    // The reply as it went (fix-instagram-automation-test-run AR2): the comment log's copy.
    return { instagramMessageId: reply.instagramCommentReplyId, sentText: text };
  };
}

/**
 * Why a reply's composition is skipped, in order: its automation gone (or its run), its contact
 * erased, its comment gone — `null` when it can be sent.
 */
function replySkipReasonOf({
  automation,
  run,
  contact,
}: {
  automation: { deleted_at: Date | null } | null;
  run: { trigger_instagram_comment_id: string | null } | null;
  contact: unknown;
}): 'automation_deleted' | 'contact_deleted' | 'deleted_comment' | null {
  if (automation === null || automation.deleted_at !== null || run === null) {
    return 'automation_deleted';
  }
  if (contact === null) return 'contact_deleted';
  if (run.trigger_instagram_comment_id === null) return 'deleted_comment';
  return null;
}

/** One automation's reply box: its length and where it starts (plan §29.3). */
type ReplyBox = { milliseconds: number; start: Date };

/** A reply candidate and whether its send is paced ("Reply like a person" ON). */
interface ReplyChoice {
  candidate: InstagramOutgoingMessagePickCandidate;
  isPaced: boolean;
}

/**
 * The reply lane's own rules (feat-instagram-dm-sending routes-final § 6.10 WC-6, § 6.A.10; plan
 * §29; D32, D33, D57, P134; ROUTE row R43) plugged into the send core: public replies and hides, one
 * call at a time, only after the DM of that comment went (the engine makes them then, R14).
 *
 * @remarks
 * - **Algorithm:** `readLimits` — no account hour limit (gate 2 only counts the `reply` group).
 *   `pickNextMessage` — first the oldest hide or unpaced reply that may go ("Reply like a person"
 *   OFF, or a plan without it: right away, no box, no gap; a hide only after its run's reply ended);
 *   else, of each "Reply like a person" automation, its newest waiting reply once its box second is
 *   reached (the automation's box 3600 ÷ its hour limit — 10–100, default 60 — the second hashed
 *   from the automation and the box start, the box twice as long at Meta's 80 % or half speed) and
 *   20 s have passed since the account's last paced reply; its box moves to the next one as it is
 *   picked (a box whose time is over starts again now). Each pick is checked again: past its comment
 *   + 7 days → `expired` (`reply_too_old`); she excluded → `skipped`. `composeMessage` — a reply: one
 *   of the automation's lines at random, never the last one used (only the first on a plan without
 *   `multiple_public_reply_lines`, change-flowdm-no-limits IS10 — whatever its "Reply like a person"
 *   switch), `@username` first when the automation says so; the reply state's last line and waiting
 *   count written; a hide: `POST /{comment}?hide=true`. Both check a maybe-gone comment before a
 *   `deleted_comment` (§33.7). `nextTurnAt` — at once (the next pick finds the next due time); a
 *   paced send moves the lane's `last_sent_at` (the gap's clock).
 * - **Failure modes:** database errors propagate to the core; Meta's error is the call's.
 * - **Side effects:** the passed-over rows ended (the engine told in their commit) and the reply
 *   states' box, line and waiting count.
 * - **Notes:** the 500-waiting trim is the repair's (WC-18, R47); the 80 % draw and the duplicate
 *   rule are the engine's (P134). A failed hide changes nothing else (`hide_failed` never counts in
 *   a row).
 */
export class InstagramReplyLaneRules implements InstagramSendLaneRules {
  private readonly random: InstagramPaceRandom;

  constructor(
    private readonly dependencies: {
      messageService: Pick<InstagramOutgoingMessageService, 'endWaitingMessage'>;
      replyStateService: Pick<AutomationReplyStateService, 'lockReplyState' | 'saveReplyState'>;
      /**
       * The one feature check (CA11, P50) for `reply_like_person` on the account: the plan's switch
       * (D57 — without it every reply goes as OFF). Pacing only; the line pick asks
       * `canUseMultiplePublicReplyLines`.
       */
      canUseReplyLikePerson(input: InstagramSendLaneTarget): Promise<boolean>;
      /**
       * The one feature check (CA11, P50) for `multiple_public_reply_lines` on the account: the plan's
       * switch (change-flowdm-no-limits IS10 — without it every reply uses its first line).
       */
      canUseMultiplePublicReplyLines(input: InstagramSendLaneTarget): Promise<boolean>;
      random?: InstagramPaceRandom | undefined;
    },
  ) {
    this.random = dependencies.random ?? Math.random;
  }

  /**
   * No account hour limit (plan §29.5 rule 1): gate 2 counts the replies only.
   *
   * @remarks
   * Pure. Failure modes: none. Side effects: none.
   */
  async readLimits(): Promise<InstagramSendLimits> {
    return { hourLimit: REPLY_LANE_SETTINGS.hourLimitForCounting, personHourLimit: null };
  }

  /** Whether the account may use "Reply like a person" (D57: without it every reply goes as OFF). */
  private async isReplyLikePersonOffered(target: InstagramSendLaneTarget): Promise<boolean> {
    return this.dependencies.canUseReplyLikePerson(target);
  }

  /**
   * The reply lane's pick (see the class).
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: database errors propagate. Side effects: the
   * passed-over rows and the picked automation's box.
   */
  async pickNextMessage({
    scope,
    target,
    lane,
    now,
    pace,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    lane: InstagramSendLaneRow;
    now: Date;
    isTest: boolean;
    pace: MetaUsagePace;
  }): Promise<InstagramSendPick> {
    const isOffered = await this.isReplyLikePersonOffered(target);
    const isSlowed =
      pace === 'slow' ||
      (lane.half_speed_until !== null && lane.half_speed_until.getTime() > now.getTime());
    let pacedReadyAt: Date | null = null;
    for (let pick = 0; pick < SLOW_LANE_SETTINGS.picksPerTurn; pick += 1) {
      const choice = await this.chooseReply({ scope, target, lane, now, isOffered, isSlowed });
      pacedReadyAt = choice.pacedReadyAt;
      if (choice.picked === null) break;
      const key: InstagramSendMessageKey = {
        organizationId: target.organizationId,
        publicId: choice.picked.candidate.publicId,
        automationRunStartedAt: choice.picked.candidate.automationRunStartedAt,
      };
      if (
        await this.isPassedOver({ scope, target, candidate: choice.picked.candidate, key, now })
      ) {
        continue;
      }
      return { key, isPaced: choice.picked.isPaced };
    }
    const notBefore = await withAppDatabaseContext({
      scope,
      callback: () =>
        new InstagramOutgoingMessageRepository().findEarliestWaitingNotBefore({
          organizationId: target.organizationId,
          channelAccountId: target.channelAccountId,
          lane: 'reply',
          now,
        }),
    });
    const times = [notBefore, pacedReadyAt].filter((time): time is Date => time !== null);
    if (times.length === 0) return { key: null, nextRunAt: null, waitReason: null };
    const nextRunAt = new Date(Math.min(...times.map((time) => time.getTime())));
    const isBox = pacedReadyAt !== null && nextRunAt.getTime() === pacedReadyAt.getTime();
    return { key: null, nextRunAt, waitReason: isBox ? 'box' : 'not_before' };
  }

  /**
   * The next reply to go now — an unpaced one first, else the newest due paced one — and the
   * earliest time a paced one becomes due.
   */
  private async chooseReply({
    scope,
    target,
    lane,
    now,
    isOffered,
    isSlowed,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    lane: InstagramSendLaneRow;
    now: Date;
    isOffered: boolean;
    isSlowed: boolean;
  }): Promise<{ picked: ReplyChoice | null; pacedReadyAt: Date | null }> {
    const account = {
      organizationId: target.organizationId,
      channelAccountId: target.channelAccountId,
    };
    const due = await withAppDatabaseContext({
      scope,
      callback: () =>
        new InstagramOutgoingMessageRepository().findReplyDueCandidate({
          ...account,
          now,
          isReplyLikePersonOffered: isOffered,
        }),
    });
    if (due !== null) return { picked: { candidate: due, isPaced: false }, pacedReadyAt: null };
    if (!isOffered) return { picked: null, pacedReadyAt: null };
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const paced = await new InstagramOutgoingMessageRepository().listReplyPacedCandidates({
          ...account,
          now,
        });
        const gapEnd =
          lane.last_sent_at === null
            ? 0
            : lane.last_sent_at.getTime() + REPLY_LANE_SETTINGS.gapMilliseconds;
        let best: {
          candidate: InstagramOutgoingMessagePickCandidate;
          box: ReplyBox | null;
        } | null = null;
        let earliest: number | null = null;
        for (const candidate of paced) {
          const { readyAt, box } = await this.pacedReadyAt({
            scope,
            target,
            candidate,
            lane,
            now,
            isSlowed,
            gapEnd,
          });
          if (readyAt > now.getTime()) {
            earliest = earliest === null ? readyAt : Math.min(earliest, readyAt);
            continue;
          }
          const isNewer =
            best === null ||
            (candidate.triggerOccurredAt?.getTime() ?? 0) >
              (best.candidate.triggerOccurredAt?.getTime() ?? 0);
          if (isNewer) best = { candidate, box };
        }
        const pacedReadyAt = earliest === null ? null : new Date(earliest);
        if (best === null) return { picked: null, pacedReadyAt };
        if (best.box !== null) {
          await this.moveBox({
            scope,
            target,
            automationId: best.candidate.automationId,
            boxStart: new Date(best.box.start.getTime() + best.box.milliseconds),
          });
        }
        return { picked: { candidate: best.candidate, isPaced: true }, pacedReadyAt };
      },
    });
  }

  /**
   * When one paced reply may go (plan §29.3, AL7): its automation's box and spot in it, never before
   * the account gap; "no cap" (hour limit `0`) has no box — the gap alone, twice as long at Meta's
   * 80 % or at half speed, the slow-down a box gets.
   */
  private async pacedReadyAt({
    scope,
    target,
    candidate,
    lane,
    now,
    isSlowed,
    gapEnd,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    candidate: InstagramReplyPacedCandidate;
    lane: InstagramSendLaneRow;
    now: Date;
    isSlowed: boolean;
    gapEnd: number;
  }): Promise<{ readyAt: number; box: ReplyBox | null }> {
    const hourLimit = candidate.publicReplyHourLimit ?? AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_DEFAULT;
    if (hourLimit === AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP) {
      const gap =
        REPLY_LANE_SETTINGS.gapMilliseconds * (isSlowed ? REPLY_LANE_SETTINGS.usageSlowFactor : 1);
      return {
        readyAt: lane.last_sent_at === null ? 0 : lane.last_sent_at.getTime() + gap,
        box: null,
      };
    }
    const milliseconds = replyBoxMilliseconds({ hourLimit, isSlowed });
    const start = await this.currentBoxStart({ scope, target, candidate, box: milliseconds, now });
    const offset = replyBoxOffsetMilliseconds({
      automationId: candidate.automationId,
      boxStart: start,
      boxMilliseconds: milliseconds,
    });
    return { readyAt: Math.max(start.getTime() + offset, gapEnd), box: { milliseconds, start } };
  }

  /**
   * The automation's box now (plan §29.3 rule 3): its reply state's `box_start` while that box
   * runs, else a new box starting now (saved, so a lost ticket finds the same second).
   */
  private async currentBoxStart({
    scope,
    target,
    candidate,
    box,
    now,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    candidate: InstagramOutgoingMessagePickCandidate & { boxStart: Date | null };
    box: number;
    now: Date;
  }): Promise<Date> {
    if (candidate.boxStart !== null && candidate.boxStart.getTime() + box > now.getTime()) {
      return candidate.boxStart;
    }
    await this.moveBox({ scope, target, automationId: candidate.automationId, boxStart: now });
    return now;
  }

  /** Writes an automation's `box_start` in the caller's unit (its line and waiting count kept). */
  private async moveBox({
    scope,
    target,
    automationId,
    boxStart,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    automationId: number;
    boxStart: Date;
  }): Promise<void> {
    const key = { organizationId: target.organizationId, automationId };
    const state = await this.dependencies.replyStateService.lockReplyState({ scope, key });
    await this.dependencies.replyStateService.saveReplyState({
      scope,
      key,
      channelAccountId: target.channelAccountId,
      boxStart,
      lastTextNumber: state?.last_text_number ?? null,
      waitingCount: state?.waiting_count ?? 0,
    });
  }

  /** One pick's check again (plan §29.5 rule 4): `true` when the row was ended or is gone. */
  private async isPassedOver({
    scope,
    target,
    candidate,
    key,
    now,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    candidate: InstagramOutgoingMessagePickCandidate;
    key: InstagramSendMessageKey;
    now: Date;
  }): Promise<boolean> {
    const message = await withAppDatabaseContext({
      scope,
      callback: () => new InstagramOutgoingMessageRepository().findByKey(key),
    });
    if (message === null || message.status !== 'waiting') return true;
    const isTooOld =
      candidate.triggerOccurredAt !== null &&
      candidate.triggerOccurredAt.getTime() + INSTAGRAM_COMMENT_REPLY_EXPIRY_MILLISECONDS <=
        now.getTime();
    const contact = isTooOld
      ? null
      : await withAppDatabaseContext({
          scope,
          callback: () =>
            new ContactRepository().findLiveById({
              organizationId: target.organizationId,
              contactId: message.contact_id,
            }),
        });
    let ending: {
      status: 'skipped' | 'expired';
      reason: 'reply_too_old' | 'contact_excluded' | 'contact_deleted';
    } | null = null;
    if (isTooOld) ending = { status: 'expired', reason: 'reply_too_old' };
    else if (contact === null) ending = { status: 'skipped', reason: 'contact_deleted' };
    else if (contact.automations_off_at !== null) {
      ending = { status: 'skipped', reason: 'contact_excluded' };
    }
    if (ending === null) return false;
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.dependencies.messageService.endWaitingMessage({ scope, key, ...ending });
        if (message.message_type === 'public_reply' && message.automation_id !== null) {
          await this.countReplyOut({
            scope,
            organizationId: target.organizationId,
            automationId: message.automation_id,
            channelAccountId: target.channelAccountId,
          });
        }
      },
    });
    return true;
  }

  /** One waiting reply fewer on the automation's reply state (plan §29.3: its 500 cap), in the unit. */
  private async countReplyOut({
    scope,
    organizationId,
    automationId,
    channelAccountId,
    lastTextNumber,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    automationId: number;
    channelAccountId: number;
    /** The line this reply used; absent = kept. */
    lastTextNumber?: number | undefined;
  }): Promise<void> {
    const key = { organizationId, automationId };
    const state = await this.dependencies.replyStateService.lockReplyState({ scope, key });
    await this.dependencies.replyStateService.saveReplyState({
      scope,
      key,
      channelAccountId,
      boxStart: state?.box_start ?? null,
      lastTextNumber: lastTextNumber ?? state?.last_text_number ?? null,
      waitingCount: Math.max((state?.waiting_count ?? 0) - 1, 0),
    });
  }

  /**
   * The claimed reply's or hide's call (see the class).
   *
   * @remarks
   * Algorithm: one read unit (the automation, run and her); a message that can never go is skipped
   * — a reply counted out first, its line picked as before (kept when she is erased). A reply's line
   * (rotating only with `multiple_public_reply_lines`, else the first — change-flowdm-no-limits
   * IS10) is picked and its state written by the composition's claim step (fix-dm-engine-hardening SNM1:
   * inside the claim's commit when the fence is on, else in its own unit right after compose), which
   * also checks again that she is not erased. Failure modes: database errors propagate. Side
   * effects: the reply state. Notes: she erased after the read → `skipped` · `contact_deleted` with
   * no call (a reply counted out, its line kept).
   */
  async composeMessage({
    scope,
    message,
  }: Parameters<InstagramSendLaneRules['composeMessage']>[0]): Promise<InstagramSendComposition> {
    if (message.automation_id === null || message.automation_run_id === null) {
      return { kind: 'skip', reason: 'automation_deleted' };
    }
    const automationId = message.automation_id;
    const runId = message.automation_run_id;
    const organizationId = message.organization_id;
    const channelAccountId = message.channel_account_id;
    // change-flowdm-no-limits IS10: the line pick asks `multiple_public_reply_lines`, not pacing's switch.
    const isLineRotationOffered = await this.dependencies.canUseMultiplePublicReplyLines({
      scope,
      organizationId,
      channelAccountId,
    });
    const read = await withAppDatabaseContext({
      scope,
      callback: async () => ({
        automation: await new AutomationRepository().findByIdIncludingDeleted({
          organizationId,
          automationId,
        }),
        run: await new AutomationRunRepository().findByKey({
          organizationId,
          runId,
          runStartedAt: message.automation_run_started_at,
        }),
        contact: await new ContactRepository().findLiveById({
          organizationId,
          contactId: message.contact_id,
        }),
      }),
    });
    const { automation, run, contact } = read;
    const isReply = message.message_type === 'public_reply';
    const countOut = (lastTextNumber?: number) =>
      this.countReplyOut({ scope, organizationId, automationId, channelAccountId, lastTextNumber });
    const pickLine = async (): Promise<number> => {
      const state = await this.dependencies.replyStateService.lockReplyState({
        scope,
        key: { organizationId, automationId },
      });
      return pickReplyLineNumber({
        lineCount: automation?.public_reply_texts.length ?? 0,
        lastLineNumber: state?.last_text_number ?? null,
        isFirstLineOnly: !isLineRotationOffered,
        random: this.random,
      });
    };
    const skipReason = replySkipReasonOf({ automation, run, contact });
    if (skipReason !== null) {
      if (isReply && automation !== null) {
        // Counted out as the reply ends: her erasure keeps the line, any other end uses one.
        await withAppDatabaseContext({
          scope,
          callback: async () => (contact === null ? countOut() : countOut(await pickLine())),
        });
      }
      return { kind: 'skip', reason: skipReason };
    }
    const commentId = run!.trigger_instagram_comment_id!;
    const isContactErased = async () =>
      (await new ContactRepository().findLiveById({
        organizationId,
        contactId: message.contact_id,
      })) === null;
    if (message.message_type === 'hide_comment') {
      return hideCommentComposition({
        commentId,
        claimStep: env.SEND_FENCE_ENABLED
          ? async () => ((await isContactErased()) ? 'contact_deleted' : null)
          : undefined,
      });
    }
    let text: string | null = null;
    return {
      kind: 'send',
      uploadPublicId: null,
      claimStep: async () => {
        if (await isContactErased()) {
          if (isReply) await countOut();
          return 'contact_deleted';
        }
        let lineNumber = 1;
        if (isReply) {
          lineNumber = await pickLine();
          await countOut(lineNumber);
        }
        const line = automation!.public_reply_texts[lineNumber - 1];
        if (line === undefined) return 'cancelled_by_owner';
        const username = contact?.username ?? null;
        text =
          automation!.is_public_reply_mention_enabled && username !== null
            ? `@${username} ${line}`
            : line;
        return null;
      },
      call: replyCallOf({ commentId, textOf: () => text ?? '' }),
    };
  }

  /**
   * At once after a call (the next pick finds the next due time); a paced send that reached Meta
   * moves the lane's `last_sent_at` — the 20 s gap's clock (plan §29.3 rule 4: OFF replies and
   * hides never move it). A refusal looks again a second later.
   *
   * @remarks
   * Pure. Failure modes: none. Side effects: none.
   */
  nextTurnAt({
    pick,
    result,
    now,
  }: {
    lane: InstagramSendLaneRow;
    pick: Extract<InstagramSendPick, { key: InstagramSendMessageKey }>;
    result: InstagramSendResult;
    pace: MetaUsagePace;
    limits: InstagramSendLimits;
    now: Date;
  }): InstagramSendNextTurn {
    if (result.kind === 'refused') {
      return { nextRunAt: new Date(now.getTime() + SLOW_LANE_SETTINGS.pickAgainMilliseconds) };
    }
    const isPacedSend = pick.isPaced === true && result.status !== 'waiting';
    return { nextRunAt: now, ...(isPacedSend ? { lastSentAt: now } : {}) };
  }
}
