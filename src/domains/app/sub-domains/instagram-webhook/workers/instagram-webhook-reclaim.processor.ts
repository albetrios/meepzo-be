import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES } from '@/shared/constants/instagram.constants.js';
import { env } from '@/shared/config/env.config.js';
import { setInstagramWebhookIntakeOldestWaitingSeconds } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS,
  type InstagramWebhookEventIntakeGroup,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  createRetentionInstagramWebhookEventRepository,
  createWorkerInstagramWebhookEventRepository,
  type InstagramWebhookDueFailedEvent,
  type InstagramWebhookStuckAccount,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import {
  INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES,
  INSTAGRAM_WEBHOOK_EVENT_RETRY_BATCH_SIZE,
  INSTAGRAM_WEBHOOK_EVENT_RETRY_MAX_AGE_DAYS,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import type { InstagramWebhookIntakeEnqueue } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';
import { instagramWebhookEventClaimOrder } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  enqueueInstagramWebhookIntake,
  type InstagramCommentIntakeRaiseResult,
  raiseAgedInstagramCommentIntakeJobs,
} from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import {
  INSTAGRAM_WEBHOOK_RECLAIM_BATCH_SIZE,
  INSTAGRAM_WEBHOOK_RECLAIM_JOB_NAME,
} from './instagram-webhook-reclaim.constants.js';

/**
 * What one stuck-event pick-up did.
 *
 * @remarks
 * - **Algorithm:** `listedCount` (account, kind group) pairs had a stuck event; `addedCount` intake adds were sent
 *   (an add for an account whose job is still live is a no-op in BullMQ — the deduplication);
 *   `failedAddCount` adds Redis refused; `retriedEventCount` due `failed` events went back to
 *   `received` (the hourly retry, WH21) and `endedRetryCount` lost their retry time for good (their
 *   trigger is 7 days old); `raisedCommentJobCount` waiting comment intake jobs older than
 *   `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` went to the messages' priority and `failedRaiseCount`
 *   raises failed (fix-instagram-pipeline-tuning T3, WC-2).
 * - **Failure modes:** none — a return shape.
 * - **Side effects:** none.
 * - **Notes:** logged as `app.instagram_webhook.reclaim_completed`; a `listedCount` at
 *   {@link INSTAGRAM_WEBHOOK_RECLAIM_BATCH_SIZE} means more wait for the next minute.
 */
export interface InstagramWebhookReclaimResult {
  listedCount: number;
  addedCount: number;
  failedAddCount: number;
  retriedEventCount: number;
  endedRetryCount: number;
  raisedCommentJobCount: number;
  failedRaiseCount: number;
}

/** One (account, kind group) the pick-up hands to intake. */
interface IntakeTarget {
  organizationPublicId: string;
  channelAccountPublicId: string;
  intakeGroup: InstagramWebhookEventIntakeGroup;
}

/**
 * The hourly retry of `failed` events (WH17, WH21): the due ones read across organizations, then
 * each organization's rows changed in its own scope — back to `received` while the trigger is under
 * {@link INSTAGRAM_WEBHOOK_EVENT_RETRY_MAX_AGE_DAYS} days old, else the retry time emptied. Returns
 * the (account, kind group) pairs to hand to intake.
 */
async function retryDueFailedEvents(
  result: InstagramWebhookReclaimResult,
): Promise<IntakeTarget[]> {
  const due = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionInstagramWebhookEventRepository(databaseHandle).listDueFailedEvents({
      limit: INSTAGRAM_WEBHOOK_EVENT_RETRY_BATCH_SIZE,
    }),
  );
  const byOrganization = new Map<string, InstagramWebhookDueFailedEvent[]>();
  for (const event of due) {
    const events = byOrganization.get(event.organizationPublicId) ?? [];
    events.push(event);
    byOrganization.set(event.organizationPublicId, events);
  }
  const retryUntilAfter = new Date(
    Date.now() - INSTAGRAM_WEBHOOK_EVENT_RETRY_MAX_AGE_DAYS * MILLISECONDS_PER_DAY,
  );
  const targets = new Map<string, IntakeTarget>();
  for (const [organizationPublicId, events] of byOrganization) {
    const { retried, endedCount } = await runOrganizationScopedWorkerJob({
      job: { organizationPublicId },
      processor: (databaseHandle) =>
        createWorkerInstagramWebhookEventRepository(databaseHandle).retryDueFailedEvents({
          events,
          retryUntilAfter,
        }),
    });
    result.retriedEventCount += retried.length;
    result.endedRetryCount += endedCount;
    const accountOf = new Map(events.map((event) => [event.eventId, event.channelAccountPublicId]));
    for (const { eventId, intakeGroup } of retried) {
      const channelAccountPublicId = accountOf.get(Number(eventId));
      if (channelAccountPublicId === undefined) continue;
      targets.set(`${channelAccountPublicId}|${intakeGroup}`, {
        organizationPublicId,
        channelAccountPublicId,
        intakeGroup,
      });
    }
  }
  return [...targets.values()];
}

