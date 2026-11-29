import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { InstagramCommentFlow, type TestInstagramPerson } from './instagram-comment-flow.helper.js';
import { InstagramSendDriver } from './instagram-send-flow.helper.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

/** The DM-engine hardening flags: every case runs with them at their default (off) and on. */
const HARDENING_FLAGS = [
  'SEND_FENCE_ENABLED',
  'RESUME_SWEEPS_ENABLED',
  'BILLING_PERIOD_COUNTERS_ENABLED',
  'SCALED_SWEEPS_ENABLED',
  'FAIR_SENDING_ENABLED',
  'META_CALLBACK_VERIFY_ENABLED',
  'BACKLOG_ALERTS_ENABLED',
] as const;

/** A hello with a "Send it" button, then one message. */
function helloSteps(text: string) {
  return {
    hello: {
      on: true,
      nudge: true,
      versions: [{ text: `${text} hello`, buttons: [{ title: 'Send it', action: 'next' }] }],
    },
    messages: [{ kind: 'text', wait_minutes: 0, text: `${text} message` }],
  };
}

/**
 * Why a held start started nothing, kept on the event (fix-instagram-automation-test-run AR4, WH1,
 * WH2 — ROUTE row R10; the test run's DK08 and SR08): the event stays `processed` with
 * `ignored_reason` named for the start type, and route 62 (`GET /app/social/instagram/webhook-events`)
 * returns it. A comment's comment log keeps its own `once_per_post`. Signed to route 17, taken in by
 * intake, answered through the app's real sending port; only Instagram is faked (nock).
 */
describe.each([false, true])(
  'Flow — a held start keeps its reason on the event (hardening flags %s) (e2e)',
  (isHardeningOn) => {
    let app: FastifyInstance;
    let flow: InstagramCommentFlow;
    let driver: InstagramSendDriver;
    let riya: TestInstagramPerson;
    const flagsBefore = Object.fromEntries(HARDENING_FLAGS.map((flag) => [flag, env[flag]]));

    beforeAll(async () => {
      ({ app } = await createTestApp());
      await initializeI18nextForBackgroundWork();
    });

    afterAll(async () => {
      for (const flag of HARDENING_FLAGS) env[flag] = flagsBefore[flag] as boolean;
      await app.close();
    });

    beforeEach(async () => {
      for (const flag of HARDENING_FLAGS) env[flag] = isHardeningOn;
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
      riya = flow.instagram.person('riya');
    });

    afterEach(async () => {
      driver.restore();
      nock.cleanAll();
      await metaGraphCircuit.reset();
    });

    /** Riya writes `text` (optionally a story reply); intake runs, the lanes drain. Its event key. */
    async function riyaWrites(text: string, extra: Record<string, unknown> = {}): Promise<string> {
      const messageId = `m_${randomUUID()}`;
      await driver.deliverMessaging({
        person: riya,
        item: { message: { mid: messageId, text, ...extra } },
      });
      await driver.drain({ passTime: true });
      return `message:${messageId}`;
    }

    /** Route 62's item for the event with this key. */
    async function listedEvent(eventKey: string) {
      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/app/social/instagram/webhook-events?status=processed&limit=100'),
        token: flow.team.ownerToken,
      });
      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as {
        data: Array<{ event_key: string; ignored_reason: string | null }>;
      };
      return body.data.find((item) => item.event_key === eventKey);
    }

    it('DK08: a second keyword DM the same day is processed with ignored_reason once_per_day; the first has none', async () => {
      const price = await flow.createAutomation({
        name: 'PRICE',
        trigger_type: 'dm_keyword',
        keywords: ['dk08'],
        steps: helloSteps('PRICE'),
      });
      const first = await riyaWrites('dk08');
      await driver.tapLastButton(riya);
      await driver.drain({ passTime: true });
      expect((await flow.runsOf(price))[0]).toMatchObject({ status: 'completed' });

      const second = await riyaWrites('dk08');

      expect(await flow.runsOf(price)).toHaveLength(1);
      expect(await flow.eventOf(second)).toMatchObject({
        status: 'processed',
        skip_reason: null,
        ignored_reason: 'once_per_day',
      });
      expect(await flow.eventOf(first)).toMatchObject({
        status: 'processed',
        ignored_reason: null,
      });
      expect(await listedEvent(second)).toMatchObject({ ignored_reason: 'once_per_day' });
      expect(await listedEvent(first)).toMatchObject({ ignored_reason: null });
    });

    it('SR08: a second reply to the same story is processed with ignored_reason once_per_story', async () => {
      const story = await flow.createAutomation({
        name: 'STORY',
        trigger_type: 'story_reply',
        steps: helloSteps('STORY'),
      });
      const storyReply = {
        reply_to: { story: { id: nextInstagramObjectId(), url: 'https://example.com/story' } },
      };
      await riyaWrites('love it', storyReply);
      await driver.tapLastButton(riya);
      await driver.drain({ passTime: true });

      const second = await riyaWrites('so good', storyReply);

      expect(await flow.runsOf(story)).toHaveLength(1);
      expect(await flow.eventOf(second)).toMatchObject({
        status: 'processed',
        ignored_reason: 'once_per_story',
      });
      expect(await listedEvent(second)).toMatchObject({ ignored_reason: 'once_per_story' });
    });

    it('a second comment on the post is processed with ignored_reason once_per_post; its comment log keeps once_per_post', async () => {
      const guide = await flow.createAutomation({
        name: 'GUIDE',
        trigger_type: 'comment',
        keywords: ['guide'],
        steps: helloSteps('GUIDE'),
      });
      const postId = nextInstagramObjectId();
      const first = await flow.commentAndProcess({ person: riya, postId, text: 'GUIDE' });
      await driver.drain({ passTime: true });

      const again = await flow.commentAndProcess({ person: riya, postId, text: 'GUIDE again' });

      expect(await flow.runsOf(guide)).toHaveLength(1);
      expect(await flow.eventOf(`comment:${again}`)).toMatchObject({
        status: 'processed',
        ignored_reason: 'once_per_post',
      });
      expect(await flow.eventOf(`comment:${first}`)).toMatchObject({ ignored_reason: null });
      expect(await flow.logOf({ commentId: again, automation: guide })).toMatchObject({
        overall_status: 'ignored',
        ignored_reason: 'once_per_post',
      });
      expect(await listedEvent(`comment:${again}`)).toMatchObject({
        ignored_reason: 'once_per_post',
      });
    });
  },
);
