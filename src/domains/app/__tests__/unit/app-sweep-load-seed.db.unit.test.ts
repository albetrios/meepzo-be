import { faker } from '@faker-js/faker';
import type { Logger } from 'pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PROFILES } from '@/scripts/seed/bulk-config.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import { createSeedRegistry } from '@/scripts/seed/seed-registry.js';
import { appSeedModule } from '@/domains/app/seed/index.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The bulk seed's sweep load set (fix-dm-engine-hardening D13, `BULK_SWEEP_LOAD_ACCOUNTS`) against
 * the real schema, through the app domain's composed seed: the extra connected accounts spread over
 * the registry organizations, each with its Instagram extension due within one cadence, one watched
 * post due with it, a live comment automation and three contacts whose runs wait for the 7-day
 * expiry (deadlines from 10 minutes before to 210 after the seed) — and a second run adds nothing,
 * only re-arms the due times.
 */

const SWEEP_LOAD_ACCOUNTS = 10;

function seedContext(organizations: SeededOrg[]): SeedContext {
  const registry = createSeedRegistry();
  for (const organization of organizations) registry.addOrganization(organization);
  return {
    counts: { ...PROFILES.demo, sweepLoadAccounts: SWEEP_LOAD_ACCOUNTS },
    faker,
    registry,
    logger: { info: vi.fn(), warn: vi.fn() } as unknown as Logger,
  };
}

async function countSweepLoadRows(): Promise<Record<string, number>> {
  const [row] = await operatorQuery<Array<Record<string, number>>>`
    SELECT
      (SELECT count(*)::int FROM app.channel_accounts
        WHERE provider_account_id LIKE '8%' AND connection_status = 'connected') AS accounts,
      (SELECT count(*)::int FROM app.instagram_accounts WHERE instagram_user_id LIKE '8%')
        AS extensions,
      (SELECT count(*)::int FROM app.instagram_media
        WHERE instagram_media_id LIKE '5%' AND comments_next_check_at IS NOT NULL) AS posts,
      (SELECT count(*)::int FROM app.contacts WHERE instagram_user_id LIKE '4%') AS contacts,
      (SELECT count(*)::int FROM app.automations
        WHERE name = 'Sweep load: comment any post' AND status = 'live') AS automations,
      (SELECT count(*)::int FROM app.automation_runs
        WHERE once_key = 'dm:sweep-load' AND status = 'waiting') AS runs,
      (SELECT count(*)::int FROM app.automation_run_open_keys AS open_key
         JOIN app.automation_runs AS run
           ON run.id = open_key.automation_run_id AND run.started_at = open_key.automation_run_started_at
        WHERE run.once_key = 'dm:sweep-load') AS open_keys`;
  return row ?? {};
}

describe('app sweep load seed (database)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('seeds the sweep load set over the organizations, due within its spreads, once', async () => {
    const owner = await createTestUser();
    const organizations: SeededOrg[] = [];
    for (let index = 0; index < 2; index += 1) {
      const organization = await createTestOrganization({ ownerUserId: owner.id });
      organizations.push({
        id: organization.id,
        public_id: organization.public_id,
        ownerUserId: owner.id,
      });
    }

    await appSeedModule.seedBulk(seedContext(organizations));

    expect(await countSweepLoadRows()).toEqual({
      accounts: SWEEP_LOAD_ACCOUNTS,
      extensions: SWEEP_LOAD_ACCOUNTS,
      posts: SWEEP_LOAD_ACCOUNTS,
      contacts: SWEEP_LOAD_ACCOUNTS * 3,
      automations: SWEEP_LOAD_ACCOUNTS,
      runs: SWEEP_LOAD_ACCOUNTS * 3,
      open_keys: SWEEP_LOAD_ACCOUNTS * 3,
    });
    const perOrganization = await operatorQuery<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM app.channel_accounts
       WHERE provider_account_id LIKE '8%' GROUP BY organization_id`;
    expect(perOrganization.map((row) => row.count)).toEqual([5, 5]);
    const [spread] = await operatorQuery<
      Array<{
        account_due_from: number;
        account_due_to: number;
        post_off_account: number;
        deadline_from: number;
        deadline_to: number;
      }>
    >`
      SELECT
        (SELECT extract(epoch FROM min(next_comment_check_at) - now()) FROM app.instagram_accounts
          WHERE instagram_user_id LIKE '8%')::float AS account_due_from,
        (SELECT extract(epoch FROM max(next_comment_check_at) - now()) FROM app.instagram_accounts
          WHERE instagram_user_id LIKE '8%')::float AS account_due_to,
        (SELECT count(*) FROM app.instagram_media AS media
           JOIN app.instagram_accounts AS account
             ON account.organization_id = media.organization_id
            AND account.channel_account_id = media.channel_account_id
          WHERE media.instagram_media_id LIKE '5%'
            AND media.comments_next_check_at <> account.next_comment_check_at)::int
          AS post_off_account,
        (SELECT extract(epoch FROM min(waiting_since_at) + interval '7 days' - now())
           FROM app.automation_runs WHERE once_key = 'dm:sweep-load')::float AS deadline_from,
        (SELECT extract(epoch FROM max(waiting_since_at) + interval '7 days' - now())
           FROM app.automation_runs WHERE once_key = 'dm:sweep-load')::float AS deadline_to`;
    expect(spread?.account_due_from).toBeGreaterThan(-90);
    expect(spread?.account_due_to).toBeLessThan(30 * 60);
    expect(spread?.post_off_account).toBe(0);
    expect(spread?.deadline_from).toBeGreaterThan(-11 * 60);
    expect(spread?.deadline_to).toBeLessThan(210 * 60);

    await appSeedModule.seedBulk(seedContext(organizations));

    expect((await countSweepLoadRows()).runs).toBe(SWEEP_LOAD_ACCOUNTS * 3);
    expect((await countSweepLoadRows()).accounts).toBe(SWEEP_LOAD_ACCOUNTS);
  });
});
