import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { enqueueInstagramSendLaneTurn } from './queues/instagram-send-slow.queue.js';
import {
  addMissingInstagramSendFastMessages,
  promoteInstagramSendFastMessages,
} from './queues/instagram-send-fast.queue.js';
import { InstagramOutgoingMessageRepository } from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import type { ChannelAccountPlanStopReason } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type {
  ChannelAccountActiveStopOutput,
  ChannelAccountLanePort,
} from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import type { ChannelConnectionLanePort } from '@/domains/app/sub-domains/channel-connection/channel-connection.types.js';
import type { InstagramAccountSettingsLanePort } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.types.js';
import type {
  InstagramSendLaneRepository,
  InstagramSendLaneRow,
} from './instagram-send-lane.repository.js';
import type {
  InstagramSendStopRepository,
  InstagramSendStopRow,
} from './instagram-send-stop.repository.js';
import { pickActiveStop } from './instagram-send-lane.util.js';
import {
  FAST_LANE_SETTINGS,
  INSTAGRAM_SEND_LANES,
  INSTAGRAM_SLOW_QUEUE_LANES,
  INSTAGRAM_SEND_RECONNECT_STOP_REASONS,
  INSTAGRAM_SEND_STOP_ENDED_BY,
  type InstagramSendLane,
  type InstagramSendStopEndedBy,
  type InstagramSendStopReason,
  type InstagramSendWaitReason,
  type InstagramSlowQueueLane,
} from './instagram-sending.constants.js';
import type {
  InstagramSendLanePaceUpdate,
  InstagramSendLaneStopInput,
  InstagramSendLaneTarget,
} from './instagram-sending.types.js';

/**
 * The lanes of an Instagram channel account and their stops (feat-instagram-dm-sending routes-final
 * § 6.A — SN12, SN13, SNC10): the four lanes made at the pick, the lane steps of the connection
 * (MC6–MC8), of the channel account (routes 8–11, the break — CA4, CA5, CA7–CA9) and of route 12
 * (IA14), the error stops and their history, and the guarded turn of a lane.
 *
 * @remarks
 * Algorithm:
 * - Every method runs in its caller's organization scope and joins the caller's open unit of work
 *   (`withAppDatabaseContext` nests), so a lane step commits or rolls back with the account change
 *   it belongs to.
 * - Stops: a new error stop replaces a lane's current one only when at least as strong (the
 *   repository's guard); each stop that starts writes its history row in the same unit, and each
 *   end stamps it. The pause, the suspend and the plan stop are the channel account's (P99) — the
 *   lanes carry no copy, so a plan stop on the account and an error stop on a lane both hold.
 * - Turns: a turn is claimed only while the lane is not `working` and the ticket's turn is the
 *   lane's, so a lane is never worked by two turns; a release only while `working_turn` is the
 *   caller's.
 *
 * Failure modes: none of its own — guards that match nothing change nothing.
 *
 * Side effects: writes `app.instagram_send_lanes` and `app.instagram_send_stops`.
 *
 * Notes: implements {@link ChannelAccountLanePort}, {@link ChannelConnectionLanePort} and
 * {@link InstagramAccountSettingsLanePort}. A woken lane's next ticket is the lane-turn worker's
 * (the repair puts lanes due a turn back, ROUTE rows R37, R47): Postgres decides, the lane row is
 * marked due now.
 */
