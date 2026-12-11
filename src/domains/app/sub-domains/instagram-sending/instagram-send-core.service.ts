import { INSTAGRAM_CONVERSATION_HOLD_RETRY_MILLISECONDS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import { setTimeout as sleepFor } from 'node:timers/promises';
import type { MessageQuotaPeriodKey } from './message-month-count.repository.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { WorkerDatabaseSlotUnavailableError } from '@/infrastructure/queue/worker-runtime/worker-database-slot-limiter.js';
import {
  type LeasedClaim,
  runLeasedClaim,
} from '@/infrastructure/queue/worker-runtime/leased-claim.util.js';
import { hasShutdownStarted } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { startWorkUnlessDraining } from '@/infrastructure/queue/worker-runtime/worker-drain.util.js';
import { computeBackoffDelayMilliseconds } from '@/infrastructure/resilience/retry-with-backoff.util.js';
import { env } from '@/shared/config/env.config.js';
import { NotFoundError, ServiceUnavailableError } from '@/shared/errors/auth.error.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  getPostgresErrorCode,
  isPostgresLockTimeout,
  isTransientConnectionError,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  MILLISECONDS_PER_HOUR,
  MILLISECONDS_PER_MINUTE,
  MILLISECONDS_PER_SECOND,
} from '@/shared/constants/ttl.constants.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import type { MetaUsagePace } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
import type { ChannelConnectionKey } from '@/domains/app/sub-domains/channel-connection/channel-connection.repository.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { contactChatWindowEndsAt } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import { INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS } from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import type { InstagramAttachmentService } from './instagram-attachment/instagram-attachment.service.js';
import type { InstagramOutgoingMessageService } from './instagram-outgoing-message/instagram-outgoing-message.service.js';
import {
  InstagramOutgoingMessageRepository,
  type InstagramOutgoingMessageRow,
} from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import {
  type InstagramSendAttemptKey,
  InstagramSendAttemptRepository,
} from './instagram-outgoing-message/instagram-send-attempt.repository.js';
import type {
  InstagramOutgoingMessageChannel,
  InstagramOutgoingMessageReason,
  InstagramSendAttemptCountGroup,
} from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import type { InstagramSendResultInput } from './instagram-outgoing-message/instagram-outgoing-message.types.js';
import type { InstagramSendAccessService } from './instagram-send-access.service.js';
import {
  classifyInstagramSendError,
  decideInstagramSendOutcome,
  type InstagramSendErrorReading,
  type InstagramSendOutcome,
  type InstagramSendStopAction,
  INSTAGRAM_SEND_STOP_GROUPS,
  ladderStep,
  stopDurationOf,
} from './instagram-send-error.util.js';
import {
  callInstagramCanaryDryRun,
  isInstagramCanaryOrganization,
} from './instagram-canary.util.js';
import type {
  InstagramGateOneSlot,
  InstagramSendGateService,
} from './instagram-send-gate.service.js';
import {
  InstagramSendLaneRepository,
  type InstagramSendLaneRow,
} from './instagram-send-lane.repository.js';
import type { InstagramSendLaneService } from './instagram-send-lane.service.js';
import { planStopHoldsLane } from './instagram-send-lane.util.js';
import {
  FAIR_SENDING_SETTINGS,
  FAST_LANE_SETTINGS,
  INSTAGRAM_SEND_CORE_SETTINGS,
  INSTAGRAM_TESTABLE_STOP_REASONS,
  INSTAGRAM_SEND_LANES,
  INSTAGRAM_SEND_STOP_ENDED_BY,
  INSTAGRAM_SLOW_QUEUE_LANES,
  type InstagramSendLane,
  type InstagramSendResultGroup,
  type InstagramSendStopReason,
  type InstagramSendWaitReason,
  type InstagramSlowQueueLane,
} from './instagram-sending.constants.js';
import type {
  InstagramFastMessageWork,
  InstagramLaneTurnWork,
  InstagramSendAccess,
  InstagramSendComposition,
  InstagramSendFastMessageTicket,
  InstagramSendLanePaceUpdate,
  InstagramSendLaneRules,
  InstagramSendLaneTarget,
  InstagramSendLaneTurnTicket,
  InstagramSendLimits,
  InstagramSendMessageKey,
  InstagramSendPick,
  InstagramSendResult,
  InstagramSendTicketContext,
} from './instagram-sending.types.js';
import {
  addMissingInstagramSendLaneTurns,
  enqueueInstagramSendLaneTurn,
} from './queues/instagram-send-slow.queue.js';
import {
  addMissingInstagramSendFastMessages,
  enqueueInstagramSendFastMessage,
} from './queues/instagram-send-fast.queue.js';
import {
  type AllAccountsGate,
  type AllAccountsTestOutcome,
  allAccountsReleaseAt,
  type SendingStateService,
} from './sending-state.service.js';
import type { InstagramAccountExtensionService } from '@/domains/app/sub-domains/instagram-account/instagram-account-extension.service.js';

const SETTINGS = INSTAGRAM_SEND_CORE_SETTINGS;

/** The error stops an account test may end (plan §33.4 rule 5: never the owner's or the team's). */
const TESTABLE_STOP_REASONS: readonly InstagramSendStopReason[] = INSTAGRAM_TESTABLE_STOP_REASONS;

/** Result groups that say nothing clear about the account ("unclear", plan §33.4). */
const UNCLEAR_GROUPS: readonly InstagramSendResultGroup[] = [
  'no_answer',
  'try_later',
  'never_connected',
];

/** The all-accounts stop is over and its one test not yet taken (plan §33.6 rule 2, R62). */
const ALL_TEST_DUE = 'all_test_due';

/**
 * The all-accounts test's outcome from its send (plan §33.4's table, §33.6 rule 2): sent → good; a
 * stop's group → bad; no clear answer → unclear; a refusal or that person or text → none.
 */
function allTestOutcomeOf(result: InstagramSendResult): AllAccountsTestOutcome {
  if (result.kind === 'refused') return 'none';
  if (result.status === 'sent' || result.group === 'sent') return 'good';
  if (UNCLEAR_GROUPS.includes(result.group)) return 'unclear';
  return ALL_TEST_BAD_GROUPS.includes(result.group) ? 'bad' : 'none';
}

/** Result groups that start a stop again — the all-accounts test was bad (plan §33.4). */
const ALL_TEST_BAD_GROUPS: readonly InstagramSendResultGroup[] = [
  'too_fast',
  'app_limit',
  'blocked',
  'account_flagged',
];

/** A test ticket whose account test is held by another lane comes back this much later (§33.4). */
const TEST_BUSY_RETRY_MILLISECONDS = 30 * MILLISECONDS_PER_SECOND;

/** The SQLSTATE of a deadlock (SN4: the save is tried again). */
const POSTGRES_DEADLOCK_DETECTED = '40P01';

/**
 * The account breaks the send core reaches (MC11, CA4): the connection's and one account's.
 *
 * @remarks
 * Notes: wired to the connection's and the channel account's services in the app container.
 */
export interface InstagramSendBreakPort {
  /** `ChannelConnectionService.markConnectionBroken` — every account of the connection (AC-17.12). */
  markConnectionBroken(input: {
    scope: OrganizationPrincipalDatabaseScope;
    channelConnection: ChannelConnectionKey;
    lastCheckError: string;
    requestId: string;
  }): Promise<boolean>;
  /** `ChannelAccountService.markAccountBroken` — one account (`account_not_shared`). */
  markAccountBroken(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    requestId?: string | undefined;
    stopReason?: 'login_expired' | 'account_not_shared' | 'wrong_permission' | undefined;
  }): Promise<boolean>;
}

/**
 * The ticket producers the core adds the next tickets with (after each commit).
 *
 * @remarks
 * Notes: the real producers by default; tests record the tickets instead.
 */
export interface InstagramSendTicketProducers {
  enqueueLaneTurn: typeof enqueueInstagramSendLaneTurn;
  enqueueFastMessage: typeof enqueueInstagramSendFastMessage;
  /**
   * Re-adds lane turns whose ticket finished (a parked turn, fix-dm-engine-hardening SN10) — the
   * repair's `addMissingInstagramSendLaneTurns`; absent = the real one.
   */
  addLaneTurns?: typeof addMissingInstagramSendLaneTurns | undefined;
  /**
   * Re-adds fast tickets that finished parked (SN6) — `addMissingInstagramSendFastMessages`; absent
   * = the real one.
   */
  addFastMessages?: typeof addMissingInstagramSendFastMessages | undefined;
}

/**
 * Everything the send core is built from (the app container).
 *
 * @remarks
 * Notes: built by `createInstagramSendWork` in the app container.
 */
export interface InstagramSendCoreDependencies {
  laneService: Pick<
    InstagramSendLaneService,
    | 'claimLaneTurn'
    | 'releaseLaneTurn'
    | 'startLaneStop'
    | 'startOrganizationLaneStop'
    | 'endLaneStops'
    | 'listLanes'
  >;
  messageService: Pick<
    InstagramOutgoingMessageService,
    'saveSendResult' | 'settleWaitingMessages' | 'recordProviderMessageId' | 'settleProvenResend'
  >;
  gateService: Pick<
    InstagramSendGateService,
    'passGateOne' | 'recordGateOne' | 'claimGateOne' | 'giveBackGateOne' | 'claimSend'
  >;
  accessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  attachmentService: Pick<
    InstagramAttachmentService,
    'findOrUploadAttachment' | 'forgetAttachment'
  >;
  sendingStateService: Pick<
    SendingStateService,
    'recordAppLimit' | 'readAllAccountsGate' | 'claimAllAccountsTest' | 'finishAllAccountsTest'
  >;
  /** The plan's `message_month_limit` (billing, through `MessageMonthCountService.readMonthLimit`). */
  readMonthLimit(scope: OrganizationPrincipalDatabaseScope): Promise<number | null>;
  /**
   * The quota period a counted DM goes into (fix-dm-engine-hardening R4, through
   * `MessageMonthCountService.readMonthPeriod`); `undefined` = the calendar month. Read before the
   * claim's unit, never inside it.
   */
  readMonthPeriod?:
    | ((scope: OrganizationPrincipalDatabaseScope) => Promise<MessageQuotaPeriodKey | undefined>)
    | undefined;
  breakPort: InstagramSendBreakPort;
  /**
   * Stores a send's own `access_off` answer as the account's `message_access = off`
   * (feat-meta-connect-flow IG1, 3.10) — the Instagram account's extension service; absent in a test
   * that leaves it out.
   */
  messageAccessPort?: Pick<InstagramAccountExtensionService, 'recordMessageAccess'> | undefined;
  /**
   * Stores a send refused because another app or Meta's Business Agent owns her conversation as the
   * account's `routing_owned_elsewhere_at` (feat-never-silent RG3) — the Instagram account's extension
   * service; absent in a test that leaves it out.
   */
  routingPort?: Pick<InstagramAccountExtensionService, 'recordRoutingOwnedElsewhere'> | undefined;
  /** Each lane's own rules (R43 slow / reply, R44 fast, R45 broadcast); a lane without rules sends nothing. */
  laneRules: Partial<Record<InstagramSendLane, InstagramSendLaneRules>>;
  producers?: InstagramSendTicketProducers | undefined;
  /** Waits between result-save tries (tests pass a fake). */
  sleep?: ((milliseconds: number) => Promise<void>) | undefined;
  /** The clock a claim's lease is measured by (fix-dm-engine-hardening SNM1; tests pass a fake). */
  clock?: (() => number) | undefined;
  /**
   * Stops an automation for a refused text (`bad_text`, plan §33.1; ROUTE row R54) and tells its
   * owners — `AutomationService.stopForRefusedText`; absent = no automation stop.
   */
  automationStopPort?:
    | {
        stopForRefusedText(input: {
          scope: OrganizationPrincipalDatabaseScope;
          organizationId: number;
          automationId: number;
        }): Promise<boolean>;
      }
    | undefined;
  /**
   * The read-only call that tests an `instagram_down` stop before any real person is (plan §33.5
   * rule 2, ROUTE row R48): `answered` lets the test DM go, `unclear` keeps the stop its time again.
   * Absent = no read-only call (the test DM goes).
   */
  probeAccount?:
    | ((input: {
        scope: OrganizationPrincipalDatabaseScope;
        access: InstagramSendAccess;
      }) => Promise<'answered' | 'unclear'>)
    | undefined;
}

/** The count group of a message (SN3): `none` for follow checks and hides. */
function countGroupOf(message: InstagramOutgoingMessageRow): InstagramSendAttemptCountGroup {
  if (message.channel === null || message.channel === 'comment_hide') return 'none';
  switch (message.lane) {
    case 'slow':
      return 'open';
    case 'reply':
      return 'reply';
    case 'broadcast':
      return 'broadcast';
    default:
      return 'fast';
  }
}

