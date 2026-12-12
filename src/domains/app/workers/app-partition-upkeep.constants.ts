import {
  AUTOMATION_RUN_KEEP_DAYS,
  AUTOMATION_RUN_PART_DROP_AFTER_DAYS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import {
  INSTAGRAM_MESSAGE_KEEP_DAYS,
  INSTAGRAM_SEND_ATTEMPT_KEEP_DAYS,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import { BROADCAST_RECIPIENT_PART_DROP_AFTER_DAYS } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.constants.js';
import {
  INSTAGRAM_INSIGHTS_KEEP_DAYS,
  INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS,
} from '@/shared/constants/instagram.constants.js';
import { INSTAGRAM_MENTION_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.js';
import { INSTAGRAM_CONVERSATION_MESSAGE_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import { INSTAGRAM_COMMENT_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.js';
import { INSTAGRAM_INSIGHT_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.constants.js';
import { TRACKED_LINK_CLICK_KEEP_DAYS } from '@/domains/app/sub-domains/tracked-link/tracked-link-click/tracked-link-click.constants.js';
import { INSTAGRAM_STORY_INSIGHT_KEEP_DAYS } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.constants.js';

/**
 * BullMQ queue name of the shared partition upkeep (feat-instagram-dm-sending WC-55, WHC13) —
 * repeatable schedules: `src/infrastructure/queue/scheduler.ts`.
 */
export const APP_PARTITION_UPKEEP_QUEUE_NAME = 'app-partition-upkeep';

/** Job name of the daily (and at-worker-start) run that makes the coming parts (WC-55). */
export const APP_PARTITION_UPKEEP_MAKE_JOB_NAME = 'make-app-partitions';

/** Job name of the hourly run that makes the coming parts and drops the expired ones (WC-48–WC-52, P92). */
export const APP_PARTITION_UPKEEP_DROP_JOB_NAME = 'drop-expired-app-partitions';

/**
 * Days ahead whose parts are made with `SCALED_SWEEPS_ENABLED` off (S17, P97): at least 14 — the
 * database function refuses fewer.
 */
export const APP_PARTITION_MAKE_AHEAD_DAYS = 14;

/**
 * Days ahead whose parts are made with `SCALED_SWEEPS_ENABLED` on (fix-dm-engine-hardening AW1, F26):
 * an upkeep outage has to last two months before a row can land in a DEFAULT part.
 */
export const APP_PARTITION_SCALED_MAKE_AHEAD_DAYS = 60;

/**
 * Parts one call of the database function may make or drop with `SCALED_SWEEPS_ENABLED` on
 * (fix-dm-engine-hardening AW2, F32): one — each call is its own short transaction, so a webhook
 * insert waits for at most one part's DDL (its short lock timeout, then the next call or round).
 */
export const APP_PARTITION_PART_CHANGES_PER_COMMIT = 1;

/**
 * Most one-part calls a run makes per table (AW2) — 47 make a daily table's 60 days on the first run;
 * a longer backlog goes on at the next run (hourly).
 */
export const APP_PARTITION_MAX_CALLS_PER_TABLE = 200;

/** Fewer ready days ahead than this alerts the team (S17: "alert below 7"). */
export const APP_PARTITION_READY_ALERT_DAYS = 7;

/**
 * The oldest kept part past its drop time by more than this alerts the team (P92: "alerts after 1
 * day"), in seconds.
 */
export const APP_PARTITION_OVERDUE_ALERT_SECONDS = 24 * 60 * 60;

/** One time-split table the upkeep keeps: its parent and how many days after a part ends it goes. */
export type AppPartitionUpkeepSpec = {
  /** The `app` parent, schema-qualified — one of the sixteen the database function accepts. */
  readonly table: string;
  /** Days after the end of a part's range that the part is dropped. */
  readonly keepDays: number;
  /**
   * `true` when the parts are dropped only with `SCALED_SWEEPS_ENABLED` on — with it off they are
   * still made, and the hourly batch clean-up removes the rows (`app.broadcast_recipients`, WC-18).
   */
  readonly isDroppedOnlyWithScaledSweeps?: boolean;
};

/**
 * The sixteen time-split tables (P33, P96; `app.broadcast_recipients` since fix-dm-engine-hardening
 * BC3 / AW4; the conversation messages since feat-instagram-inbox R3, the comments and mentions since
 * feat-instagram-engage R1–R2, the analytics day counts, insight snapshots and story insights since
 * feat-instagram-insights R1–R3, the tracked link clicks since feat-notifications-links-tags-and-inbox R1) in the order the upkeep visits them. The order matters
 * for the drops: the rows that point into a runs part (messages, run events) are gone before it is
 * detached, so their foreign keys never block a drop (AU36 (5): "the messages' parts always go
 * first").
 *
 * @remarks
 * Keep times: webhook events and their keys 8 days (WC-48, D15), send attempts 8 days (WC-49),
 * messages 30 days after their week (WC-50, P13), broadcast recipients 98 days after the week of
 * their broadcast's start (90 days + the 7-day "when her chat opens" wait + a day; WC-18, only with
 * `SCALED_SWEEPS_ENABLED`), comment logs 90 days after their month (WC-52),
 * conversation messages 365 days after their month (I-D5),
 * comments and mentions 90 days after their month (E-D3), the analytics day counts, insight snapshots
 * and story insights 396 days after their month (13 months, feat-instagram-insights K3),
 * run events and runs 98 days after their month — 90 days after the last run in it can have ended
 * (WC-51, AU36), tracked link clicks 396 days after their month (13 months, TL9). The part unit (day, week, month) is the table's own, fixed in the function.
 */
export const APP_PARTITION_UPKEEP_SPECS: readonly AppPartitionUpkeepSpec[] = [
  { table: 'app.instagram_webhook_events', keepDays: INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS },
  { table: 'app.instagram_webhook_event_keys', keepDays: INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS },
  { table: 'app.instagram_send_attempts', keepDays: INSTAGRAM_SEND_ATTEMPT_KEEP_DAYS },
  { table: 'app.instagram_outgoing_messages', keepDays: INSTAGRAM_MESSAGE_KEEP_DAYS },
  {
    table: 'app.broadcast_recipients',
    keepDays: BROADCAST_RECIPIENT_PART_DROP_AFTER_DAYS,
    isDroppedOnlyWithScaledSweeps: true,
  },
  { table: 'app.automation_comment_logs', keepDays: AUTOMATION_RUN_KEEP_DAYS },
  { table: 'app.instagram_comments', keepDays: INSTAGRAM_COMMENT_KEEP_DAYS },
  {
    table: 'app.instagram_conversation_messages',
    keepDays: INSTAGRAM_CONVERSATION_MESSAGE_KEEP_DAYS,
  },
  { table: 'app.instagram_mentions', keepDays: INSTAGRAM_MENTION_KEEP_DAYS },
  { table: 'app.instagram_analytics_day_counts', keepDays: INSTAGRAM_INSIGHTS_KEEP_DAYS },
  { table: 'app.instagram_insight_snapshots', keepDays: INSTAGRAM_INSIGHT_KEEP_DAYS },
  { table: 'app.instagram_story_insights', keepDays: INSTAGRAM_STORY_INSIGHT_KEEP_DAYS },
  { table: 'app.automation_outcome_day_counts', keepDays: INSTAGRAM_INSIGHTS_KEEP_DAYS },
  { table: 'app.automation_run_events', keepDays: AUTOMATION_RUN_PART_DROP_AFTER_DAYS },
  { table: 'app.automation_runs', keepDays: AUTOMATION_RUN_PART_DROP_AFTER_DAYS },
  { table: 'app.tracked_link_clicks', keepDays: TRACKED_LINK_CLICK_KEEP_DAYS },
];
