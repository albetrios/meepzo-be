import { beforeEach, describe, expect, it } from 'vitest';
import { runHealthEvaluationSweepJob } from '@/domains/app/sub-domains/health-problem/workers/health-evaluation.processor.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The health evaluation's sweep against the database (feat-automation-health HPC3): one task per
 * organization with a live automation or a connection, one per five-minute window — never a
 * soft-deleted organization (its job scope could not read it; the RLS review).
 */
describe('runHealthEvaluationSweepJob (database)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  async function organizationWithLiveAutomation() {
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    return organization;
  }

  it('adds one task per live organization and window, none for a deleted one', async () => {
    const live = await organizationWithLiveAutomation();
    const deleted = await organizationWithLiveAutomation();
    await operatorQuery`UPDATE tenancy.organizations SET deleted_at = now() WHERE id = ${deleted.id}`;
    const added: Array<{ jobId: string; organizationPublicId: string }> = [];
    const now = new Date('2026-12-01T10:02:00.000Z');

    const result = await runHealthEvaluationSweepJob({
      now,
      enqueue: async (input) => {
        added.push({ jobId: input.jobId, organizationPublicId: input.organizationPublicId });
      },
    });

    expect(result.organizationCount).toBe(1);
    expect(added.map((task) => task.organizationPublicId)).toEqual([live.public_id]);
    expect(added[0]?.jobId).toBe(
      `health-evaluation-${live.public_id}-${String(Math.floor(now.getTime() / 300_000))}`,
    );
  });
});