/**
 * The (account, kind group) pairs whose events are stuck. With `SCALED_SWEEPS_ENABLED`
 * (fix-dm-engine-hardening WH10, F22): the indexed due scan of each group's oldest waiting event,
 * which also sets the oldest waiting event's age per kind group
 * (`instagram_webhook_intake_oldest_waiting_seconds`) — and, with `FAIR_SENDING_ENABLED` (WH2), looks
 * past a leased message head to the account's other conversations; else the launch's aggregate
 * read.
 */
async function listStuckAccounts(): Promise<InstagramWebhookStuckAccount[]> {
  const read = {
    stuckAfterMinutes: INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES,
    leaseMinutes: INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES,
    limit: INSTAGRAM_WEBHOOK_RECLAIM_BATCH_SIZE,
  };
  if (!env.SCALED_SWEEPS_ENABLED) {
    return runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionInstagramWebhookEventRepository(databaseHandle).listAccountsWithStuckEvents(
        read,
      ),
    );
  }
  // WH2: with messages claimed per conversation, a leased head does not hide another conversation.
  const isMessagesPerConversation =
    instagramWebhookEventClaimOrder('messages') === 'conversation_head';
  const { stuck, oldestWaitingSecondsByGroup } = await runGlobalRetentionWorkerJob(
    (databaseHandle) =>
      createRetentionInstagramWebhookEventRepository(databaseHandle).scanWaitingHeads({
        ...read,
        isMessagesPerConversation,
      }),
  );
  setInstagramWebhookIntakeOldestWaitingSeconds(
    Object.fromEntries(
      INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS.map((intakeGroup) => [
        intakeGroup,
        oldestWaitingSecondsByGroup[intakeGroup] ?? 0,
      ]),
    ),
  );
  return stuck;
}

/**
 * The stuck-event pick-up (feat-instagram-dm-sending § 5.A WH17, worker-changes WC-12): every
 * minute, (1) hands each Instagram account's kind group whose events still wait back to intake — the
 * recovery for an intake add the receiver lost (WH9 step 8) and for a job that crashed mid-event —
 * and (2) sends the `failed` events whose hourly retry is due back to `received` (WH21), then (3)
 * raises every comment intake job at the comments' normal priority (5) waiting longer than
 * `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) to the messages' priority, and a flooded account's at 10
 * waiting longer than `INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES` (10) to the tail of that
 * priority (fix-instagram-pipeline-tuning T3, P-D7, WC-2; fix-webhook-intake-load P-D7–P-D9,
 * narrowing P-D12).
 *
 * @remarks
 * - **Algorithm:** (1) one read across organizations under `runGlobalRetentionWorkerJob` (the
 *   events and channel accounts policies' sweep arm, `USING` only — it reads ids and can change
 *   nothing, WH3) — with `SCALED_SWEEPS_ENABLED` an indexed scan of each group's oldest waiting
 *   event that also exports its age (fix-dm-engine-hardening WH10): the accounts of live organizations with an event still `received` or `queued`
 *   more than {@link INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES} minute after it arrived and
 *   not claimed in {@link INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES} (intake's lease), oldest
 *   waiting first, at most {@link INSTAGRAM_WEBHOOK_RECLAIM_BATCH_SIZE} (account, kind group)
 *   pairs. (2) the due `failed` events (`next_attempt_at` passed), read the same way, then changed
 *   per organization in its own job scope: back to `received` with the tries from 0 while the
 *   comment or message is under 7 days old, else the retry time emptied (it stays `failed`). Then,
 *   with every context closed, one intake add per pair (`intake-<kind>`); each job works inside its
 *   own organization's scope (`organizationPublicId`). (3) `raiseAgedInstagramCommentIntakeJobs`:
 *   the queue's waiting `intake-comments` jobs at priority 5 added over 2 minutes ago → the head
 *   of priority 1, and at priority 10 over 10 minutes ago → its tail — and the waiting
 *   `intake-tag-events` jobs by the same ages, always to the tail (fix-tag-intake-ageing) — so a
 *   stream of DM and Live intake jobs cannot starve comments or tag events; no database read.
 * - **Failure modes:** a failed read or write throws to BullMQ (the next minute reads again; a
 *   retried event already `received` is then a stuck one); a failed add is logged
 *   (`app.instagram_webhook.reclaim_enqueue_failed`) and the account is found again next minute; a
 *   failed raise is logged and skipped (`app.instagram_webhook.comment_intake_raise_failed`, or
 *   `app.instagram_webhook.comment_intake_raise_read_failed` when the waiting set cannot be read) —
 *   the job keeps its priority until the next minute, and the pick-up still succeeds.
 * - **Side effects:** intake jobs; the retried events' status — intake claims and marks them; the
 *   raised comment jobs' priority.
 * - **Notes:** a repeatable job on the intake queue (`scheduler.ts`), run by the intake
 *   worker — no worker or connection budget of its own (the `reclaim-pending-user-data-exports`
 *   pattern). Safe to run twice: an add for an account whose job waits or runs is dropped or kept
 *   as its one follow-up, an event claimed in the last 5 minutes is not counted, and a retried
 *   event is changed once (its due time is re-checked). A `failed` event gets 5 more tries an hour
 *   after each 5th failure, so it is tried about every hour until its trigger is 7 days old.
 */
