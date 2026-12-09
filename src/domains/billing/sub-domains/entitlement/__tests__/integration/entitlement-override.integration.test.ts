import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type DomainEvent, eventBus } from '@/core/events/event-bus.js';
import { audit_outbox } from '@/domains/audit/audit-outbox.schema.js';
import { organization_entitlement_overrides } from '@/domains/billing/sub-domains/entitlement/entitlement-override.schema.js';
import {
  type PlanStateChangedPayload,
  SUBSCRIPTION_EVENT,
} from '@/domains/billing/sub-domains/subscription/events/subscription.events.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { FREE_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { generateSuperAdminToken } from '@/tests/helpers/test-auth.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

const OVERRIDES_PATH = testApiPath('/billing/entitlement-overrides');

interface OverrideBody {
  id: string;
  organization_id: string;
  key: string;
  value: boolean | number;
  expires_at: string | null;
  is_active: boolean;
  reason: string;
}

/**
 * Per-organization plan overrides (plan-gating close, P270): the global admin's list, set and
 * remove, the merge into the one plan read (`GET /auth/me/context`'s `plan_access`), expiry, the
 * plan-change event, the audit rows, and that only a SUPER_ADMIN reaches the routes.
 */
describe('Billing entitlement overrides (P270)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let adminToken: string;
  const events: PlanStateChangedPayload[] = [];

  beforeAll(async () => {
    ({ app } = await createTestApp());
    eventBus.on({
      eventType: SUBSCRIPTION_EVENT.PLAN_STATE_CHANGED,
      handler: async (event: DomainEvent<unknown>) => {
        events.push(event.payload as PlanStateChangedPayload);
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    // The catalog's Free plan (one account; only email_ask, phone_ask and reply_like_person off since
    // change-flowdm-no-limits PL1) — the plan every override lays over here.
    await createTestPlan({
      features: FREE_PLAN_FEATURES,
      priceMonthly: '0.00',
      priceYearly: '0.00',
    });
    team = await createInstagramTeam();
    const admin = await createTestUser({ email: 'ops@example.com', isEmailVerified: true });
    adminToken = await generateSuperAdminToken(admin.public_id);
    events.length = 0;
  });

  function setOverride(body: Record<string, unknown>, token = adminToken) {
    return injectAuthenticated(app, {
      method: 'POST',
      url: OVERRIDES_PATH,
      token,
      payload: { organization_id: team.organization.public_id, reason: 'Support deal', ...body },
    });
  }

  function listOverrides(token = adminToken) {
    return injectAuthenticated(app, {
      method: 'GET',
      url: OVERRIDES_PATH,
      token,
      query: { organization_id: team.organization.public_id },
    });
  }

  function removeOverride(overridePublicId: string, token = adminToken) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: `${OVERRIDES_PATH}/${overridePublicId}`,
      token,
    });
  }

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  async function planFeatures() {
    const response = await injectAuthenticated(app, {
      url: testApiPath('/auth/me/context'),
      token: team.ownerToken,
    });
    expect(response.statusCode, response.body).toBe(200);
    return dataOf<{
      active_organization: {
        plan_access: {
          features: {
            feature_switches: Record<string, boolean>;
          };
        };
      };
    }>(response).active_organization.plan_access.features;
  }

  async function auditRows(action: string) {
    return getOperatorDatabase().select().from(audit_outbox).where(eq(audit_outbox.action, action));
  }

  it('turns two features on over Free, in the one plan read, and lists them', async () => {
    // Switches Free keeps off (only the three Creator-only ones since change-flowdm-no-limits PL1).
    const before = await planFeatures();
    expect(before.feature_switches.email_ask).toBe(false);
    expect(before.feature_switches.phone_ask).toBe(false);
    // No account cap in the plan read (change-flowdm-no-limits PL3, PLC4).
    expect(before).not.toHaveProperty('channel_accounts_max');

    const feature = await setOverride({ key: 'email_ask', value: true });
    expect(feature.statusCode, feature.body).toBe(200);
    expect(dataOf<OverrideBody>(feature)).toMatchObject({
      organization_id: team.organization.public_id,
      key: 'email_ask',
      value: true,
      expires_at: null,
      is_active: true,
      reason: 'Support deal',
    });
    expect(dataOf<OverrideBody>(feature).id).toMatch(/^ovr_[a-z0-9]{21}$/);
    const second = await setOverride({
      key: 'phone_ask',
      value: true,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(second.statusCode, second.body).toBe(200);

    const after = await planFeatures();
    expect(after.feature_switches.email_ask).toBe(true);
    expect(after.feature_switches.phone_ask).toBe(true);
    // Every other switch stays the plan's.
    expect(after.feature_switches.segments).toBe(before.feature_switches.segments);

    const listed = dataOf<OverrideBody[]>(await listOverrides());
    expect(listed.map((override) => override.key)).toEqual(['email_ask', 'phone_ask']);
    // Both raised the features: the app is told as for an upgrade (BL8).
    expect(events.map((event) => event.change)).toEqual(['upgraded', 'upgraded']);
  });

  it('replaces the live override of a key in place and turns it off with moved_down', async () => {
    const first = dataOf<OverrideBody>(await setOverride({ key: 'email_ask', value: true }));
    const second = await setOverride({ key: 'email_ask', value: false, reason: 'Turned off' });
    expect(second.statusCode, second.body).toBe(200);
    expect(dataOf<OverrideBody>(second)).toMatchObject({
      id: first.id,
      value: false,
      reason: 'Turned off',
    });
    expect(dataOf<OverrideBody[]>(await listOverrides())).toHaveLength(1);
    expect((await planFeatures()).feature_switches.email_ask).toBe(false);
    expect(events.map((event) => event.change)).toEqual(['upgraded', 'moved_down']);
  });

  it('never merges an expired override; the list marks it inactive', async () => {
    await getOperatorDatabase()
      .insert(organization_entitlement_overrides)
      .values({
        public_id: generatePublicId('organizationEntitlementOverride'),
        organization_id: team.organization.id,
        key: 'email_ask',
        value: true,
        expires_at: new Date(Date.now() - 60_000),
        reason: 'Ended trial deal',
        created_at: new Date(Date.now() - 120_000),
        updated_at: new Date(Date.now() - 120_000),
      });
    expect((await planFeatures()).feature_switches.email_ask).toBe(false);
    const [listed] = dataOf<OverrideBody[]>(await listOverrides());
    expect(listed).toMatchObject({ key: 'email_ask', is_active: false });
  });

  it('removes an override: back to the plan, 204, then 404 entitlement_override_not_found', async () => {
    const created = dataOf<OverrideBody>(
      await setOverride({ key: 'reply_like_person', value: true }),
    );
    expect((await planFeatures()).feature_switches.reply_like_person).toBe(true);

    const removed = await removeOverride(created.id);
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await planFeatures()).feature_switches.reply_like_person).toBe(false);
    expect(dataOf<OverrideBody[]>(await listOverrides())).toEqual([]);
    expect(events.map((event) => event.change)).toEqual(['upgraded', 'moved_down']);

    const again = await removeOverride(created.id);
    expect(again.statusCode).toBe(404);
    expect((again.json() as { error: { reason?: string } }).error.reason).toBe(
      'entitlement_override_not_found',
    );
  });

  it('sets and removes an audit_log override: the stored key check takes it (change-flowdm-no-limits EN2, EN3)', async () => {
    // audit_log is a core switch, off on every plan in release 1 (PL4): it reads its default.
    expect((await planFeatures()).feature_switches.audit_log).toBe(false);
    const created = await setOverride({ key: 'audit_log', value: true });
    expect(created.statusCode, created.body).toBe(200);
    expect(dataOf<OverrideBody>(created)).toMatchObject({ key: 'audit_log', value: true });
    expect((await planFeatures()).feature_switches.audit_log).toBe(true);

    const removed = await removeOverride(dataOf<OverrideBody>(created).id);
    expect(removed.statusCode, removed.body).toBe(204);
    expect((await planFeatures()).feature_switches.audit_log).toBe(false);
    // Turning a switch off is a move down for the app, audit_log included (EN2).
    expect(events.map((event) => event.change)).toEqual(['upgraded', 'moved_down']);
  });

  it('audits each set and remove in the organization log, naming the admin, key and values', async () => {
    const created = dataOf<OverrideBody>(await setOverride({ key: 'email_ask', value: true }));
    await removeOverride(created.id);
    const [set] = await auditRows('billing.entitlement_override.set');
    expect(set).toMatchObject({
      resource_type: 'entitlement_override',
      severity: 'WARNING',
      organization_public_id: team.organization.public_id,
      metadata: {
        entitlement_override_public_id: created.id,
        key: 'email_ask',
        value: true,
        previous_value: null,
        reason: 'Support deal',
      },
    });
    const [remove] = await auditRows('billing.entitlement_override.remove');
    expect(remove).toMatchObject({
      organization_public_id: team.organization.public_id,
      metadata: { key: 'email_ask', value: null, previous_value: true },
    });
  });

  it('refuses a value that is not a boolean or a past end with 400 (change-flowdm-no-limits EN5)', async () => {
    for (const body of [
      { key: 'broadcasts', value: 3 },
      { key: 'broadcasts', value: 0 },
      { key: 'broadcasts', value: 'true' },
      { key: 'audit_log', value: 1 },
    ]) {
      const response = await setOverride(body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
    }
    const past = await setOverride({
      key: 'broadcasts',
      value: true,
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    expect(past.statusCode).toBe(400);
    const unknownKey = await setOverride({ key: 'has_priority_support', value: true });
    expect(unknownKey.statusCode).toBe(400);
    expect(dataOf<OverrideBody[]>(await listOverrides())).toEqual([]);
  });

  it('refuses the retired keys message_month_limit and channel_accounts_max with 400 on key, like any unknown key (change-flowdm-no-limits EN1, EN3, EN5)', async () => {
    for (const body of [
      { key: 'message_month_limit', value: 50_000 },
      { key: 'channel_accounts_max', value: 3 },
      { key: 'channel_accounts_max', value: true },
    ]) {
      const response = await setOverride(body);
      expect(response.statusCode, response.body).toBe(400);
      const { error } = response.json() as { error: { errors?: { field: string }[] } };
      expect(error.errors?.map((item) => item.field)).toContain('body.key');
    }
    expect(dataOf<OverrideBody[]>(await listOverrides())).toEqual([]);
  });

  it('skips a live channel_accounts_max row the previous release wrote: the plan read still answers (change-flowdm-no-limits EN4)', async () => {
    await getOperatorDatabase()
      .insert(organization_entitlement_overrides)
      .values({
        public_id: generatePublicId('organizationEntitlementOverride'),
        organization_id: team.organization.id,
        key: 'channel_accounts_max',
        value: 5,
        expires_at: null,
        reason: 'Written during the rollout',
      });
    const features = await planFeatures();
    expect(features).not.toHaveProperty('channel_accounts_max');
    expect(features.feature_switches.email_ask).toBe(false);
  });

  it('answers 404 for an unknown organization', async () => {
    const response = await injectAuthenticated(app, {
      method: 'POST',
      url: OVERRIDES_PATH,
      token: adminToken,
      payload: {
        organization_id: generatePublicId('organization'),
        key: 'broadcasts',
        value: true,
        reason: 'Nobody',
      },
    });
    expect(response.statusCode).toBe(404);
  });

  it('refuses every route to a non-admin, the organization owner included, with 403', async () => {
    const created = dataOf<OverrideBody>(await setOverride({ key: 'broadcasts', value: true }));
    for (const response of [
      await listOverrides(team.ownerToken),
      await setOverride({ key: 'segments', value: true }, team.ownerToken),
      await removeOverride(created.id, team.ownerToken),
    ]) {
      expect(response.statusCode).toBe(403);
    }
    expect(dataOf<OverrideBody[]>(await listOverrides())).toHaveLength(1);
  });
});
