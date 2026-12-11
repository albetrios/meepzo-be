import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  getOperatorDatabase,
  getOperatorPool,
  operatorQuery,
} from '@/tests/helpers/operator-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

/** The migration that widened the currency to INR or USD and recomputed every existing row (D5). */
const CURRENCY_MIGRATION = '20261209134131_tenancy_organizations_currency.sql';

/**
 * Runs the migration's data step — its one `UPDATE` — again on the operator connection (it
 * bypasses row-level security; the file's NO FORCE / FORCE brackets and constraint changes are the
 * table owner's and are left out), as the roles reconcile suite replays its migrations.
 */
async function applyCurrencyRecompute(): Promise<void> {
  const statements = readFileSync(resolve(process.cwd(), 'migrations', CURRENCY_MIGRATION), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.replace(/^(--[^\n]*\n|\s*\n)*/, '').trim())
    .filter((statement) => /^UPDATE /i.test(statement));
  expect(statements).toHaveLength(1);
  for (const statement of statements) await getOperatorPool().query(statement);
}

/** One sign-in session of `userId`, placed in `placeCountry`, created at `createdAt`. */
async function createSession({
  userId,
  placeCountry,
  createdAt,
}: {
  userId: number;
  placeCountry: string | null;
  createdAt: Date;
}): Promise<void> {
  await getOperatorDatabase()
    .insert(sessions)
    .values({
      public_id: generatePublicId('authSession'),
      user_id: userId,
      token_hash: generatePublicId('authSession').padEnd(64, '0'),
      ip_address: '203.0.113.7',
      place_country: placeCountry,
      last_active_at: createdAt,
      created_at: createdAt,
      expires_at: new Date(createdAt.getTime() + 86_400_000),
    });
}

/** A team organization of a new owner, stored as INR (what every row held before the migration). */
async function createInrTeam(): Promise<{ ownerId: number; organizationId: number }> {
  const owner = await createTestUser();
  const organization = await createTestOrganization({ ownerUserId: owner.id });
  await operatorQuery`UPDATE tenancy.organizations SET currency = 'INR' WHERE id = ${organization.id}`;
  return { ownerId: owner.id, organizationId: organization.id };
}

async function readCurrency(organizationId: number): Promise<string | undefined> {
  const [row] = await operatorQuery<
    { currency: string }[]
  >`SELECT currency FROM tenancy.organizations WHERE id = ${organizationId}`;
  return row?.currency;
}

const EARLIER = new Date('2026-11-01T00:00:00.000Z');
const LATER = new Date('2026-12-01T00:00:00.000Z');

/**
 * change-billing-and-team D5 (routes-final § 2.3): the migration recomputes every existing workspace's
 * currency once — a provider subscription keeps it USD (what it is billed in), a personal workspace is
 * USD, any other is INR only when its owner's newest session was placed in India. No subscription
 * row is touched.
 */
describe('the workspace currency recompute (migration tenancy_organizations_currency, database)', () => {
  beforeEach(async () => {
    await cleanupDatabase();
  });

  it("makes a team INR when its owner's newest session was in India", async () => {
    const team = await createInrTeam();
    await createSession({ userId: team.ownerId, placeCountry: 'DE', createdAt: EARLIER });
    await createSession({ userId: team.ownerId, placeCountry: 'IN', createdAt: LATER });

    await applyCurrencyRecompute();

    expect(await readCurrency(team.organizationId)).toBe('INR');
  });

  it.each([
    { case: 'newest session elsewhere', newest: 'DE', earlier: 'IN' },
    { case: 'newest session with no place', newest: null, earlier: 'IN' },
  ])('makes a team USD when its owner has the $case', async ({ newest, earlier }) => {
    const team = await createInrTeam();
    await createSession({ userId: team.ownerId, placeCountry: earlier, createdAt: EARLIER });
    await createSession({ userId: team.ownerId, placeCountry: newest, createdAt: LATER });

    await applyCurrencyRecompute();

    expect(await readCurrency(team.organizationId)).toBe('USD');
  });

  it('makes a team USD when its owner never signed in', async () => {
    const team = await createInrTeam();

    await applyCurrencyRecompute();

    expect(await readCurrency(team.organizationId)).toBe('USD');
  });

  it('keeps a workspace with a provider subscription USD even when its owner is in India, and leaves the subscription as it was', async () => {
    const team = await createInrTeam();
    await createSession({ userId: team.ownerId, placeCountry: 'IN', createdAt: LATER });
    const plan = await createTestPlan();
    const subscription = await createTestSubscription({
      organizationId: team.organizationId,
      planId: plan.id,
      status: 'CANCELED',
      providerSubscriptionId: 'sub_currency_recompute',
    });

    await applyCurrencyRecompute();

    expect(await readCurrency(team.organizationId)).toBe('USD');
    const [after] = await operatorQuery<
      { plan_id: string; billing_cycle: string; status: string; provider_subscription_id: string }[]
    >`SELECT plan_id, billing_cycle, status, provider_subscription_id FROM billing.subscriptions WHERE id = ${subscription.id}`;
    // A raw read answers the bigint as text.
    expect(after).toEqual({
      plan_id: String(plan.id),
      billing_cycle: subscription.billing_cycle,
      status: 'CANCELED',
      provider_subscription_id: 'sub_currency_recompute',
    });
  });

  it('lets a local subscription (no provider subscription) follow the owner — INR from India', async () => {
    const team = await createInrTeam();
    await createSession({ userId: team.ownerId, placeCountry: 'IN', createdAt: LATER });
    const plan = await createTestPlan();
    await createTestSubscription({ organizationId: team.organizationId, planId: plan.id });

    await applyCurrencyRecompute();

    expect(await readCurrency(team.organizationId)).toBe('INR');
  });

  it("makes a personal workspace USD, whatever its owner's place", async () => {
    const owner = await createTestUser();
    const personal = await createTestOrganization({ ownerUserId: owner.id, type: 'PERSONAL' });
    await operatorQuery`UPDATE tenancy.organizations SET currency = 'INR' WHERE id = ${personal.id}`;
    await createSession({ userId: owner.id, placeCountry: 'IN', createdAt: LATER });

    await applyCurrencyRecompute();

    expect(await readCurrency(personal.id)).toBe('USD');
  });
});