export async function runInstagramWebhookReclaimJob({
  requestId = INSTAGRAM_WEBHOOK_RECLAIM_JOB_NAME,
  enqueue = enqueueInstagramWebhookIntake,
  raiseAgedCommentIntake = raiseAgedInstagramCommentIntakeJobs,
}: {
  /** The pick-up job's id, carried on the jobs it adds for log correlation. */
  requestId?: string | undefined;
  enqueue?: InstagramWebhookIntakeEnqueue | undefined;
  /** The aged comment intake raise (T3, WC-2); unit tests pass a fake. */
  raiseAgedCommentIntake?: (() => Promise<InstagramCommentIntakeRaiseResult>) | undefined;
} = {}): Promise<InstagramWebhookReclaimResult> {
  const accounts = await listStuckAccounts();
  const result: InstagramWebhookReclaimResult = {
    listedCount: accounts.length,
    addedCount: 0,
    failedAddCount: 0,
    retriedEventCount: 0,
    endedRetryCount: 0,
    raisedCommentJobCount: 0,
    failedRaiseCount: 0,
  };
  const retried = await retryDueFailedEvents(result);
  const targets = new Map<string, IntakeTarget>();
  for (const target of [...accounts, ...retried]) {
    targets.set(`${target.channelAccountPublicId}|${target.intakeGroup}`, target);
  }
  for (const { organizationPublicId, channelAccountPublicId, intakeGroup } of targets.values()) {
    try {
      await enqueue({
        organizationPublicId,
        channelAccountPublicId,
        intakeKind: intakeGroup,
        requestId,
      });
      result.addedCount += 1;
    } catch (error) {
      result.failedAddCount += 1;
      logger.warn(
        {
          organizationPublicId,
          channelAccountPublicId,
          intakeGroup,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_webhook.reclaim_enqueue_failed',
      );
    }
  }
  try {
    const raised = await raiseAgedCommentIntake();
    result.raisedCommentJobCount = raised.raisedCount;
    result.failedRaiseCount = raised.failedRaiseCount;
  } catch (error) {
    result.failedRaiseCount += 1;
    logger.warn(
      { errorName: error instanceof Error ? error.name : typeof error },
      'app.instagram_webhook.comment_intake_raise_read_failed',
    );
  }
  if (
    result.listedCount > 0 ||
    result.retriedEventCount > 0 ||
    result.endedRetryCount > 0 ||
    result.raisedCommentJobCount > 0 ||
    result.failedRaiseCount > 0
  ) {
    logger.info(result, 'app.instagram_webhook.reclaim_completed');
  }
  return result;
}
