import { Queue } from 'bullmq';
import type { Job, Worker } from 'bullmq';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { isMetricsEnabled } from '@/infrastructure/observability/metrics/metrics-registry.js';
import {
  clearBullMQQueueOldestWaitingSeconds,
  recordBullMQJobDuration,
  setBullMQQueueCounts,
  setBullMQQueueOldestWaitingSeconds,
} from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { WORKER_QUEUE_NAMES } from '@/infrastructure/queue/queue-catalog.js';
import { getProviderPauseLeftMs } from '@/infrastructure/queue/worker-runtime/provider-pause.util.js';

const queueClientsByName = new Map<string, Queue>();

/**
 * A `Queue` client for `queueName`, created once and reused for the process lifetime.
 *
 * @remarks
 * Exported because the Redis-saturation sampler probes the same queues on its own tick and
 * was opening, script-loading and closing a fresh client per queue per pass. Sharing this
 * pool costs it nothing: every queue it watches is in `WORKER_QUEUE_NAMES`. Same reasoning as
 * `getDeadLetterQueueClient`.
 * Released by {@link closeBullMQMetricsQueues} at shutdown.
 */
export function getOrCreateQueueClient(queueName: string): Queue {
  const existing = queueClientsByName.get(queueName);
  if (existing) return existing;
  const queue = new Queue(queueName, {
    connection: getBullMQConnectionOptions(),
    prefix: getBullMQKeyPrefix(),
  });
  queueClientsByName.set(queueName, queue);
  return queue;
}

/** The read-only Lua command that finds a queue's oldest waiting job (registered once per client). */
const OLDEST_WAITING_COMMAND_NAME = 'queueOldestWaitingDueAt';

/** The most priority levels one oldest-waiting read walks (the queues use a handful). */
const OLDEST_WAITING_PRIORITY_LEVEL_LIMIT = 32;

/**
 * KEYS: the `wait`, `paused` and `prioritized` keys; ARGV: the job key prefix and the level limit.
 * Returns the oldest candidate's due time (`timestamp + delay`, epoch ms), or nil when none waits.
 * BullMQ's prioritized score is `priority × 2³²` plus the add counter (`getPriorityScore.lua`; a
 * `lifo` raise scores `priority × 2³²`), so each level's head is the oldest of that level.
 */
const OLDEST_WAITING_LUA = `
local step = 4294967296
local ids = {}
for i = 1, 2 do
  local tail = redis.call('LINDEX', KEYS[i], -1)
  if tail then ids[#ids + 1] = tail end
end
local minimumScore = '0'
for level = 1, tonumber(ARGV[2]) do
  local head = redis.call('ZRANGEBYSCORE', KEYS[3], minimumScore, '+inf', 'WITHSCORES', 'LIMIT', 0, 1)
  if #head == 0 then break end
  ids[#ids + 1] = head[1]
  minimumScore = string.format('%.0f', (math.floor(tonumber(head[2]) / step) + 1) * step)
end
local oldest = false
for _, id in ipairs(ids) do
  local fields = redis.call('HMGET', ARGV[1] .. id, 'timestamp', 'delay')
  local timestamp = tonumber(fields[1])
  if timestamp then
    local due = timestamp + (tonumber(fields[2]) or 0)
    if not oldest or due < oldest then oldest = due end
  end
end
if not oldest then return false end
return string.format('%.0f', oldest)
`;

/** The clients the oldest-waiting command is registered on. */
const clientsWithOldestWaitingCommand = new WeakSet<object>();

/**
 * Age in seconds of a queue's oldest waiting job (fix-instagram-pipeline-tuning T1, WC-3) — 0 when
 * none waits.
 *
 * @remarks
 * - **Algorithm:** one read-only Lua call per queue that never walks the backlog: the next job of
 *   the `wait` and `paused` lists (their right end — BullMQ adds at the left and takes from the
 *   right) and the head of each priority level of the `prioritized` set (inside one priority BullMQ
 *   keeps add order, so its head is its oldest; a job raised with `lifo` goes to the head), then
 *   each candidate's `timestamp` and `delay`; the age is from when the oldest became due (added,
 *   plus its delay).
 * - **Failure modes:** a Redis error propagates (the refresh logs it and drops the queue's series).
 * - **Notes:** a job retried after a backoff keeps its first add time, so its age includes its
 *   earlier tries.
 */
export async function readQueueOldestWaitingSeconds({
  queue,
  nowMilliseconds = Date.now(),
}: {
  queue: Queue;
  nowMilliseconds?: number;
}): Promise<number> {
  const client = await queue.getBackend().client;
  if (!clientsWithOldestWaitingCommand.has(client)) {
    client.defineCommand(OLDEST_WAITING_COMMAND_NAME, {
      numberOfKeys: 3,
      lua: OLDEST_WAITING_LUA,
      readOnly: true,
    });
    clientsWithOldestWaitingCommand.add(client);
  }
  const oldestDueAt: unknown = await client.runCommand(OLDEST_WAITING_COMMAND_NAME, [
    queue.keys.wait,
    queue.keys.paused,
    queue.keys.prioritized,
    queue.toKey(''),
    OLDEST_WAITING_PRIORITY_LEVEL_LIMIT,
  ]);
  if (oldestDueAt === null || oldestDueAt === undefined) return 0;
  const oldestDueMilliseconds = Number(oldestDueAt);
  if (!Number.isFinite(oldestDueMilliseconds)) return 0;
  return Math.max(0, (nowMilliseconds - oldestDueMilliseconds) / 1000);
}

