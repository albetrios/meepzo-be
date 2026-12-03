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
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { InstagramCommentFlow } from './instagram-comment-flow.helper.js';
import { InstagramSendDriver } from './instagram-send-flow.helper.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/** One step of a trace, as the flow reads it. */
interface TraceStep {
  step: string;
  state: string;
  reason: string | null;
  fix: string | null;
  meta_error: { code: number | null; subcode: number | null } | null;
}

/**
 * Flow — never silent end to end (feat-never-silent ROUTE row R6): comments go through webhook intake,
 * the run engine and the lanes with Meta faked. A comment no automation matches is logged and its trace
 * says `nothing_matched`; a matching comment whose DM Meta refuses with 100 / 2534037 is skipped as
 * `conversation_owned_elsewhere` — the trace names it with its fix, the funnel counts it, the account's
 * `conversation_routing` problem opens and shows on the account health, and the diagnostics carry it
 * without any comment text; a later DM that gets through resolves the problem.
 */
describe('Flow — never silent (e2e)', () => {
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

  /** The stored comment's `igco_…` id by Meta's comment id. */
  async function commentPublicIdOf(metaCommentId: string): Promise<string> {
    const [row] = await operatorQuery<Array<{ public_id: string }>>`
      SELECT public_id FROM app.instagram_comments
      WHERE organization_id = ${flow.team.organization.id} AND instagram_comment_id = ${metaCommentId}`;
    expect(row, metaCommentId).toBeDefined();
    return row?.public_id ?? '';
  }

  /** Route 1: one comment's trace steps. */
  async function traceOf(commentPublicId: string): Promise<TraceStep[]> {
    const response = await get(
      `/app/social/instagram/accounts/${flow.account.publicId}/comments/${commentPublicId}/trace`,
    );
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: { steps: TraceStep[] } }).data.steps;
  }

  async function evaluate(): Promise<void> {
    await app.appDomain.healthProblemService.evaluateOrganization({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: flow.team.organization.public_id }),
    });
  }

  async function routingProblems(state: 'open' | 'resolved'): Promise<unknown[]> {
    const response = await get(`/app/health/problems?state=${state}&kind=conversation_routing`);
    expect(response.statusCode, response.body).toBe(200);
    return (response.json() as { data: unknown[] }).data;
  }

  it('explains a comment nothing matched, and a DM another app refused — until a DM gets through', async () => {
    const automation = await flow.createAutomation({
      name: 'GUIDE',
      keywords: ['guide'],
      final_message: { text: 'Here is the guide' },
    });
    const postId = nextInstagramObjectId();

    // 1. Nothing matched: the comment is logged and its trace says so, with the fix.
    const quiet = await flow.commentAndProcess({
      person: flow.instagram.person('asha'),
      postId,
      text: 'lovely colours',
    });
    const quietSteps = await traceOf(await commentPublicIdOf(quiet));
    expect(quietSteps[1]).toMatchObject({
      step: 'matched',
      state: 'stopped',
      reason: 'nothing_matched',
      fix: 'check_keywords',
    });

    // 2. Meta refuses the opening DM: another app or its Business Agent owns her conversation.
    driver.refuseNext({ kind: 'direct_message', code: 100, subcode: 2_534_037 });
    const refused = await flow.commentAndProcess({
      person: flow.instagram.person('riya'),
      postId,
      text: 'guide please',
    });
    await driver.drain({ passTime: true });
    const refusedCommentPublicId = await commentPublicIdOf(refused);
    const refusedSteps = await traceOf(refusedCommentPublicId);
    expect(refusedSteps.find((each) => each.step === 'opening_dm')).toMatchObject({
      state: 'stopped',
      reason: 'conversation_owned_elsewhere',
      fix: 'check_conversation_routing',
      meta_error: { code: 100, subcode: 2_534_037 },
    });
    const health = await get(`/app/automations/${automation.public_id}/health`);
    const skipped = (
      health.json() as {
        data: { funnel: { today: { skipped: { by_reason: Array<{ reason: string }> } } } };
      }
    ).data.funnel.today.skipped.by_reason.map((each) => each.reason);
    expect(skipped).toContain('conversation_owned_elsewhere');

    await evaluate();
    expect(await routingProblems('open')).toHaveLength(1);
    const account = await get(`/app/social/instagram/accounts/${flow.account.publicId}/health`);
    expect(
      (account.json() as { data: { conversation_routing: { fix: string | null } } }).data
        .conversation_routing.fix,
    ).toBe('check_conversation_routing');
    const diagnostics = await get(
      `/app/social/instagram/accounts/${flow.account.publicId}/diagnostics?instagram_comment_id=${refusedCommentPublicId}`,
    );
    expect(diagnostics.statusCode, diagnostics.body).toBe(200);
    expect(diagnostics.body).toContain('conversation_owned_elsewhere');
    expect(diagnostics.body).not.toContain('guide please');
    expect(diagnostics.body).not.toContain('riya');

    // 3. A later DM gets through: within the 24-hour hold the problem stays one episode…
    await flow.commentAndProcess({
      person: flow.instagram.person('meera'),
      postId,
      text: 'guide',
    });
    await driver.drain({ passTime: true });
    await evaluate();
    expect(await routingProblems('open')).toHaveLength(1);
    // …and past the hold, with that DM after the refusal, it resolves.
    await operatorQuery`UPDATE app.instagram_accounts
      SET routing_owned_elsewhere_at = routing_owned_elsewhere_at - interval '25 hours'
      WHERE organization_id = ${flow.team.organization.id}`;
    await evaluate();
    expect(await routingProblems('open')).toHaveLength(0);
    expect(await routingProblems('resolved')).toHaveLength(1);
  });
});
