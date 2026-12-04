import { randomUUID } from 'node:crypto';
import { type DeduplicationOptions, ErrorCode, type Job, Queue, type RedisClient } from 'bullmq';
import {
  getBullMQKeyPrefix,
  getBullMQProducerConnectionOptions,
} from '@/infrastructure/queue/connection.js';
import {
  DEFAULT_JOB_RETENTION_COUNT,
  QUEUE_RETRY_JITTER_RATIO,
} from '@/infrastructure/queue/queue.constants.js';
import { captureTraceContextForPropagation } from '@/infrastructure/observability/tracing/trace-context.util.js';
import { INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS } from '@/shared/constants/instagram.constants.js';
import {
  FIVE_SECONDS_MS,
  MILLISECONDS_PER_MINUTE,
  SEVEN_DAYS_SECONDS,
} from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { parseBullMQJobData } from '@/shared/utils/validation/bullmq-job-validation.util.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import type { ContactTagEventIntakeJobInput } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.types.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES,
  INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES,
  INSTAGRAM_INTAKE_LOW_PRIORITY,
  INSTAGRAM_INTAKE_PRIORITY,
  INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import type { InstagramWebhookIntakeRequest } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';
import {
  type InstagramTagEventIntakeJobDataValidated,
  type InstagramWebhookIntakeJobDataValidated,
  instagramTagEventIntakeJobDataSchema,
  instagramWebhookIntakeJobDataSchema,
} from './instagram-webhook.job.schema.js';

/**
 * BullMQ queue of Instagram intake (feat-instagram-dm-sending § 5 WH5, WHC4): four job names —
 * one per kind group of an account ({@link INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES}) and one for tag
 * events ({@link INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME}) — plus the stuck-event pick-up, all run by
 * the one intake worker.
 */
export const INSTAGRAM_WEBHOOK_QUEUE_NAME = 'instagram-webhook';

/**
 * The job name of each kind group's intake (WH5, WH11): `intake-messages` (taps, typed answers,
 * DMs, story replies and mentions, shared posts, starter questions, links, ad messages, reactions,
 * echoes), `intake-live` (Live comments), `intake-comments` (comments, ad comments).
 */
export const INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES = {
  messages: 'intake-messages',
  live: 'intake-live',
  comments: 'intake-comments',
} as const satisfies Record<InstagramWebhookEventIntakeGroup, string>;

/** The start of every job id of one kind group's intake: `intake-<kind>-` (then `<cha_…>-<uuid>`). */
function intakeJobIdPrefix(intakeKind: InstagramWebhookEventIntakeGroup): string {
  return `intake-${intakeKind}-`;
}

/** Waiting jobs read from one priority's band of the prioritized set in one page (the intake raise). */
const PRIORITIZED_ID_PAGE_SIZE = 1000;

/**
 * BullMQ's score step in the prioritized set: a job's score is `priority × 2^32 + its add counter`
 * (`getPriorityScore`, BullMQ 6), so one priority's jobs are the band `[p·2^32, (p+1)·2^32)`, in add
 * order.
 */
const BULLMQ_PRIORITY_SCORE_STEP = 0x100000000;

/** The read-only Lua command that reads one page of a priority band (registered once per client). */
const PRIORITY_BAND_PAGE_COMMAND_NAME = 'instagramIntakePriorityBandPage';

/** `ZRANGEBYSCORE key min max WITHSCORES LIMIT 0 count` — the queue's client has no such method. */
const PRIORITY_BAND_PAGE_LUA =
  "return redis.call('ZRANGEBYSCORE', KEYS[1], ARGV[1], ARGV[2], 'WITHSCORES', 'LIMIT', 0, tonumber(ARGV[3]))";

/**
 * Queue clients that already registered {@link PRIORITY_BAND_PAGE_COMMAND_NAME} — a map, not a set:
 * the plan-gate global test reads every set-style add call in a queue file as a job add.
 */
