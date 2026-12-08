/**
 * Policy: every enqueued job has a recovery path (fix-dm-engine-hardening D39, `quality.enqueue-backed`;
 * queue-and-worker-rules.md §4.5–4.6).
 *
 * An enqueue runs after its commit and fails fast while Redis is unreachable or full, so the work
 * can be left with no job. Every producer is therefore listed here with how its lost job comes back:
 * a scheduled sweep or repair duty that re-adds it from the Postgres row that holds the work (the row
 * is the outbox), or the documented reason it is not recovered (dropped by design, the next request
 * adds it again).
 *
 * Two registries, both kept honest in both directions:
 * - **Producer files** — every non-test file that adds to a BullMQ queue it owns
 *   (`queue.add(…)` / `getXQueue().addBulk(…)`).
 * - **Job names** — every `export const <X>_JOB_NAME = '…'` that is not itself a scheduled job
 *   (a scheduled job's recovery is its schedule): the task kinds that share one queue
 *   (`instagram-tasks`, `instagram-database-tasks`, the intake queue) each get their own line.
 *
 * A `sweep` must name a job `getScheduledJobs()` registers.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getScheduledJobs } from '@/infrastructure/queue/scheduler.js';

const PROJECT_ROOT = process.cwd();
const SOURCE_ROOT = join(PROJECT_ROOT, 'src');

/** How a lost job comes back: a scheduled job that re-adds it, or why it is not recovered. */
type Recovery = { sweep: string } | { reason: string };

/** Producer file → its recovery. */
const PRODUCER_RECOVERY: Readonly<Record<string, Recovery>> = {
  'src/infrastructure/mail/queues/mail.queue.ts': { sweep: 're-enqueue-stale-pending-mail' },
  'src/infrastructure/queue/dlq/dead-letter.ts': {
    reason:
      'the Redis `<queue>-dlq` mirror of a dead letter: `audit.dead_letter_jobs` is written first and stays the record',
  },
  'src/infrastructure/queue/dlq/dlq-replay.util.ts': { sweep: 'auto-retry-dead-letter-jobs' },
  'src/domains/user/sub-domains/user-data-export/queues/user-data-export.queue.ts': {
    sweep: 'reclaim-pending-user-data-exports',
  },
  'src/domains/notify/sub-domains/webhook/webhook-delivery/queues/webhook-delivery.queue.ts': {
    sweep: 're-enqueue-stale-pending-webhook-deliveries',
  },
  'src/domains/notify/sub-domains/notification/queues/notification.queue.ts': {
    reason: 'a notification whose dispatch fails is dropped by design (workers-and-events.md)',
  },
  'src/domains/notify/sub-domains/notification/queues/notification-weekly-summary.queue.ts': {
    sweep: 'sweep-weekly-summaries',
  },
  'src/domains/notify/sub-domains/notification/queues/notification-contact-details.queue.ts': {
    reason:
      'a delayed "contact details left" note (UN13): not recovered — the account’s next detail opens a new window',
  },
  'src/domains/billing/sub-domains/stripe-webhook/queues/stripe-webhook.queue.ts': {
    sweep: 'reclaim-failed-stripe-webhook-events',
  },
  'src/domains/billing/sub-domains/subscription/queues/subscription-plan-state-check.queue.ts': {
    sweep: 'sweep-subscription-plan-states',
  },
  'src/domains/billing/sub-domains/subscription/queues/subscription-seat-sync.queue.ts': {
    reason:
      'switched off since feat-instagram-dm-sending R52 (`BILLING_SEAT_SYNC_ENABLED` false): nothing is enqueued; with it on, `reconcile-subscription-seats` is scheduled',
  },
  'src/domains/app/sub-domains/channel-connection/queues/channel-connection-token-check.queue.ts': {
    sweep: 'sweep-due-channel-connections',
  },
  'src/domains/app/sub-domains/instagram-account/queues/instagram-reconnect-notice.queue.ts': {
    reason:
      'no row records the notice: not recovered, logged — the Instagram page still shows the reconnect card',
  },
  'src/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.ts': {
    sweep: 'reclaim-instagram-webhook-events',
  },
  'src/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.ts': {
    sweep: 'repair-lost-turns',
  },
  'src/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.ts': {
    sweep: 'repair-lost-turns',
  },
  'src/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.ts': {
    reason: 'a shared task queue: each task kind’s recovery is its job name’s line below',
  },
  'src/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.ts': {
    reason: 'a shared task queue: each task kind’s recovery is its job name’s line below',
  },
};