export class InstagramSendLaneService
  implements ChannelAccountLanePort, ChannelConnectionLanePort, InstagramAccountSettingsLanePort
{
  constructor(
    private readonly laneRepository: InstagramSendLaneRepository,
    private readonly stopRepository: InstagramSendStopRepository,
  ) {}

  /**
   * A newly picked account's four `ready` lanes (MC7, SN12), in the pick's commit; a reconnect or a
   * pick back keeps the rows it has — a pick back then wakes them with {@link endLoginStops}
   * (fix-reconnect-lane-wake P-D1).
   *
   * @remarks
   * Algorithm: one insert of the four rows, conflicts ignored. Failure modes: none of its own. Side
   * effects: up to four rows.
   */
  async createLanesForAccount({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<void> {
    await withAppDatabaseContext({
      scope,
      callback: () => this.laneRepository.insertLanes({ organizationId, channelAccountId }),
    });
  }

  /**
   * A disconnected account's lanes (MC8, CA8), or a plan-stopped one's (CA9), stopped with no turn;
   * with `planStopReason` the plan stop is recorded in the history (lane `all`, SN13).
   *
   * @remarks
   * Algorithm: one update of the account's lanes; the history row only when the account has no
   * open row of that plan stop. Failure modes: none of its own. Side effects: the lane rows; one
   * history row.
   */
  async stopLanes({
    scope,
    organizationId,
    channelAccountId,
    planStopReason,
  }: InstagramSendLaneTarget & {
    planStopReason?: ChannelAccountPlanStopReason | undefined;
  }): Promise<void> {
    const key = { organizationId, channelAccountId };
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.laneRepository.stopTurns(key);
        if (planStopReason === undefined) return;
        await this.recordPlanStop({ scope, organizationId, channelAccountId, planStopReason });
      },
    });
  }

  /**
   * Records a plan stop of the account in the history (lane `all`, SN13) unless one of that reason
   * is open — the lanes are not touched: a turn reads the account's plan stop (SN12, D62).
   *
   * @remarks
   * Algorithm: one read and at most one insert in the caller's unit. Failure modes: none of its own.
   * Side effects: one history row.
   */
  async recordPlanStop({
    scope,
    organizationId,
    channelAccountId,
    planStopReason,
  }: InstagramSendLaneTarget & { planStopReason: ChannelAccountPlanStopReason }): Promise<void> {
    const key = { organizationId, channelAccountId };
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        const isOpen = await this.stopRepository.hasOpenStop({
          ...key,
          lane: 'all',
          reason: planStopReason,
        });
        if (!isOpen) {
          await this.stopRepository.insertStop({
            ...key,
            lane: 'all',
            reason: planStopReason,
            stopUntil: null,
            errorCode: null,
            errorSubcode: null,
          });
        }
      },
    });
  }

  /**
   * Each lane with no error stop gets a new turn now (route 10's resume, route 11's activated
   * account, route 12's limit change — AC-2.2, AC-3.8); a plan stop the account no longer holds is
   * ended in the history (`owner`).
   *
   * @remarks
   * Algorithm: one unit — the plan-stop history end, then the wake of `stopped` / `sleeping` lanes
   * without an error stop (a `working` lane keeps its turn). Failure modes: none of its own. Side
   * effects: the lane rows; the history rows. Notes: a paused, suspended or plan-stopped account's
   * woken lane still sends nothing — every turn reads the account (SN12); an error stop and a team
   * suspend stay (AC-2.3, AC-2.7).
   */
  async wakeLanes({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<void> {
    const key = { organizationId, channelAccountId };
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        await this.stopRepository.endPlanStopsNoLongerHeld({
          ...key,
          endedBy: INSTAGRAM_SEND_STOP_ENDED_BY.OWNER,
        });
        await this.laneRepository.wake(key);
      },
    });
  }

  /**
   * Marks one idle slow or reply lane due now for a message due now and adds its turn ticket
   * (fix-instagram-automation-test-run SN1, D19): a message saved for a lane with no next run, or
   * for a lane asleep on a later message's time (the 24-hour opening rule's held DM —
   * fix-slow-lane-held-wake P-D1), leaves at once instead of waiting for the repair's minute or the
   * held time. A message dated later (a list
   * message's `wait_minutes`, a nudge) marks nothing — the lane's own turn
   * (`findEarliestWaitingNotBefore`) or the repair's idle-lane wake (WC-13) takes it when it is due,
   * so it never sets a far `next_run_at` that a message due now, saved after it, would wait behind
   * (Close review, D28). Never throws.
   *
   * @remarks
   * - **Algorithm:** `dueAt` later than now → nothing. Else one guarded write in the scope's unit
   *   ({@link InstagramSendLaneRepository.markIdleLanesDue}: only an idle lane — `ready` or
   *   `sleeping` with no stop and no next run, or asleep on `not_before` with a later next run —
   *   gets a new turn, due now); then, when it moved, one
   *   `instagram-send-slow` ticket for that turn, delayed to its `next_run_at`.
   * - **Failure modes:** a database or Redis error is logged (`app.instagram_send.enqueue_failed`)
   *   and swallowed — the repair's idle-lane and late-lane duties (WC-13) still wake the lane.
   * - **Side effects:** at most one lane row and one ticket. A lane asleep on its box, gap, hour or
   *   day limit, `working` or `stopped` is left alone: it is never woken earlier than its turn
   *   (§ 1.10), and the turn keeps the pacing (the box, the 1.5 s slow gap, the 20 s reply gap, an
   *   error stop). The old ticket of a woken lane finds a newer turn and does nothing.
   * - **Notes:** call it after the save's commit (the outgoing-message service's after-commit task).
   *   The producer is a parameter so a test can record it.
   */
  async markIdleLaneDue({
    scope,
    organizationId,
    channelAccountId,
    channelAccountPublicId,
    lane,
    dueAt,
    enqueueLaneTurn = enqueueInstagramSendLaneTurn,
  }: InstagramSendLaneTarget & {
    channelAccountPublicId: string;
    lane: InstagramSlowQueueLane;
    dueAt: Date;
    enqueueLaneTurn?: typeof enqueueInstagramSendLaneTurn;
  }): Promise<void> {
    if (dueAt.getTime() > Date.now()) return;
    try {
      const marked = await withAppDatabaseContext({
        scope,
        callback: () =>
          this.laneRepository.markIdleLanesDue({
            organizationId,
            channelAccountId,
            lanes: [lane],
            dueAt,
          }),
      });
      const now = Date.now();
      for (const row of marked) {
        await enqueueLaneTurn({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId,
          lane,
          turnNumber: row.turn_number,
          delayMilliseconds: Math.max((row.next_run_at?.getTime() ?? now) - now, 0),
        });
      }
    } catch (error) {
      logger.warn(
        { error_name: (error as Error | null)?.name, channelAccountPublicId, lane },
        'app.instagram_send.enqueue_failed',
      );
    }
  }

  /**
   * New work for an account's lanes (a broadcast's audience piece, the owner's retry — ROUTE row
   * R46): each idle slow-queue lane marked due now (D18), {@link wakeLanes}, then the next ticket
   * of each slow-queue lane that is due (`ready` or `sleeping` with its next run), so the work
   * starts without waiting for the repair.
   *
   * @remarks
   * Algorithm: one unit marks the idle slow-queue lanes (`ready` or `sleeping`, no stop, no next run
   * or asleep on `not_before` — {@link InstagramSendLaneRepository.markIdleLanesDue}) due now with a
   * new turn
   * (fix-instagram-automation-test-run D18: an idle `ready` lane is not one {@link wakeLanes}
   * moves); then the wake's unit, then one read of the lanes; per due slow-queue lane, one
   * `instagram-send-slow` ticket for its turn at its `next_run_at` (job ids dedupe a queued turn).
   * Without the account's public id (a caller that holds internal ids only) the lanes are marked due
   * and the repair adds their tickets (WC-13, R47). Each database unit runs inside
   * `runInDatabaseSlot` (a worker's database slot; absent, as is), every ticket add outside it.
   * Failure modes: a failed add is logged — the repair puts the ticket back. Side effects: the lane
   * rows; the tickets.
   */
  async wakeLaneTurns({
    scope,
    organizationId,
    channelAccountId,
    channelAccountPublicId,
    extraDelayMilliseconds = 0,
    enqueueLaneTurn = enqueueInstagramSendLaneTurn,
    runInDatabaseSlot = <T>(callback: () => Promise<T>): Promise<T> => callback(),
  }: InstagramSendLaneTarget & {
    channelAccountPublicId: string | null;
    /** Added to each ticket's delay — the plan change spreads an organization's wake (WC-37). */
    extraDelayMilliseconds?: number;
    enqueueLaneTurn?: typeof enqueueInstagramSendLaneTurn;
    /** Wraps each database unit (a worker's database slot); the queue calls run outside it. */
    runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
  }): Promise<void> {
    await runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: () =>
          this.laneRepository.markIdleLanesDue({
            organizationId,
            channelAccountId,
            lanes: INSTAGRAM_SLOW_QUEUE_LANES,
            dueAt: new Date(),
          }),
      }),
    );
    await runInDatabaseSlot(() => this.wakeLanes({ scope, organizationId, channelAccountId }));
    if (channelAccountPublicId === null) return;
    const lanes = await runInDatabaseSlot(() =>
      this.listLanes({ scope, organizationId, channelAccountId }),
    );
    const now = Date.now();
    for (const row of lanes) {
      const lane = INSTAGRAM_SLOW_QUEUE_LANES.find((name) => name === row.lane);
      if (lane === undefined || (row.state !== 'ready' && row.state !== 'sleeping')) continue;
      if (row.next_run_at === null) continue;
      try {
        await enqueueLaneTurn({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId,
          lane,
          turnNumber: row.turn_number,
          delayMilliseconds: Math.max(row.next_run_at.getTime() - now, 0) + extraDelayMilliseconds,
        });
      } catch (error) {
        logger.warn(
          { error_name: (error as Error | null)?.name, channelAccountPublicId, lane },
          'app.instagram_send.enqueue_failed',
        );
      }
    }
  }

  /**
   * Wakes held fast messages and the account's lanes: a contact's (fix-instagram-automation-test-run
   * SN7 — once her conversation is released, her waiting fast messages' held tickets run now instead
   * of the 5-minute `conversation_taken` delay or the repair) or, with no contact, the account's due
   * ones (fix-instagram-access-wake F3 — once route 154's `on` ends an `access_off` stop, the fast
   * tickets that met the stop and were dropped are re-ticketed instead of waiting for the repair).
   * Never throws.
   *
   * @remarks
   * - **Algorithm:** one read of the waiting fast messages on the account (oldest first, at most
   *   `FAST_LANE_SETTINGS.contactHeldWakeMax`) in the caller's scope — with `contactId`, hers
   *   whatever their `not_before`; without, the account's due now only (`not_before` null or
   *   ≤ now; a later-dated one keeps its own delayed ticket, any above the cap stays with the
   *   repair); with `contactId`, each `delayed` ticket promoted (`promoteInstagramSendFastMessages`)
   *   — without, none is (the stop dropped its tickets; a `delayed` one waits for another reason, a
   *   hold or a limit, and keeps its wait); then `addMissingInstagramSendFastMessages` for the
   *   tickets it did not promote only — a queued one is only counted, a lost or finished one is
   *   added under the same id (its `asks` and `tries`); a promoted one is not looked up twice; then
   *   {@link wakeLaneTurns} for the account. Each
   *   database unit runs inside `runInDatabaseSlot` (the upkeep's slot), every queue call outside
   *   it.
   * - **Failure modes:** every error (database, Redis) is logged
   *   (`app.instagram_send.held_wake_failed`) and swallowed — the held ticket's own delay and the
   *   repair (WC-13) still send them; a ticket's claim takes a `waiting` row once, so a duplicate
   *   ticket sends nothing twice.
   * - **Side effects:** fast-queue jobs promoted or added; the lane rows and their turn tickets.
   * - **Notes:** call it after the commit that freed the messages (the release, the stop's end —
   *   the claim re-reads them). The queue producers are parameters so a test can record them.
   */
  async wakeContactHeldMessages({
    scope,
    organizationId,
    channelAccountId,
    channelAccountPublicId,
    contactId,
    promoteFastMessages = promoteInstagramSendFastMessages,
    addFastMessages = addMissingInstagramSendFastMessages,
    enqueueLaneTurn = enqueueInstagramSendLaneTurn,
    runInDatabaseSlot = <T>(callback: () => Promise<T>): Promise<T> => callback(),
  }: InstagramSendLaneTarget & {
    channelAccountPublicId: string;
    /** The released contact; absent → the account's due waiting fast messages (the access-on wake). */
    contactId?: number | undefined;
    promoteFastMessages?: typeof promoteInstagramSendFastMessages;
    addFastMessages?: typeof addMissingInstagramSendFastMessages;
    enqueueLaneTurn?: typeof enqueueInstagramSendLaneTurn;
    /** Wraps each database unit (a worker's database slot); the queue calls run outside it. */
    runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
  }): Promise<void> {
    try {
      const held = await runInDatabaseSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: (databaseHandle) =>
            new InstagramOutgoingMessageRepository(databaseHandle).listWaitingFastMessages({
              organizationId,
              channelAccountId,
              contactId,
              dueBy: contactId === undefined ? new Date() : undefined,
              limit: FAST_LANE_SETTINGS.contactHeldWakeMax,
            }),
        }),
      );
      if (held.length > 0) {
        const tickets = held.map((row) => ({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId: row.channel_account_public_id,
          instagramMessagePublicId: row.public_id,
          automationRunStartedAt: row.automation_run_started_at.toISOString(),
          tries: row.tries,
          reopenCount: row.asks,
        }));
        // Account-wide (F3, pre-merge review M1): the stop dropped those tickets, so only a lost or
        // finished one is added; a `delayed` one waits for another reason (a hold, a limit) and is
        // left alone — promoted, it would run early, be refused and restart its wait.
        const notPromoted =
          contactId === undefined ? tickets : (await promoteFastMessages(tickets)).notPromoted;
        if (notPromoted.length > 0) await addFastMessages(notPromoted);
      }
    } catch (error) {
      logger.warn(
        { error_name: (error as Error | null)?.name, channelAccountPublicId, lane: 'fast' },
        'app.instagram_send.held_wake_failed',
      );
    }
    try {
      await this.wakeLaneTurns({
        scope,
        organizationId,
        channelAccountId,
        channelAccountPublicId,
        enqueueLaneTurn,
        runInDatabaseSlot,
      });
    } catch (error) {
      logger.warn(
        { error_name: (error as Error | null)?.name, channelAccountPublicId },
        'app.instagram_send.held_wake_failed',
      );
    }
  }

  /**
   * The stop holding most of the account's lanes (1B.6 `active_stop`), or `null`.
   *
   * @remarks
   * Algorithm: one read of the four lanes, then {@link pickActiveStop}. Failure modes: none. Side
   * effects: none.
   */
  async readActiveStop({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<ChannelAccountActiveStopOutput | null> {
    const lanes = await this.listLanes({ scope, organizationId, channelAccountId });
    return pickActiveStop(lanes);
  }

  /**
   * A reconnected account's reconnect stops ended — `login_expired`, `account_not_shared`,
   * `wrong_permission` (MC6, SN5) — and its lanes given a turn again; also an account the pick
   * brings back from `revoked` (fix-reconnect-lane-wake P-D1).
   *
   * @remarks
   * Algorithm: one unit — the lanes' stops of those groups ended, their history ended (`owner`),
   * then the wake. Failure modes: none of its own. Side effects: the lane and history rows.
   */
  async endLoginStops({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<void> {
    await this.endLaneStops({
      scope,
      organizationId,
      channelAccountId,
      reasons: INSTAGRAM_SEND_RECONNECT_STOP_REASONS,
      endedBy: INSTAGRAM_SEND_STOP_ENDED_BY.OWNER,
    });
    await this.wakeLanes({ scope, organizationId, channelAccountId });
  }

  /**
   * The break's stop (CA4, SN5): every lane of the account stopped until the owner reconnects.
   *
   * @remarks
   * Algorithm: {@link startLaneStop} on all four lanes with no end. Failure modes: none of its own.
   * Side effects: the lane rows; one history row.
   */
  async startBrokenAccountStop({
    scope,
    organizationId,
    channelAccountId,
    reason,
  }: InstagramSendLaneTarget & {
    reason: 'login_expired' | 'account_not_shared' | 'wrong_permission';
  }): Promise<void> {
    await this.startLaneStop({
      scope,
      organizationId,
      channelAccountId,
      lanes: 'all',
      reason,
      stopUntil: null,
    });
  }

  /**
   * Starts an error stop on some or all of an account's lanes (SN5, SN13) and returns the lanes it
   * now holds — a lane already holding a stronger stop keeps it.
   *
   * @remarks
   * Algorithm: one unit — the guarded stop update; then the open history rows of the same group on
   * the lanes that took it (and `all` when every lane did) ended now, `test` — a send's answer
   * replaced them (fix-stop-history-replace P-D1); then one history row (lane `all` when every lane
   * took it, else one per lane that did), starting the moment the old ones ended. Failure modes: none
   * of its own. Side effects: the lane and history rows. Notes: the stop groups' rules (which answer
   * stops what, for how long) are the send core's (ROUTE row R42); a stronger group replacing a
   * weaker one leaves the weaker row open, as before (P-D4).
   */
  async startLaneStop({
    scope,
    organizationId,
    channelAccountId,
    lanes,
    reason,
    stopUntil,
    errorCode = null,
    errorSubcode = null,
  }: InstagramSendLaneStopInput): Promise<InstagramSendLane[]> {
    const key = { organizationId, channelAccountId };
    const targetLanes = lanes === 'all' ? INSTAGRAM_SEND_LANES : lanes;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const stopped = await this.laneRepository.startStop({
          ...key,
          lanes: targetLanes,
          reason,
          stopUntil,
          errorCode,
          errorSubcode,
        });
        const isEveryLane = stopped.length === INSTAGRAM_SEND_LANES.length;
        const historyLanes = isEveryLane ? (['all'] as const) : stopped;
        // The next stop of the same group on these lanes (the ladder's next step) replaces their
        // open row: it ends now, when the new row starts (fix-stop-history-replace P-D1). An `all`
        // row ends only when every lane took the new stop — else it still holds the other lanes.
        await this.stopRepository.endOpenStops({
          ...key,
          reasons: [reason],
          lanes: isEveryLane ? ['all', ...stopped] : stopped,
          endedBy: INSTAGRAM_SEND_STOP_ENDED_BY.TEST,
        });
        for (const lane of historyLanes) {
          await this.stopRepository.insertStop({
            ...key,
            lane,
            reason,
            stopUntil,
            errorCode,
            errorSubcode,
          });
        }
        return stopped;
      },
    });
  }

  /**
   * Starts one error stop on every lane of every account of the organization
   * (fix-dm-engine-hardening SN9, K7: Meta's app limit met by one of its accounts stops that
   * organization, never the platform). Answers how many accounts took it.
   *
   * @remarks
   * Algorithm: one unit — the organization's accounts with lanes, then {@link startLaneStop}'s
   * guarded update and history for each (a stronger stop on a lane wins). Failure modes: none of
   * its own. Side effects: the lane and history rows.
   */
  async startOrganizationLaneStop({
    scope,
    organizationId,
    reason,
    stopUntil,
    errorCode = null,
    errorSubcode = null,
  }: Omit<InstagramSendLaneStopInput, 'channelAccountId' | 'lanes'>): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const channelAccountIds =
          await this.laneRepository.listOrganizationChannelAccountIds(organizationId);
        let stoppedAccounts = 0;
        for (const channelAccountId of channelAccountIds) {
          const stopped = await this.startLaneStop({
            scope,
            organizationId,
            channelAccountId,
            lanes: 'all',
            reason,
            stopUntil,
            errorCode,
            errorSubcode,
          });
          if (stopped.length > 0) stoppedAccounts += 1;
        }
        return stoppedAccounts;
      },
    });
  }

  /**
   * Ends an account's error stops of these groups (a reconnect, a passed test, the stop's time) and
   * stamps their history; returns the lanes it freed.
   *
   * @remarks
   * Algorithm: one unit — the guarded lane update, then the history end. Failure modes: none of its
   * own. Side effects: the lane and history rows.
   */
  async endLaneStops({
    scope,
    organizationId,
    channelAccountId,
    reasons,
    endedBy,
  }: InstagramSendLaneTarget & {
    reasons: readonly InstagramSendStopReason[];
    endedBy: InstagramSendStopEndedBy;
  }): Promise<InstagramSendLane[]> {
    const key = { organizationId, channelAccountId };
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const freed = await this.laneRepository.endStops({ ...key, reasons });
        await this.stopRepository.endOpenStops({ ...key, reasons, endedBy });
        return freed;
      },
    });
  }

  /**
   * Claims one turn of a lane for a ticket (plan §28.1) — `null` when the ticket is stale, the lane
   * is already worked or it holds an error stop.
   *
   * @remarks
   * Algorithm: one guarded update with a lease. Failure modes: none of its own. Side effects: the
   * lane row. Notes: the turn itself (the account's pause, suspend and plan stop, the box, the pick)
   * is the lane-turn worker's (ROUTE rows R37, R42).
   */
  async claimLaneTurn({
    scope,
    organizationId,
    channelAccountId,
    lane,
    turnNumber,
    leaseSeconds,
  }: InstagramSendLaneTarget & {
    lane: InstagramSendLane;
    turnNumber: number;
    leaseSeconds: number;
  }): Promise<InstagramSendLaneRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.laneRepository.claimTurn({
          organizationId,
          channelAccountId,
          lane,
          turnNumber,
          leaseSeconds,
        }),
    });
  }

  /**
   * Releases a worked turn (plan §28.1): the lane sleeps until `nextRunAt` with the next turn — or
   * stays stopped when a stop started meanwhile. `null` when the turn is no longer the caller's.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: the lane row.
   */
  async releaseLaneTurn({
    scope,
    organizationId,
    channelAccountId,
    lane,
    workingTurn,
    nextRunAt,
    isHeld,
    waitReason,
    paceUpdate,
  }: InstagramSendLaneTarget & {
    lane: InstagramSendLane;
    workingTurn: number;
    /** `null` = no next run until a wake. */
    nextRunAt: Date | null;
    /** The account holds the lane (pause, suspend, plan stop): `stopped`. */
    isHeld?: boolean | undefined;
    waitReason?: InstagramSendWaitReason | null | undefined;
    /** The lane's pace columns after a send (box, last send, mix place — R43). */
    paceUpdate?: InstagramSendLanePaceUpdate | undefined;
  }): Promise<InstagramSendLaneRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.laneRepository.releaseTurn({
          organizationId,
          channelAccountId,
          lane,
          workingTurn,
          nextRunAt,
          isHeld: isHeld ?? false,
          waitReason: waitReason ?? null,
          paceUpdate,
        }),
    });
  }

  /**
   * The account's open stop history rows, oldest first (route 63's stop start times).
   *
   * @remarks
   * Algorithm: one read. Failure modes: none. Side effects: none.
   */
  async listOpenStops({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<InstagramSendStopRow[]> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.stopRepository.listOpenByAccount({ organizationId, channelAccountId }),
    });
  }

  /**
   * The account's four lanes, slow first.
   *
   * @remarks
   * Algorithm: one read. Failure modes: none. Side effects: none.
   */
  async listLanes({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<InstagramSendLaneRow[]> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.laneRepository.listByAccount({ organizationId, channelAccountId }),
    });
  }
}
