import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { InstagramCommentFlow } from './instagram-comment-flow.helper.js';
import { InstagramSendDriver } from './instagram-send-flow.helper.js';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 });

/**
 * Flow — automation health end to end (feat-automation-health ROUTE row R5): a comment goes through
 * webhook intake, the run engine and the lanes with Meta faked; the outcomes are counted in the
 * source commits (sub-domain 1), the evaluation reads the recorded facts (sub-domain 2), and the
 * contact lookup, the comment lookup, the automation's funnel, the problem list and the account's
 * health (sub-domain 3) all tell the same story.
 */
describe('Flow — automation health (e2e)', () => {
  let app: FastifyInstance;
  let flow: InstagramCommentFlow;
  let driver: InstagramSendDriver;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    await initializeI18nextForBackgroundWork();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    flow = await InstagramCommentFlow.open(app, { sending: 'app' });
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({
      organizationId: flow.team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
    driver = new InstagramSendDriver(app, flow);
    driver.mockInstagram();
  });

  afterEach(async () => {
    driver.restore();
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  function get(url: string) {
    return injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(url),
      token: flow.team.ownerToken,
    });
  }

  it('counts the run and its DM, and every health read agrees', async () => {
    const automation = await flow.createAutomation({
      name: 'GUIDE',
      keywords: ['guide'],
      final_message: { text: 'Here is the guide' },
    });
    const riya = flow.instagram.person('riya');
    await flow.commentAndProcess({ person: riya, postId: nextInstagramObjectId(), text: 'guide' });
    await driver.drain({ passTime: true });

    // Sub-domain 1: the funnel's day counts and the contact lookup.
    const health = await get(`/app/automations/${automation.public_id}/health`);
    expect(health.statusCode).toBe(200);
    const funnel = (
      health.json() as { data: { funnel: { today: { triggered: number; sent: number } } } }
    ).data.funnel.today;
    expect(funnel.triggered).toBe(1);
    expect(funnel.sent).toBeGreaterThanOrEqual(1);
    const contact = await flow.contactOf(riya);
    const lookup = await get(`/app/contacts/${contact.public_id}/automation-outcomes`);
    const sources = (
      lookup.json() as { data: { entries: Array<{ source: string; outcome: string }> } }
    ).data.entries.map((entry) => `${entry.source}:${entry.outcome}`);
    expect(sources).toContain('run:triggered');
    expect(sources).toContain('message:sent');

    // Sub-domain 2: one evaluation from the recorded facts — nothing wrong, the automation healthy.
    await app.appDomain.healthProblemService.evaluateOrganization({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: flow.team.organization.public_id }),
    });
    const problems = await get('/app/health/problems');
    expect((problems.json() as { meta: { totals: Record<string, number> } }).meta.totals).toEqual({
      healthy: 1,
      degraded: 0,
      stopped: 0,
    });
    const after = await get(`/app/automations/${automation.public_id}/health`);
    expect(
      (after.json() as { data: { status: { health_status: string } } }).data.status.health_status,
    ).toBe('healthy');

    // Sub-domain 3: the account's health — Meta's webhook stamped the account.
    const account = await get(`/app/social/instagram/accounts/${flow.account.publicId}/health`);
    expect(account.statusCode).toBe(200);
    expect(
      (account.json() as { data: { webhooks: { last_event_received_at: string | null } } }).data
        .webhooks.last_event_received_at,
    ).not.toBeNull();
  });
});
