import {
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_MAX_PAGES,
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_PAGE_SIZE,
} from '@/domains/app/sub-domains/instagram-account/queues/instagram-account-tasks.queue.js';
import {
  INSTAGRAM_INTAKE_LOW_PRIORITY,
  INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';

/**
 * The daily insight snapshot's names and pace (feat-instagram-insights WC-1, IN2): an hourly sweep on
 * the Instagram webhook queue hands each connected account one snapshot task on `instagram-tasks`;
 * the task takes the ended day's numbers once.
 */

/** Job name of the hourly sweep (no payload) on the Instagram webhook queue, run by its worker. */
export const INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_JOB_NAME = 'sweep-instagram-insight-snapshots';

/** Job name of one account's snapshot on `instagram-tasks`. */
export const INSTAGRAM_INSIGHT_SNAPSHOT_JOB_NAME = 'instagram-insight-snapshot';

/**
 * Connected accounts one sweep page reads — the subscription sweep's page, over the same read (one
 * short retention read per page, the adds after it).
 */
export const INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_PAGE_SIZE =
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_PAGE_SIZE;

/** Most pages one sweep reads — the subscription sweep's bound (100 000 accounts). */
export const INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_MAX_PAGES =
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_MAX_PAGES;

/**
 * BullMQ priority of a snapshot task on `instagram-tasks` — below every other task there, the missed-
 * comment full pass (twice the intake's low priority) included (three times it; a larger number runs
 * later), so the hour after an organization's midnight never holds up an attachment upload, an
 * account set-up or a profile read.
 */
export const INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY = 3 * INSTAGRAM_INTAKE_LOW_PRIORITY;

/**
 * Post reads between two looks at Meta's usage during one snapshot: when the pace turns `wait`
 * the snapshot stops (`usage_wait`, nothing stored) so the account's sends keep their budget.
 */
export const INSTAGRAM_INSIGHT_SNAPSHOT_PACE_CHECK_EVERY = 10;

/**
 * The catch-up's window (change-instagram-ux-polish IS5, U-D8): after the day's rows are stored, the
 * account's missed days among this many ended days before today (yesterday and the six before it)
 * are read again — at most once a day each, only later than the account's first snapshot. `1` turns
 * the catch-up off (yesterday is the task's own day) — the switch if Meta answers no past day (owner
 * test NO1, ISQ1).
 */
export const INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 7;

/**
 * Meta usage percentage at or above which the catch-up stops before its next read (K5): a background
 * read stops at the missed-comment look's line, below the senders' wait, so DMs always win.
 */
export const INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT =
  INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT;