/** Whether a slow-queue lane (one ticket per turn). */
function isSlowQueueLane(lane: string): lane is InstagramSlowQueueLane {
  return (INSTAGRAM_SLOW_QUEUE_LANES as readonly string[]).includes(lane);
}

/** One box (plan §28): 3600 ÷ hour limit seconds, doubled at Meta's 80 % or at half speed. */
function defaultNextTurnAt({
  lane,
  pace,
  limits,
  now,
}: {
  lane: InstagramSendLaneRow;
  pace: MetaUsagePace;
  limits: InstagramSendLimits;
  now: Date;
}): Date {
  const box = MILLISECONDS_PER_HOUR / Math.max(limits.hourLimit, 1);
  const isHalfSpeed =
    pace === 'slow' ||
    (lane.half_speed_until !== null && lane.half_speed_until.getTime() > now.getTime());
  return new Date(now.getTime() + (isHalfSpeed ? 2 * box : box));
}

/** A message's key from its row. */
function keyOf(message: InstagramOutgoingMessageRow): InstagramSendMessageKey {
  return {
    organizationId: message.organization_id,
    publicId: message.public_id,
    automationRunStartedAt: message.automation_run_started_at,
  };
}

/** A reading with no Meta answer of its own (a skip, a file, a send). */
function readingOf(group: InstagramSendResultGroup): InstagramSendErrorReading {
  return {
    group,
    httpStatus: null,
    errorCode: null,
    errorSubcode: null,
    retryAfterMilliseconds: null,
  };
}

/** A message ended before any call: the claim's counts go back (it never reached her). */
const SKIPPED_BEFORE_CALL: InstagramSendOutcome = {
  status: 'skipped',
  reason: null,
  isTryUsed: false,
  notBeforeDelayMilliseconds: 0,
  isGivenBack: true,
  stop: null,
};

/** A fenced claim whose lease ran out before the call (SNM1): back to waiting, counts given back. */
const LEASE_LOST_BEFORE_CALL: InstagramSendOutcome = {
  ...SKIPPED_BEFORE_CALL,
  status: 'waiting',
  reason: null,
};

/** What a claimed turn does before its release: when next, and why it waits. */
interface TurnEnd {
  nextRunAt: Date | null;
  isHeld: boolean;
  waitReason: InstagramSendWaitReason | null;
  /** The lane's pace columns after a send (the lane's `nextTurnAt`). */
  paceUpdate?: InstagramSendLanePaceUpdate | undefined;
}

/**
 * The send core (feat-instagram-dm-sending routes-final § 6 SN3–SN5, SN8, SN23; SNC3, SNC4, SNC7;
 * ROUTE row R42): the work behind the lane-turn and fast-message tickets — the turn's claim and
 * release, the account's holds and the all-accounts stop, Meta's usage read before each call, gate 1,
 * the one claim commit (gate 2, her hour, the month), the file upload, the call outside any
 * transaction, the error group, the one result save retried inside the send, the stops and their
 * tests, and the next tickets. Each lane's own rules (pick, text, limits, pace) plug in through
 * {@link InstagramSendLaneRules}.
 *
 * @remarks
 * - **Algorithm:** a lane turn — the turn claimed (or, with its stop over, a test turn under the
 *   account's one test claim), the account read (paused, suspended, a plan stop holding this lane →
 *   `stopped`), the all-accounts stop, the pace (95 % → sleep until Meta's time), the lane's pick,
 *   {@link sendMessage}, the test's end, the release, then the next tickets of every slow-queue lane
 *   of the account (job ids dedupe). A fast message — the same send under its own ticket; a hold, a
 *   wait or a refusal puts the ticket back or leaves the message `waiting` for its wake.
 * - **Failure modes:** a slot miss before the claim puts the ticket back (no try); after Meta answered
 *   Meta's id commit and the save wait for a slot and retry (the save: deadlock / lock timeout 3
 *   times; both: a lost database after 1, 2, 4, 8 s) — when it still fails the message stays
 *   `sending`, its lease ends and the repair settles it `unknown` (D17: never sent again by
 *   itself). A lane without rules sends nothing.
 * - **Side effects:** the rows of the claim and the save, the stops, the breaks, the tickets; Meta
 *   calls outside every unit of work (K10).
 * - **Notes:** the lanes' own rules are R43–R45; the repair duties (WC-13, WC-14) and the outage
 *   watch (WC-22) are R47–R48. The Meta circuit stays the backstop of every call class: an open
 *   circuit reads `never_connected` (S14, P109). The synthetic canary's organization
 *   (fix-dm-engine-hardening R8b, D36 — `isInstagramCanaryOrganization`) sends through the dry-run
 *   sender: its call answers a `mid.canary.<uuid>` id without Meta or usage, and its files are not
 *   uploaded (text only).
 */
export class InstagramSendCoreService implements InstagramLaneTurnWork, InstagramFastMessageWork {
  private readonly producers: InstagramSendTicketProducers;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly clock: () => number;

  constructor(private readonly dependencies: InstagramSendCoreDependencies) {
    this.clock = dependencies.clock ?? Date.now;
    this.producers = {
      addLaneTurns: addMissingInstagramSendLaneTurns,
      addFastMessages: addMissingInstagramSendFastMessages,
      ...(dependencies.producers ?? {
        enqueueLaneTurn: enqueueInstagramSendLaneTurn,
        enqueueFastMessage: enqueueInstagramSendFastMessage,
      }),
    };
    this.sleep = dependencies.sleep ?? ((milliseconds) => sleepFor(milliseconds).then(() => {}));
  }

