import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import { withSavepoint } from '@/infrastructure/database/transaction.js';
import { notifyOrganizationKind } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import type { ConditionReferences } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js';
import type { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

/**
 * The automations and custom properties a sent broadcast's copy of the conditions names, resolved
 * for its audience — or, when one no longer resolves, the broadcast cancelled and its people told
 * (fix-broadcast-missing-automation B-08; a custom property, feat-audience AU-D30).
 *
 * @remarks
 * - **Algorithm:** the conditions' references resolved against the account by the one condition
 *   service (`resolveConditionReferences`, feat-audience BS2 — automations, deleted ones included:
 *   their runs stay, BC12; custom properties, CP8). Every id resolved → the references, for the
 *   audience SQL. One automation missing (purged after its deletion, between the send and this
 *   read) → `cancelForAudienceProblem` (`scheduled` · `sending` · `waiting_for_chats` → `cancelled`
 *   · `automation_gone`); else one custom property missing (deleted since the send, AU-D30) → the
 *   same cancel · `audience_invalid` (the tree no longer resolves; no reason of its own). Only when
 *   this call moved the row, one `broadcast.stopped` notice (`automation_problem` kind: the
 *   automation editors, in-app and email, plus whoever made it), keyed `broadcast-stopped:<brc_…>`,
 *   its copy naming what went (`broadcastStopped` / `broadcastStoppedPropertyGone`); answers `null`
 *   — build, match and count nothing.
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
  conditionService,
  organizationId,
  channelAccountId,
  broadcastId,
  conditions,
}: {
  databaseHandle?: RequestScopedPostgresDatabase;
  /** The caller's own scope — the job's, or the route's request scope — for the stop notice. */
  scope: OrganizationPrincipalDatabaseScope;
  /** The one condition language (feat-audience BS2) — the reference lookup. */
  conditionService: BroadcastSegmentConditionService;
  organizationId: number;
  channelAccountId: number;
  broadcastId: number;
  /** The copy of the conditions, already re-read strictly (`readStoredConditions`). */
  conditions: SegmentConditions;
}): Promise<ConditionReferences | null> {
  const {
    references,
    missingAutomationPublicIds,
    missingPropertyPublicIds,
    missingBroadcastPublicIds,
  } = await conditionService.resolveConditionReferences({
    databaseHandle,
    organizationId,
    channelAccountId,
    conditions,
    field: null,
  });
  if (
    missingAutomationPublicIds.length === 0 &&
    missingPropertyPublicIds.length === 0 &&
    missingBroadcastPublicIds.length === 0
  ) {
    return references;
  }
  // A gone automation, or a `clicked_link` broadcast purged since the send, keeps the gone
  // reason; a gone custom property is a tree that no longer resolves (feat-audience AU-D30).
  const isAutomationGone =
    missingAutomationPublicIds.length > 0 || missingBroadcastPublicIds.length > 0;
  const reason = isAutomationGone ? 'automation_gone' : 'audience_invalid';
  const cancelled = await new BroadcastRepository(databaseHandle).cancelForAudienceProblem({
    organizationId,
    broadcastId,
    reason,
  });
  if (cancelled === null) return null;
  logger.warn(
    {
      organizationPublicId: cancelled.organizationPublicId,
      broadcastPublicId: cancelled.broadcastPublicId,
      missingAutomationPublicIds,
      missingBroadcastPublicIds,
      missingPropertyPublicIds,
    },
    isAutomationGone
      ? 'app.broadcast.cancelled_automation_gone'
      : 'app.broadcast.cancelled_property_gone',
  );
  try {
    await withSavepoint(() =>
      notifyOrganizationKind({
        scope,
        type: 'broadcast.stopped',
        copy: {
          key: isAutomationGone ? 'broadcastStopped' : 'broadcastStoppedPropertyGone',
          values: { broadcastName: cancelled.name },
        },
        dedupeKey: `broadcast-stopped:${cancelled.broadcastPublicId}`,
        actionPath: `/broadcasts/${cancelled.broadcastPublicId}`,
        subjectUserId: cancelled.createdByUserId,
        data: { reason, broadcast_id: cancelled.broadcastPublicId },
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

/**
 * Cancels an active broadcast whose stored copy of the conditions no longer reads — an unknown field
 * or key after a rollback (feat-audience BC5, BRC1, AU-A12): the audience build stops instead of
 * reaching a wider audience.
 *
 * @remarks
 * - **Algorithm:** `cancelForAudienceProblem` (`scheduled` · `sending` · `waiting_for_chats` →
 *   `cancelled` · `audience_invalid`); the end duty settles what already waits.
 * - **Failure modes:** a cancel error propagates and rolls the caller's unit back (its job retries).
 * - **Side effects:** the broadcast's status, `cancelled_at` and `cancel_reason`, in the caller's
 *   unit; one warning log (`app.broadcast.cancelled_audience_invalid`) when this call moved it.
 * - **Notes:** no notice is sent — the owner sees the reason on the broadcast (feat-audience WC-1);
 *   a gone automation (`automation_gone`) or custom property (`audience_invalid`, AU-D30) is
 *   {@link resolveBroadcastAutomationsOrCancel}'s, with its notice. Answers whether this call
 *   cancelled it.
 */
export async function cancelBroadcastForInvalidAudience({
  databaseHandle,
  organizationId,
  broadcastId,
}: {
  databaseHandle?: RequestScopedPostgresDatabase | undefined;
  organizationId: number;
  broadcastId: number;
}): Promise<boolean> {
  const cancelled = await new BroadcastRepository(databaseHandle).cancelForAudienceProblem({
    organizationId,
    broadcastId,
    reason: 'audience_invalid',
  });
  if (cancelled === null) return false;
  logger.warn(
    {
      organizationPublicId: cancelled.organizationPublicId,
      broadcastPublicId: cancelled.broadcastPublicId,
    },
    'app.broadcast.cancelled_audience_invalid',
  );
  return true;
}
