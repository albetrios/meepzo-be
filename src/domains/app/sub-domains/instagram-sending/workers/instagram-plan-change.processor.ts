import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { BILLING_FRONTEND_PATH } from '@/domains/billing/sub-domains/subscription/workers/subscription-plan-state-check.constants.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { PLAN_STATE_CHANGE } from '@/domains/billing/sub-domains/subscription/events/subscription.events.js';
import { can } from '@/domains/billing/sub-domains/entitlement/entitlement-snapshot.util.js';
import type { EntitlementSnapshot } from '@/domains/billing/sub-domains/entitlement/entitlement.types.js';
import type { AutomationService } from '@/domains/app/sub-domains/automation/automation.service.js';
import type { AutomationBackfillService } from '@/domains/app/sub-domains/automation/automation-backfill/automation-backfill.service.js';
import type { BroadcastService } from '@/domains/app/sub-domains/broadcast/broadcast.service.js';
import type { ChannelAccountPlanStopReason } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { ChannelAccountPlanStopMove } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { INSTAGRAM_PLAN_WAKE_SPREAD_MINUTES } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import type {
  InstagramPlanChangeReason,
  InstagramPlanChangeTaskInput,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-plan-change.job.schema.js';

/** The changes that may bring "not in your plan" accounts back (a move up, BL8). */
const MOVE_UP_CHANGES: ReadonlySet<InstagramPlanChangeReason> = new Set([
  PLAN_STATE_CHANGE.UPGRADED,
  PLAN_STATE_CHANGE.RESUMED,
  PLAN_STATE_CHANGE.TRIAL_STARTED,
]);

/** The changes that turn off the plan switches the new plan lacks (a move down, P83). */
const MOVE_DOWN_CHANGES: ReadonlySet<InstagramPlanChangeReason> = new Set([
  PLAN_STATE_CHANGE.MOVED_DOWN,
  PLAN_STATE_CHANGE.TRIAL_ENDED,
]);

/**
 * How much a plan stop holds (CA3): a stop holds (1), none (0) — no stop ranks above another since
 * nothing writes `plan_limit` any more (change-flowdm-no-limits IS7).
 */
function stopStrength(reason: ChannelAccountPlanStopReason | null): number {
  return reason === null ? 0 : 1;
}

/**
 * Whether the move left the account's lanes freer than before — then they are woken (WC-37).
 *
 * @remarks
 * Algorithm: none < any plan stop (change-flowdm-no-limits IS7: a stored `plan_limit` ending, the
 * month wake's drain, wakes the lanes). Failure modes: none — pure. Side effects: none.
 */
export function isWeakerPlanStop(move: Pick<ChannelAccountPlanStopMove, 'from' | 'to'>): boolean {
  return stopStrength(move.to) < stopStrength(move.from);
}

/**
 * The services the plan change drives (WC-37, WC-38): the accounts' plan stops (1B), the lanes'
 * wake (6), the broadcasts (7) and the past-comment reads (4.C).
 *
 * @remarks
 * Structural picks of the app container's services; built by the app container (`app.tasks.ts`).
 */
export interface InstagramPlanChangeServices {
  channelAccountService: Pick<ChannelAccountService, 'applyOrganizationPlanStops'>;
  laneService: Pick<InstagramSendLaneService, 'wakeLaneTurns'>;
  broadcastService: Pick<BroadcastService, 'cancelBroadcastsForPlanFeatureOff'>;
  automationBackfillService: Pick<AutomationBackfillService, 'failOpenBackfillsForPlanFeatureOff'>;
  /** The move down's "steps off on your plan" count (AC-23.8); absent — no notice (a test plug). */
  automationService?: Pick<AutomationService, 'countAutomationsWithQuestionStepsOn'> | undefined;
}

/**
 * What one plan change did.
 *
 * @remarks
 * Algorithm: counts of the moved and woken accounts, the cancelled broadcasts and failed reads.
 * Failure modes: none — a value. Side effects: none. Notes: logged as `app.plan_change.completed`.
 */
export interface InstagramPlanChangeResult {
  change: InstagramPlanChangeReason;
  movedCount: number;
  wokenCount: number;
  cancelledBroadcastCount: number;
  failedBackfillCount: number;
  /** The automations named in the move down's notice (0 — no notice). */
  questionStepsOffCount: number;
}

/**
 * Runs one plan change or month wake (routes-final § 8 BL8, § 6 SN8, SNC7 — WC-37, WC-38, ROUTE row
 * R52) for the job's organization.
 *
 * @remarks
 * - **Algorithm:** in the job's organization scope, each unit of work in a database slot:
 *   (1) the accounts' plan stops put in line with the plan now
 *   (`ChannelAccountService.applyOrganizationPlanStops` — the accounts over the limit take
 *   `plan_downgrade`, the kept ones and then the oldest connected stay; a move up lets
 *   `plan_downgrade` accounts back up to the new limit; every account in the plan takes the
 *   organization's own stop: `plan_ended` while the plan has ended, else none — a stored
 *   `plan_limit` ends, change-flowdm-no-limits IS6) — over one entitlement snapshot resolved there, whose switches this
 *   job reads with `can()` (change-plan-gates AP1, P24); (2) on a move down or a trial end, exactly
 *   the switches the new plan lacks (P83): `broadcasts` off → scheduled and waiting broadcasts `cancelled` ·
 *   `plan_feature_off`; `past_comments` off → unfinished reads `failed` · `plan_feature_off`. The
 *   email and phone asks and the other PRO parts are read per job by the engine and the lanes
 *   (AUC10), so they need no step; segments stay saved. (3) After those commits, the lanes of each
 *   account whose stop got weaker are woken, their tickets spread over
 *   {@link INSTAGRAM_PLAN_WAKE_SPREAD_MINUTES} minutes.
 * - **Failure modes:** a database error propagates (the task's one attempt, then the dead letter);
 *   the 15-minute backup and the month wake run it again. A failed ticket add is logged by the lane
 *   service — the repair puts it back.
 * - **Side effects:** the account rows, the lanes' stops and history, the broadcasts, the reads,
 *   the lane tickets.
 * - **Notes:** safe to run twice — the second run changes nothing. Waiting messages stay waiting
 *   while `plan_ended` holds and still expire by the 7-day rule (AC-11.10).
 */
export async function runInstagramPlanChangeTask({
  services,
  organizationPublicId,
  taskInput,
  runInDatabaseSlot,
}: {
  services: InstagramPlanChangeServices;
  organizationPublicId: string;
  taskInput: InstagramPlanChangeTaskInput;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramPlanChangeResult> {
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
  const { organizationId, entitlement, moves } = await runInDatabaseSlot(() =>
    services.channelAccountService.applyOrganizationPlanStops({
      scope,
      keptChannelAccountPublicIds: taskInput.keptChannelAccountPublicIds,
      mayActivate: MOVE_UP_CHANGES.has(taskInput.change),
    }),
  );
  let cancelledBroadcastCount = 0;
  let failedBackfillCount = 0;
  if (MOVE_DOWN_CHANGES.has(taskInput.change)) {
    if (!can({ snapshot: entitlement, key: 'broadcasts' })) {
      cancelledBroadcastCount = await runInDatabaseSlot(() =>
        services.broadcastService.cancelBroadcastsForPlanFeatureOff({ scope, organizationId }),
      );
    }
    if (!can({ snapshot: entitlement, key: 'past_comments' })) {
      failedBackfillCount = await runInDatabaseSlot(() =>
        services.automationBackfillService.failOpenBackfillsForPlanFeatureOff({
          scope,
          organizationId,
        }),
      );
    }
  }
  const questionStepsOffCount = MOVE_DOWN_CHANGES.has(taskInput.change)
    ? await runInDatabaseSlot(() =>
        tellQuestionStepsOff({
          services,
          scope,
          organizationId,
          entitlement,
        }),
      )
    : 0;
  const woken = moves.filter((move) => isWeakerPlanStop(move));
  const spreadMilliseconds = INSTAGRAM_PLAN_WAKE_SPREAD_MINUTES * MILLISECONDS_PER_MINUTE;
  for (const [index, move] of woken.entries()) {
    await runInDatabaseSlot(() =>
      services.laneService.wakeLaneTurns({
        scope,
        organizationId,
        channelAccountId: move.channelAccountId,
        channelAccountPublicId: move.channelAccountPublicId,
        extraDelayMilliseconds: Math.floor((index * spreadMilliseconds) / woken.length),
      }),
    );
  }
  const result: InstagramPlanChangeResult = {
    change: taskInput.change,
    movedCount: moves.length,
    wokenCount: woken.length,
    cancelledBroadcastCount,
    failedBackfillCount,
    questionStepsOffCount,
  };
  logger.info({ organizationPublicId, ...result }, 'app.plan_change.completed');
  return result;
}

/**
 * The move down's notice (WC-38 "the owner, notice and email once"; plan §10 line 26, AC-23.8):
 * "Moved to Free: email and phone steps are off in 3 automations" — once per move.
 *
 * @remarks
 * - **Algorithm:** only when the new plan lacks the email or the phone ask; the automations (not
 *   deleted, any status) with either step on are counted; none — nothing is told. Else one
 *   `subscription.updated` notice of the `billing` kind (Owner and Admin, the email always on),
 *   keyed `plan-moved-down:<plan>:<UTC day>` so a repeated task (a replayed event, the job's one
 *   retry) tells nothing twice.
 * - **Failure modes:** a read or notify failure propagates (the task fails; the stops are already
 *   committed and a re-run changes nothing but the notice).
 * - **Side effects:** notification and outbox rows.
 * - **Notes:** the steps stay saved; the engine skips them per job (AUC10).
 */
async function tellQuestionStepsOff({
  services,
  scope,
  organizationId,
  entitlement,
}: {
  services: InstagramPlanChangeServices;
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  /** The change's one entitlement snapshot (P24): the asks' switches and the plan's name. */
  entitlement: EntitlementSnapshot;
}): Promise<number> {
  if (services.automationService === undefined) return 0;
  if (
    can({ snapshot: entitlement, key: 'email_ask' }) &&
    can({ snapshot: entitlement, key: 'phone_ask' })
  ) {
    return 0;
  }
  const planName = entitlement.plan?.name ?? null;
  const count = await services.automationService.countAutomationsWithQuestionStepsOn({
    scope,
    organizationId,
  });
  if (count === 0) return 0;
  await notifyOrganizationKind({
    scope,
    type: 'subscription.updated',
    copy: { key: 'planMovedDownQuestionStepsOff', values: { planName: planName ?? '', count } },
    dedupeKey: `plan-moved-down:${planName ?? 'none'}:${new Date().toISOString().slice(0, 10)}`,
    actionPath: BILLING_FRONTEND_PATH,
    data: { automations_count: count, plan_name: planName },
  });
  return count;
}
