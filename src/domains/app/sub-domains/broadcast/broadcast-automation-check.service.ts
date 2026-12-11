import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import { withSavepoint } from '@/infrastructure/database/transaction.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';
import {
  BroadcastSegmentRepository,
  type SegmentAutomationIds,
  segmentAutomationPublicIds,
  segmentClickedLinkPublicIds,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * The automations a sent broadcast's copy of the conditions names, resolved for its audience — or,
 * when one no longer resolves, the broadcast cancelled and its people told
 * (fix-broadcast-missing-automation B-08).
 *
 * @remarks
 * - **Algorithm:** the conditions' automation public ids (`segmentAutomationPublicIds`) resolved
 *   against the account's automations, deleted ones included (their runs stay, BC12), and a
 *   `clicked_link` condition's broadcast ids against the account's broadcasts, deleted ones
 *   included (feat-notifications-links-tags-and-inbox BT2; one map — the prefixes never collide).
 *   Every id resolved → the map, for the audience SQL. One missing (purged after its deletion,
 *   between the send and this read) → `cancelForAutomationGone` (`scheduled` · `sending` · `waiting_for_chats`
 *   → `cancelled` · `automation_gone`) and, only when this call moved the row, one
 *   `broadcast.stopped` notice (`automation_problem` kind: the automation editors, in-app and email,
 *   plus whoever made it), keyed `broadcast-stopped:<brc_…>`; answers `null` — build, match and
 *   count nothing.
 * - **Failure modes:** a read or cancel error propagates and rolls the caller's unit back (its job
 *   or event retries; the guarded cancel keeps the retry once). The notice runs in a savepoint
 *   (`withSavepoint`): a failed notice is logged (`app.broadcast.stopped_notice_failed`) and never
 *   rolls back the cancel — nor, on the "chat opens" path, the webhook intake's inbound write around
 *   it (the pre-merge review; the inbox new-message notice's pattern).
 * - **Side effects:** the broadcast's status, `cancelled_at` and `cancel_reason`; notification and
 *   outbox rows — all in the caller's unit of work.
 * - **Notes:** the one check behind the audience piece, the "when her chat opens" match and the
 *   waiting broadcast's matched count, so the three cannot drift. Without it a missing id read as
 *   automation `0`: "never ran it" matched every contact with an open chat. `databaseHandle` is the
 *   caller's open unit (omitted inside a request-scoped context); `scope` is the caller's own scope
 *   (the job's, or a route's request scope when a pause or delete ends runs) — never one minted
 *   here (the principal-scope minting policy).
 */
export async function resolveBroadcastAutomationsOrCancel({
  databaseHandle,
  scope,
  organizationId,
  channelAccountId,
  broadcastId,
  conditions,
}: {
  databaseHandle?: RequestScopedPostgresDatabase;
  /** The caller's own scope — the job's, or the route's request scope — for the stop notice. */
  scope: OrganizationPrincipalDatabaseScope;
  organizationId: number;
  channelAccountId: number;
  broadcastId: number;
  conditions: SegmentConditions;
}): Promise<SegmentAutomationIds | null> {
  const publicIds = segmentAutomationPublicIds(conditions);
  const { broadcastPublicIds } = segmentClickedLinkPublicIds(conditions);
  const segmentRepository = new BroadcastSegmentRepository(databaseHandle);
  const automationIds = await segmentRepository.findAccountAutomationIds({
    organizationId,
    channelAccountId,
    automationPublicIds: publicIds,
  });
  const broadcastIds = await segmentRepository.findAccountBroadcastIds({
    organizationId,
    channelAccountId,
    broadcastPublicIds,
  });
  const missing = publicIds.filter((publicId) => !automationIds.has(publicId));
  const missingBroadcasts = broadcastPublicIds.filter((publicId) => !broadcastIds.has(publicId));
  if (missing.length === 0 && missingBroadcasts.length === 0) {
    return new Map([...automationIds, ...broadcastIds]);
  }
  const cancelled = await new BroadcastRepository(databaseHandle).cancelForAutomationGone({
    organizationId,
    broadcastId,
  });
  if (cancelled === null) return null;
  logger.warn(
    {
      organizationPublicId: cancelled.organizationPublicId,
      broadcastPublicId: cancelled.broadcastPublicId,
      missingAutomationPublicIds: missing,
      missingBroadcastPublicIds: missingBroadcasts,
    },
    'app.broadcast.cancelled_automation_gone',
  );
  try {
    await withSavepoint(() =>
      notifyOrganizationKind({
        scope,
        type: 'broadcast.stopped',
        copy: { key: 'broadcastStopped', values: { broadcastName: cancelled.name } },
        dedupeKey: `broadcast-stopped:${cancelled.broadcastPublicId}`,
        actionPath: `/broadcasts/${cancelled.broadcastPublicId}`,
        subjectUserId: cancelled.createdByUserId,
        data: { reason: 'automation_gone', broadcast_id: cancelled.broadcastPublicId },
      }),
    );
  } catch (error) {
    logger.warn(
      {
        organizationPublicId: cancelled.organizationPublicId,
        broadcastPublicId: cancelled.broadcastPublicId,
        errorName: error instanceof Error ? error.name : typeof error,
      },
      'app.broadcast.stopped_notice_failed',
    );
  }
  return null;
}