const clientsWithPriorityBandPageCommand = new WeakMap<object, true>();

/** The job name of one tag-intake job (WH15, WC-4): one contact, or up to 500 of a bulk change. */
export const INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME = 'intake-tag-events';

/** The start of every tag-intake job id and deduplication id: `intake-tag-events-` (then `<con_…>`). */
const TAG_EVENT_INTAKE_JOB_ID_PREFIX = `${INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME}-`;

/** Validated payload of a kind group's intake job on {@link INSTAGRAM_WEBHOOK_QUEUE_NAME}. */
export type InstagramWebhookIntakeJobData = InstagramWebhookIntakeJobDataValidated;

/** Validated payload of a tag-intake job on {@link INSTAGRAM_WEBHOOK_QUEUE_NAME}. */
export type InstagramTagEventIntakeJobData = InstagramTagEventIntakeJobDataValidated;

/** Any payload this queue carries (the pick-up's is empty). */
type InstagramWebhookQueueJobData =
  | InstagramWebhookIntakeJobData
  | InstagramTagEventIntakeJobData
  | Record<string, never>;

let instagramWebhookQueue: Queue<InstagramWebhookQueueJobData> | null = null;

function getInstagramWebhookQueue(): Queue<InstagramWebhookQueueJobData> {
  if (instagramWebhookQueue) return instagramWebhookQueue;
  instagramWebhookQueue = new Queue<InstagramWebhookQueueJobData>(INSTAGRAM_WEBHOOK_QUEUE_NAME, {
    connection: getBullMQProducerConnectionOptions(),
    prefix: getBullMQKeyPrefix(),
    defaultJobOptions: {
      removeOnComplete: { count: DEFAULT_JOB_RETENTION_COUNT, age: SEVEN_DAYS_SECONDS },
      removeOnFail: { count: DEFAULT_JOB_RETENTION_COUNT, age: SEVEN_DAYS_SECONDS },
      // WH12: a job that throws (Postgres unreachable, an event's temporary failure before its
      // 5th try) is retried — five attempts, growing waits from 5 s with jitter. The event's own
      // try count decides when it is `failed`; a database outage spends none.
      attempts: INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS,
      backoff: { type: 'exponential', delay: FIVE_SECONDS_MS, jitter: QUEUE_RETRY_JITTER_RATIO },
    },
  });
  return instagramWebhookQueue;
}

/**
 * The deduplication of one kind group's intake job of one account (WH5, WHC4, S11):
 * `intake-<kind>-<cha_…>`, with `-<slot>` for the second and later comment-intake jobs.
 *
 * @remarks
 * - **Algorithm:** `keepLastIfActive` — while the job waits or sits delayed, a further add is
 *   dropped (that job has not claimed the new events yet, Postgres holds them); while it runs, one
 *   further add is kept and runs right after it.
 * - **Failure modes:** none — pure options. The key is released when the job completes or fails;
 *   a key whose job Redis lost is recovered by the next add (the pick-up).
 * - **Side effects:** none.
 * - **Notes:** the `subscriptionSeatSyncDeduplication` pattern (be-workers-events › per-aggregate
 *   ordering). Messages and Live run one job per account (strict order in the group); comments up
 *   to `INSTAGRAM_COMMENT_INTAKE_JOBS_PER_ACCOUNT` (S11 — `SKIP LOCKED`). Never a stable `jobId`.
 */
export function instagramWebhookIntakeDeduplication({
  intakeKind,
  channelAccountPublicId,
  slot = 0,
}: {
  intakeKind: InstagramWebhookEventIntakeGroup;
  channelAccountPublicId: string;
  /** The comment-intake job's slot (0 for every other kind). */
  slot?: number;
}): DeduplicationOptions {
  const suffix = slot === 0 ? '' : `-${slot}`;
  return { id: `intake-${intakeKind}-${channelAccountPublicId}${suffix}`, keepLastIfActive: true };
}