/**
 * Refreshes `bullmq_queue_{waiting,active,delayed,failed}` gauges and
 * `bullmq_queue_oldest_waiting_seconds` (fix-instagram-pipeline-tuning T1) for every queue in
 * `WORKER_QUEUE_NAMES` (`queue-catalog.ts`). No-op when metrics are disabled; per-queue errors
 * (the pooled queue client included) are logged at warn and never fail the pass or the scrape.
 *
 * @remarks
 * Notes: the counts and the oldest-waiting age are read apart — a failed age read is logged
 * (`metrics.bullmq.queue_oldest_waiting.failed`) and drops the queue's age series (no stale value
 * to alert on, P-D13), the counts still set.
 */
export async function refreshBullMQQueueGauges(): Promise<void> {
  if (!isMetricsEnabled()) {
    return;
  }

  await Promise.all(
    WORKER_QUEUE_NAMES.map(async (queueName) => {
      try {
        setBullMQQueueOldestWaitingSeconds({
          queueName,
          seconds: await readQueueOldestWaitingSeconds({
            queue: getOrCreateQueueClient(queueName),
          }),
        });
      } catch (error) {
        clearBullMQQueueOldestWaitingSeconds({ queueName });
        logger.warn({ queueName, error }, 'metrics.bullmq.queue_oldest_waiting.failed');
      }
      try {
        const counts = await getOrCreateQueueClient(queueName).getJobCounts(
          'waiting',
          'active',
          'delayed',
          'failed',
        );
        setBullMQQueueCounts({
          queueName,
          counts: {
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            failed: counts.failed ?? 0,
          },
        });
      } catch (error) {
        logger.warn({ queueName, error }, 'metrics.bullmq.queue_counts.failed');
      }
    }),
  );
}

/**
 * Sums the `waiting` (ready-but-unprocessed) job count across the given queues, reusing the
 * pooled queue clients. Used by the worker readiness probe to tell an idle worker (no waiting
 * jobs — healthy) apart from a genuinely stalled one (jobs waiting but heartbeats stale).
 *
 * @remarks
 * Not gated by `isMetricsEnabled()` — readiness must work regardless of `METRICS_ENABLED`.
 * Only `waiting` is counted: `delayed` jobs (future-scheduled backoff retries) are not yet due,
 * and counting them would re-introduce the idle false-positive this lookup exists to avoid.
 * Nor is a queue paused for its provider (`getProviderPauseLeftMs`): its work waits by design,
 * and a worker restarted for it would only pause again — during an outage that was a restart loop.
 */
export async function getQueuesWaitingJobCount(queueNames: readonly string[]): Promise<number> {
  const counts = await Promise.all(
    queueNames.map(async (queueName) => {
      const queue = getOrCreateQueueClient(queueName);
      if ((await getProviderPauseLeftMs(queue)) > 0) return 0;
      return queue.getWaitingCount();
    }),
  );
  return counts.reduce((total, count) => total + count, 0);
}

/**
 * Per-queue `waiting`/`delayed` job depth, surfaced on the verbose `/readyz` body, with how long the
 * queue's provider pause has left (`provider_pause_ms`, 0 when it is not paused).
 */
export type QueueDepth = {
  queue: string;
  waiting: number;
  delayed: number;
  provider_pause_ms: number;
};

/**
 * Reads `waiting` and `delayed` job counts per queue, reusing the pooled queue clients.
 *
 * @remarks
 * Used by the `/readyz` operational body to report backlog directly (no Prometheus scrape needed).
 * Not gated by `isMetricsEnabled()` — readiness must work regardless of `METRICS_ENABLED`.
 */
export async function getQueueDepths(queueNames: readonly string[]): Promise<QueueDepth[]> {
  return Promise.all(
    queueNames.map(async (queueName) => {
      const queue = getOrCreateQueueClient(queueName);
      const [counts, providerPauseMs] = await Promise.all([
        queue.getJobCounts('waiting', 'delayed'),
        getProviderPauseLeftMs(queue),
      ]);
      return {
        queue: queueName,
        waiting: counts.waiting ?? 0,
        delayed: counts.delayed ?? 0,
        provider_pause_ms: providerPauseMs,
      };
    }),
  );
}

/**
 * Closes every pooled `Queue` client created by {@link refreshBullMQQueueGauges}
 * so the metrics scraper releases its Redis sockets cleanly on shutdown.
 */
export async function closeBullMQMetricsQueues(): Promise<void> {
  const queues = [...queueClientsByName.values()];
  queueClientsByName.clear();
  await Promise.allSettled(queues.map((queue) => queue.close()));
}

function resolveJobDurationSeconds(job: Job): number | null {
  const finishedAt = job.finishedOn;
  const processedAt = job.processedOn;
  if (finishedAt === undefined || processedAt === undefined) {
    return null;
  }
  return Math.max(0, (finishedAt - processedAt) / 1000);
}

/**
 * Records job duration histogram samples on worker `completed` events.
 */
export function attachBullMQJobMetrics({
  worker,
  queueName,
}: {
  worker: Worker;
  queueName: string;
}): void {
  if (!isMetricsEnabled()) {
    return;
  }

  worker.on('completed', async (job) => {
    if (!job) return;

    const durationSeconds = resolveJobDurationSeconds(job);
    if (durationSeconds === null) {
      return;
    }
    recordBullMQJobDuration({ queueName, jobName: job.name, durationSeconds });
  });
}
