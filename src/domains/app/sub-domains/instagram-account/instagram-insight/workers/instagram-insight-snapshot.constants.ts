import {
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_MAX_PAGES,
  INSTAGRAM_WEBHOOK_SUBSCRIPTION_SWEEP_PAGE_SIZE,
} from '@/domains/app/sub-domains/instagram-account/queues/instagram-account-tasks.queue.js';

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