/**
 * Adds one kind group's intake job of an account (WH5): the receiver's hook after each stored
 * entry (one per kind that got events), the pick-up, and a job that yielded after its 25 events.
 *
 * @remarks
 * - **Algorithm:** validates the payload (public ids only, K8), then `queue.add` under the kind's
 *   job name ({@link INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES}) with a unique `jobId`, the kind's
 *   deduplication ({@link instagramWebhookIntakeDeduplication}) and its priority — the request's,
 *   else {@link INSTAGRAM_INTAKE_PRIORITY} of the kind (1 · 1 · 5).
 * - **Failure modes:** propagates BullMQ / Redis errors — the receiver logs them and leaves the
 *   events `received` for the pick-up; it never fails Meta's answer.
 * - **Side effects:** at most one job on the queue.
 * - **Notes:** matches `InstagramWebhookIntakeEnqueue`, the receiver's hook the app container wires.
 */
export async function enqueueInstagramWebhookIntake({
  organizationPublicId,
  channelAccountPublicId,
  intakeKind,
  requestId,
  priority,
  slot = 0,
}: InstagramWebhookIntakeRequest): Promise<void> {
  const jobData = parseBullMQJobData({
    schema: instagramWebhookIntakeJobDataSchema,
    data: omitUndefined({
      organizationPublicId,
      channelAccountPublicId,
      intakeKind,
      requestId,
      ...captureTraceContextForPropagation(),
    }),
    queueName: INSTAGRAM_WEBHOOK_QUEUE_NAME,
  });
  await getInstagramWebhookQueue().add(INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES[intakeKind], jobData, {
    jobId: `${intakeJobIdPrefix(intakeKind)}${channelAccountPublicId}-${randomUUID()}`,
    priority: priority ?? INSTAGRAM_INTAKE_PRIORITY[intakeKind],
    deduplication: instagramWebhookIntakeDeduplication({
      intakeKind,
      channelAccountPublicId,
      slot,
    }),
  });
}

/**
 * Adds one tag-intake job (WH15, WC-4, S20) — contact's `ContactTagEventIntakeQueue` port, called
 * after the tag change's commit.
 *
 * @remarks
 * - **Algorithm:** validates the payload; one contact → priority
 *   {@link INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY} and the deduplication `intake-tag-events-<con_…>`;
 *   several (a bulk change's piece of up to 500) → {@link INSTAGRAM_INTAKE_LOW_PRIORITY} and no
 *   deduplication (the rows' `done_at` guard makes a repeat harmless). Neither waits without end
 *   behind priority 1: the every-minute raise ({@link raiseAgedInstagramCommentIntakeJobs}) moves a
 *   job at 5 after 2 minutes, at 10 after 10, to the tail of priority 1 (fix-tag-intake-ageing).
 * - **Failure modes:** propagates BullMQ / Redis errors — the tag-event service logs them and the
 *   pick-up (WC-27, ROUTE row R47) hands the events over again.
 * - **Side effects:** at most one job on the queue.
 */
export async function enqueueInstagramTagEventIntake({
  organizationPublicId,
  contactPublicIds,
}: ContactTagEventIntakeJobInput): Promise<void> {
  const jobData = parseBullMQJobData({
    schema: instagramTagEventIntakeJobDataSchema,
    data: omitUndefined({
      organizationPublicId,
      contactPublicIds: [...contactPublicIds],
      ...captureTraceContextForPropagation(),
    }),
    queueName: INSTAGRAM_WEBHOOK_QUEUE_NAME,
  });
  const [onlyContact] = contactPublicIds;
  const isOneContact = contactPublicIds.length === 1 && onlyContact !== undefined;
  await getInstagramWebhookQueue().add(INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME, jobData, {
    jobId: `${TAG_EVENT_INTAKE_JOB_ID_PREFIX}${onlyContact ?? 'none'}-${randomUUID()}`,
    priority: isOneContact ? INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY : INSTAGRAM_INTAKE_LOW_PRIORITY,
    ...(isOneContact
      ? {
          deduplication: {
            id: `${TAG_EVENT_INTAKE_JOB_ID_PREFIX}${onlyContact}`,
            keepLastIfActive: true,
          },
        }
      : {}),
  });
}