/** Job name (not itself scheduled) → its recovery. */
const JOB_NAME_RECOVERY: Readonly<Record<string, Recovery>> = {
  // fix-dm-engine-hardening R11–R12: the rows are the outbox, resumed from their cursor.
  'contact-bulk-action': { sweep: 'repair-bulk-action-resume' },
  'broadcast-audience': { sweep: 'repair-broadcast-audience-resume' },
  'check-channel-connection-token': { sweep: 'sweep-due-channel-connections' },
  'check-month-limit-notices': {
    reason:
      'release 1 only (change-flowdm-no-limits NT3, D34): the removed backup check keeps its job name; nothing enqueues it, and a job left in Redis is answered { skipped: true }',
  },
  'instagram-account-setup': { sweep: 'sweep-instagram-webhook-subscriptions' },
  'instagram-webhook-subscription-check': { sweep: 'sweep-instagram-webhook-subscriptions' },
  'instagram-starter-question-sync': {
    reason:
      'best effort (`startInstagramAccountChainBestEffort`): a lost sync is logged; the next starter automation change or set-up writes the ice breakers again',
  },
  'attachment-upload': {
    reason: 'ahead-of-time only: a send uploads its file before its first send',
  },
  'contact-profile': {
    reason:
      'not recovered — intake logs the add error and the contact keeps no profile, the same as a failed read',
  },
  'missed-comment-check': { sweep: 'sweep-instagram-missed-comments' },
  'next-post-linking': { sweep: 'sweep-next-post-linking' },
  'automation-backfill-read': { sweep: 'watch-automation-backfill-reads' },
  'intake-tag-events': { sweep: 'repair-tag-event-pickup' },
  'instagram-send-lane-turn': { sweep: 'repair-lost-turns' },
  'instagram-send-fast-message': { sweep: 'repair-lost-turns' },
  'plan-change': { sweep: 'repair-plan-stops' },
  'month-wake': { sweep: 'repair-month-wake' },
  'retry-failed': {
    reason:
      'the add error propagates into routes 26 / 37 — nothing was retried, the owner presses again',
  },
  'segment-count': {
    reason:
      'a 60 s count cache fill — the next view adds it again; a waiting broadcast’s pre-count is logged (`app.task.enqueue_failed`) and its matched count grows as people are added',
  },
  'send-instagram-reconnect-notice': {
    reason: 'no row records the notice: not recovered, logged (see the producer file)',
  },
  'notification-contact-details': {
    reason: 'not recovered — the account’s next contact detail opens a new window (UN13)',
  },
  // feat-instagram-inbox WC-6: the message row's copy state is the outbox, re-added once late.
  'inbound-file-copy': { sweep: 'repair-inbox-upkeep' },
  // feat-instagram-insights R5: the daily sweep re-adds every connected account not yet snapshotted.
  'instagram-insight-snapshot': { sweep: 'sweep-instagram-insight-snapshots' },
  // change-instagram-ux-polish WC-4: the mention's `next_text_read_at` is the outbox — the claim's
  // 15-minute hold brings a lost read due again.
  'mention-text-reread': { sweep: 'repair-mention-text-reread' },
  // change-instagram-ux-polish WC-5: the comment's `reply_check_at` is the outbox — the claim's
  // 5-minute hold brings a lost settle read due again (the 1-hour cap clears it at worst).
  'comment-reply-settle': { sweep: 'repair-comment-reply-settle' },
  // feat-automation-health HPC3: the five-minute sweep adds every organization's task again.
  'health-evaluation': { sweep: 'sweep-health-evaluation' },
  'instagram-analytics-fill': {
    reason:
      'a one-time ops fill (`pnpm ops:instagram-analytics-fill`): each month is delete-then-insert, so a lost task is redone by running the script again',
  },
  'send-weekly-summary': { sweep: 'sweep-weekly-summaries' },
  'check-subscription-plan-state': { sweep: 'sweep-subscription-plan-states' },
  'reconcile-subscription-seats': {
    reason:
      'the seat sync’s own sweep, scheduled only with `BILLING_SEAT_SYNC_ENABLED` (off since R52)',
  },
};

