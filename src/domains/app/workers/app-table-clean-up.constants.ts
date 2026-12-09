import { SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN } from '@/shared/constants/limits.constants.js';

/**
 * Job name of the hourly batch clean-up of the plain `app` tables (feat-instagram-dm-sending WC-53,
 * WC-54, WC-62; P92) — it rides the partition upkeep's queue (`APP_PARTITION_UPKEEP_QUEUE_NAME`), so
 * no queue or pool place is added (P140); schedule: `src/infrastructure/queue/scheduler.ts`.
 */
export const APP_TABLE_CLEAN_UP_JOB_NAME = 'clean-up-app-tables';

/**
 * Per-table caps of one run — the plan's rows a day × 2 (P92; plan §42.4 and the size table,
 * plan:L4147–L4167, L7464), rounded up to whole 5,000-row batches.
 *
 * @remarks
 * Recipients about 1.0 million a day at target → 2,000,000; tag events up to about 1 million over 8
 * days (bulk tags) → 250,000; month counts 16 slots per organization, all of one month due on one
 * day → 500,000; stop history, deleted broadcasts and deleted segments are small → the small-table cap (50,000) each.
 */
export const APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN = {
  broadcasts: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  segments: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  broadcastRecipients: 2_000_000,
  instagramSendStops: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  contactTagEvents: 250_000,
  messageMonthCounts: 500_000,
  /**
   * Send day counts past 7 days (fix-loose-ends R1): one row per account a day, a day's worth due
   * each day → the small-table cap.
   */
  instagramSendDayCounts: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  /**
   * Masked webhook payloads cleared 72 h after processing (fix-dm-engine-hardening WC-17): about
   * 0.5 million events a day at target → 1,000,000.
   */
  instagramWebhookPayloads: 1_000_000,
  /** Held echoes past 15 minutes (fix-dm-engine-hardening WC-23) — the repair drops most first. */
  instagramUnmatchedEchoes: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  /** Finished bulk actions 90 days on (WC-23) — one row per bulk action, a few a day. */
  contactBulkActions: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  /** Decided token checks 90 days on (WC-23) — one per callback, plus a sweep's per connection. */
  channelConnectionChecks: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  /** Resolved health problems 90 days on (feat-automation-health HP11) — a few per account a month. */
  healthProblems: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
  /**
   * Contact exports past `expires_at`, their file first (feat-audience CE7, WC-7) — one row per
   * export an Owner or Admin asks for, a few a day per organization → the small-table cap.
   */
  contactExports: SMALL_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
} as const;

/**
 * Expired contact exports one page of the purge reads (feat-audience WC-7): each row's file is
 * deleted from storage one call at a time before the page's rows go — the GDPR export purge's page
 * (`user-data-export-retention.processor.ts`), so one unit's storage calls stay short.
 */
export const APP_TABLE_CLEAN_UP_CONTACT_EXPORT_PAGE_SIZE = 500;

/**
 * Days before an automation's purge is due (180 days after its delete) that the clean-up deletes the
 * account file links it alone names (WC-47, 6.C.10): the links are found through the automation's
 * `steps`, so they must go while it still exists — the automation code imports no channel folder
 * (AUC13), so the links go here and the automation purge (hourly at :47) follows.
 */
export const APP_TABLE_CLEAN_UP_FILE_LINK_LEAD_DAYS = 1;