/**
 * What one raise of aged comment and tag intake jobs did (fix-instagram-pipeline-tuning T3, WC-2;
 * fix-tag-intake-ageing).
 *
 * @remarks
 * Notes: `raisedCount` jobs moved to the messages' priority; `failedRaiseCount` raises Redis or
 * BullMQ refused (each logged and skipped). A job a worker took or that vanished between the read and
 * its raise is in neither count (P-D13).
 */
export interface InstagramCommentIntakeRaiseResult {
  raisedCount: number;
  failedRaiseCount: number;
}

/** One page of a priority band: the job ids in add order, each with its score (the next page's cursor). */
async function readPriorityBandPage({
  client,
  prioritizedKey,
  minimumScore,
  maximumScore,
}: {
  client: RedisClient;
  prioritizedKey: string;
  /** `ZRANGEBYSCORE` bounds: `"(<score>"` excludes it. */
  minimumScore: string;
  maximumScore: string;
}): Promise<{ jobId: string; score: string }[]> {
  if (!clientsWithPriorityBandPageCommand.has(client)) {
    client.defineCommand(PRIORITY_BAND_PAGE_COMMAND_NAME, {
      numberOfKeys: 1,
      lua: PRIORITY_BAND_PAGE_LUA,
      readOnly: true,
    });
    clientsWithPriorityBandPageCommand.set(client, true);
  }
  const flat: unknown = await client.runCommand(PRIORITY_BAND_PAGE_COMMAND_NAME, [
    prioritizedKey,
    minimumScore,
    maximumScore,
    PRIORITIZED_ID_PAGE_SIZE,
  ]);
  const members = Array.isArray(flat) ? flat.map(String) : [];
  const page: { jobId: string; score: string }[] = [];
  for (let index = 0; index + 1 < members.length; index += 2) {
    page.push({ jobId: members[index] as string, score: members[index + 1] as string });
  }
  return page;
}

/** What one candidate's raise came to: raised, too young (stop), skipped (taken or gone), failed. */
type IntakeRaiseOutcome = 'raised' | 'young' | 'skipped' | 'failed';

/** One raise skipped because the job left the band before it (P-D13) — debug, never a failure. */
function logCommentIntakeRaiseSkipped({
  jobId,
  reason,
}: {
  jobId: string;
  reason: 'gone' | 'taken';
}): 'skipped' {
  logger.debug({ jobId, reason }, 'app.instagram_webhook.comment_intake_raise_skipped');
  return 'skipped';
}

/**
 * One kind of intake job the raise moves (see {@link raiseAgedInstagramCommentIntakeJobs}): the start
 * of its job ids, its job name, and where in priority 1 it goes — the head (`lifo`) or the tail.
 */
interface RaisedIntakeJobKind {
  jobIdPrefix: string;
  jobName: string;
  lifo: boolean;
}

/**
 * One priority band the raise reads: its priority, how long a job waits there before it is raised
 * (one age per band, so the add-order stop holds for every kind in it), and the kinds it raises.
 */
interface IntakeRaiseBand {
  priority: number;
  ageMinutes: number;
  kinds: readonly RaisedIntakeJobKind[];
}

/**
 * Tag-intake jobs, raised to the tail of priority 1 from either band — a tag change is the team's
 * background work, never ahead of a waiting DM (fix-tag-intake-ageing P-D5, P-D6).
 */
const TAG_EVENT_INTAKE_JOBS_TO_TAIL: RaisedIntakeJobKind = {
  jobIdPrefix: TAG_EVENT_INTAKE_JOB_ID_PREFIX,
  jobName: INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME,
  lifo: false,
};

