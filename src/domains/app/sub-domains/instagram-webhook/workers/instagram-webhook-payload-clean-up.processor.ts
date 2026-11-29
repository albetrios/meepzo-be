import type { BatchDeleteResult } from '@/infrastructure/database/utils/batch-delete.util.js';
import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { groupScanRowsByOrganization } from '@/infrastructure/queue/worker-runtime/worker-organization-group.util.js';
import {
  createRetentionInstagramWebhookEventRepository,
  createWorkerInstagramWebhookEventRepository,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';

/** Most events one clear statement names (their `(id, created_at)` keys). */
const CLEAR_PIECE_SIZE = 500;

/**
 * Removes up to `maxRows` expired masked webhook payloads (fix-dm-engine-hardening WH4, D7, WC-17)
 * — one unit of the hourly app clean-up: the payload and its `payload_expires_at` cleared on done
 * events whose 72 h passed by the database's clock.
 *
 * @remarks
 * - **Algorithm:** the due events read across organizations under `runGlobalRetentionWorkerJob`
 *   (the sweep arm, `USING` only — it can read them but not change them), oldest expiry first; then
 *   each organization's events cleared in its own job scope, 500 per statement, keyed by
 *   `(id, created_at)` with the expiry re-checked.
 * - **Failure modes:** a database error propagates — the clean-up logs the table and goes on.
 * - **Side effects:** clears `payload` / `payload_expires_at` on the rows; the events stay.
 * - **Notes:** answers in the clean-up's delete shape (`deletedCount` = payloads cleared, never
 *   blocked); `hasMore` when it read a full piece.
 */
export async function clearExpiredInstagramWebhookPayloads({
  maxRows,
}: {
  maxRows: number;
}): Promise<BatchDeleteResult> {
  const due = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionInstagramWebhookEventRepository(databaseHandle).listExpiredMaskedPayloads({
      limit: maxRows,
    }),
  );
  const createdAtOf = new Map(due.map((row) => [row.eventId, row.createdAt]));
  const groups = groupScanRowsByOrganization(due.map((row) => ({ ...row, rowId: row.eventId })));
  let deletedCount = 0;
  for (const [organizationPublicId, { organizationId, rowIds }] of groups) {
    const events = rowIds.flatMap((eventId) => {
      const createdAt = createdAtOf.get(eventId);
      return createdAt === undefined ? [] : [{ eventId, createdAt }];
    });
    for (let start = 0; start < events.length; start += CLEAR_PIECE_SIZE) {
      const piece = events.slice(start, start + CLEAR_PIECE_SIZE);
      deletedCount += await runOrganizationScopedWorkerJob({
        job: { organizationPublicId },
        processor: (databaseHandle) =>
          createWorkerInstagramWebhookEventRepository(databaseHandle).clearExpiredMaskedPayloads({
            organizationId,
            events: piece,
          }),
      });
    }
  }
  return { deletedCount, blockedCount: 0, hasMore: due.length >= maxRows };
}

/**
 * How many seconds the oldest expired masked webhook payload is overdue (fix-dm-engine-hardening
 * WC-17) — the clean-up's "oldest row past its keep time" gauge; `0` when none.
 *
 * @remarks
 * Algorithm: one read under `runGlobalRetentionWorkerJob`. Failure modes: a database error
 * propagates. Side effects: none.
 */
export function readInstagramWebhookPayloadOverdueSeconds(): Promise<number> {
  return runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionInstagramWebhookEventRepository(
      databaseHandle,
    ).readMaskedPayloadOverdueSeconds(),
  );
}
