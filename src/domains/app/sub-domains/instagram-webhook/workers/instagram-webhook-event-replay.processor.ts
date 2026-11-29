import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  createRetentionInstagramWebhookEventRepository,
  createWorkerInstagramWebhookEventRepository,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { INSTAGRAM_WEBHOOK_EVENT_REPLAY_MAX_EVENTS } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';

/** Most events one replay statement names (their `(id, created_at)` keys). */
const REPLAY_PIECE_SIZE = 500;

/**
 * Which events an operator replay sends back to intake (fix-dm-engine-hardening WH4).
 *
 * @remarks
 * Notes: the organization is required — a replay never spans tenants; the window is the received
 * time (`created_at`), `[receivedFrom, receivedTo)`.
 */
export interface InstagramWebhookEventReplayInput {
  /** `org_…` — the organization whose events are replayed (required: a replay never spans tenants). */
  organizationPublicId: string;
  /** `cha_…` — only this channel account's events; absent — every account of the organization. */
  channelAccountPublicId?: string | undefined;
  /** Received at or after this time. */
  receivedFrom: Date;
  /** Received before this time. */
  receivedTo: Date;
  /** Most events this run replays; defaults to {@link INSTAGRAM_WEBHOOK_EVENT_REPLAY_MAX_EVENTS}. */
  limit?: number | undefined;
}

/**
 * What one operator replay did — counts and kind groups only, never a payload.
 *
 * @remarks
 * Notes: logged as `app.instagram_webhook.events_replayed` and written to the audit entry the
 * script records.
 */
export interface InstagramWebhookEventReplayResult {
  /**
   * Replayable events in the window: `skipped` ones (except `erased` / `unsent`) still holding their
   * masked payload and `failed` ones — never `processed` (owner decision).
   */
  listedCount: number;
  /** Events sent back to `received` (another run may have taken one in between). */
  replayedCount: number;
  /** The kind groups that got events back — intake's jobs the stuck-event pick-up adds. */
  intakeGroups: InstagramWebhookEventIntakeGroup[];
}

/**
 * The operator replay of webhook events (fix-dm-engine-hardening WH4, D7, AC-4): one organization's
 * **skipped** events (except `erased` / `unsent` — those skips are final: the unsend marker is looked
 * back on for 24 h only, and the erasure check runs only with `SCALED_SWEEPS_ENABLED`; still holding
 * their masked payload, 72 h) and **failed** events received in a window go back to `received`, so intake takes them in again — the way to retry what was not acted
 * on. **Processed events are never replayed** (owner decision): the run engine's "already handled"
 * check (`hasRunMovedByEvent`) matches only a run's last event key, so a second pass over a
 * processed event could send a DM twice; its masked payload stays readable through route 62 for
 * 72 h. Run by `pnpm ops:instagram-webhook:replay`, which audits it.
 *
 * @remarks
 * - **Algorithm:** the events read under `runGlobalRetentionWorkerJob` (maintenance scope — the
 *   sweep arm reads, never changes), oldest first, at most `limit`; then sent back in the
 *   organization's own job scope, 500 per statement, keyed by `(id, created_at)` with the rule
 *   re-checked (`skipped` (except `erased` / `unsent`) with an unexpired masked payload, or `failed`): tries from 0, no claim, no
 *   error, skip reason or retry time, the payload and its expiry kept. The stuck-event pick-up
 *   (every minute) then hands each account's kind group to intake — no queue is touched here.
 * - **Failure modes:** a database error propagates; the pieces already sent back stay (a second
 *   run skips them — they are no longer skipped or failed).
 * - **Side effects:** the events' status and claim columns; one `info` log with counts.
 * - **Notes:** intake reads a skipped event's masked payload — text cut to 40 characters, emails,
 *   phones and links masked (D7) — and a failed event's kept body (WH22), as the hourly retry does.
 */
export async function runInstagramWebhookEventReplay({
  organizationPublicId,
  channelAccountPublicId,
  receivedFrom,
  receivedTo,
  limit = INSTAGRAM_WEBHOOK_EVENT_REPLAY_MAX_EVENTS,
}: InstagramWebhookEventReplayInput): Promise<InstagramWebhookEventReplayResult> {
  const listed = await runGlobalRetentionWorkerJob((databaseHandle) =>
    createRetentionInstagramWebhookEventRepository(databaseHandle).listReplayableEvents({
      organizationPublicId,
      channelAccountPublicId,
      receivedFrom,
      receivedTo,
      limit,
    }),
  );
  const organizationId = listed[0]?.organizationId;
  const intakeGroups = new Set<InstagramWebhookEventIntakeGroup>();
  let replayedCount = 0;
  if (organizationId !== undefined) {
    for (let start = 0; start < listed.length; start += REPLAY_PIECE_SIZE) {
      const piece = listed.slice(start, start + REPLAY_PIECE_SIZE);
      const replayed = await runOrganizationScopedWorkerJob({
        job: { organizationPublicId },
        processor: (databaseHandle) =>
          createWorkerInstagramWebhookEventRepository(databaseHandle).returnEventsForReplay({
            organizationId,
            events: piece,
          }),
      });
      replayedCount += replayed.length;
      for (const { intakeGroup } of replayed) intakeGroups.add(intakeGroup);
    }
  }
  const result = { listedCount: listed.length, replayedCount, intakeGroups: [...intakeGroups] };
  logger.info(
    { organizationPublicId, channelAccountPublicId: channelAccountPublicId ?? null, ...result },
    'app.instagram_webhook.events_replayed',
  );
  return result;
}
