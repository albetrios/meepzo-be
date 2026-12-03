import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  type HealthProblemKey,
  HealthProblemRepository,
} from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repository's handle — the suite reads past RLS. */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/**
 * The health problem repository's writes (feat-automation-health HP1–HP6, HP11) against the real
 * table: one open episode per subject and kind (a second open is a no-op, a resolved one makes room
 * for a new episode), refresh and resolve touch only an open episode, the alert's list leaves out
 * the notified ones, the automation's health fields are written only while it is live and changed,
 * and the clean-up deletes resolved episodes past the cutoff only.
 */
describe('HealthProblemRepository (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let automationId: number;
  const repository = () => new HealthProblemRepository(operatorHandle());

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    channelAccountId = (await insertInstagramAccount({ organizationId })).channel_account_id;
    automationId = (await insertAutomation({ organizationId, channelAccountId, status: 'live' }))
      .id;
  });

  const accountKey = (): HealthProblemKey => ({
    kind: 'webhooks_silent',
    automationId: null,
    channelAccountId,
    channelConnectionId: null,
  });

  const openAccountProblem = () =>
    repository().open({
      organizationId,
      publicId: generatePublicId('healthProblem'),
      subject: 'instagram_account',
      key: accountKey(),
      detail: { silent_minutes: 90 },
      isNotifiedByExistingNotice: false,
    });

  it('opens one episode per subject and kind; a resolved one makes room for the next', async () => {
    const first = await openAccountProblem();
    expect(first).not.toBeNull();
    await expect(openAccountProblem()).resolves.toBeNull();

    await repository().resolve({ organizationId, ids: [first!.id] });
    const second = await openAccountProblem();
    expect(second?.id).not.toBe(first!.id);
    expect((await repository().listOpen(organizationId)).map((row) => row.id)).toEqual([
      second!.id,
    ]);
  });

  it('refreshes and resolves only an open episode', async () => {
    const problem = await openAccountProblem();
    await repository().refresh({
      organizationId,
      id: problem!.id,
      detail: { silent_minutes: 120 },
    });
    await repository().resolve({ organizationId, ids: [problem!.id] });
    const [resolved] = await operatorQuery<{ detail: unknown; resolved_at: Date | null }[]>`
      SELECT detail, resolved_at FROM app.health_problems WHERE id = ${problem!.id}`;
    expect(resolved?.detail).toEqual({ silent_minutes: 120 });
    expect(resolved?.resolved_at).not.toBeNull();

    await repository().refresh({
      organizationId,
      id: problem!.id,
      detail: { silent_minutes: 999 },
    });
    const [after] = await operatorQuery<{ detail: unknown }[]>`
      SELECT detail FROM app.health_problems WHERE id = ${problem!.id}`;
    expect(after?.detail).toEqual({ silent_minutes: 120 });
  });

  it('lists the unnotified open episodes until one is marked notified', async () => {
    const problem = await openAccountProblem();
    expect((await repository().listUnnotifiedOpen(organizationId)).map((row) => row.id)).toEqual([
      problem!.id,
    ]);
    await repository().markNotified({ organizationId, id: problem!.id });
    await expect(repository().listUnnotifiedOpen(organizationId)).resolves.toEqual([]);
  });

  it('writes a live automation health only when it changes', async () => {
    const health = {
      status: 'degraded' as const,
      reason: 'delivery_failing' as const,
      since: new Date('2026-12-01T09:00:00.000Z'),
      lastDeliveredAt: null,
      lastFailedAt: new Date('2026-12-01T09:00:00.000Z'),
    };
    await expect(
      repository().updateAutomationHealth({ organizationId, automationId, health }),
    ).resolves.toBe(true);
    await expect(
      repository().updateAutomationHealth({ organizationId, automationId, health }),
    ).resolves.toBe(false);

    await operatorQuery`UPDATE app.automations
      SET status = 'paused', health_status = NULL, health_reason = NULL, health_since = NULL
      WHERE id = ${automationId}`;
    await expect(
      repository().updateAutomationHealth({
        organizationId,
        automationId,
        health: { ...health, status: 'stopped', reason: 'delivery_stopped' },
      }),
    ).resolves.toBe(false);
  });

  it('deletes resolved episodes past the cutoff only', async () => {
    const old = await openAccountProblem();
    await repository().resolve({ organizationId, ids: [old!.id] });
    await operatorQuery`UPDATE app.health_problems
      SET opened_at = now() - interval '100 days', last_seen_at = now() - interval '100 days',
          resolved_at = now() - interval '95 days'
      WHERE id = ${old!.id}`;
    const open = await openAccountProblem();

    await repository().deleteResolvedBefore({
      cutoff: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
      maxBatches: 5,
    });
    const rows = await operatorQuery<{ id: number }[]>`
      SELECT id::int AS id FROM app.health_problems WHERE organization_id = ${organizationId}`;
    expect(rows.map((row) => row.id)).toEqual([open!.id]);
  });
});
