import { HEALTH_PROBLEM_RESOLVED_KEEP_DAYS } from '@/domains/app/sub-domains/health-problem/health-problem.constants.js';
import { createRetentionHealthProblemRepository } from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  AUTOMATION_TOMBSTONE_RETENTION_DAYS,
  MESSAGE_MONTH_COUNT_KEEP_MONTHS,
} from '@/shared/constants/instagram.constants.js';
import { createRetentionInstagramAttachmentRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.repository.js';
import { INSTAGRAM_ECHO_HOLD_MINUTES } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import { createRetentionInstagramUnmatchedEchoRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-unmatched-echo.repository.js';
import { CONTACT_BULK_ACTION_KEEP_DAYS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import { createRetentionContactBulkActionRepository } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.repository.js';
import { createRetentionContactExportRepository } from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { getDefaultS3ObjectStorageAdapter } from '@/infrastructure/storage/s3-adapter.js';
import { purgeRowsAfterTheirObjects } from '@/infrastructure/storage/stored-object-purge.util.js';
import type { BatchDeleteResult } from '@/infrastructure/database/utils/batch-delete.util.js';
import { CHANNEL_CONNECTION_CHECK_KEEP_DAYS } from '@/domains/app/sub-domains/channel-connection/channel-connection-check.constants.js';
import { createRetentionChannelConnectionCheckRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-check.repository.js';
import {
  runTimeBudgetedCleanUp,
  type TimeBudgetedCleanUpReport,
  type TimeBudgetedCleanUpTable,
} from '@/infrastructure/queue/worker-runtime/time-budgeted-clean-up.util.js';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { BROADCAST_TOMBSTONE_RETENTION_DAYS } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';
import { createRetentionBroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { createRetentionBroadcastSegmentRepository } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { BROADCAST_RECIPIENT_KEEP_DAYS } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.constants.js';
import { createRetentionBroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { CONTACT_TAG_EVENT_KEEP_DAYS } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.constants.js';
import { createRetentionContactTagEventRepository } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.repository.js';
import {
  INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS,
  INSTAGRAM_SEND_STOP_KEEP_DAYS,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { createRetentionInstagramSendDayCountRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-day-count.repository.js';
import { createRetentionInstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { createRetentionMessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import {
  clearExpiredInstagramWebhookPayloads,
  readInstagramWebhookPayloadOverdueSeconds,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-payload-clean-up.processor.js';
import { env } from '@/shared/config/env.config.js';
import { DEFAULT_BATCH_DELETE_ROW_COUNT } from '@/shared/constants/limits.constants.js';
import {
  APP_TABLE_CLEAN_UP_CONTACT_EXPORT_PAGE_SIZE,
  APP_TABLE_CLEAN_UP_FILE_LINK_LEAD_DAYS,
  APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN,
} from './app-table-clean-up.constants.js';

/** `now` minus whole days. */
function daysBefore({ now, days }: { now: Date; days: number }): Date {
  return new Date(now.getTime() - days * MILLISECONDS_PER_DAY);
}

/** `now` minus whole minutes. */
function minutesBefore({ now, minutes }: { now: Date; minutes: number }): Date {
  return new Date(now.getTime() - minutes * MILLISECONDS_PER_MINUTE);
}

/** `now` minus whole calendar months (UTC). */
function monthsBefore({ now, months }: { now: Date; months: number }): Date {
  const cutoff = new Date(now.getTime());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}

/**
 * The new tables of fix-dm-engine-hardening the clean-up empties (WC-23, AW3, D23): held echoes 15
 * minutes after they arrived, finished bulk actions 90 days after `finished_at`, decided token
 * checks 90 days after they were asked for — whatever the flags, since rows written while a flag was
 * on must still go after it is turned off (an empty table is a no-op).
 */
function buildHardeningCleanUpTables(now: Date): TimeBudgetedCleanUpTable[] {
  const echoCutoff = minutesBefore({ now, minutes: INSTAGRAM_ECHO_HOLD_MINUTES });
  const bulkActionCutoff = daysBefore({ now, days: CONTACT_BULK_ACTION_KEEP_DAYS });
  const checkCutoff = daysBefore({ now, days: CHANNEL_CONNECTION_CHECK_KEEP_DAYS });
  const healthProblemCutoff = daysBefore({ now, days: HEALTH_PROBLEM_RESOLVED_KEEP_DAYS });
  return [
    // feat-automation-health HP11: resolved health problems 90 days after they resolved.
    {
      table: 'app.health_problems',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.healthProblems,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionHealthProblemRepository(handle).deleteResolvedBefore({
            cutoff: healthProblemCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionHealthProblemRepository(handle).readResolvedOverdueSeconds(
            healthProblemCutoff,
          ),
        ),
    },
    {
      table: 'app.instagram_unmatched_echoes',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.instagramUnmatchedEchoes,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramUnmatchedEchoRepository(handle).deleteReceivedBefore({
            cutoff: echoCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramUnmatchedEchoRepository(handle).readReceivedOverdueSeconds(
            echoCutoff,
          ),
        ),
    },
    {
      table: 'app.contact_bulk_actions',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.contactBulkActions,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionContactBulkActionRepository(handle).deleteFinishedBefore({
            cutoff: bulkActionCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionContactBulkActionRepository(handle).readFinishedOverdueSeconds(
            bulkActionCutoff,
          ),
        ),
    },
    {
      table: 'app.channel_connection_checks',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.channelConnectionChecks,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionChannelConnectionCheckRepository(handle).deleteDecidedRequestedBefore({
            cutoff: checkCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionChannelConnectionCheckRepository(
            handle,
          ).readDecidedRequestedOverdueSeconds(checkCutoff),
        ),
    },
  ];
}

/**
 * One unit of the expired contact exports' purge (feat-audience CE7, WC-7): up to `maxBatches` pages
 * of {@link APP_TABLE_CLEAN_UP_CONTACT_EXPORT_PAGE_SIZE} rows past `expires_at` (any status), each
 * row's file deleted first and the row only after — through {@link purgeRowsAfterTheirObjects}, each
 * page's read and delete in its own `runGlobalRetentionWorkerJob`, the storage calls outside both.
 * A failed file delete keeps its row for the next hour (counted as blocked); an open storage circuit
 * ends the unit.
 */
async function purgeExpiredContactExports({
  cutoff,
  maxBatches,
  objectStorage,
}: {
  cutoff: Date;
  maxBatches: number;
  objectStorage: ObjectStoragePort;
}): Promise<BatchDeleteResult> {
  let pagesRead = 0;
  let isLastPageFull = false;
  const result = await purgeRowsAfterTheirObjects({
    objectStorage,
    batchSize: APP_TABLE_CLEAN_UP_CONTACT_EXPORT_PAGE_SIZE,
    readBatch: async ({ afterId, limit }) => {
      if (pagesRead >= maxBatches) return [];
      pagesRead += 1;
      const rows = await runGlobalRetentionWorkerJob((handle) =>
        createRetentionContactExportRepository(handle).listExpired({ cutoff, afterId, limit }),
      );
      isLastPageFull = rows.length === limit;
      return rows.map((row) => ({ id: row.id, objectKey: row.s3_key, publicId: row.public_id }));
    },
    deleteRows: (ids) =>
      runGlobalRetentionWorkerJob((handle) =>
        createRetentionContactExportRepository(handle).deleteByIds(ids),
      ),
    onObjectKept: (row) =>
      logger.warn(
        { contactExportPublicId: row.publicId },
        'app-table-clean-up.contact_export_file_kept',
      ),
  });
  return {
    deletedCount: result.deletedCount,
    blockedCount: result.keptCount,
    hasMore: !result.stoppedOnOpenCircuit && isLastPageFull && pagesRead >= maxBatches,
  };
}

/**
 * The plain `app` tables the hourly clean-up empties, in its order, with each one's cutoff — the
 * broadcasts before the segments (a purged broadcast frees its segment) and before the recipients
 * (their cascade takes a purged broadcast's recipients first).
 *
 * @remarks
 * - **Algorithm:** the cutoffs from `now` (days, minutes, or calendar months in UTC for month
 *   counts), then one spec per table whose two steps each open their own
 *   `runGlobalRetentionWorkerJob` and call the table's retention-bound repository. The flag is read
 *   at call time: with `SCALED_SWEEPS_ENABLED` on the recipients leave by part (the partition
 *   upkeep, WC-18) instead of here. The masked webhook payloads (WC-17) and the held echoes, bulk
 *   actions and token checks (WC-23) are cleaned whatever the flags: rows a flag wrote while on
 *   still expire after it is turned off, and a unit over an empty table does nothing.
 * - **Failure modes:** none of its own — it only builds the specs.
 * - **Side effects:** none until a spec's step runs.
 * - **Notes:** exported so a test or a one-off run can see the order and the caps. `objectStorage`
 *   is the contact export files' store (feat-audience WC-7).
 */
export function buildAppTableCleanUpTables({
  now,
  objectStorage,
}: {
  now: Date;
  objectStorage: ObjectStoragePort;
}): TimeBudgetedCleanUpTable[] {
  const broadcastCutoff = daysBefore({ now, days: BROADCAST_TOMBSTONE_RETENTION_DAYS });
  const recipientCutoff = daysBefore({ now, days: BROADCAST_RECIPIENT_KEEP_DAYS });
  const stopCutoff = daysBefore({ now, days: INSTAGRAM_SEND_STOP_KEEP_DAYS });
  const tagEventCutoff = daysBefore({ now, days: CONTACT_TAG_EVENT_KEEP_DAYS });
  const monthCutoff = monthsBefore({ now, months: MESSAGE_MONTH_COUNT_KEEP_MONTHS });
  const dayCountCutoff = daysBefore({ now, days: INSTAGRAM_SEND_DAY_COUNT_KEEP_DAYS });
  return [
    {
      table: 'app.broadcasts',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.broadcasts,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionBroadcastRepository(handle).deleteTombstonedBefore({
            cutoff: broadcastCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionBroadcastRepository(handle).readTombstonedOverdueSeconds(broadcastCutoff),
        ),
    },
    {
      table: 'app.segments',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.segments,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionBroadcastSegmentRepository(handle).deleteTombstonedBefore({
            cutoff: broadcastCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionBroadcastSegmentRepository(handle).readTombstonedOverdueSeconds(
            broadcastCutoff,
          ),
        ),
    },
    // fix-dm-engine-hardening WC-18 (BC3, AW4): with SCALED_SWEEPS_ENABLED on, the recipients
    // leave by part (the partition upkeep), not by batch delete.
    ...(env.SCALED_SWEEPS_ENABLED
      ? []
      : [
          {
            table: 'app.broadcast_recipients',
            maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.broadcastRecipients,
            deleteUnit: ({ maxBatches }: { maxBatches: number }) =>
              runGlobalRetentionWorkerJob((handle) =>
                createRetentionBroadcastRecipientRepository(handle).deleteCreatedBefore({
                  cutoff: recipientCutoff,
                  maxBatches,
                }),
              ),
            readOldestOverdueSeconds: () =>
              runGlobalRetentionWorkerJob((handle) =>
                createRetentionBroadcastRecipientRepository(handle).readCreatedOverdueSeconds(
                  recipientCutoff,
                ),
              ),
          },
        ]),
    {
      table: 'app.instagram_send_stops',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.instagramSendStops,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramSendStopRepository(handle).deleteEndedStartedBefore({
            cutoff: stopCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramSendStopRepository(handle).readEndedStartedOverdueSeconds(
            stopCutoff,
          ),
        ),
    },
    {
      table: 'app.contact_tag_events',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.contactTagEvents,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionContactTagEventRepository(handle).deleteCreatedBefore({
            cutoff: tagEventCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionContactTagEventRepository(handle).readCreatedOverdueSeconds(
            tagEventCutoff,
          ),
        ),
    },
    {
      table: 'app.message_month_counts',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.messageMonthCounts,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionMessageMonthCountRepository(handle).deleteMonthsBefore({
            cutoff: monthCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionMessageMonthCountRepository(handle).readMonthsOverdueSeconds(monthCutoff),
        ),
    },
    // fix-loose-ends R1 (P414): the send day counts — only today's row is read.
    {
      table: 'app.instagram_send_day_counts',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.instagramSendDayCounts,
      deleteUnit: ({ maxBatches }) =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramSendDayCountRepository(handle).deleteDaysBefore({
            cutoff: dayCountCutoff,
            maxBatches,
          }),
        ),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionInstagramSendDayCountRepository(handle).readDaysOverdueSeconds(
            dayCountCutoff,
          ),
        ),
    },
    // fix-dm-engine-hardening WC-17 (WH4, D7): a done event's masked payload goes 72 h after it
    // was processed — the payload is cleared, the event stays until its day part goes. Always run:
    // payloads masked while `SCALED_SWEEPS_ENABLED` was on still expire after it is turned off.
    {
      table: 'app.instagram_webhook_events',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.instagramWebhookPayloads,
      deleteUnit: ({ maxBatches }) =>
        clearExpiredInstagramWebhookPayloads({
          maxRows: maxBatches * DEFAULT_BATCH_DELETE_ROW_COUNT,
        }),
      readOldestOverdueSeconds: readInstagramWebhookPayloadOverdueSeconds,
    },
    ...buildHardeningCleanUpTables(now),
    // feat-audience WC-7 (CE7): exports past `expires_at`, any status — the file first, then the row.
    {
      table: 'app.contact_exports',
      maxRowsPerRun: APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.contactExports,
      deleteUnit: ({ maxBatches }) =>
        purgeExpiredContactExports({ cutoff: now, maxBatches, objectStorage }),
      readOldestOverdueSeconds: () =>
        runGlobalRetentionWorkerJob((handle) =>
          createRetentionContactExportRepository(handle).readExpiredOverdueSeconds(now),
        ),
    },
  ];
}

/**
 * The hourly batch clean-up of the plain `app` tables (feat-instagram-dm-sending WC-53, WC-54,
 * WC-62; routes-final § 7 BCC3, § 7.C BCC9; P75, P92, P9): deleted broadcasts and segments 90
 * days after their delete, ended stops after 90 days, contact tag events after 8 days, month counts
 * after 13 months; broadcast recipients after 90 days while `SCALED_SWEEPS_ENABLED` is off (on, the
 * partition upkeep drops their parts — fix-dm-engine-hardening WC-18); whatever the flags, the
 * masked webhook payloads 72 h after processing (WC-17), the held echoes after 15 minutes, finished
 * bulk actions and decided token checks after 90 days (WC-23); contact exports past `expires_at`,
 * their file first (feat-audience WC-7).
 *
 * @remarks
 * - **Algorithm:** first one retention unit of work deletes the account file links
 *   (`app.instagram_attachments`) that an automation deleted more than 179 days ago names and no
 *   live automation of its account does (WC-47, 6.C.10) — a day
 *   ({@link APP_TABLE_CLEAN_UP_FILE_LINK_LEAD_DAYS}) before the automation purge may remove the
 *   automation whose `steps` name them. Then {@link runTimeBudgetedCleanUp} over
 *   {@link buildAppTableCleanUpTables}: each
 *   table in units of capped batches, each unit its own `runGlobalRetentionWorkerJob`
 *   (`app.global_retention_cleanup`, the sweep arm every one of these policies carries in `USING`),
 *   until no due row is left, its cap ({@link APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN}) or its share
 *   of the 10-minute budget; then its "oldest row past its keep time" gauge.
 * - **Failure modes:** a failed table is logged and the others still run, then the run throws so
 *   BullMQ retries it (then the DLQ).
 * - **Side effects:** hard-deletes due rows and unused file links (one deleted early costs one
 *   upload again before the next send, SN20, never a send); a purged broadcast takes its recipients and messages by
 *   cascade, a purged segment sets a deleted broadcast's key null; an expired contact export's file
 *   is deleted from storage before its row; the `retention_cleanup_*` gauges;
 *   counts-only logs; a warn log and Sentry message for a table over a day behind.
 * - **Notes:** contacts are never removed by age (AC-18.4) — no table here holds them. Idempotent
 *   and safe to skip — the next hour catches up. `now` and `objectStorage` (the contact export
 *   files' store, WC-7) are injectable for tests.
 */
export async function runAppTableCleanUpJob({
  now = new Date(),
  objectStorage = getDefaultS3ObjectStorageAdapter(),
}: {
  now?: Date | undefined;
  objectStorage?: ObjectStoragePort | undefined;
} = {}): Promise<TimeBudgetedCleanUpReport[]> {
  const deletedFileLinks = await runGlobalRetentionWorkerJob((handle) =>
    createRetentionInstagramAttachmentRepository(handle).deleteUnusedByPurgedAutomations({
      deletedBefore: daysBefore({
        now,
        days: AUTOMATION_TOMBSTONE_RETENTION_DAYS - APP_TABLE_CLEAN_UP_FILE_LINK_LEAD_DAYS,
      }),
    }),
  );
  logger.info({ deletedFileLinks }, 'app-table-clean-up.file_links_deleted');

  return runTimeBudgetedCleanUp({
    logLabel: 'app-table-clean-up',
    tables: buildAppTableCleanUpTables({ now, objectStorage }),
  });
}