/**
 * The bands the raise reads, in this order: priority 5 (2 minutes) — comment jobs to the head of 1
 * (fix-instagram-pipeline-tuning T3, P-D11), one-contact tag jobs
 * ({@link INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY}, the same 5) to its tail; then the lowest, 10
 * (10 minutes) — a flooded account's or a past-comments read's comment jobs and a bulk change's tag
 * jobs, all to the tail of 1, behind the DM jobs already waiting (fix-webhook-intake-load P-D8,
 * P-D9; fix-tag-intake-ageing P-D2).
 */
const INTAKE_RAISE_BANDS: readonly IntakeRaiseBand[] = [
  {
    priority: INSTAGRAM_INTAKE_PRIORITY.comments,
    ageMinutes: INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES,
    kinds: [
      {
        jobIdPrefix: intakeJobIdPrefix('comments'),
        jobName: INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES.comments,
        lifo: true,
      },
      TAG_EVENT_INTAKE_JOBS_TO_TAIL,
    ],
  },
  {
    priority: INSTAGRAM_INTAKE_LOW_PRIORITY,
    ageMinutes: INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES,
    kinds: [
      {
        jobIdPrefix: intakeJobIdPrefix('comments'),
        jobName: INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES.comments,
        lifo: false,
      },
      TAG_EVENT_INTAKE_JOBS_TO_TAIL,
    ],
  },
];

/** Raises one intake job of a band past its cut-off (see {@link raiseAgedInstagramCommentIntakeJobs}). */
async function raiseOneIntakeJob({
  queue,
  client,
  prioritizedKey,
  jobId,
  kind,
  addedBefore,
  bandStart,
  bandEnd,
  now,
}: {
  queue: Queue<InstagramWebhookQueueJobData>;
  client: RedisClient;
  prioritizedKey: string;
  jobId: string;
  /** The job's kind, matched by its id: its name and where in priority 1 it goes. */
  kind: RaisedIntakeJobKind;
  addedBefore: number;
  bandStart: number;
  bandEnd: number;
  now: number;
}): Promise<IntakeRaiseOutcome> {
  try {
    const job: Job<InstagramWebhookQueueJobData> | undefined = await queue.getJob(jobId);
    if (job === undefined) return logCommentIntakeRaiseSkipped({ jobId, reason: 'gone' });
    if (job.name !== kind.jobName) return 'skipped';
    // The band is in add order: from the first job younger than the cut-off, all are.
    if (job.timestamp > addedBefore) return 'young';
    // Still waiting in its band? A worker may have taken it since the page read — `changePriority`
    // would answer 0 for an active job too, so it is checked here and never counted as raised.
    const score = await client.zscore(prioritizedKey, jobId);
    if (score === null || Number(score) < bandStart || Number(score) >= bandEnd) {
      return logCommentIntakeRaiseSkipped({ jobId, reason: 'taken' });
    }
    // `lifo` (a comment job at 5): the head of priority 1, ahead of the DM jobs already waiting — it
    // has waited longest. A flood's comments and every tag job: the tail, so no waiting DM is delayed.
    await job.changePriority({ priority: INSTAGRAM_INTAKE_PRIORITY.messages, lifo: kind.lifo });
    logger.info(
      { jobId, waitedSeconds: Math.round((now - job.timestamp) / 1000) },
      'app.instagram_webhook.comment_intake_raised',
    );
    return 'raised';
  } catch (error) {
    // `changePriority` answers −1 for a job removed since the read (finished, removed, trimmed).
    if ((error as { code?: unknown } | null)?.code === ErrorCode.JobNotExist) {
      return logCommentIntakeRaiseSkipped({ jobId, reason: 'gone' });
    }
    logger.warn(
      { jobId, errorName: error instanceof Error ? error.name : typeof error },
      'app.instagram_webhook.comment_intake_raise_failed',
    );
    return 'failed';
  }
}