  /**
   * One lane turn's ticket (plan §28.1): claim, send at most one message, release, next tickets.
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: a slot miss before the claim propagates (the ticket
   * goes back); a gone account finishes the ticket. Side effects: as the class says.
   */
  async workLaneTurn({
    ticket,
    scope,
    context,
  }: {
    ticket: InstagramSendLaneTurnTicket;
    scope: OrganizationPrincipalDatabaseScope;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const rules = this.dependencies.laneRules[ticket.lane];
    if (rules === undefined) {
      logger.info(
        { lane: ticket.lane, jobId: context.jobId },
        'app.instagram_send.lane_rules_not_built',
      );
      return;
    }
    const access = await this.readAccess({ scope, ticket, context });
    if (access === null) return;
    const target: InstagramSendLaneTarget = { scope, ...access.channelAccount };
    const turn = await context.runInDatabaseSlot(() =>
      this.claimTurn({ target, lane: ticket.lane, turnNumber: ticket.turnNumber }),
    );
    // SN10 (FAIR_SENDING_ENABLED): a lane that meets another lane's test parks — the holder's end
    // or the held-lane wake brings it back; never a 30 s poll.
    if (turn === 'test_busy' && !env.FAIR_SENDING_ENABLED) {
      await context.returnTicket(TEST_BUSY_RETRY_MILLISECONDS);
    }
    if (turn === null || turn === 'test_busy') return;
    let end: TurnEnd = { nextRunAt: new Date(), isHeld: false, waitReason: null };
    try {
      end = await this.workClaimedTurn({ target, access, rules, turn, context });
    } finally {
      await this.untilSaved({
        context,
        what: 'release',
        callback: () =>
          this.dependencies.laneService.releaseLaneTurn({
            ...target,
            lane: ticket.lane,
            workingTurn: ticket.turnNumber,
            nextRunAt: end.nextRunAt,
            isHeld: end.isHeld,
            waitReason: end.waitReason,
            paceUpdate: end.paceUpdate,
          }),
      });
      await this.scheduleLaneTickets({ target, access, context });
    }
  }

  /** The account's send access, or `null` when the account is gone (the ticket finishes). */
  private async readAccess({
    scope,
    ticket,
    context,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    ticket: { channelAccountPublicId: string };
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendAccess | null> {
    try {
      return await context.runInDatabaseSlot(() =>
        this.dependencies.accessService.readSendAccess({
          scope,
          channelAccountPublicId: ticket.channelAccountPublicId,
        }),
      );
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }

  /**
   * Claims the ticket's turn — or, when the lane holds a stop whose time is over, a test turn under
   * the account's one test claim (plan §33.4). `test_busy` when another lane tests.
   */
  private async claimTurn({
    target,
    lane,
    turnNumber,
  }: {
    target: InstagramSendLaneTarget;
    lane: InstagramSendLane;
    turnNumber: number;
  }): Promise<{ row: InstagramSendLaneRow; isTest: boolean } | 'test_busy' | null> {
    const claimed = await this.dependencies.laneService.claimLaneTurn({
      ...target,
      lane,
      turnNumber,
      leaseSeconds: SETTINGS.leaseSeconds,
    });
    if (claimed !== null) return { row: claimed, isTest: false };
    return withAppDatabaseContext({
      scope: target.scope,
      callback: async (databaseHandle) => {
        const lanes = new InstagramSendLaneRepository(databaseHandle);
        const key = {
          organizationId: target.organizationId,
          channelAccountId: target.channelAccountId,
        };
        const row = (await lanes.listByAccount(key)).find((candidate) => candidate.lane === lane);
        const isTestDue =
          row !== undefined &&
          row.state === 'stopped' &&
          row.turn_number === turnNumber &&
          TESTABLE_STOP_REASONS.includes(row.stop_reason as InstagramSendStopReason) &&
          row.stop_until !== null &&
          row.stop_until.getTime() <= Date.now();
        if (!isTestDue) return null;
        const isTestHeld = await lanes.claimAccountTest({
          ...key,
          testingLane: lane,
          leaseSeconds:
            SETTINGS.testLeaseMinutes * (MILLISECONDS_PER_MINUTE / MILLISECONDS_PER_SECOND),
        });
        if (!isTestHeld) return 'test_busy';
        const test = await lanes.claimTestTurn({
          ...key,
          lane,
          turnNumber,
          leaseSeconds: SETTINGS.leaseSeconds,
          testableReasons: TESTABLE_STOP_REASONS,
        });
        if (test === null) {
          await lanes.endAccountTest({
            ...key,
            holderLane: env.FAIR_SENDING_ENABLED ? lane : undefined,
          });
        }
        return test === null ? null : { row: test, isTest: true };
      },
    });
  }

  /**
   * A claimed turn's holds: the lane's own hold ends the turn (its test ended); an all-accounts
   * stop whose test is due is taken by the first lane that wakes (plan §33.6 rule 2, R62), else the
   * turn waits for it. Answers the turn's end, or no end and the all-accounts test it took.
   */
  private async takeTurnHold({
    target,
    access,
    lane,
    turn,
    now,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    lane: InstagramSendLane;
    turn: { row: InstagramSendLaneRow; isTest: boolean };
    now: Date;
    context: InstagramSendTicketContext;
  }): Promise<{ end: TurnEnd; allTest: null } | { end: null; allTest: { reason: string } | null }> {
    const hold = await context.runInDatabaseSlot(() => this.readHold({ target, lane, now }));
    if (hold === null) return { end: null, allTest: null };
    if (hold !== ALL_TEST_DUE) {
      if (turn.isTest) await this.endTest({ target, access, lane, context });
      return { end: hold, allTest: null };
    }
    const allTestReason = turn.isTest
      ? null
      : await context.runInDatabaseSlot(() =>
          this.dependencies.sendingStateService.claimAllAccountsTest({ lane, now }),
        );
    if (allTestReason !== null) return { end: null, allTest: { reason: allTestReason } };
    if (turn.isTest) await this.endTest({ target, access, lane, context });
    return {
      end: {
        nextRunAt: new Date(now.getTime() + SETTINGS.allTestWaitSeconds * MILLISECONDS_PER_SECOND),
        isHeld: false,
        waitReason: 'stop',
      },
      allTest: null,
    };
  }

  /** A claimed turn's work: holds, pace, pick, send, the test's end; answers how it is released. */
  private async workClaimedTurn({
    target,
    access,
    rules,
    turn,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    rules: InstagramSendLaneRules;
    turn: { row: InstagramSendLaneRow; isTest: boolean };
    context: InstagramSendTicketContext;
  }): Promise<TurnEnd> {
    const lane = turn.row.lane as InstagramSendLane;
    const now = new Date();
    const held = await this.takeTurnHold({ target, access, lane, turn, now, context });
    if (held.end !== null) return held.end;
    const { allTest } = held;
    const pace = await context.runInDatabaseSlot(() =>
      this.dependencies.accessService.readSendPace({ scope: target.scope, access, now }),
    );
    if (pace.pace === 'wait') {
      if (turn.isTest) await this.endTest({ target, access, lane, context });
      await this.finishAllTest({ allTest, outcome: 'none', context });
      return { nextRunAt: pace.waitUntil, isHeld: false, waitReason: 'box' };
    }
    if (await this.isAllDownTestUnclear({ target, access, allTest })) {
      // §33.5 rule 2 for every account: Instagram still gives no clear answer — no person tested.
      await this.finishAllTest({ allTest, outcome: 'unclear', context });
      return { nextRunAt: null, isHeld: false, waitReason: null };
    }
    if (await this.isDownTestUnclear({ target, access, turn })) {
      // §33.5 rule 2: Instagram still gives no clear answer — no person is used as the test.
      await this.extendTestedStop({ target, access, row: turn.row, context });
      return { nextRunAt: null, isHeld: false, waitReason: null };
    }
    const pick = await context.runInDatabaseSlot(
      async () =>
        (await rules.pickNextMessage?.({
          scope: target.scope,
          target,
          lane: turn.row,
          now,
          isTest: turn.isTest,
          pace: pace.pace,
        })) ?? { key: null, nextRunAt: null, waitReason: null },
    );
    if (pick.key === null) {
      await this.finishAllTest({ allTest, outcome: 'none', context });
      // SN10, D19 — whatever `FAIR_SENDING_ENABLED` (fix-idle-lane-test-loop): an idle lane's test never
      // pushes the stop back; it ends the test, and the next lane with a message takes it — woken at
      // once by the held-lane wake (flag on), or by its 30 s busy retry or the repair's late-lane pass
      // (flag off). Pushing it back let an empty broadcast lane hold a fast or slow lane's stop forever.
      if (turn.isTest) await this.endTest({ target, access, lane, context });
      return { nextRunAt: pick.nextRunAt, isHeld: false, waitReason: pick.waitReason };
    }
    const limits = await rules.readLimits({ scope: target.scope, access, now });
    const result = await this.sendMessage({
      target,
      access,
      rules,
      limits,
      key: pick.key,
      context,
    });
    if (turn.isTest) await this.finishTest({ target, access, row: turn.row, result, context });
    await this.finishAllTest({ allTest, outcome: allTestOutcomeOf(result), context });
    return this.turnEndAfter({ rules, row: turn.row, pick, result, pace: pace.pace, limits });
  }

  /**
   * Whether the all-accounts test of an `instagram_down` stop met an unclear read-only call (plan
   * §33.5 rule 2 with §33.6 rule 2, R62); no test, another reason or no probe → `false`.
   */
  private async isAllDownTestUnclear({
    target,
    access,
    allTest,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    allTest: { reason: string } | null;
  }): Promise<boolean> {
    const probe = this.dependencies.probeAccount;
    if (allTest?.reason !== 'instagram_down' || probe === undefined) return false;
    return (await probe({ scope: target.scope, access })) === 'unclear';
  }

  /** Ends this turn's all-accounts test, when it holds one (plan §33.6 rules 2–3, R62). */
  private async finishAllTest({
    allTest,
    outcome,
    context,
  }: {
    allTest: { reason: string } | null;
    outcome: AllAccountsTestOutcome;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    if (allTest === null) return;
    await this.untilSaved({
      context,
      what: 'all-accounts test end',
      callback: () => this.dependencies.sendingStateService.finishAllAccountsTest({ outcome }),
    });
  }

  /**
   * Whether a test turn of an `instagram_down` stop met an unclear read-only call (plan §33.5 rule
   * 2): the probe runs outside any transaction and slot; no probe wired → `false`.
   */
  private async isDownTestUnclear({
    target,
    access,
    turn,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    turn: { row: InstagramSendLaneRow; isTest: boolean };
  }): Promise<boolean> {
    const probe = this.dependencies.probeAccount;
    if (!turn.isTest || turn.row.stop_reason !== 'instagram_down' || probe === undefined) {
      return false;
    }
    return (await probe({ scope: target.scope, access })) === 'unclear';
  }

  /** When the lane goes again after a send (the lane's rule, else one box). */
  private turnEndAfter({
    rules,
    row,
    pick,
    result,
    pace,
    limits,
  }: {
    rules: InstagramSendLaneRules;
    row: InstagramSendLaneRow;
    pick: Extract<InstagramSendPick, { key: InstagramSendMessageKey }>;
    result: InstagramSendResult;
    pace: MetaUsagePace;
    limits: InstagramSendLimits;
  }): TurnEnd {
    const now = new Date();
    if (result.kind === 'refused' && result.reason === 'month_limit') {
      return {
        nextRunAt: null,
        isHeld: planStopHoldsLane({
          planStopReason: 'plan_limit',
          lane: row.lane as InstagramSendLane,
        }),
        waitReason: null,
      };
    }
    if (result.kind === 'refused' && result.reason === 'draining') {
      // K6: this worker is shutting down — the next turn goes at once, on another server.
      return { nextRunAt: now, isHeld: false, waitReason: 'box' };
    }
    if (
      result.kind === 'refused' &&
      (result.reason === 'hour_limit' || result.reason === 'gate_one')
    ) {
      return {
        nextRunAt: new Date(now.getTime() + MILLISECONDS_PER_MINUTE),
        isHeld: false,
        waitReason: 'hour_limit',
      };
    }
    const next = rules.nextTurnAt?.({ lane: row, pick, result, pace, limits, now });
    if (next === undefined) {
      return {
        nextRunAt: defaultNextTurnAt({ lane: row, pace, limits, now }),
        isHeld: false,
        waitReason: 'box',
      };
    }
    const { nextRunAt, ...paceUpdate } = next;
    return { nextRunAt, isHeld: false, waitReason: 'box', paceUpdate };
  }

  /**
   * What holds the lane now (SN9, SN12): the account's pause, suspend or a plan stop holding this
   * lane (`stopped` until its wake) — with `FAIR_SENDING_ENABLED` also an organization that is
   * deleted, suspended or being erased (fix-dm-engine-hardening SN13, K12) — or the all-accounts
   * stop (asleep until its end). `null` = free.
   */
  private async readHold({
    target,
    lane,
    now,
  }: {
    target: InstagramSendLaneTarget;
    lane: InstagramSendLane;
    now: Date;
  }): Promise<TurnEnd | typeof ALL_TEST_DUE | null> {
    const { account, isOrganizationWorkable } = await withAppDatabaseContext({
      scope: target.scope,
      callback: async () => ({
        account: await new ChannelAccountRepository().findById({
          organizationId: target.organizationId,
          channelAccountId: target.channelAccountId,
        }),
        // SN13, K12: a deleted, suspended or erased organization's lanes stop, never worked.
        isOrganizationWorkable:
          !env.FAIR_SENDING_ENABLED ||
          (await new InstagramSendLaneRepository().isOrganizationWorkable({
            organizationId: target.organizationId,
            channelAccountId: target.channelAccountId,
          })),
      }),
    });
    if (
      account === null ||
      !isOrganizationWorkable ||
      account.paused_at !== null ||
      account.suspended_at !== null ||
      planStopHoldsLane({ planStopReason: account.plan_stop_reason, lane })
    ) {
      return { nextRunAt: null, isHeld: true, waitReason: 'stop' };
    }
    const gate = await this.dependencies.sendingStateService.readAllAccountsGate(now);
    return this.holdOfAllAccountsGate({ target, lane, gate, now });
  }

  /**
   * What the all-accounts gate holds (plan §33.5 rule 3, §33.6 rules 2–3; R62): a stop or another
   * lane's test until its end; its test due → {@link ALL_TEST_DUE}; the release → this lane's place
   * in the 5-minute spread, then half speed for an hour from the release; free → `null`.
   */
  private async holdOfAllAccountsGate({
    target,
    lane,
    gate,
    now,
  }: {
    target: InstagramSendLaneTarget;
    lane: InstagramSendLane;
    gate: AllAccountsGate;
    now: Date;
  }): Promise<TurnEnd | typeof ALL_TEST_DUE | null> {
    switch (gate.kind) {
      case 'free':
        return null;
      case 'stopped':
      case 'testing':
        return { nextRunAt: gate.until, isHeld: false, waitReason: 'stop' };
      case 'test_due':
        return ALL_TEST_DUE;
      case 'releasing': {
        const releaseAt = allAccountsReleaseAt({
          releaseStartedAt: gate.releaseStartedAt,
          channelAccountId: target.channelAccountId,
          laneIndex: INSTAGRAM_SEND_LANES.indexOf(lane),
        });
        if (releaseAt.getTime() > now.getTime()) {
          return { nextRunAt: releaseAt, isHeld: false, waitReason: 'stop' };
        }
        await withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramSendLaneRepository().raiseHalfSpeed({
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
              lanes: [lane],
              until: new Date(
                gate.releaseStartedAt.getTime() + SETTINGS.halfSpeedHours * MILLISECONDS_PER_HOUR,
              ),
            }),
        });
        return null;
      }
    }
  }

  /**
   * One fast message's ticket (plan §30): the same send as a lane turn's, under its own ticket.
   *
   * @remarks
   * Algorithm: rules, access, the message still `waiting` in the fast lane, the holds (the fast
   * lane's own stop and its test), `not_before` and the pace (the ticket back), the lane's
   * `checkFastMessage` (ended, moved or later — R44), then {@link sendMessage}; a used try adds the
   * next try's ticket, a sure "not sent" puts this one back; her busy contact (1 s) or full places
   * (500 ms) put it back too.
   * Failure modes: as {@link workLaneTurn}. Side effects: as the class says.
   */
  async sendFastMessage({
    ticket,
    scope,
    context,
  }: {
    ticket: InstagramSendFastMessageTicket;
    scope: OrganizationPrincipalDatabaseScope;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const rules = this.dependencies.laneRules.fast;
    if (rules === undefined) {
      logger.info(
        { lane: 'fast', jobId: context.jobId },
        'app.instagram_send.lane_rules_not_built',
      );
      return;
    }
    const access = await this.readAccess({ scope, ticket, context });
    if (access === null) return;
    const target: InstagramSendLaneTarget = { scope, ...access.channelAccount };
    const key: InstagramSendMessageKey = {
      organizationId: target.organizationId,
      publicId: ticket.instagramMessagePublicId,
      automationRunStartedAt: new Date(ticket.automationRunStartedAt),
    };
    const now = new Date();
    const ready = await context.runInDatabaseSlot(() =>
      this.readFastReadiness({ target, key, now }),
    );
    if (ready.kind === 'later') await context.returnTicket(ready.delayMilliseconds);
    if (ready.kind !== 'go') return;
    const allTest = ready.allTest ?? null;
    await this.holdFastTicketForPace({
      target,
      access,
      isTest: ready.isTest,
      allTest,
      now,
      context,
    });
    if (await this.isAllDownTestUnclear({ target, access, allTest })) {
      // §33.5 rule 2 for every account: no clear answer — the message waits, no person tested.
      await this.finishAllTest({ allTest, outcome: 'unclear', context });
      await context.returnTicket(SETTINGS.allTestWaitSeconds * MILLISECONDS_PER_SECOND);
      return;
    }
    const testRow = ready.isTest ? ready.row : null;
    if (await this.isFastDownTestUnclear({ target, access, testRow, context })) return;
    const isSendable = await this.checkFastMessageSendable({
      rules,
      target,
      access,
      key,
      now,
      isTest: ready.isTest,
      allTest,
      context,
    });
    if (!isSendable) return;
    const limits = await rules.readLimits({ scope, access, now });
    const result = await this.sendMessage({ target, access, rules, limits, key, context });
    if (ready.isTest && ready.row !== null) {
      await this.finishTest({ target, access, row: ready.row, result, context });
    }
    await this.finishAllTest({ allTest, outcome: allTestOutcomeOf(result), context });
    await this.afterFastResult({ ticket, result, context });
    if (env.FAIR_SENDING_ENABLED && result.kind === 'done') {
      // SN6, WC-20: this message's fast place came free — the oldest parked ones go now.
      await this.wakeParkedFastMessages({ target, context });
    }
  }

  /**
   * The fast ticket's pace hold (plan §30): when the connection's usage says wait, the test and the
   * all-accounts test end and the ticket goes back until the pace allows a send.
   */
  private async holdFastTicketForPace({
    target,
    access,
    isTest,
    allTest,
    now,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    isTest: boolean;
    allTest: { reason: string } | null;
    now: Date;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const pace = await context.runInDatabaseSlot(() =>
      this.dependencies.accessService.readSendPace({ scope: target.scope, access, now }),
    );
    if (pace.pace !== 'wait' || pace.waitUntil === null) return;
    if (isTest) await this.endTest({ target, access, lane: 'fast', context });
    await this.finishAllTest({ allTest, outcome: 'none', context });
    await context.returnTicket(Math.max(pace.waitUntil.getTime() - now.getTime(), 0));
  }

  /**
   * §33.5 rule 2 on the fast lane too (R62): with a test row and Instagram still giving no clear
   * answer, the account's own profile is checked first, no person used, and the stop extended (its
   * end wakes the message again). Answers whether the ticket stops here.
   */
  private async isFastDownTestUnclear({
    target,
    access,
    testRow,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    testRow: InstagramSendLaneRow | null;
    context: InstagramSendTicketContext;
  }): Promise<boolean> {
    if (testRow === null) return false;
    const isUnclear = await this.isDownTestUnclear({
      target,
      access,
      turn: { row: testRow, isTest: true },
    });
    if (!isUnclear) return false;
    await this.extendTestedStop({ target, access, row: testRow, context });
    return true;
  }

  /**
   * The fast lane's own check of the message (`checkFastMessage`, R44): when it is not to be sent
   * now the test and the all-accounts test end and a `later` puts the ticket back. Answers whether
   * the message is sent.
   */
  private async checkFastMessageSendable({
    rules,
    target,
    access,
    key,
    now,
    isTest,
    allTest,
    context,
  }: {
    rules: InstagramSendLaneRules;
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    key: InstagramSendMessageKey;
    now: Date;
    isTest: boolean;
    allTest: { reason: string } | null;
    context: InstagramSendTicketContext;
  }): Promise<boolean> {
    if (rules.checkFastMessage === undefined) return true;
    // Called on `rules` so a class-method check keeps its `this`.
    const check = await context.runInDatabaseSlot(
      async () =>
        (await rules.checkFastMessage?.({ scope: target.scope, target, key, now })) ?? {
          kind: 'send' as const,
        },
    );
    if (check.kind === 'send') return true;
    if (isTest) await this.endTest({ target, access, lane: 'fast', context });
    await this.finishAllTest({ allTest, outcome: 'none', context });
    if (check.kind === 'later') await context.returnTicket(check.delayMilliseconds);
    return false;
  }

  /** A fast message's next ticket after its send. */
  private async afterFastResult({
    ticket,
    result,
    context,
  }: {
    ticket: InstagramSendFastMessageTicket;
    result: InstagramSendResult;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    if (result.kind === 'refused') {
      if (result.reason === 'draining') {
        // K6: this worker is shutting down — the ticket goes back at once, for another server.
        await context.returnTicket(0);
      } else if (env.FAIR_SENDING_ENABLED && result.reason === 'fast_busy') {
        // SN6, WC-20 (admission before enqueue): no place free — the ticket finishes and the
        // message stays `waiting`, parked; a fast place coming free wakes it (never a 500 ms loop).
        logger.info({ jobId: context.jobId }, 'app.instagram_send.fast_parked');
      } else if (
        env.FAIR_SENDING_ENABLED &&
        (result.reason === 'person_busy' || result.reason === 'month_busy')
      ) {
        // Her other message or the near-limit month lock: a short full-jitter wait, never in step.
        await context.returnTicket(
          computeBackoffDelayMilliseconds({
            attempt: 1,
            baseDelayMs: FAIR_SENDING_SETTINGS.busyRetryMaximumMilliseconds,
            jitter: 'full',
          }),
        );
      } else if (result.reason === 'person_busy') {
        await context.returnTicket(FAST_LANE_SETTINGS.personBusyRetryMilliseconds);
      } else if (result.reason === 'fast_busy' || result.reason === 'month_busy') {
        await context.returnTicket(FAST_LANE_SETTINGS.accountBusyRetryMilliseconds);
      } else if (result.reason === 'conversation_taken') {
        // The inbox's hand-off hold (WC-14): back later; released, it goes on its next ticket.
        await context.returnTicket(INSTAGRAM_CONVERSATION_HOLD_RETRY_MILLISECONDS);
      } else if (
        result.reason === 'hour_limit' ||
        result.reason === 'gate_one' ||
        result.reason === 'person_limit'
      ) {
        await context.returnTicket(MILLISECONDS_PER_MINUTE);
      }
      return;
    }
    const { retryAt } = result;
    if (result.status !== 'waiting' || retryAt === null) return;
    if (result.tries > ticket.tries) {
      await this.enqueueQuietly(() =>
        this.producers.enqueueFastMessage({
          organizationPublicId: ticket.organizationPublicId,
          channelAccountPublicId: ticket.channelAccountPublicId,
          instagramMessagePublicId: ticket.instagramMessagePublicId,
          automationRunStartedAt: ticket.automationRunStartedAt,
          tries: result.tries,
          reopenCount: ticket.reopenCount,
          delayMilliseconds: Math.max(retryAt.getTime() - Date.now(), 0),
        }),
      );
      return;
    }
    if (result.group === 'never_connected') {
      await context.returnTicket(Math.max(retryAt.getTime() - Date.now(), 0));
    }
  }

  /** Whether a fast message may go now: `go` (maybe as the account's test), `later`, or `drop`. */
  private async readFastReadiness({
    target,
    key,
    now,
  }: {
    target: InstagramSendLaneTarget;
    key: InstagramSendMessageKey;
    now: Date;
  }): Promise<
    | {
        kind: 'go';
        isTest: boolean;
        row: InstagramSendLaneRow | null;
        /** This message is the all-accounts test (R62). */
        allTest?: { reason: string };
      }
    | { kind: 'later'; delayMilliseconds: number }
    | { kind: 'drop' }
  > {
    const message = await withAppDatabaseContext({
      scope: target.scope,
      callback: () => new InstagramOutgoingMessageRepository().findByKey(key),
    });
    if (message === null || message.status !== 'waiting' || message.lane !== 'fast') {
      return { kind: 'drop' };
    }
    if (message.not_before !== null && message.not_before.getTime() > now.getTime()) {
      return { kind: 'later', delayMilliseconds: message.not_before.getTime() - now.getTime() };
    }
    const hold = await this.readHold({ target, lane: 'fast', now });
    if (hold === ALL_TEST_DUE) {
      // Plan §33.6 rule 2 (R62): this fast message may be the one all-accounts test.
      const reason = await this.dependencies.sendingStateService.claimAllAccountsTest({
        lane: 'fast',
        now,
      });
      if (reason === null) {
        return {
          kind: 'later',
          delayMilliseconds: SETTINGS.allTestWaitSeconds * MILLISECONDS_PER_SECOND,
        };
      }
      const ready = await this.claimFastTest({ target, now });
      if (ready.kind !== 'go') {
        await this.dependencies.sendingStateService.finishAllAccountsTest({ outcome: 'none' });
        return ready;
      }
      return { ...ready, allTest: { reason } };
    }
    if (hold !== null) {
      return hold.nextRunAt === null
        ? { kind: 'drop' }
        : {
            kind: 'later',
            delayMilliseconds: Math.max(hold.nextRunAt.getTime() - now.getTime(), 0),
          };
    }
    return this.claimFastTest({ target, now });
  }

  /** The fast lane's stop: free → go; over → go as the account's test; else drop (its end wakes it). */
  private async claimFastTest({
    target,
    now,
  }: {
    target: InstagramSendLaneTarget;
    now: Date;
  }): Promise<
    | { kind: 'go'; isTest: boolean; row: InstagramSendLaneRow | null }
    | { kind: 'later'; delayMilliseconds: number }
    | { kind: 'drop' }
  > {
    return withAppDatabaseContext({
      scope: target.scope,
      callback: async (databaseHandle) => {
        const lanes = new InstagramSendLaneRepository(databaseHandle);
        const key = {
          organizationId: target.organizationId,
          channelAccountId: target.channelAccountId,
        };
        const row = (await lanes.listByAccount(key)).find((candidate) => candidate.lane === 'fast');
        if (row === undefined) return { kind: 'drop' as const };
        if (row.stop_reason === null) return { kind: 'go' as const, isTest: false, row: null };
        const isTestDue =
          TESTABLE_STOP_REASONS.includes(row.stop_reason as InstagramSendStopReason) &&
          row.stop_until !== null &&
          row.stop_until.getTime() <= now.getTime();
        if (!isTestDue) return { kind: 'drop' as const };
        const isTestHeld = await lanes.claimAccountTest({
          ...key,
          testingLane: 'fast',
          leaseSeconds:
            SETTINGS.testLeaseMinutes * (MILLISECONDS_PER_MINUTE / MILLISECONDS_PER_SECOND),
        });
        if (isTestHeld) return { kind: 'go' as const, isTest: true, row };
        // SN10: another lane holds the account's test — parked; its end wakes the fast messages.
        return env.FAIR_SENDING_ENABLED
          ? { kind: 'drop' as const }
          : { kind: 'later' as const, delayMilliseconds: TEST_BUSY_RETRY_MILLISECONDS };
      },
    });
  }

  /**
   * One message's send (SN3, SN4, SN5): gate 1, the claim's one commit, the lane's composition, the
   * file, the call outside any unit, the group, the one result save (retried inside), the stops.
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: a slot miss before the claim propagates (nothing
   * was sent); after the claim every database step waits for its slot. Side effects: as the class
   * says. Notes: public so a lane (R43–R45) and the repair (R47) can drive one message.
   */
  async sendMessage({
    target,
    access,
    rules,
    limits,
    key,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    rules: InstagramSendLaneRules;
    limits: InstagramSendLimits;
    key: InstagramSendMessageKey;
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendResult> {
    if (!access.isSendable) return { kind: 'refused', reason: 'not_sendable' };
    const { scope } = target;
    const message = await context.runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: () => new InstagramOutgoingMessageRepository().findByKey(key),
      }),
    );
    if (message === null || message.status !== 'waiting')
      return { kind: 'refused', reason: 'gone' };
    if (env.SEND_FENCE_ENABLED) {
      return this.sendFenced({ target, access, rules, limits, key, message, context });
    }
    const countGroup = countGroupOf(message);
    const gateOne = await this.takeGateOne({
      scope,
      access,
      countGroup,
      hourLimit: limits.hourLimit,
    });
    if (gateOne.kind === 'refused') return { kind: 'refused', reason: 'gate_one' };
    const monthLimit = message.is_counted_as_direct_message
      ? await this.dependencies.readMonthLimit(scope)
      : null;
    const monthPeriod = message.is_counted_as_direct_message
      ? await this.dependencies.readMonthPeriod?.(scope)
      : undefined;
    const claim = await this.giveBackGateOneOnError({
      gateOne,
      claim: () =>
        context.runInDatabaseSlot(() =>
          this.dependencies.gateService.claimSend({
            scope,
            key,
            lane: message.lane as InstagramSendLane,
            channel: message.channel as InstagramOutgoingMessageChannel | null,
            countGroup,
            hourLimit: limits.hourLimit,
            personHourLimit: limits.personHourLimit,
            monthLimit,
            monthPeriod,
          }),
        ),
    });
    if (claim.kind !== 'claimed') await this.dependencies.gateService.giveBackGateOne(gateOne.slot);
    if (claim.kind === 'refused') return claim;
    // No claim step is passed here, so a claim is never `skipped` on this path.
    if (claim.kind === 'skipped') return { kind: 'refused', reason: 'gone' };
    if (!gateOne.isRecorded) {
      await this.dependencies.gateService.recordGateOne({
        scope,
        channelAccountPublicId: access.channelAccountPublicId,
        countGroup,
      });
    }
    return this.sendClaimed({
      target,
      access,
      rules,
      message: claim.message,
      attempt: claim.attempt,
      giveBack: { countGroup, claimedAt: claim.attempt.startedAt, monthPeriod },
      gateOneSlot: gateOne.slot,
      context,
    });
  }

  /**
   * One message's fenced send (fix-dm-engine-hardening § 6.A SNM1, SNM5; `SEND_FENCE_ENABLED`): the
   * claim is the fence — everything that can wait happens before it, and the Meta call follows its
   * commit at once.
   *
   * @remarks
   * - **Algorithm:** gate 1; duplicate net 3 (an earlier call of this message already delivered —
   *   `sent`, never again); the lane's composition (its reads) and the file's upload, both before
   *   the claim, so no lease runs while they wait for a slot or for Meta; a message that can never
   *   go is skipped from `waiting`. Then one leased claim ({@link runLeasedClaim}): gate 2, her
   *   hour, the month, the composition's last-moment checks and writes, and the attempt with
   *   `call_started_at` and the payload fingerprint. {@link sendClaimed} checks the lease right
   *   before the call and writes Meta's id first. The deploy drain (K6, SNM8): a worker whose
   *   shutdown began refuses `draining` before the claim (nothing claimed); after the claim the
   *   call and its save run as started work (`startWorkUnlessDraining`), which the shutdown awaits
   *   before the pools close — a shutdown that began first puts the claim back to `waiting`, its
   *   counts given back (the lease-lost path).
   * - **Failure modes:** a slot miss or a database error before the claim propagates (nothing was
   *   sent, the ticket goes back); a composition that fails reads `not_composed` (the message keeps
   *   waiting); after the claim, as {@link sendClaimed}.
   * - **Side effects:** as {@link sendMessage}; a skipped message's bookkeeping.
   */
  private async sendFenced({
    target,
    access,
    rules,
    limits,
    key,
    message,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    rules: InstagramSendLaneRules;
    limits: InstagramSendLimits;
    key: InstagramSendMessageKey;
    message: InstagramOutgoingMessageRow;
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendResult> {
    const { scope } = target;
    const countGroup = countGroupOf(message);
    const gateOne = await this.takeGateOne({
      scope,
      access,
      countGroup,
      hourLimit: limits.hourLimit,
    });
    if (gateOne.kind === 'refused') return { kind: 'refused', reason: 'gate_one' };
    const claimed = await this.giveBackGateOneOnError({
      gateOne,
      claim: () =>
        this.claimFenced({ target, access, rules, limits, key, message, countGroup, context }),
    });
    if (claimed.kind !== 'claimed') {
      await this.dependencies.gateService.giveBackGateOne(gateOne.slot);
      return claimed.result;
    }
    const { claim, monthPeriod, prepared } = claimed;
    if (!gateOne.isRecorded) {
      await this.dependencies.gateService.recordGateOne({
        scope,
        channelAccountPublicId: access.channelAccountPublicId,
        countGroup,
      });
    }
    return this.sendClaimed({
      target,
      access,
      rules,
      message: claim.message,
      attempt: claim.attempt,
      giveBack: { countGroup, claimedAt: claim.attempt.startedAt, monthPeriod },
      gateOneSlot: gateOne.slot,
      context,
      prepared,
    });
  }

  /**
   * The fenced send up to its claim (SNM1, SNM5): duplicate net 3, the composition and the file
   * before the claim, then the one leased claim. Answers the claim with what the call needs, or the
   * result the send ends with before any claim.
   */
  private async claimFenced({
    target,
    access,
    rules,
    limits,
    key,
    message,
    countGroup,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    rules: InstagramSendLaneRules;
    limits: InstagramSendLimits;
    key: InstagramSendMessageKey;
    message: InstagramOutgoingMessageRow;
    countGroup: InstagramSendAttemptCountGroup;
    context: InstagramSendTicketContext;
  }): Promise<
    | {
        kind: 'claimed';
        claim: Extract<
          Awaited<ReturnType<InstagramSendGateService['claimSend']>>,
          { kind: 'claimed' }
        >;
        monthPeriod: MessageQuotaPeriodKey | undefined;
        prepared: {
          composition: Extract<InstagramSendComposition, { kind: 'send' }>;
          file: Awaited<ReturnType<InstagramSendCoreService['resolveAttachment']>>;
          lease: LeasedClaim<InstagramSendAttemptKey> | null;
        };
      }
    | { kind: 'ended'; result: InstagramSendResult }
  > {
    const { scope } = target;
    const ended = (result: InstagramSendResult) => ({ kind: 'ended' as const, result });
    const isProven = await context.runInDatabaseSlot(() =>
      this.dependencies.messageService.settleProvenResend({ scope, message }),
    );
    if (isProven) {
      return ended({
        kind: 'done',
        group: 'sent',
        status: 'sent',
        retryAt: null,
        tries: message.tries,
      });
    }
    const composition = await this.composeBeforeClaim({ rules, scope, message, access, context });
    if (composition === null) return ended({ kind: 'refused', reason: 'not_composed' });
    if (composition.kind === 'skip') {
      return ended(
        await this.skipWaiting({ scope, key, reason: composition.reason, message, context }),
      );
    }
    const channel = message.channel as InstagramOutgoingMessageChannel | null;
    const file = await this.resolveAttachment({
      target,
      access,
      uploadPublicId: composition.uploadPublicId,
      channel,
    });
    const isCallStarting = file.kind === 'ready';
    const monthLimit = message.is_counted_as_direct_message
      ? await this.dependencies.readMonthLimit(scope)
      : null;
    const monthPeriod = message.is_counted_as_direct_message
      ? await this.dependencies.readMonthPeriod?.(scope)
      : undefined;
    // K6, SNM8: a worker shutting down takes no new claim — the message keeps waiting.
    if (hasShutdownStarted()) return ended({ kind: 'refused', reason: 'draining' });
    const { claimed: claim, lease } = await runLeasedClaim({
      leaseMilliseconds: SETTINGS.leaseSeconds * MILLISECONDS_PER_SECOND,
      clock: this.clock,
      claim: () =>
        context.runInDatabaseSlot(() =>
          this.dependencies.gateService.claimSend({
            scope,
            key,
            lane: message.lane as InstagramSendLane,
            channel,
            countGroup,
            hourLimit: limits.hourLimit,
            personHourLimit: limits.personHourLimit,
            monthLimit,
            monthPeriod,
            claimStep: isCallStarting ? composition.claimStep : undefined,
            isCallStarting,
            payloadFingerprint: composition.payloadFingerprint ?? null,
          }),
        ),
      tokenOf: (claimed) => (claimed.kind === 'claimed' ? claimed.attempt : null),
    });
    if (claim.kind === 'skipped') {
      return ended(await this.skipWaiting({ scope, key, reason: claim.reason, message, context }));
    }
    if (claim.kind === 'refused') return ended(claim);
    return { kind: 'claimed', claim, monthPeriod, prepared: { composition, file, lease } };
  }

  /**
   * The lane's composition before the claim (SNM1): a slot miss propagates (the ticket goes back);
   * any other error is logged and answers `null` (the message keeps waiting).
   */
  private async composeBeforeClaim({
    rules,
    scope,
    message,
    access,
    context,
  }: {
    rules: InstagramSendLaneRules;
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
    access: InstagramSendAccess;
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendComposition | null> {
    try {
      return await context.runInDatabaseSlot(() =>
        rules.composeMessage({ scope, message, access }),
      );
    } catch (error) {
      if (error instanceof WorkerDatabaseSlotUnavailableError) throw error;
      logger.error(
        {
          what: 'compose',
          error_name: (error as Error | null)?.name,
          error_code: getPostgresErrorCode(error),
        },
        'app.instagram_send.step_failed',
      );
      return null;
    }
  }

  /** A waiting message that can never go (SNM1): `skipped` with its reason, never claimed. */
  private async skipWaiting({
    scope,
    key,
    reason,
    message,
    context,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: InstagramSendMessageKey;
    reason: InstagramOutgoingMessageReason;
    message: InstagramOutgoingMessageRow;
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendResult> {
    await context.runInDatabaseSlot(() =>
      this.dependencies.messageService.settleWaitingMessages({
        scope,
        keys: [key],
        status: 'skipped',
        reason,
      }),
    );
    return {
      kind: 'done',
      group: 'never_connected',
      status: 'skipped',
      retryAt: null,
      tries: message.tries,
    };
  }

  /**
   * The part of a send after its claim committed: nothing here gives the ticket back. `giveBack` is
   * what a given-back outcome returns: the count group and the quota period the claim counted in (D42).
   * Without a prepared file (the unfenced send) the file is prepared here, and an error doing so is
   * settled as a sure "not sent" ({@link resolveAttachmentAfterClaim}) — never left `sending`.
   * A file that is not ready settles with one outcome, decided once as for the DM call: its own,
   * else {@link decideOutcome} on its reading — so an upload Meta refuses with a stop answer (613
   * `too_fast`, 190 `login_expired`, …) starts that stop ({@link applyStops}), no try used
   * (fix-attachment-upload-stop).
   */
  private async sendClaimed({
    target,
    access,
    rules,
    message,
    attempt,
    giveBack,
    gateOneSlot = null,
    context,
    prepared,
  }: {
    giveBack: NonNullable<InstagramSendResultInput['giveBack']>;
    /** The send's gate-1 place (SN7) — given back with the claim's counts. */
    gateOneSlot?: InstagramGateOneSlot | null | undefined;
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    rules: InstagramSendLaneRules;
    message: InstagramOutgoingMessageRow;
    attempt: InstagramSendAttemptKey;
    context: InstagramSendTicketContext;
    /**
     * The fenced send (SNM1): the composition and the file made before the claim, and the claim's
     * lease checked right before the call. Absent = compose and upload here, after the claim.
     */
    prepared?:
      | {
          composition: Extract<InstagramSendComposition, { kind: 'send' }>;
          file: Awaited<ReturnType<InstagramSendCoreService['resolveAttachment']>>;
          lease: LeasedClaim<InstagramSendAttemptKey> | null;
        }
      | undefined;
  }): Promise<InstagramSendResult> {
    const { scope } = target;
    const channel = message.channel as InstagramOutgoingMessageChannel | null;
    const settle = async ({
      reading,
      outcome: givenOutcome,
      instagramMessageId = null,
      durationMilliseconds = null,
      sent,
    }: {
      reading: InstagramSendErrorReading;
      outcome?: InstagramSendOutcome | undefined;
      instagramMessageId?: string | null | undefined;
      durationMilliseconds?: number | null | undefined;
      sent?: InstagramSendResultInput['sent'];
    }) => {
      const outcome =
        givenOutcome ?? (await this.decideOutcome({ target, message, reading, context }));
      const result = await this.saveOutcome({
        context,
        input: {
          scope,
          key: keyOf(message),
          attempt,
          instagramMessageId,
          errorCode: reading.errorCode,
          errorSubcode: reading.errorSubcode,
          httpStatus: reading.httpStatus,
          durationMilliseconds,
          status: outcome.status,
          reason: outcome.reason,
          resultGroup: reading.group,
          giveBack: outcome.isGivenBack ? giveBack : null,
          isConnectionFailure: outcome.isConnectionFailure === true,
          sent,
        },
        outcome,
        message,
      });
      // SN7: the place in gate 1 goes back with the claim's counts.
      if (outcome.isGivenBack) await this.dependencies.gateService.giveBackGateOne(gateOneSlot);
      return result;
    };
    const composed = await this.composeAfterClaim({
      rules,
      scope,
      message,
      access,
      context,
      prepared: prepared?.composition,
    });
    if (composed.kind !== 'send') return settle(composed);
    const { composition } = composed;
    const file =
      prepared?.file ??
      (await this.resolveAttachmentAfterClaim({
        target,
        access,
        uploadPublicId: composition.uploadPublicId,
        channel,
        message,
      }));
    if (file.kind !== 'ready') {
      // Decided once, as for the DM call: the stop a refused upload answers starts too
      // (fix-attachment-upload-stop U-D1).
      const outcome =
        file.outcome ??
        (await this.decideOutcome({ target, message, reading: file.reading, context }));
      const result = await settle({ reading: file.reading, outcome });
      await this.applyStops({
        target,
        access,
        outcome,
        reading: file.reading,
        callError: file.error,
        context,
      });
      return result;
    }
    if (prepared === undefined) {
      return this.callAndSettle({
        target,
        access,
        message,
        attempt,
        composition,
        file,
        settle,
        context,
      });
    }
    if (prepared.lease !== null && !prepared.lease.isLeaseHeld()) {
      // SNM1: the repair may own the row by now — never call Meta; it waits again if still ours.
      logger.warn({ instagramMessagePublicId: message.public_id }, 'app.instagram_send.lease_lost');
      return settle({ reading: readingOf('never_connected'), outcome: LEASE_LOST_BEFORE_CALL });
    }
    // K6, SNM8: the call and its save are started work the shutdown waits for; once the shutdown
    // began, a claim whose call has not started goes back to waiting, its counts given back.
    const started = startWorkUnlessDraining(() =>
      this.callAndSettle({
        target,
        access,
        message,
        attempt,
        composition,
        file,
        settle,
        context,
        isIdRecordedFirst: true,
      }),
    );
    if (started !== null) return started;
    logger.info(
      { instagramMessagePublicId: message.public_id },
      'app.instagram_send.drained_before_call',
    );
    return settle({ reading: readingOf('never_connected'), outcome: LEASE_LOST_BEFORE_CALL });
  }

  /**
   * The Meta call of a claimed, composed message with its file ready, then the save and the stops.
   * `isIdRecordedFirst` — the fenced send (SNM2): Meta's id gets its own commit before the save.
   */
  private async callAndSettle({
    target,
    access,
    message,
    attempt,
    composition,
    file,
    settle,
    context,
    isIdRecordedFirst = false,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    message: InstagramOutgoingMessageRow;
    attempt: InstagramSendAttemptKey;
    composition: Extract<InstagramSendComposition, { kind: 'send' }>;
    file: { kind: 'ready'; attachmentId: string | null };
    settle: (input: {
      reading: InstagramSendErrorReading;
      outcome?: InstagramSendOutcome | undefined;
      instagramMessageId?: string | null | undefined;
      durationMilliseconds?: number | null | undefined;
      sent?: InstagramSendResultInput['sent'];
    }) => Promise<InstagramSendResult>;
    context: InstagramSendTicketContext;
    isIdRecordedFirst?: boolean;
  }): Promise<InstagramSendResult> {
    const { scope } = target;
    const channel = message.channel as InstagramOutgoingMessageChannel | null;
    const { reading, instagramMessageId, answerReason, sentText, callError, durationMilliseconds } =
      await this.callMeta({
        scope,
        access,
        call: composition.call,
        attachmentId: file.attachmentId,
        channel,
      });
    if (instagramMessageId !== null) {
      // An id, never text (SN4): an echo or a tap can still prove the message `sent`.
      logger.info(
        { instagramMessagePublicId: message.public_id, metaMessageId: instagramMessageId },
        'app.instagram_send.sent',
      );
      if (isIdRecordedFirst) {
        await this.recordMetaIdFirst({ scope, message, attempt, instagramMessageId, context });
      }
    }
    const uploadPublicId = composition.uploadPublicId;
    if (reading.group === 'attachment' && uploadPublicId !== null) {
      await this.untilSaved({
        context,
        what: 'forget attachment',
        callback: () =>
          this.dependencies.attachmentService.forgetAttachment({
            scope,
            key: { ...access.channelAccount, uploadPublicId },
          }),
      });
    }
    const decided = await this.decideOutcome({ target, message, reading, context });
    // A follow check's `sent` carries what Meta said: following or not (P130).
    const outcome =
      decided.status === 'sent' && answerReason !== null
        ? { ...decided, reason: answerReason }
        : decided;
    const result = await settle({
      reading,
      outcome,
      instagramMessageId,
      durationMilliseconds,
      sent: { text: sentText, uploadPublicId, content: composition.content ?? null },
    });
    const automationId = message.automation_id;
    await this.applyStops({ target, access, outcome, reading, callError, context, automationId });
    return result;
  }

  /**
   * The automation's `bad_text` stop (plan §33.1, §33.2 rules 6–7; ROUTE row R54): its last
   * `automationBadTextInARow` (5) finished attempts all refused texts — a comment gone is
   * `comment_gone`, never counted — stop it and tell its owners, once.
   */
  private async stopAutomationOnRefusedTexts({
    target,
    automationId,
    context,
  }: {
    target: InstagramSendLaneTarget;
    automationId: number;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const stopPort = this.dependencies.automationStopPort;
    if (stopPort === undefined) return;
    const limit = SETTINGS.automationBadTextInARow;
    const lastGroups = await this.untilSaved({
      context,
      what: 'refused texts in a row',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramSendAttemptRepository().listLastAutomationResultGroups({
              organizationId: target.organizationId,
              automationId,
              limit,
            }),
        }),
    });
    if (lastGroups === null || lastGroups.length < limit) return;
    if (lastGroups.some((group) => group !== 'bad_text')) return;
    await this.untilSaved({
      context,
      what: 'automation stop',
      callback: () =>
        stopPort.stopForRefusedText({
          scope: target.scope,
          organizationId: target.organizationId,
          automationId,
        }),
    });
  }

  /**
   * The claimed message's composition: the one made before a fenced claim, else the lane's compose
   * and its claim step here (the old order) — or the reading and outcome it settles with instead.
   */
  private async composeAfterClaim({
    rules,
    scope,
    message,
    access,
    context,
    prepared,
  }: {
    rules: InstagramSendLaneRules;
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
    access: InstagramSendAccess;
    context: InstagramSendTicketContext;
    prepared: Extract<InstagramSendComposition, { kind: 'send' }> | undefined;
  }): Promise<
    | { kind: 'send'; composition: Extract<InstagramSendComposition, { kind: 'send' }> }
    | { kind: 'settle'; reading: InstagramSendErrorReading; outcome?: InstagramSendOutcome }
  > {
    if (prepared !== undefined) return { kind: 'send', composition: prepared };
    const composition = await this.untilSaved({
      context,
      what: 'compose',
      callback: () => rules.composeMessage({ scope, message, access }),
    });
    if (composition === null) return { kind: 'settle', reading: readingOf('never_connected') };
    const skipReason =
      composition.kind === 'skip'
        ? composition.reason
        : await this.runClaimStepAfterClaim({ scope, composition, context });
    if (skipReason === 'failed') return { kind: 'settle', reading: readingOf('never_connected') };
    if (skipReason !== null || composition.kind === 'skip') {
      return {
        kind: 'settle',
        reading: readingOf('never_connected'),
        outcome: { ...SKIPPED_BEFORE_CALL, reason: skipReason },
      };
    }
    return { kind: 'send', composition };
  }

  /** The Meta call outside any unit: Meta's id and answer, or the error's reading. */
  private async callMeta({
    scope,
    access,
    call,
    attachmentId,
    channel,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    call: Extract<InstagramSendComposition, { kind: 'send' }>['call'];
    attachmentId: string | null;
    channel: InstagramOutgoingMessageChannel | null;
  }): Promise<{
    reading: InstagramSendErrorReading;
    instagramMessageId: string | null;
    answerReason: InstagramOutgoingMessageReason | null;
    /** The text Meta was sent, when the call composed it (the inbox thread's copy). */
    sentText: string | null;
    callError: unknown;
    durationMilliseconds: number;
  }> {
    const startedAt = Date.now();
    try {
      // R8b (D36): the canary organization's dry-run sender — no Meta call, no usage, a synthetic id.
      const answer: Awaited<ReturnType<typeof call>> = isInstagramCanaryOrganization(
        scope.organizationPublicId,
      )
        ? callInstagramCanaryDryRun()
        : await call({
            access,
            attachmentId,
            recordUsage: this.dependencies.accessService.buildUsageRecorder({ scope, access }),
          });
      return {
        reading: readingOf('sent'),
        instagramMessageId: answer.instagramMessageId,
        answerReason: answer.reason ?? null,
        sentText: answer.sentText ?? null,
        callError: null,
        durationMilliseconds: Date.now() - startedAt,
      };
    } catch (error) {
      return {
        reading: classifyInstagramSendError({ error, channel }),
        instagramMessageId: null,
        answerReason: null,
        sentText: null,
        callError: error,
        durationMilliseconds: Date.now() - startedAt,
      };
    }
  }

  /**
   * SNM2: Meta's id first, in its own commit and unfenced — a failed save never loses it. A lost
   * database (a failover) waits the save's own ladder (1, 2, 4, 8 s) — the id is the one fact that
   * proves the DM went (fix-dm-engine-hardening R21, the Postgres-failover chaos test).
   */
  private async recordMetaIdFirst({
    scope,
    message,
    attempt,
    instagramMessageId,
    context,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
    attempt: InstagramSendAttemptKey;
    instagramMessageId: string;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    try {
      await this.retryLostDatabase({
        context,
        what: 'meta id',
        callback: () =>
          this.dependencies.messageService.recordProviderMessageId({
            scope,
            key: keyOf(message),
            attempt,
            channelAccountId: message.channel_account_id,
            providerMessageId: instagramMessageId,
          }),
      });
    } catch (error) {
      logger.error(
        {
          what: 'meta id',
          error_name: (error as Error | null)?.name,
          error_code: getPostgresErrorCode(error),
        },
        'app.instagram_send.step_failed',
      );
    }
  }

  /**
   * The composition's claim step with the fence off: in its own unit right after compose (the old
   * order). Answers the skip reason, `null` to send, or `failed` (logged; read as a failed compose).
   */
  private async runClaimStepAfterClaim({
    scope,
    composition,
    context,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    composition: Extract<InstagramSendComposition, { kind: 'send' }>;
    context: InstagramSendTicketContext;
  }): Promise<InstagramOutgoingMessageReason | null | 'failed'> {
    const claimStep = composition.claimStep;
    if (claimStep === undefined) return null;
    const stepped = await this.untilSaved({
      context,
      what: 'compose writes',
      callback: () =>
        withAppDatabaseContext({ scope, callback: async () => ({ reason: await claimStep() }) }),
    });
    return stepped === null ? 'failed' : stepped.reason;
  }

  /** Saves an outcome through the one result save and answers the lane's result. */
  private async saveOutcome({
    context,
    input,
    outcome,
    message,
  }: {
    context: InstagramSendTicketContext;
    input: Omit<InstagramSendResultInput, 'isTryUsed' | 'notBefore'>;
    outcome: InstagramSendOutcome;
    message: InstagramOutgoingMessageRow;
  }): Promise<InstagramSendResult> {
    const retryAt =
      outcome.status === 'waiting'
        ? new Date(Date.now() + outcome.notBeforeDelayMilliseconds)
        : null;
    const saved = await this.saveResult({
      context,
      input: {
        ...input,
        isTryUsed: outcome.isTryUsed,
        ...(retryAt === null ? {} : { notBefore: retryAt }),
      },
    });
    return {
      kind: 'done',
      group: input.resultGroup as InstagramSendResultGroup,
      status: outcome.status,
      retryAt,
      tries: saved?.tries ?? message.tries + (outcome.isTryUsed ? 1 : 0),
    };
  }

  /**
   * {@link resolveAttachment} after the claim — the unfenced send (`SEND_FENCE_ENABLED` off), where
   * the file is prepared once the message is `sending`. Anything it throws (a database read or write,
   * the file lookup, a non-Meta upload error — Meta's own answer comes back as `upload_failed`, never
   * thrown) is a sure "not sent": Meta never got the message. It answers `never_connected`, logged as
   * the failed step it is, so the caller settles the message back to `waiting` — never left
   * `sending` for the repair to call `unknown` (fix-never-connected-retry-and-attachment-claim P-D2,
   * P-D9).
   */
  private async resolveAttachmentAfterClaim({
    target,
    access,
    uploadPublicId,
    channel,
    message,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    uploadPublicId: string | null;
    channel: InstagramOutgoingMessageChannel | null;
    message: InstagramOutgoingMessageRow;
  }): ReturnType<InstagramSendCoreService['resolveAttachment']> {
    try {
      return await this.resolveAttachment({ target, access, uploadPublicId, channel });
    } catch (error) {
      logger.error(
        {
          what: 'attachment',
          instagramMessagePublicId: message.public_id,
          error_name: (error as Error | null)?.name,
          error_code: getPostgresErrorCode(error),
        },
        'app.instagram_send.step_failed',
      );
      return { kind: 'not_ready', reading: readingOf('never_connected'), error };
    }
  }

  /**
   * The message's file uploaded once per account (6.C, SN20): ready with its id — or the reading and
   * outcome of why not: an unusable file `failed` · `attachment_failed` (not counted); a held account
   * or Meta's usage → back to `waiting` (no try); a refused upload → its group and no outcome, so
   * {@link sendClaimed} decides it (a stop is a stop and starts; `never_connected` — an open circuit,
   * a refused connection — a sure "not sent", no try; else `attachment`, a used try of 3).
   */
  private async resolveAttachment({
    target,
    access,
    uploadPublicId,
    channel,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    uploadPublicId: string | null;
    channel: InstagramOutgoingMessageChannel | null;
  }): Promise<
    | { kind: 'ready'; attachmentId: string | null }
    | {
        kind: 'not_ready';
        reading: InstagramSendErrorReading;
        outcome?: InstagramSendOutcome | undefined;
        error: unknown;
      }
  > {
    // R8b (D36): the canary's dry-run sender sends text only — no upload reaches Meta.
    if (
      uploadPublicId === null ||
      isInstagramCanaryOrganization(target.scope.organizationPublicId)
    ) {
      return { kind: 'ready', attachmentId: null };
    }
    const found = await this.dependencies.attachmentService.findOrUploadAttachment({
      scope: target.scope,
      access,
      uploadPublicId,
    });
    switch (found.status) {
      case 'ready':
        return { kind: 'ready', attachmentId: found.attachmentId };
      case 'unusable':
        return {
          kind: 'not_ready',
          reading: readingOf('attachment'),
          outcome: { ...SKIPPED_BEFORE_CALL, status: 'failed', reason: 'attachment_failed' },
          error: null,
        };
      case 'upload_failed': {
        const reading = classifyInstagramSendError({ error: found.error, channel });
        const isStop = INSTAGRAM_SEND_STOP_GROUPS.includes(reading.group);
        return {
          kind: 'not_ready',
          reading:
            isStop || reading.group === 'never_connected'
              ? reading
              : { ...reading, group: 'attachment' },
          error: found.error,
        };
      }
      default: {
        const waitMilliseconds =
          found.status === 'usage_wait' && found.waitUntil !== null
            ? Math.max(found.waitUntil.getTime() - Date.now(), 0)
            : 0;
        return {
          kind: 'not_ready',
          reading: readingOf('never_connected'),
          outcome: {
            ...SKIPPED_BEFORE_CALL,
            status: 'waiting',
            reason: null,
            notBeforeDelayMilliseconds: waitMilliseconds,
          },
          error: null,
        };
      }
    }
  }

  /**
   * The one result save, retried inside the send (SN4): a slot miss waits again; a deadlock or a
   * lock timeout is tried 3 more times; a lost database after 1, 2, 4, 8 s. Still failing → logged
   * and `null` — the message stays `sending` until its lease ends and the repair settles it
   * `unknown` (D17).
   */
  private async saveResult({
    context,
    input,
  }: {
    context: InstagramSendTicketContext;
    input: InstagramSendResultInput;
  }): Promise<InstagramOutgoingMessageRow | null> {
    try {
      return await this.retryLostDatabase({
        context,
        what: 'result save',
        callback: () => this.dependencies.messageService.saveSendResult(input),
        lockConflictRetries: SETTINGS.saveLockRetries,
      });
    } catch (error) {
      logger.error(
        {
          instagramMessagePublicId: input.key.publicId,
          metaMessageId: input.instagramMessageId,
          resultGroup: input.resultGroup,
          error_name: (error as Error | null)?.name,
          error_code: getPostgresErrorCode(error),
        },
        'app.instagram_send.result_save_failed',
      );
      return null;
    }
  }

  /**
   * A step after the call that must get through (Meta's id, the result save): a slot miss waits
   * again (`untilSaved`); a deadlock or a lock timeout is tried `lockConflictRetries` more times; a
   * lost database waits 1, 2, 4, 8 s (`saveConnectionRetrySeconds`) between tries. A lost database
   * is a dropped connection ({@link isTransientConnectionError}) or the database context's
   * `ServiceUnavailableError` — its answer when no connection could be had (unreachable, refused,
   * the acquire deadline), which carries no driver error to recognise. Anything else, or the
   * ladder's end, throws the last error.
   */
  private async retryLostDatabase<T>({
    context,
    what,
    callback,
    lockConflictRetries = 0,
  }: {
    context: InstagramSendTicketContext;
    what: string;
    callback: () => Promise<T>;
    lockConflictRetries?: number;
  }): Promise<T> {
    let lockRetries = 0;
    let connectionRetries = 0;
    for (;;) {
      try {
        // `isThrowing`: a step error reaches the ladder below; a slot miss never does.
        return (await this.untilSaved({ context, what, callback, isThrowing: true })) as T;
      } catch (error) {
        const isLockConflict =
          getPostgresErrorCode(error) === POSTGRES_DEADLOCK_DETECTED ||
          isPostgresLockTimeout(error);
        if (isLockConflict && lockRetries < lockConflictRetries) {
          lockRetries += 1;
          continue;
        }
        const isLostDatabase =
          isTransientConnectionError(error) || error instanceof ServiceUnavailableError;
        const wait = SETTINGS.saveConnectionRetrySeconds[connectionRetries];
        if (!isLockConflict && isLostDatabase && wait !== undefined) {
          connectionRetries += 1;
          await this.sleep(wait * MILLISECONDS_PER_SECOND);
          continue;
        }
        throw error;
      }
    }
  }

  /**
   * Runs a database step after the claim: a slot miss waits for the next slot (the ticket is never
   * given back once something may have been sent), until the lease's time. With `isThrowing` the
   * step's own errors propagate; else they are logged and answer `null`.
   */
  private async untilSaved<T>({
    context,
    what,
    callback,
    isThrowing = false,
  }: {
    context: InstagramSendTicketContext;
    what: string;
    callback: () => Promise<T>;
    isThrowing?: boolean;
  }): Promise<T | null> {
    const deadline = Date.now() + SETTINGS.leaseSeconds * MILLISECONDS_PER_SECOND;
    for (;;) {
      try {
        // K5: a step after the claim holds the message's outcome — the `result` class.
        return await (context.runInResultSlot ?? context.runInDatabaseSlot)(callback);
      } catch (error) {
        if (error instanceof WorkerDatabaseSlotUnavailableError && Date.now() < deadline) continue;
        if (isThrowing) throw error;
        logger.error(
          {
            what,
            error_name: (error as Error | null)?.name,
            error_code: getPostgresErrorCode(error),
          },
          'app.instagram_send.step_failed',
        );
        return null;
      }
    }
  }

  /**
   * The stop an answer starts, and the "in a row" rules read from the attempts (SN5) — the
   * account's, and an automation's refused texts (R54).
   */
  private async applyStops({
    target,
    access,
    outcome,
    reading,
    callError,
    context,
    automationId = null,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    outcome: InstagramSendOutcome | null;
    reading: InstagramSendErrorReading;
    callError: unknown;
    context: InstagramSendTicketContext;
    /** The sent message's automation (`null` for a broadcast's). */
    automationId?: number | null;
  }): Promise<void> {
    if (reading.group === 'bad_text' && automationId !== null) {
      await this.stopAutomationOnRefusedTexts({ target, automationId, context });
      return;
    }
    if (reading.group === 'conversation_owned_elsewhere') {
      await this.recordRoutingOwnedElsewhere({ target, context });
      return;
    }
    if (outcome?.stop != null) {
      await this.startStop({ target, access, stop: outcome.stop, reading, callError, context });
      return;
    }
    if (
      reading.group !== 'wrong_permission' &&
      reading.group !== 'no_answer' &&
      reading.group !== 'try_later'
    ) {
      return;
    }
    const inARow = await this.untilSaved({
      context,
      what: 'in a row',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramSendAttemptRepository().listLastResults({
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
              limit: Math.max(SETTINGS.downInARow, SETTINGS.wrongPermissionPeopleInARow),
            }),
        }),
    });
    if (inARow === null) return;
    const stop = decideInARowStop({ group: reading.group, lastResults: inARow });
    if (stop !== null) {
      await this.startStop({ target, access, stop, reading, callError, context });
    }
  }

  /**
   * The account's routing fact after a refusal with 100 / 2534037 (feat-never-silent RG3): the
   * account's `routing_owned_elsewhere_at` moves to now. Best effort — a failure is logged, the
   * message's own result is already saved.
   */
  private async recordRoutingOwnedElsewhere({
    target,
    context,
  }: {
    target: InstagramSendLaneTarget;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const routingPort = this.dependencies.routingPort;
    if (routingPort === undefined) return;
    await this.untilSaved({
      context,
      what: 'conversation routing',
      callback: () =>
        routingPort.recordRoutingOwnedElsewhere({
          scope: target.scope,
          channelAccount: {
            organizationId: target.organizationId,
            channelAccountId: target.channelAccountId,
          },
          at: new Date(),
        }),
    });
  }

  /** Starts one stop (6.A.10): lanes with their ladder, the connection's or the account's break, the app limit. */
  private async startStop({
    target,
    access,
    stop,
    reading,
    callError,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    stop: InstagramSendStopAction;
    reading: InstagramSendErrorReading;
    callError: unknown;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const { scope } = target;
    if (stop.kind === 'connection') {
      await this.untilSaved({
        context,
        what: 'connection break',
        callback: () =>
          this.dependencies.breakPort.markConnectionBroken({
            scope,
            channelConnection: access.channelConnection,
            lastCheckError: describeMetaGraphError(callError),
            requestId: context.jobId,
          }),
      });
      return;
    }
    if (stop.kind === 'account') {
      await this.untilSaved({
        context,
        what: 'account break',
        callback: () =>
          this.dependencies.breakPort.markAccountBroken({
            ...target,
            requestId: context.jobId,
            stopReason: 'account_not_shared',
          }),
      });
      return;
    }
    if (stop.kind === 'app_limit') {
      const scopeOfStop = await this.untilSaved({
        context,
        what: 'app limit',
        callback: () =>
          this.dependencies.sendingStateService.recordAppLimit({
            channelAccountId: target.channelAccountId,
            organizationId: target.organizationId,
          }),
      });
      if (scopeOfStop === 'all') return;
      if (scopeOfStop === 'organization') {
        await this.startOrganizationAppLimitStop({ target, reading, context });
        return;
      }
      const tooFast = decideInstagramSendOutcome({
        reading: { ...reading, group: 'too_fast' },
        lane: stop.lane,
        channel: null,
        tries: 0,
      }).stop;
      if (tooFast !== null)
        await this.startStop({ target, access, stop: tooFast, reading, callError, context });
      return;
    }
    await this.untilSaved({
      context,
      what: 'lane stop',
      callback: async () => {
        const lanes = await this.dependencies.laneService.listLanes(target);
        // The group shares one stop time; it takes the ladder step of its furthest lane — the highest
        // `stop_count` among the group's lanes that already hold this reason — since each lane counts
        // up on its own (fix-too-fast-group-ladder P-D1).
        const stopCount = Math.max(
          0,
          ...lanes
            .filter(
              (row) =>
                row.stop_reason === stop.reason &&
                (stop.lanes === 'all' || stop.lanes.includes(row.lane as InstagramSendLane)),
            )
            .map((row) => row.stop_count),
        );
        const stopUntil =
          stop.durationMilliseconds === null
            ? null
            : new Date(Date.now() + stop.durationMilliseconds(stopCount));
        return this.dependencies.laneService.startLaneStop({
          ...target,
          lanes: stop.lanes,
          reason: stop.reason,
          stopUntil,
          errorCode: reading.errorCode,
          errorSubcode: reading.errorCode === null ? null : reading.errorSubcode,
        });
      },
    });
    const messageAccessPort = this.dependencies.messageAccessPort;
    if (stop.reason === 'access_off' && messageAccessPort !== undefined) {
      // feat-meta-connect-flow 3.10: a send's own access_off answer also stores `off`.
      await this.untilSaved({
        context,
        what: 'message access',
        callback: () =>
          messageAccessPort.recordMessageAccess({
            scope: target.scope,
            channelAccount: {
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
            },
            status: 'off',
          }),
      });
    }
  }

  /**
   * A test's end (plan §33.4): good → the stop ends (`test`) and half speed starts (24 h after a
   * block, else 1 h); a stop → its new stop already started; unclear → the same time again; a
   * problem with that person or text → the next turn tests again.
   */
  private async finishTest({
    target,
    access,
    row,
    result,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    row: InstagramSendLaneRow;
    result: InstagramSendResult;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const reason = row.stop_reason as InstagramSendStopReason | null;
    const lane = row.lane as InstagramSendLane;
    if (reason === null) {
      await this.endTest({ target, access, lane, context });
      return;
    }
    if (result.kind === 'done' && result.status === 'sent') {
      await this.untilSaved({
        context,
        what: 'test passed',
        callback: () =>
          withAppDatabaseContext({
            scope: target.scope,
            callback: async () => {
              const freed = await this.dependencies.laneService.endLaneStops({
                ...target,
                reasons: [reason],
                endedBy: INSTAGRAM_SEND_STOP_ENDED_BY.TEST,
              });
              const hours =
                reason === 'blocked' ? SETTINGS.halfSpeedAfterBlockHours : SETTINGS.halfSpeedHours;
              await new InstagramSendLaneRepository().setHalfSpeed({
                organizationId: target.organizationId,
                channelAccountId: target.channelAccountId,
                lanes: freed,
                until: new Date(Date.now() + hours * MILLISECONDS_PER_HOUR),
              });
            },
          }),
      });
    } else if (
      result.kind === 'refused' ||
      UNCLEAR_GROUPS.includes(result.group) ||
      (await this.isLastTestTurn({ target, row, context }))
    ) {
      await this.extendTestedStop({ target, access, row, context });
      return;
    }
    await this.endTest({ target, access, lane, context });
  }

  /**
   * Whether a test that said nothing about the account (that person, that text) was the stop's last
   * test turn (`testMaxTurns`, plan §33.4): every finished attempt of the account since the stop's
   * end is one of its test turns.
   */
  private async isLastTestTurn({
    target,
    row,
    context,
  }: {
    target: InstagramSendLaneTarget;
    row: InstagramSendLaneRow;
    context: InstagramSendTicketContext;
  }): Promise<boolean> {
    const stopEnd = row.stop_until;
    if (stopEnd === null) return false;
    const turns = await this.untilSaved({
      context,
      what: 'test turns',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramSendAttemptRepository().countFinishedSince({
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
              since: stopEnd,
            }),
        }),
    });
    return (turns ?? 0) >= SETTINGS.testMaxTurns;
  }

  /** An unclear test (or none possible): the same stop again — no count added — and the test ends. */
  private async extendTestedStop({
    target,
    access,
    row,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    row: InstagramSendLaneRow;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const reason = row.stop_reason as InstagramSendStopReason | null;
    if (reason !== null) {
      const again =
        stopDurationOf({
          reason,
          stopCount: Math.max(row.stop_count - 1, 0),
          lane: row.lane as InstagramSendLane,
        }) ?? SETTINGS.accessTestMinutes * MILLISECONDS_PER_MINUTE;
      await this.untilSaved({
        context,
        what: 'test unclear',
        callback: () =>
          withAppDatabaseContext({
            scope: target.scope,
            callback: () =>
              new InstagramSendLaneRepository().extendStop({
                organizationId: target.organizationId,
                channelAccountId: target.channelAccountId,
                reason,
                stopUntil: new Date(Date.now() + again),
              }),
          }),
      });
    }
    await this.endTest({ target, access, lane: row.lane as InstagramSendLane, context });
  }

  /**
   * Ends the account's test claim. With `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening SN10, D18)
   * only `lane`, the holder, may end it, and its end wakes every held lane of the account that has
   * work (passing or not, the test is free again).
   */
  private async endTest({
    target,
    access,
    lane,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    lane: InstagramSendLane;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const isFair = env.FAIR_SENDING_ENABLED;
    const isEnded = await this.untilSaved({
      context,
      what: 'test end',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramSendLaneRepository().endAccountTest({
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
              holderLane: isFair ? lane : undefined,
            }),
        }),
    });
    if (isFair && isEnded === true) await this.wakeHeldLanes({ target, access, context });
  }

  /**
   * Wakes the account's held lanes (fix-dm-engine-hardening SN10, WC-15; `FAIR_SENDING_ENABLED`): a
   * slow-queue lane stopped with a testable stop whose time is over and a message that may go gets
   * its turn's ticket back (a parked one is re-added), and the organization's parked fast messages
   * go — so the next lane with work takes the free test at once.
   *
   * @remarks
   * Algorithm: the lanes, the lanes with due work, then one `addBulk` of their turns. Failure modes:
   * a read failure is logged (the repair's held-lane wake covers it within a minute); an enqueue
   * failure is logged. Side effects: tickets.
   */
  private async wakeHeldLanes({
    target,
    access,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const now = new Date();
    const held = await this.untilSaved({
      context,
      what: 'held lanes',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: async () => {
            const lanes = await this.dependencies.laneService.listLanes(target);
            const candidates = lanes.filter(
              (row) =>
                isSlowQueueLane(row.lane) &&
                row.state === 'stopped' &&
                TESTABLE_STOP_REASONS.includes(row.stop_reason as InstagramSendStopReason) &&
                row.stop_until !== null &&
                row.stop_until.getTime() <= now.getTime(),
            );
            if (candidates.length === 0) return [];
            const withWork = await new InstagramOutgoingMessageRepository().listLanesWithDueWork({
              organizationId: target.organizationId,
              channelAccountId: target.channelAccountId,
              lanes: candidates.map((row) => row.lane as InstagramSendLane),
              now,
            });
            return candidates.filter((row) => withWork.includes(row.lane as InstagramSendLane));
          },
        }),
    });
    const addLaneTurns = this.producers.addLaneTurns;
    if (held !== null && held.length > 0 && addLaneTurns !== undefined) {
      await this.enqueueQuietly(async () => {
        await addLaneTurns(
          held.map((row) => ({
            organizationPublicId: target.scope.organizationPublicId,
            channelAccountPublicId: access.channelAccountPublicId,
            lane: row.lane as InstagramSlowQueueLane,
            turnNumber: row.turn_number,
          })),
        );
      });
    }
    await this.wakeParkedFastMessages({ target, context });
  }

  /**
   * Wakes the organization's oldest parked fast messages (fix-dm-engine-hardening SN6, WC-20;
   * `FAIR_SENDING_ENABLED`): admission before enqueue — a refused fast ticket finished and left its
   * message `waiting`; when a fast place comes free (a fast send settled) or a test ends, the
   * {@link FAIR_SENDING_SETTINGS}`.parkedWakeBatch` oldest due ones get their ticket back. A ticket
   * still on its way is only counted.
   *
   * @remarks
   * Algorithm: one indexed read (`listParkedFastMessages`), one `addBulk`. Failure modes: logged —
   * the repair's late fast messages (WC-13) bring a parked one back within its minute. Side
   * effects: tickets.
   */
  private async wakeParkedFastMessages({
    target,
    context,
  }: {
    target: InstagramSendLaneTarget;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const parked = await this.untilSaved({
      context,
      what: 'parked fast messages',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramOutgoingMessageRepository().listParkedFastMessages({
              organizationId: target.organizationId,
              now: new Date(),
              limit: FAIR_SENDING_SETTINGS.parkedWakeBatch,
            }),
        }),
    });
    const addFastMessages = this.producers.addFastMessages;
    if (parked === null || parked.length === 0 || addFastMessages === undefined) return;
    await this.enqueueQuietly(async () => {
      await addFastMessages(
        parked.map((row) => ({
          organizationPublicId: target.scope.organizationPublicId,
          channelAccountPublicId: row.channel_account_public_id,
          instagramMessagePublicId: row.public_id,
          automationRunStartedAt: row.automation_run_started_at.toISOString(),
          tries: row.tries,
          reopenCount: row.asks,
        })),
      );
    });
  }

  /**
   * The organization-scoped app-limit stop (fix-dm-engine-hardening SN9, K7, F6): Meta's code 4 met
   * by one of its accounts stops every lane of every account of that organization as "too fast" for
   * the app-limit ladder's step (15 · 30 · 60 minutes by this account's count) — each account tests
   * itself after it. Other organizations go on.
   */
  private async startOrganizationAppLimitStop({
    target,
    reading,
    context,
  }: {
    target: InstagramSendLaneTarget;
    reading: InstagramSendErrorReading;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    await this.untilSaved({
      context,
      what: 'organization app limit',
      callback: async () => {
        const lanes = await this.dependencies.laneService.listLanes(target);
        const first = lanes.find((row) => row.stop_reason === 'too_fast');
        const minutes = ladderStep({
          ladder: SETTINGS.appStopMinutes,
          stopCount: first?.stop_count ?? 0,
        });
        return this.dependencies.laneService.startOrganizationLaneStop({
          scope: target.scope,
          organizationId: target.organizationId,
          reason: 'too_fast',
          stopUntil: new Date(Date.now() + minutes * MILLISECONDS_PER_MINUTE),
          errorCode: reading.errorCode,
          errorSubcode: reading.errorCode === null ? null : reading.errorSubcode,
        });
      },
    });
  }

  /**
   * Gate 1 before a claim: with `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening SN7, K9) the atomic
   * semaphore — its refusal is a hint, so the send goes on and Postgres's gate 2 decides (never
   * `refused` then); flag off, the advisory look (`refused` = `gate_one`). `isRecorded` — the place
   * is already in Redis (no record after the claim).
   */
  private async takeGateOne({
    scope,
    access,
    countGroup,
    hourLimit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    countGroup: InstagramSendAttemptCountGroup;
    hourLimit: number;
  }): Promise<
    { kind: 'refused' } | { kind: 'passed'; slot: InstagramGateOneSlot | null; isRecorded: boolean }
  > {
    const input = {
      scope,
      channelAccountPublicId: access.channelAccountPublicId,
      countGroup,
      hourLimit,
    };
    if (!env.FAIR_SENDING_ENABLED) {
      const isPassed = await this.dependencies.gateService.passGateOne(input);
      return isPassed ? { kind: 'passed', slot: null, isRecorded: false } : { kind: 'refused' };
    }
    const claimed = await this.dependencies.gateService.claimGateOne(input);
    return {
      kind: 'passed',
      slot: claimed.kind === 'passed' ? claimed.slot : null,
      isRecorded: true,
    };
  }

  /** Runs the claim; when it throws, the gate-1 place goes back before the error propagates. */
  private async giveBackGateOneOnError<T>({
    gateOne,
    claim,
  }: {
    gateOne: { slot: InstagramGateOneSlot | null };
    claim: () => Promise<T>;
  }): Promise<T> {
    try {
      return await claim();
    } catch (error) {
      await this.dependencies.gateService.giveBackGateOne(gateOne.slot);
      throw error;
    }
  }

  /**
   * One answer's outcome (SN4): `decideInstagramSendOutcome` with the message's tries and its
   * `connection_failures` (a sure "not sent" waits by them, with the flag or without) and, with
   * `FAIR_SENDING_ENABLED`, the deadline its jittered backoff may not pass (fix-dm-engine-hardening
   * SN8, K4; fix-never-connected-retry-and-attachment-claim).
   */
  private async decideOutcome({
    target,
    message,
    reading,
    context,
  }: {
    target: InstagramSendLaneTarget;
    message: InstagramOutgoingMessageRow;
    reading: InstagramSendErrorReading;
    context: InstagramSendTicketContext;
  }): Promise<InstagramSendOutcome> {
    const isBackoff = env.FAIR_SENDING_ENABLED && reading.group === 'never_connected';
    const retryDeadlineAt = isBackoff
      ? await this.readRetryDeadline({ target, message, context })
      : null;
    return decideInstagramSendOutcome({
      reading,
      lane: message.lane as InstagramSendLane,
      channel: message.channel as InstagramOutgoingMessageChannel | null,
      tries: message.tries,
      connectionFailures: message.connection_failures,
      retryDeadlineAt,
    });
  }

  /**
   * When a "not sent" DM may wait no longer (SN8): a direct DM — her 24-hour window less its 15
   * minutes from her last message (closed or unknown → now, so the lane's fallback applies at once);
   * a private reply — its comment's 7 days less 30 minutes; anything else `null` (only the backoff's
   * own cap).
   */
  private async readRetryDeadline({
    target,
    message,
    context,
  }: {
    target: InstagramSendLaneTarget;
    message: InstagramOutgoingMessageRow;
    context: InstagramSendTicketContext;
  }): Promise<Date | null> {
    if (message.channel === 'private_reply') {
      const commentAt = message.trigger_occurred_at ?? message.created_at;
      return new Date(commentAt.getTime() + INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS);
    }
    if (message.channel !== 'direct') return null;
    const windowFacts = await this.untilSaved({
      context,
      what: 'chat window',
      callback: () =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: () =>
            new InstagramOutgoingMessageRepository().findChatWindowFacts({
              organizationId: target.organizationId,
              contactId: message.contact_id,
            }),
        }),
    });
    // The one window rule (feat-automation-health AW3): 24 h after her last DM, or 7 days after an
    // ad-started first message, whichever is later.
    return (windowFacts == null ? null : contactChatWindowEndsAt(windowFacts)) ?? new Date();
  }

  /**
   * The next ticket of every slow-queue lane of the account (after the release's commit): a sleeping
   * or ready lane at its `next_run_at`, a stopped lane at its stop's end (its test) — so sending
   * starts again by itself (SN5). Job ids dedupe a ticket already queued.
   */
  private async scheduleLaneTickets({
    target,
    access,
    context,
  }: {
    target: InstagramSendLaneTarget;
    access: InstagramSendAccess;
    context: InstagramSendTicketContext;
  }): Promise<void> {
    const lanes = await this.untilSaved({
      context,
      what: 'lane read',
      callback: () => this.dependencies.laneService.listLanes(target),
    });
    const now = Date.now();
    for (const row of lanes ?? []) {
      if (!isSlowQueueLane(row.lane) || row.state === 'working') continue;
      const dueAt = row.state === 'stopped' ? row.stop_until : row.next_run_at;
      if (dueAt === null) continue;
      // SN10, whatever `FAIR_SENDING_ENABLED` (fix-idle-lane-test-loop): a stopped lane whose stop is
      // already over is held for the account's test, never re-ticketed at once in a loop. It is woken
      // by the test's end or the held-lane wake (flag on), or by the repair's late-lane pass once a
      // minute (flag off).
      if (row.state === 'stopped' && dueAt.getTime() <= now) continue;
      await this.enqueueQuietly(() =>
        this.producers.enqueueLaneTurn({
          organizationPublicId: target.scope.organizationPublicId,
          channelAccountPublicId: access.channelAccountPublicId,
          lane: row.lane as InstagramSlowQueueLane,
          turnNumber: row.turn_number,
          delayMilliseconds: Math.max(dueAt.getTime() - now, 0),
        }),
      );
    }
  }

  /** An enqueue after commit: a failure is logged and the repair puts the ticket back (R47). */
  private async enqueueQuietly(enqueue: () => Promise<void>): Promise<void> {
    try {
      await enqueue();
    } catch (error) {
      logger.warn(
        { error_name: (error as Error | null)?.name },
        'app.instagram_send.enqueue_failed',
      );
    }
  }
}

/**
 * The "in a row" stops read from the account's last attempts (plan §33.2 rule 3, §33.5 rule 1):
 * 3 "no answer" / "try later" in a row → `instagram_down` on every lane (5 · 10 · 20 · 40 minutes);
 * `wrong_permission` for 3 different people in a row (never a follow check or hide) → every lane
 * until the owner reconnects. `null` = no stop.
 *
 * @remarks
 * Pure — exported for its unit test.
 */
export function decideInARowStop({
  group,
  lastResults,
}: {
  group: InstagramSendResultGroup;
  lastResults: readonly { resultGroup: string; contactId: number; countGroup: string }[];
}): InstagramSendStopAction | null {
  if (group === 'wrong_permission') {
    const counted = lastResults.filter((result) => result.countGroup !== 'none');
    const last = counted.slice(0, SETTINGS.wrongPermissionPeopleInARow);
    const isInARow =
      last.length === SETTINGS.wrongPermissionPeopleInARow &&
      last.every((result) => result.resultGroup === 'wrong_permission') &&
      new Set(last.map((result) => result.contactId)).size === SETTINGS.wrongPermissionPeopleInARow;
    return isInARow
      ? { kind: 'lanes', reason: 'wrong_permission', lanes: 'all', durationMilliseconds: null }
      : null;
  }
  const last = lastResults.slice(0, SETTINGS.downInARow);
  const isDown =
    last.length === SETTINGS.downInARow &&
    last.every(
      (result) => result.resultGroup === 'no_answer' || result.resultGroup === 'try_later',
    );
  return isDown
    ? {
        kind: 'lanes',
        reason: 'instagram_down',
        lanes: 'all',
        durationMilliseconds: (stopCount) =>
          ladderStep({ ladder: SETTINGS.downStopMinutes, stopCount }) * MILLISECONDS_PER_MINUTE,
      }
    : null;
}