/** Every non-test TypeScript file under `src/`. */
function collectSourceFiles(directory: string, accumulator: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry === '__tests__' || entry === 'tests') continue;
      collectSourceFiles(fullPath, accumulator);
      continue;
    }
    if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
      accumulator.push(relative(PROJECT_ROOT, fullPath));
    }
  }
  return accumulator;
}

const SOURCE_FILES = collectSourceFiles(SOURCE_ROOT).map((filePath) => ({
  filePath,
  source: readFileSync(join(PROJECT_ROOT, filePath), 'utf8'),
}));

/** A call that adds to a BullMQ queue: `queue.add(`, `getXQueue().add(`, `….addBulk(`. */
const QUEUE_ADD = /\b\w*[qQ]ueue\w*(\(\))?\.add(Bulk)?\(/;

/** `export const <X>_JOB_NAME = '<value>'` (the value may sit on the next line). */
const JOB_NAME_CONSTANT = /export const [A-Z_]+_JOB_NAME =\s*'([^']+)'/g;

function sweepsOf(registry: Readonly<Record<string, Recovery>>): string[] {
  return Object.values(registry).flatMap((recovery) =>
    'sweep' in recovery ? [recovery.sweep] : [],
  );
}

describe('Global: every enqueued job has a recovery path (D39)', () => {
  const scheduledJobNames = new Set(getScheduledJobs().map((job) => job.jobName));
  const definedJobNames = new Set(
    SOURCE_FILES.flatMap(({ source }) =>
      [...source.matchAll(JOB_NAME_CONSTANT)].map((match) => match[1]!),
    ),
  );

  it('lists every producer file with its recovery, and only producer files', () => {
    const producers = SOURCE_FILES.filter(({ source }) => QUEUE_ADD.test(source))
      .map(({ filePath }) => filePath)
      .sort();
    expect(producers).toEqual(Object.keys(PRODUCER_RECOVERY).sort());
  });

  it('lists every job name that is not itself scheduled with its recovery', () => {
    const unlisted = [...definedJobNames].filter(
      (jobName) => !(scheduledJobNames.has(jobName) || jobName in JOB_NAME_RECOVERY),
    );
    expect(unlisted).toEqual([]);
  });

  it('lists only job names the code still defines (the list stays honest)', () => {
    const stale = Object.keys(JOB_NAME_RECOVERY).filter((jobName) => !definedJobNames.has(jobName));
    expect(stale).toEqual([]);
  });

  it('names only sweeps the scheduler registers', () => {
    const unscheduled = [...sweepsOf(PRODUCER_RECOVERY), ...sweepsOf(JOB_NAME_RECOVERY)].filter(
      (sweep) => !scheduledJobNames.has(sweep),
    );
    expect(unscheduled).toEqual([]);
  });

  it('gives every documented reason in words', () => {
    const empty = Object.entries({ ...PRODUCER_RECOVERY, ...JOB_NAME_RECOVERY })
      .filter(([, recovery]) => 'reason' in recovery && recovery.reason.trim().length < 20)
      .map(([key]) => key);
    expect(empty).toEqual([]);
  });
});