/**
 * Raises every waiting comment intake job ({@link INSTAGRAM_WEBHOOK_INTAKE_JOB_NAMES} `comments`)
 * and tag-intake job ({@link INSTAGRAM_TAG_EVENT_INTAKE_JOB_NAME}) at priority 5 (the comments'
 * normal one, a one-contact tag job's) that has waited longer than
 * {@link INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES} minutes, and at the lowest priority
 * ({@link INSTAGRAM_INTAKE_LOW_PRIORITY}, 10) longer than
 * {@link INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES}, to the messages' priority
 * (fix-instagram-pipeline-tuning T3, P-D7, P-D13, WC-2; fix-webhook-intake-load P-D7–P-D9;
 * fix-tag-intake-ageing P-D2) — run by the every-minute stuck-event pick-up, so a steady stream of
 * DM and Live intake jobs (priority 1) cannot leave comments or tag events waiting without end.
 *
 * @remarks
 * - **Algorithm:** for each band in turn — priority 5, then 10 — reads only that band of the queue's
 *   prioritized set (`ZRANGEBYSCORE <prioritized> p·2^32 ((p+1)·2^32`, a read-only Lua on the queue's own client), in
 *   add order, in pages of 1,000 behind a score cursor (so a raise leaving the band never shifts a
 *   page); keeps the ids starting `intake-comments-` or `intake-tag-events-`, loads each (its name
 *   must match its kind) and stops at the first one added after the band's cut-off
 *   (`job.timestamp`) — the rest of the band is younger. Each older one still in the band (`ZSCORE`
 *   just before) gets `job.changePriority({ priority: 1, lifo })` (BullMQ 6) — a comment job from
 *   priority 5 with `lifo`, at the head of priority 1, so it is the next job taken even behind a
 *   backlog of DM jobs (AC-3); a comment job from 10 and a tag job from either band without, at the
 *   tail of priority 1, so it goes after the DM jobs already waiting and before any added later (a
 *   bounded wait — at most one waiting job per account and kind, the deduplication).
 * - **Failure modes:** a failed page read throws (the pick-up logs it and tries again next
 *   minute); a failed load or raise is logged (`app.instagram_webhook.comment_intake_raise_failed`,
 *   the job id only), counted and skipped — that job keeps its priority until the next minute.
 * - **Side effects:** the raised jobs' priority; one `app.instagram_webhook.comment_intake_raised`
 *   log per raise (the job id and its wait, never the payload).
 * - **Notes:** a job that vanished (`getJob` → none, or `changePriority` −1) or that a worker took
 *   between the read and its raise (no longer in the band) is a skip — logged at debug
 *   (`app.instagram_webhook.comment_intake_raise_skipped`), in neither count (P-D13). A take in the
 *   one round trip between the band check and the raise still sets the running job's priority field
 *   to 1 (it only matters if it is retried) and counts as raised. A job retried after a backoff
 *   re-enters the band behind younger jobs and is raised once those age. A raised job stays at 1,
 *   so the next minute skips it; DMs keep going first under normal load, since a comment job is
 *   raised only after 2 minutes. Raised jobs share the head score of priority 1, so among
 *   themselves they order by job id (accepted, P-D11). A flooded account's comment jobs and
 *   past-comments jobs ({@link INSTAGRAM_INTAKE_LOW_PRIORITY}, 10) keep the flood protection for
 *   their first 10 minutes — behind DMs and normal comments — and are then raised, never ahead of a
 *   waiting DM (fix-webhook-intake-load P-D7 narrows P-D12, which never raised them: under a steady
 *   DM stream they waited without end). Tag-intake jobs — a bulk change's piece at 10, one contact
 *   at 5, from the tag step's hand-over or the tag pick-up's re-add — age the same way, always to
 *   the tail (fix-tag-intake-ageing P-D2, P-D6; TB-18: never raised before, a bulk change's
 *   `tag_added` automations did not run under a DM stream). The names keep "comment" (P-D7): the
 *   log's job id names the kind.
 */
