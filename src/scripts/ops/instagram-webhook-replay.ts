/**
 * The operator replay of Instagram webhook events (fix-dm-engine-hardening WH4, D7, AC-4): sends one
 * organization's events received in a window that were **skipped** (except `erased` / `unsent`,
 * whose skips are final; still holding their masked payload, kept 72 h after processing) or
 * **failed** back to intake. Processed events are never
 * replayed — a second pass could send a DM twice; read them through route 62 instead. The
 * stuck-event pick-up hands them to intake within about two minutes. Every run is audited in the
 * organization's log (`app.instagram_webhook_event.replayed`).
 *
 * Usage:
 *   pnpm ops:instagram-webhook:replay --organization org_… --from 2026-11-27T10:00:00Z \
 *     --to 2026-11-27T11:00:00Z --reason "INC-42: keyword miss" [--account cha_…] [--limit 500]
 *
 * Runs in its own process (as the migration runner does), so its database pools close with it.
 */
import { isMain, parseCommandLine } from '@tooling/setup/common/script.js';

/** The audit action every replay writes (docs/reference/security/audit-logs.md). */
export const INSTAGRAM_WEBHOOK_EVENT_REPLAYED_AUDIT_ACTION = 'app.instagram_webhook_event.replayed';

/** A public id as the replay takes it: `<prefix>_` and 21 lower-case letters or digits. */
function requirePublicId({
  value,
  prefix,
  flag,
}: {
  value: string | undefined;
  prefix: string;
  flag: string;
}): string {
  if (value === undefined || !new RegExp(`^${prefix}_[a-z0-9]{21}$`).test(value)) {
    throw new Error(`${flag} must be a ${prefix}_… public id`);
  }
  return value;
}

/** An ISO 8601 time the replay takes. */
function requireTime({ value, flag }: { value: string | undefined; flag: string }): Date {
  const time = value === undefined ? Number.NaN : Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`${flag} must be an ISO 8601 time`);
  return new Date(time);
}

/** Replays the events the options name, audits the run and returns the line to print. */
export async function runInstagramWebhookReplayCommand(options: {
  organization?: string | undefined;
  account?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  reason?: string | undefined;
  limit?: string | undefined;
}): Promise<string> {
  const organizationPublicId = requirePublicId({
    value: options.organization,
    prefix: 'org',
    flag: '--organization',
  });
  const channelAccountPublicId =
    options.account === undefined
      ? undefined
      : requirePublicId({ value: options.account, prefix: 'cha', flag: '--account' });
  const receivedFrom = requireTime({ value: options.from, flag: '--from' });
  const receivedTo = requireTime({ value: options.to, flag: '--to' });
  if (receivedTo.getTime() <= receivedFrom.getTime()) throw new Error('--to must be after --from');
  const reason = options.reason?.trim() ?? '';
  if (reason.length === 0 || reason.length > 500) {
    throw new Error('--reason is required (at most 500 characters): why the events are replayed');
  }
  const limit = options.limit === undefined ? undefined : Number(options.limit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new Error('--limit must be a whole number above 0');
  }

  const { runInstagramWebhookEventReplay } = await import(
    '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-event-replay.processor.js'
  );
  const { createDomainContainers } = await import('@/worker-containers.js');
  const { recordAuditEvent } = await import('@/shared/utils/infrastructure/audit-record.util.js');
  const { logger } = await import('@/shared/utils/infrastructure/logger.util.js');
  const { closeDatabase } = await import('@/infrastructure/database/connection.js');
  try {
    const result = await runInstagramWebhookEventReplay({
      organizationPublicId,
      channelAccountPublicId,
      receivedFrom,
      receivedTo,
      limit,
    });
    const { auditDomain } = createDomainContainers();
    await recordAuditEvent({
      auditService: auditDomain.auditService,
      log: logger,
      input: {
        anonymousActor: true,
        action: INSTAGRAM_WEBHOOK_EVENT_REPLAYED_AUDIT_ACTION,
        resource_type: 'instagram_webhook_event',
        organization_public_id: organizationPublicId,
        severity: 'WARNING',
        metadata: {
          source: 'operator',
          reason,
          channel_account_public_id: channelAccountPublicId ?? null,
          received_from: receivedFrom.toISOString(),
          received_to: receivedTo.toISOString(),
          listed_count: result.listedCount,
          replayed_count: result.replayedCount,
        },
      },
    });
    return `replayed ${result.replayedCount} of ${result.listedCount} skipped (except erased / unsent) or failed events (${result.intakeGroups.join(', ') || 'none'}); the pick-up hands them to intake within about two minutes`;
  } finally {
    await closeDatabase();
  }
}

async function main(): Promise<void> {
  await import('@/shared/config/load-env-files.js');
  const { values } = parseCommandLine({
    args: process.argv.slice(2),
    options: {
      organization: { type: 'string' },
      account: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      reason: { type: 'string' },
      limit: { type: 'string' },
    },
  });
  const line = await runInstagramWebhookReplayCommand(values);
  process.stdout.write(`${line}\n`);
}

if (isMain(import.meta.url)) {
  main()
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      process.stderr.write(`✗ ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    });
}