export async function raiseAgedInstagramCommentIntakeJobs({
  now = Date.now(),
}: {
  /** The clock, in epoch milliseconds (tests pin it). */
  now?: number;
} = {}): Promise<InstagramCommentIntakeRaiseResult> {
  const queue = getInstagramWebhookQueue();
  const client = await queue.getBackend().client;
  const prioritizedKey = queue.toKey('prioritized');
  const result: InstagramCommentIntakeRaiseResult = { raisedCount: 0, failedRaiseCount: 0 };
  for (const band of INTAKE_RAISE_BANDS) {
    await raiseAgedJobsOfBand({ queue, client, prioritizedKey, band, now, result });
  }
  return result;
}

/** The raise of one band (see {@link raiseAgedInstagramCommentIntakeJobs}), counting into `result`. */
async function raiseAgedJobsOfBand({
  queue,
  client,
  prioritizedKey,
  band,
  now,
  result,
}: {
  queue: Queue<InstagramWebhookQueueJobData>;
  client: RedisClient;
  prioritizedKey: string;
  band: IntakeRaiseBand;
  now: number;
  result: InstagramCommentIntakeRaiseResult;
}): Promise<void> {
  const bandStart = band.priority * BULLMQ_PRIORITY_SCORE_STEP;
  const bandEnd = (band.priority + 1) * BULLMQ_PRIORITY_SCORE_STEP;
  const addedBefore = now - band.ageMinutes * MILLISECONDS_PER_MINUTE;
  let minimumScore = String(bandStart);
  for (;;) {
    const page = await readPriorityBandPage({
      client,
      prioritizedKey,
      minimumScore,
      maximumScore: `(${bandEnd}`,
    });
    const pass = await raiseJobsInPage({
      page,
      kinds: band.kinds,
      result,
      raise: ({ jobId, kind }) =>
        raiseOneIntakeJob({
          queue,
          client,
          prioritizedKey,
          jobId,
          kind,
          addedBefore,
          bandStart,
          bandEnd,
          now,
        }),
    });
    minimumScore = pass.nextMinimumScore ?? minimumScore;
    if (pass.reachedYoung || page.length < PRIORITIZED_ID_PAGE_SIZE) break;
  }
}

/**
 * Raises the band's kinds of jobs in one band page in add order, counting into `result`; stops at
 * the first one younger than the cut-off (see {@link raiseAgedInstagramCommentIntakeJobs}).
 */
async function raiseJobsInPage({
  page,
  kinds,
  result,
  raise,
}: {
  page: readonly { jobId: string; score: string }[];
  kinds: readonly RaisedIntakeJobKind[];
  result: InstagramCommentIntakeRaiseResult;
  raise: (candidate: { jobId: string; kind: RaisedIntakeJobKind }) => Promise<IntakeRaiseOutcome>;
}): Promise<{ reachedYoung: boolean; nextMinimumScore: string | null }> {
  let nextMinimumScore: string | null = null;
  for (const { jobId, score } of page) {
    nextMinimumScore = `(${score}`;
    const kind = kinds.find((candidate) => jobId.startsWith(candidate.jobIdPrefix));
    if (kind === undefined) continue;
    const outcome = await raise({ jobId, kind });
    if (outcome === 'raised') result.raisedCount += 1;
    if (outcome === 'failed') result.failedRaiseCount += 1;
    if (outcome === 'young') return { reachedYoung: true, nextMinimumScore };
  }
  return { reachedYoung: false, nextMinimumScore };
}

/** Closes the lazily created intake producer queue (graceful shutdown). */
export async function closeInstagramWebhookQueue(): Promise<void> {
  if (instagramWebhookQueue) {
    await instagramWebhookQueue.close();
    instagramWebhookQueue = null;
  }
}
