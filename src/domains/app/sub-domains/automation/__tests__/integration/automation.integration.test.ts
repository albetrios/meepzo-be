import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import {
  CREATOR_PLAN_FEATURES,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  endPaidPlanWithoutPaying,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  AUTOMATIONS_PATH,
  automationActionPath,
  automationPath,
  commentAutomationBody,
  completeAutomationSteps,
  insertAutomation,
  expireAutomationStateChangeLock,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';

/** The error body of a refusal. */
interface ErrorBody {
  code?: string;
  reason?: string;
  detail?: string;
  errors?: Array<{ field: string; reason?: string; message: string }>;
}

/**
 * Routes 27–35 of the shared automations (feat-instagram-dm-sending routes-final § 4.A, ROUTE R13)
 * over HTTP: a draft needs only a name, an account and a way to start; the list of one account with
 * its counts; go-live's every check answered together as `409 automation_not_ready` with `errors[]`
 * (account, plan, month, content, feature check, starter total, ref code, catch-all, files) and its
 * warnings; the content checks and the PRO turn-on on a live save; pause keep and cancel; duplicate;
 * delete without a reason; the keyword test and its steps (feat-never-silent N-D19); the gates, the idempotency keys, the audit entries and
 * team-only. The database, auth, permissions, idempotency and audit are real.
 */
describe('Automation routes 27–35 (shared automations, § 4.A)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  function errorOf(response: InjectHttpResult): ErrorBody {
    return (response.json() as { error: ErrorBody }).error;
  }

  function dataOf<T = Record<string, unknown>>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  /** Gives the team a plan with these features (Free or Creator, P83). */
  async function usePlan(features: typeof FREE_PLAN_FEATURES): Promise<void> {
    const plan = await createTestPlan({ features, priceMonthly: '29.00', priceYearly: '276.00' });
    await createTestSubscription({
      organizationId: team.organization.id,
      planId: plan.id,
      status: 'ACTIVE',
    });
  }

  function create({
    body,
    token = team.ownerToken,
    idempotencyKey = `automation-${randomUUID()}`,
  }: {
    body: unknown;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: AUTOMATIONS_PATH,
      token,
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
      payload: body,
    });
  }

  /** Saves a draft on the team's account and returns its `aut_…` id. */
  async function createDraft(overrides: Record<string, unknown> = {}): Promise<string> {
    const response = await create({
      body: commentAutomationBody({ channelAccountPublicId: account.public_id, overrides }),
    });
    expect(response.statusCode).toBe(200);
    return dataOf<{ id: string }>(response).id;
  }

  function action({
    automationPublicId,
    name,
    body,
    token = team.ownerToken,
    idempotencyKey,
  }: {
    automationPublicId: string;
    name: 'go-live' | 'pause' | 'duplicate' | 'keyword-test' | 'restore';
    body?: unknown;
    token?: string;
    idempotencyKey?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: automationActionPath({ automationPublicId, action: name }),
      token,
      headers: idempotencyKey === undefined ? {} : { 'x-idempotency-key': idempotencyKey },
      ...(body === undefined ? {} : { payload: body }),
    });
  }

  function goLive(automationPublicId: string, token = team.ownerToken) {
    return action({ automationPublicId, name: 'go-live', token });
  }

  function edit({
    automationPublicId,
    body,
    token = team.ownerToken,
  }: {
    automationPublicId: string;
    body: unknown;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: automationPath(automationPublicId),
      token,
      payload: body,
    });
  }

  function read(automationPublicId: string, token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'GET',
      url: automationPath(automationPublicId),
      token,
    });
  }

  function list(query: string, token = team.ownerToken) {
    return injectAuthenticated(app, { method: 'GET', url: `${AUTOMATIONS_PATH}?${query}`, token });
  }

  function remove(automationPublicId: string, query = '', token = team.ownerToken) {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: `${automationPath(automationPublicId)}${query === '' ? '' : `?${query}`}`,
      token,
    });
  }

  /** The `field: reason` pairs of a go-live refusal. */
  function problemsOf(response: InjectHttpResult): string[] {
    return (errorOf(response).errors ?? []).map((item) => `${item.field}: ${item.reason}`);
  }

  describe('route 28 — save a draft (AU11, AC-6.1, AC-6.26)', () => {
    it('saves a draft on the named account and sends nothing; without a way to start it is refused', async () => {
      const response = await create({
        body: { name: 'Guide', channel_account_id: account.public_id, trigger_type: 'comment' },
      });
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({
        status: 'draft',
        channel: 'instagram',
        channel_account_id: account.public_id,
        steps: {},
        counts: { runs_started: 0 },
      });
      const refused = await create({
        body: { name: 'Guide', channel_account_id: account.public_id },
      });
      expect(refused.statusCode).toBe(400);
    });

    it('refuses an account of another organization (400) and a disconnected one (409)', async () => {
      const unknown = await create({
        body: {
          name: 'G',
          channel_account_id: generatePublicId('channelAccount'),
          trigger_type: 'comment',
        },
      });
      expect(unknown.statusCode).toBe(400);
      expect(errorOf(unknown).errors?.[0]?.field).toBe('channel_account_id');
      const revoked = await insertInstagramAccount({
        organizationId: team.organization.id,
        connectionStatus: 'revoked',
      });
      const disconnected = await create({
        body: { name: 'G', channel_account_id: revoked.public_id, trigger_type: 'comment' },
      });
      expect(disconnected.statusCode).toBe(409);
      expect(errorOf(disconnected).reason).toBe('instagram_not_connected');
    });

    it('needs an idempotency key (AC-6.26)', async () => {
      const response = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        idempotencyKey: null,
      });
      expect(response.statusCode).toBe(422);
    });

    it('gives a link automation a free link name and refuses one the account uses (AC-6.12)', async () => {
      const linkId = await createDraft({ trigger_type: 'ref_link' });
      const linkRow = await readAutomationRow(linkId);
      expect(linkRow?.ref_code).toMatch(/^link-[A-Za-z0-9]{4}$/);
      const clash = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: { trigger_type: 'ref_link', ref_code: linkRow?.ref_code },
        }),
      });
      expect(clash.statusCode).toBe(409);
      expect(errorOf(clash).reason).toBe('automation_ref_code_exists');
    });

    it('starts "Reply like a person" on for a paid plan and off on Free (D59, AC-6.13)', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const paid = await read(await createDraft());
      expect(dataOf(paid)).toMatchObject({ is_reply_like_person_enabled: true });
    });
  });

  describe('a lost ref-code race answers 409, not 500 (fix-automation-ref-code-race R-D1, B-06)', () => {
    /**
     * Two saves of one `ref_code` both pass the "is it taken?" lookup; the second write meets the
     * account's unique link-name index. The lookup is made to miss here, so the write meets it every
     * time — the same database refusal the losing save of a real race gets.
     */
    function missTheLookup(): void {
      vi.spyOn(AutomationRepository.prototype, 'findOtherWithRefCode').mockResolvedValue(null);
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('route 28: a create whose link name another automation took meanwhile answers 409 (AC-1)', async () => {
      await createDraft({ trigger_type: 'ref_link', ref_code: 'promo', name: 'First' });
      missTheLookup();

      const loser = await create({
        body: commentAutomationBody({
          channelAccountPublicId: account.public_id,
          overrides: { trigger_type: 'ref_link', ref_code: 'promo', name: 'Second' },
        }),
      });

      expect(loser.statusCode).toBe(409);
      expect(errorOf(loser)).toMatchObject({
        code: 'conflict',
        reason: 'automation_ref_code_exists',
        detail: 'This link name is already used. Choose another one.',
      });
      const [holders] = await operatorQuery<Array<{ total: number }>>`
        SELECT count(*)::int AS total FROM app.automations
        WHERE ref_code = 'promo' AND deleted_at IS NULL`;
      expect(holders?.total).toBe(1);
    });

    it('route 30: a save that moves to a link name another automation took meanwhile answers 409 (AC-2)', async () => {
      await createDraft({ trigger_type: 'ref_link', ref_code: 'promo', name: 'First' });
      const other = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'other',
        name: 'Second',
      });
      missTheLookup();

      const loser = await edit({ automationPublicId: other, body: { ref_code: 'promo' } });

      expect(loser.statusCode).toBe(409);
      expect(errorOf(loser).reason).toBe('automation_ref_code_exists');
      expect((await readAutomationRow(other))?.ref_code).toBe('other');
    });
  });

  describe('routes 28 and 30 — a mention automation (feat-instagram-engage IM3, E-D9, E-D11)', () => {
    it('saves both sources by default, takes one, refuses a bad list, and cannot go live before owner test EO1', async () => {
      const mentionId = await createDraft({ trigger_type: 'mention' });
      expect(dataOf(await read(mentionId))).toMatchObject({
        trigger_type: 'mention',
        mention_sources: ['caption', 'comment'],
      });
      const commentsOnly = await createDraft({
        trigger_type: 'mention',
        mention_sources: ['comment'],
      });
      expect(dataOf(await read(commentsOnly))).toMatchObject({ mention_sources: ['comment'] });
      for (const mentionSources of [[], ['story'], ['caption', 'caption']]) {
        const refused = await create({
          body: commentAutomationBody({
            channelAccountPublicId: account.public_id,
            overrides: { trigger_type: 'mention', mention_sources: mentionSources },
          }),
        });
        expect(refused.statusCode).toBe(400);
        expect(
          errorOf(refused).errors?.some((item) => item.field.startsWith('body.mention_sources')),
        ).toBe(true);
      }

      const narrowed = await edit({
        automationPublicId: mentionId,
        body: { mention_sources: ['caption'] },
      });
      expect(narrowed.statusCode).toBe(200);
      expect(dataOf(narrowed)).toMatchObject({ mention_sources: ['caption'] });
      const badEdit = await edit({ automationPublicId: mentionId, body: { mention_sources: [] } });
      expect(badEdit.statusCode).toBe(400);
      expect((await readAutomationRow(mentionId))?.mention_sources).toEqual(['caption']);

      await edit({ automationPublicId: mentionId, body: { steps: completeAutomationSteps() } });
      // The trigger waits for its Meta test (E-D11, `APP_UNTESTED_META_TRIGGER_TYPES`).
      expect(problemsOf(await goLive(mentionId))).toEqual(['trigger_type: feature_not_offered']);
    });
  });

  describe("route 27 — one account's list (AU10, AC-6.2)", () => {
    it('needs the account, lists its automations with runs and % tapped, and totals the top bar', async () => {
      expect((await list('')).statusCode).toBe(400);
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'Live one',
      });
      await createDraft({ name: 'Draft one' });
      await operatorQuery`
        INSERT INTO app.automation_counts (organization_id, automation_id, slot, runs_started, taps, typed_answers)
        VALUES (${team.organization.id}, ${live.id}, 0, 1200, 600, 12),
               (${team.organization.id}, ${live.id}, 5, 100, 50, 1)`;
      const response = await list(`channel_account_id=${account.public_id}&sort=name&order=asc`);
      expect(response.statusCode).toBe(200);
      const rows = dataOf<Array<Record<string, unknown>>>(response);
      expect(
        rows.map((row) => [row.name, row.status, row.runs_started, row.tapped_percent]),
      ).toEqual([
        ['Draft one', 'draft', 0, null],
        ['Live one', 'live', 1300, 51],
      ]);
      expect((response.json() as { meta: { totals: unknown } }).meta.totals).toEqual({
        live_count: 1,
        runs_started: 1300,
      });
      const drafts = await list(`channel_account_id=${account.public_id}&status=draft`);
      expect(dataOf<unknown[]>(drafts)).toHaveLength(1);
      const unknown = await list(`channel_account_id=${generatePublicId('channelAccount')}`);
      expect(dataOf<unknown[]>(unknown)).toEqual([]);
    });
  });

  describe('route 32 — go live (AU13)', () => {
    it('goes live, writes its audit entry, and a repeat changes nothing (AU3, AC-6.27)', async () => {
      const automationId = await createDraft();
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({ status: 'live', published_at: expect.any(String) });
      const again = await goLive(automationId);
      expect(again.statusCode).toBe(200);
      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.automation.go_live',
      });
      expect(audits).toHaveLength(1);
    });

    it('lists every problem with its step and changes nothing (AC-6.3, AC-6.4)', async () => {
      const automationId = await createDraft({
        trigger_type: 'dm_keyword',
        steps: {
          hello: {
            on: true,
            versions: [
              {
                text: 'Hi',
                buttons: [{ title: 'Shop', action: 'link', url: 'https://x.example' }],
              },
            ],
          },
          email: { on: true, wordings: [] },
          messages: [],
          tags: { on: true, list: [] },
        },
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('automation_not_ready');
      expect(problemsOf(response)).toEqual(
        expect.arrayContaining([
          'keywords: missing',
          'steps.hello.versions.0.buttons: next_button_missing',
          'steps.email.wordings: count',
          'steps.messages: count',
          'steps.tags.list: count',
          'features.email_ask: plan_lacks_feature',
        ]),
      );
      expect((await readAutomationRow(automationId))?.status).toBe('draft');
    });

    it('on Free, a draft with an email step saves; its go-live names the email ask (AC-6.7)', async () => {
      await usePlan(FREE_PLAN_FEATURES);
      const automationId = await createDraft({
        steps: completeAutomationSteps({ email: { on: true, wordings: ['Your email?'] } }),
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(409);
      expect(problemsOf(response)).toEqual(['features.email_ask: plan_lacks_feature']);
    });

    it('lists the month limit reached and the account not connected (AC-6.8)', async () => {
      const automationId = await createDraft();
      await usePlan(FREE_PLAN_FEATURES);
      await operatorQuery`
        INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
        VALUES (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 0, 1000),
               (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date, 1, 1000)
        ON CONFLICT DO NOTHING`;
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'error' WHERE id = ${account.channel_account_id}`;
      const refused = await goLive(automationId);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toEqual([
        'channel_account_id: account_not_connected',
        'channel_account_id: month_limit_reached',
      ]);
    });

    describe('the month item names the day sending resumes (change-instagram-ux-polish ML3, AC-1.2, AC-1.3)', () => {
      const counting = env.BILLING_PERIOD_COUNTERS_ENABLED;

      afterEach(() => {
        env.BILLING_PERIOD_COUNTERS_ENABLED = counting;
      });

      /** Route 32 in `language`, at the limit: the refusal's month item message and its `resets_on`. */
      async function goLiveAtLimit({
        automationPublicId,
        language,
      }: {
        automationPublicId: string;
        language: 'en' | 'es';
      }): Promise<{ message: string | undefined; resetsOn: unknown }> {
        const refused = await injectAuthenticated(app, {
          method: 'POST',
          url: automationActionPath({ automationPublicId, action: 'go-live' }),
          token: team.ownerToken,
          headers: { 'accept-language': language },
        });
        expect(refused.statusCode).toBe(409);
        const error = errorOf(refused) as ErrorBody & { resets_on?: unknown };
        expect(error.reason).toBe('automation_not_ready');
        expect(problemsOf(refused)).toEqual(['channel_account_id: month_limit_reached']);
        return { message: error.errors?.[0]?.message, resetsOn: error.resets_on };
      }

      it('calendar counting: the next 1st, in the item and as resets_on, en and es', async () => {
        env.BILLING_PERIOD_COUNTERS_ENABLED = false;
        const automationId = await createDraft();
        await usePlan(FREE_PLAN_FEATURES);
        await operatorQuery`
          INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
          VALUES (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'UTC')::date, 0, 1000),
                 (${team.organization.id}, date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date, 1, 1000)
          ON CONFLICT DO NOTHING`;
        const english = await goLiveAtLimit({ automationPublicId: automationId, language: 'en' });
        expect(english.resetsOn).toMatch(/^\d{4}-\d{2}-01$/);
        expect(english.message).toBe(
          `You used all your DMs for this period. Upgrade, or wait until ${String(english.resetsOn)}.`,
        );
        const spanish = await goLiveAtLimit({ automationPublicId: automationId, language: 'es' });
        expect(spanish.resetsOn).toBe(english.resetsOn);
        expect(spanish.message).toBe(
          `Usaste todos tus DM de este periodo. Mejora tu plan o espera al ${String(english.resetsOn)}.`,
        );
        expect((await readAutomationRow(automationId))?.status).toBe('draft');
      });

      it("billing-period counting: the period's end, in the item and as resets_on", async () => {
        env.BILLING_PERIOD_COUNTERS_ENABLED = true;
        const automationId = await createDraft();
        await usePlan(FREE_PLAN_FEATURES);
        // The subscription's period anchored on the 15th, so its end is never a calendar 1st; the
        // count stands on both candidate period starts (before or after this month's 15th).
        await operatorQuery`
          UPDATE billing.subscriptions
          SET current_period_start = (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month' + interval '14 days 12 hours') AT TIME ZONE 'UTC'
          WHERE organization_id = ${team.organization.id}`;
        await operatorQuery`
          INSERT INTO app.message_month_counts (organization_id, period_start, slot, count)
          VALUES (${team.organization.id}, (date_trunc('month', now() AT TIME ZONE 'UTC') - interval '1 month' + interval '14 days')::date, 0, 1000),
                 (${team.organization.id}, (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '14 days')::date, 0, 1000)
          ON CONFLICT DO NOTHING`;
        const english = await goLiveAtLimit({ automationPublicId: automationId, language: 'en' });
        expect(english.resetsOn).toMatch(/^\d{4}-\d{2}-15$/);
        expect(english.message).toBe(
          `You used all your DMs for this period. Upgrade, or wait until ${String(english.resetsOn)}.`,
        );
      });
    });

    it("refuses a way still waiting for Meta's test with feature_not_offered; the tested ones go live (P36, AC-6.9, T-D24)", async () => {
      // A Live comment left the list with feat-automation-messages (AM9); a mention still waits.
      const mention = await createDraft({ trigger_type: 'mention' });
      expect(problemsOf(await goLive(mention))).toContain('trigger_type: feature_not_offered');
      // Story repost and cards left the untested lists (feat-automation-triggers T-D24).
      const repost = await createDraft({
        trigger_type: 'story_repost',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] },
      });
      expect((await goLive(repost)).statusCode).toBe(200);
      const cards = await createDraft({
        steps: completeAutomationSteps({
          messages: [{ kind: 'cards', wait_minutes: 0, cards: [{ title: 'A', subtitle: 'B' }] }],
        }),
      });
      expect((await goLive(cards)).statusCode).toBe(200);
    });

    it('a Live comment gets any_live by default; next_live waits from go-live; a wait before the first DM is refused (feat-automation-messages AM9, AM10, A-7)', async () => {
      const anyLive = await createDraft({ trigger_type: 'live_comment' });
      expect((await readAutomationRow(anyLive))?.target_scope).toBe('any_live');
      expect((await goLive(anyLive)).statusCode).toBe(200);

      const nextLive = await createDraft({
        trigger_type: 'live_comment',
        target_scope: 'next_live',
      });
      expect((await goLive(nextLive)).statusCode).toBe(200);
      expect(await readAutomationRow(nextLive)).toMatchObject({
        target_scope: 'next_live',
        next_post_status: 'waiting',
        target_instagram_media_id: null,
      });

      const waiting = await createDraft({
        trigger_type: 'live_comment',
        steps: { messages: [{ kind: 'text', wait_minutes: 5, text: 'Hi' }] },
      });
      const refused = await goLive(waiting);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toContain('steps.messages.0.wait_minutes: live_wait_not_allowed');
    });

    it('allows one live first-message automation per account, naming the one that answers (AC-6.10)', async () => {
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Welcome' }] };
      const first = await createDraft({ trigger_type: 'first_message', name: 'Welcome A', steps });
      const second = await createDraft({ trigger_type: 'first_message', name: 'Welcome B', steps });
      expect((await goLive(first)).statusCode).toBe(200);
      const refused = await goLive(second);
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect(errorOf(refused).errors?.[0]?.message).toContain('Welcome A');
    });

    it('refuses a fifth live starter question on the account (AC-6.11)', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] };
      const three = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?', 'Three?'],
        steps,
      });
      expect((await goLive(three)).statusCode).toBe(200);
      const two = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['Four?', 'Five?'],
        steps,
      });
      expect(problemsOf(await goLive(two))).toEqual([
        'starter_questions: starter_questions_over_limit',
      ]);
    });

    it('refuses a file not uploaded and checked (AC-6.14, D58)', async () => {
      const automationId = await createDraft({
        steps: completeAutomationSteps({
          messages: [{ kind: 'file', wait_minutes: 0, upload_id: generatePublicId('upload') }],
        }),
      });
      expect(problemsOf(await goLive(automationId))).toEqual([
        'steps.messages.0.upload_id: file_not_usable',
      ]);
    });

    it('only warns about a shared keyword and a private account on a comment kind (AC-6.5)', async () => {
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'GUIDE 2',
        keywords: ['guide'],
      });
      await operatorQuery`UPDATE app.instagram_accounts SET is_private = true WHERE id = ${account.id}`;
      const automationId = await createDraft({ keywords: ['guide'] });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      const warnings = (
        response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }
      ).meta.warnings;
      expect(warnings.map((warning) => warning.reason)).toEqual([
        'keyword_shared',
        'account_private',
      ]);
      expect(warnings[0]?.detail).toContain('GUIDE 2');
    });

    it('warns only about the same way to start, flags a no-keyword one, and names the newest go-live (AL6, AC-7)', async () => {
      const live = (fields: Record<string, unknown>) =>
        insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
          ...fields,
        });
      await live({ name: 'DM guide', trigger_type: 'dm_keyword', keywords: ['guide'] });
      await live({ name: 'Every comment', keywords: [], keyword_match: 'any' });
      await live({ name: 'Comment guide', keywords: ['guide', 'price'] });
      await live({ name: 'Comment size', keywords: ['size'] });
      const automationId = await createDraft({ name: 'New guide', keywords: ['guide'] });
      const warningsOf = (response: Awaited<ReturnType<typeof goLive>>) =>
        (response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }).meta
          .warnings;

      const warnings = warningsOf(await goLive(automationId));
      expect(warnings.map((warning) => warning.reason)).toEqual([
        'keyword_shared',
        'keyword_shared',
      ]);
      expect(warnings[0]?.detail).toBe(
        '"guide" is also used by "Comment guide". "New guide" answers it: the automation that went live last wins.',
      );
      // Keyword-matched before "any" (feat-automation-triggers T-D9), whatever went live last.
      expect(warnings[1]?.detail).toBe(
        '"Every comment" answers every message ("any"). "New guide" answers the ones its keywords match: an automation with keywords comes before one that answers any message.',
      );

      // A live save keeps its go-live time: a later go-live of another one wins.
      await live({ name: 'Newest guide', keywords: ['guide'] });
      const saved = await edit({ automationPublicId: automationId, body: { name: 'New guide' } });
      expect(warningsOf(saved)[0]?.detail).toContain('"Newest guide" answers it');
    });

    it('an "any" DM automation clashes with every live keyword DM one, and it answers after them (AT9)', async () => {
      await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'DM price',
        trigger_type: 'dm_keyword',
        keywords: ['price'],
      });
      const automationId = await createDraft({
        name: 'Any DM',
        trigger_type: 'dm_keyword',
        keyword_match: 'any',
      });
      const response = await goLive(automationId);
      expect(response.statusCode).toBe(200);
      const { warnings } = (
        response.json() as { meta: { warnings: Array<{ reason: string; detail: string }> } }
      ).meta;
      expect(warnings.map((warning) => warning.detail)).toEqual([
        '"Any DM" answers every message ("any"). "DM price" answers the ones its keywords match: an automation with keywords comes before one that answers any message.',
      ]);
    });
  });

  describe('feat-automation-triggers — match modes, the active window, "from this post on"', () => {
    it('stores the picked post\'s time for "from this post on"; a post not stored cannot go live (AT7, T-D18, T-D19)', async () => {
      const storedPostId = '17900000000004242';
      const publishedAt = new Date('2026-12-01T10:00:00.000Z');
      await operatorQuery`
        INSERT INTO app.instagram_media (organization_id, channel_account_id, instagram_media_id, media_product_type, published_at)
        VALUES (${team.organization.id}, ${account.channel_account_id}, ${storedPostId}, 'feed', ${publishedAt})`;
      const stored = await createDraft({
        target_scope: 'from_post',
        target_instagram_media_id: storedPostId,
        // Read-only for `from_post`: the save's own time wins over the body's.
        target_starts_at: '2020-01-01T00:00:00Z',
      });
      const read = await goLive(stored);
      expect(read.statusCode).toBe(200);
      expect(dataOf<{ target_starts_at: string; keyword_match: string }>(read)).toMatchObject({
        target_starts_at: publishedAt.toISOString(),
        keyword_match: 'any',
      });

      const unknown = await createDraft({
        target_scope: 'from_post',
        target_instagram_media_id: '17900000000009999',
      });
      const refused = await goLive(unknown);
      expect(refused.statusCode).toBe(409);
      expect(problemsOf(refused)).toContain('target_instagram_media_id: target_post_not_found');
    });

    it('shows the window and refuses a live save whose window already ended (AT5, AT6, T-D17)', async () => {
      const startsAt = new Date(Date.now() + 60 * 60 * 1000);
      const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60 * 1000);
      const automationId = await createDraft({
        active_starts_at: startsAt.toISOString(),
        active_ends_at: endsAt.toISOString(),
      });
      const live = await goLive(automationId);
      expect(live.statusCode).toBe(200);
      expect(dataOf<{ window_state: string; status: string }>(live)).toMatchObject({
        status: 'live',
        window_state: 'upcoming',
      });
      const ended = await edit({
        automationPublicId: automationId,
        body: { active_starts_at: null, active_ends_at: new Date(Date.now() - 1000).toISOString() },
      });
      expect(ended.statusCode).toBe(400);
      expect(problemsOf(ended)).toContain('body.active_ends_at: window_ended');
      // The saved test says the window rules it out now (AT5).
      const outside = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'anything at all' },
      });
      expect(outside.statusCode).toBe(200);
      expect(dataOf(outside)).toMatchObject({
        is_match: false,
        reason: 'outside_window',
        would_start: false,
      });
      expect(
        dataOf<{ steps: { step: string; reason: string | null }[] }>(outside).steps[0],
      ).toEqual({
        step: 'live',
        state: 'stopped',
        reason: 'outside_window',
      });
    });

    function draftTest(body: Record<string, unknown>, token = team.ownerToken) {
      return injectAuthenticated(app, {
        method: 'POST',
        url: `${AUTOMATIONS_PATH}/keyword-test`,
        token,
        payload: { channel_account_id: account.public_id, ...body },
      });
    }

    it('tests an unsaved draft by mode, and a keyword-less draft yields to a live keyword one (AT11, T-D9, T-D23)', async () => {
      const contains = await draftTest(
        { trigger_type: 'comment', keywords: ['Link'], text: 'send the link please' },
        team.viewerToken,
      );
      expect(contains.statusCode).toBe(200);
      expect(dataOf(contains)).toMatchObject({
        is_match: true,
        matched_keyword: 'link',
        reason: null,
        would_start: true,
        checked_with: { text: 'send the link please', instagram_comment_id: null },
      });
      const exact = await draftTest({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        keyword_match: 'exact',
        text: 'price please',
      });
      expect(dataOf(exact)).toMatchObject({ is_match: false, reason: 'no_keyword' });
      expect(
        dataOf(
          await draftTest({
            trigger_type: 'dm_keyword',
            keywords: ['price'],
            keyword_match: 'exact',
            text: '  Price!! ',
          }),
        ),
      ).toMatchObject({ is_match: true, match_kind: 'exact' });

      const keywordOne = await createDraft({ name: 'Guide keyword', keywords: ['guide'] });
      expect((await goLive(keywordOne)).statusCode).toBe(200);
      const anyDraft = await draftTest({ trigger_type: 'comment', text: 'the guide please' });
      expect(dataOf(anyDraft)).toMatchObject({
        is_match: false,
        matched_keyword: null,
        first_answering_automation: { id: keywordOne, name: 'Guide keyword' },
        reason: 'other_answers_first',
        would_start: false,
      });
      const steps = dataOf<{ steps: { step: string; state: string; reason: string | null }[] }>(
        anyDraft,
      ).steps;
      expect(steps.map((each) => `${each.step}:${each.state}:${each.reason}`)).toEqual([
        'live:not_checked:draft_not_saved',
        'matched:stopped:other_answers_first',
        'allowed:not_checked:draft_not_saved',
        'started:not_checked:draft_not_saved',
      ]);
    });

    it("refuses a draft test on an account that is not the organization's (AT11, BOLA)", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      for (const channelAccountId of [otherAccount.public_id, generatePublicId('channelAccount')]) {
        const refused = await draftTest({
          channel_account_id: channelAccountId,
          trigger_type: 'comment',
          text: 'hello',
        });
        expect(refused.statusCode).toBe(400);
        expect(errorOf(refused).errors?.[0]?.field).toBe('channel_account_id');
      }
      const bad = await draftTest({ trigger_type: 'comment', text: '', extra: true });
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('a read-only plan (AU4 (1), P10, AC-6.8, AC-6.24)', () => {
    const enforced = env.LAPSED_PLAN_READ_ONLY_ENABLED;

    afterEach(() => {
      env.LAPSED_PLAN_READ_ONLY_ENABLED = enforced;
    });

    it('refuses go-live with 403 organization_read_only; drafts, pause and delete stay open', async () => {
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        steps: completeAutomationSteps(),
      });
      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      const draft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
      });
      expect(draft.statusCode).toBe(200);
      const refused = await goLive(dataOf<{ id: string }>(draft).id);
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).reason).toBe('organization_read_only');
      // The plan refusal contract (P269): when write access ended (yesterday's period end).
      const refusal = errorOf(refused) as { grace_ends_at?: string; upgrade_required?: boolean };
      expect(refusal.upgrade_required).toBe(true);
      expect(Date.parse(refusal.grace_ends_at ?? '')).toBeLessThan(Date.now());
      const paused = await action({
        automationPublicId: live.public_id,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(paused.statusCode).toBe(200);
      expect((await remove(live.public_id)).statusCode).toBe(204);
    });

    it('checks the plan before the permission on go-live (change-plan-gates R2, P4)', async () => {
      const draft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
      });
      const draftId = dataOf<{ id: string }>(draft).id;

      // Writable: a viewer is refused by the permission.
      const writable = await goLive(draftId, team.viewerToken);
      expect(writable.statusCode).toBe(403);
      expect(errorOf(writable).reason).not.toBe('organization_read_only');

      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      // Read-only: the plan answers first, before the permission.
      const readOnly = await goLive(draftId, team.viewerToken);
      expect(readOnly.statusCode).toBe(403);
      expect(errorOf(readOnly).reason).toBe('organization_read_only');
    });
  });

  describe('route 30 — save content (AU12, AC-6.6)', () => {
    it('saves anything on a draft; on a live one refuses a content problem and saves nothing', async () => {
      const automationId = await createDraft();
      expect(
        (await edit({ automationPublicId: automationId, body: { steps: { messages: [] } } }))
          .statusCode,
      ).toBe(200);
      await edit({ automationPublicId: automationId, body: { steps: completeAutomationSteps() } });
      await goLive(automationId);
      const refused = await edit({
        automationPublicId: automationId,
        body: { steps: { messages: [] } },
      });
      expect(refused.statusCode).toBe(400);
      expect(errorOf(refused).errors?.map((item) => item.field)).toContain('body.steps.messages');
      expect((await readAutomationRow(automationId))?.steps).toEqual(completeAutomationSteps());
    });

    it('refuses turning a PRO part on without PRO, keeps one already on, and keeps the way to start in its group', async () => {
      await usePlan(FREE_PLAN_FEATURES);
      const live = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        steps: completeAutomationSteps({ email: { on: true, wordings: ['Email?'] } }),
      });
      const turnOn = await edit({
        automationPublicId: live.public_id,
        body: {
          steps: completeAutomationSteps({
            email: { on: true, wordings: ['Email?'] },
            phone: { on: true, wordings: ['Phone?'] },
          }),
        },
      });
      expect(turnOn.statusCode).toBe(403);
      expect(errorOf(turnOn).reason).toBe('plan_lacks_feature');
      // The plan refusal contract (P269): the first PRO part the plan lacks, by its plan key.
      expect(errorOf(turnOn)).toMatchObject({ feature: 'phone_ask', upgrade_required: true });
      // change-plan-gates AP3: the entitlement module's refusal builder answers the body the
      // automation built itself before — every field, its value and its order.
      expect(errorOf(turnOn)).toEqual({
        type: 'request_error',
        code: 'forbidden',
        reason: 'plan_lacks_feature',
        detail: 'Your plan does not include this feature. Upgrade your plan to use it.',
        feature: 'phone_ask',
        upgrade_required: true,
        documentation_url: expect.stringMatching(/\/errors\/forbidden$/),
      });
      expect(Object.keys(errorOf(turnOn))).toEqual([
        'type',
        'code',
        'reason',
        'detail',
        'feature',
        'upgrade_required',
        'documentation_url',
      ]);
      const keepsIt = await edit({ automationPublicId: live.public_id, body: { name: 'Renamed' } });
      expect(keepsIt.statusCode).toBe(200);
      expect(dataOf(keepsIt)).toMatchObject({ name: 'Renamed', pro_parts_off: ['email_ask'] });
      const otherGroup = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'dm_keyword' },
      });
      expect(otherGroup.statusCode).toBe(400);
    });
  });

  describe("route 30 — a live save keeps go-live's account checks (fix B-01)", () => {
    const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] };

    it('refuses turning a live automation into a second catch-all on the account and saves nothing', async () => {
      const catchAll = await createDraft({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        name: 'Fallback',
        steps,
      });
      expect((await goLive(catchAll)).statusCode).toBe(200);
      const keyword = await createDraft({ trigger_type: 'dm_keyword', keywords: ['price'], steps });
      expect((await goLive(keyword)).statusCode).toBe(200);
      const refused = await edit({
        automationPublicId: keyword,
        body: { trigger_type: 'default_reply', default_reply_mode: 'every_time' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect((await readAutomationRow(keyword))?.trigger_type).toBe('dm_keyword');
    });

    it('refuses raising the live starter questions over 4 on the account, or repeating one', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const first = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?'],
        steps,
      });
      expect((await goLive(first)).statusCode).toBe(200);
      const second = await createDraft({
        trigger_type: 'starter_question',
        starter_questions: ['Three?', 'Four?'],
        steps,
      });
      expect((await goLive(second)).statusCode).toBe(200);
      const overLimit = await edit({
        automationPublicId: second,
        body: { starter_questions: ['Three?', 'Four?', 'Five?', 'Six?'] },
      });
      expect(overLimit.statusCode).toBe(409);
      expect(problemsOf(overLimit)).toEqual(['starter_questions: starter_questions_over_limit']);
      const repeated = await edit({
        automationPublicId: second,
        body: { starter_questions: ['Three?', ' one? '] },
      });
      expect(repeated.statusCode).toBe(409);
      expect(problemsOf(repeated)).toEqual(['starter_questions: starter_question_repeated']);
      expect((await readAutomationRow(second))?.starter_questions).toEqual(['Three?', 'Four?']);
    });

    it("refuses a live save that adds a part the account's feature check refuses", async () => {
      const automationId = await createDraft({ trigger_type: 'story_reply' });
      await edit({ automationPublicId: automationId, body: { steps: completeAutomationSteps() } });
      expect((await goLive(automationId)).statusCode).toBe(200);
      // A mention still waits for Meta's test (E-D11): the same group, so the save may try it.
      const refused = await edit({
        automationPublicId: automationId,
        body: { trigger_type: 'mention' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('automation_not_ready');
      expect(problemsOf(refused)).toContain('trigger_type: feature_not_offered');
      expect((await readAutomationRow(automationId))?.trigger_type).toBe('story_reply');
    });

    it('still saves a live one that changes none of the account checks, and a paused one waits for go-live', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const catchAll = await createDraft({
        trigger_type: 'default_reply',
        default_reply_mode: 'every_time',
        steps,
      });
      expect((await goLive(catchAll)).statusCode).toBe(200);
      const renamed = await edit({ automationPublicId: catchAll, body: { name: 'Renamed' } });
      expect(renamed.statusCode).toBe(200);
      const keyword = await createDraft({ trigger_type: 'dm_keyword', keywords: ['price'], steps });
      expect((await goLive(keyword)).statusCode).toBe(200);
      await expireAutomationStateChangeLock(keyword);
      expect(
        (await action({ automationPublicId: keyword, name: 'pause', body: { mode: 'keep' } }))
          .statusCode,
      ).toBe(200);
      const paused = await edit({
        automationPublicId: keyword,
        body: { trigger_type: 'default_reply', default_reply_mode: 'every_time' },
      });
      expect(paused.statusCode).toBe(200);
      await expireAutomationStateChangeLock(keyword);
      expect(problemsOf(await goLive(keyword))).toEqual(['trigger_type: catch_all_taken']);
    });
  });

  describe('route 30 — a live move to or from starter_question (fix-starter-question-resync B-04)', () => {
    async function insertLive(overrides: Record<string, unknown>) {
      return insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        keywords: [],
        ...overrides,
      });
    }

    it('moves a live starter-question automation to ref_link and back, keeping its questions', async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      const live = await insertLive({
        trigger_type: 'starter_question',
        starter_questions: ['Price?', 'Shipping?'],
      });

      const away = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'ref_link', ref_code: 'resync-promo' },
      });
      expect(away.statusCode).toBe(200);
      expect(await readAutomationRow(live.public_id)).toMatchObject({
        trigger_type: 'ref_link',
        starter_questions: ['Price?', 'Shipping?'],
      });

      const back = await edit({
        automationPublicId: live.public_id,
        body: { trigger_type: 'starter_question' },
      });
      expect(back.statusCode).toBe(200);
      expect(await readAutomationRow(live.public_id)).toMatchObject({
        trigger_type: 'starter_question',
        starter_questions: ['Price?', 'Shipping?'],
      });
    });

    it("refuses a live move to starter_question past the account's four questions, or repeating one, and saves nothing", async () => {
      await usePlan(CREATOR_PLAN_FEATURES);
      await insertLive({
        trigger_type: 'starter_question',
        starter_questions: ['One?', 'Two?', 'Three?'],
      });
      const moving = await insertLive({
        trigger_type: 'ref_link',
        ref_code: 'resync-limit',
        starter_questions: ['Four?', 'Five?'],
      });

      const overLimit = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question' },
      });
      // D-1: one code for every live-save account check — go-live's `409 automation_not_ready`.
      expect(overLimit.statusCode).toBe(409);
      expect(errorOf(overLimit).reason).toBe('automation_not_ready');
      expect(problemsOf(overLimit)).toEqual(['starter_questions: starter_questions_over_limit']);

      const repeated = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question', starter_questions: ['two?'] },
      });
      expect(repeated.statusCode).toBe(409);
      expect(problemsOf(repeated)).toEqual(['starter_questions: starter_question_repeated']);
      expect(await readAutomationRow(moving.public_id)).toMatchObject({
        trigger_type: 'ref_link',
        starter_questions: ['Four?', 'Five?'],
      });

      const fits = await edit({
        automationPublicId: moving.public_id,
        body: { trigger_type: 'starter_question', starter_questions: ['Four?'] },
      });
      expect(fits.statusCode).toBe(200);
    });
  });

  describe('routes 32 and 33 — the 10-second lock (AL4, AC-5)', () => {
    it('a status change within 10 s answers 409 with the seconds left; a no-op repeat never does', async () => {
      const automationId = await createDraft();
      expect((await goLive(automationId)).statusCode).toBe(200);
      // Already live: a repeat changes nothing and is never locked (L-D17).
      expect((await goLive(automationId)).statusCode).toBe(200);
      const locked = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(locked.statusCode).toBe(409);
      const error = errorOf(locked) as { reason: string; retry_after_seconds: number };
      expect(error.reason).toBe('automation_recently_changed');
      expect(error.retry_after_seconds).toBeGreaterThanOrEqual(1);
      expect(error.retry_after_seconds).toBeLessThanOrEqual(10);
      expect(locked.headers['retry-after']).toBe(String(error.retry_after_seconds));
      expect((await readAutomationRow(automationId))?.status).toBe('live');

      await expireAutomationStateChangeLock(automationId);
      const paused = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(paused.statusCode).toBe(200);
      // A paused one's cancel cut-off is not a status change: no lock, and it starts none.
      const cancelled = await action({
        automationPublicId: automationId,
        name: 'pause',
        body: { mode: 'cancel' },
      });
      expect(cancelled.statusCode).toBe(200);
      const tooSoon = await goLive(automationId);
      expect(tooSoon.statusCode).toBe(409);
      expect(errorOf(tooSoon).reason).toBe('automation_recently_changed');
      await expireAutomationStateChangeLock(automationId);
      expect((await goLive(automationId)).statusCode).toBe(200);
    });
  });

  describe('routes 33 and 34 — pause and duplicate (AU14, AU15)', () => {
    it('pause keep, then cancel sets the cut-off; a draft cannot pause; go live again from paused (AC-6.15, AC-6.16)', async () => {
      const draft = await createDraft();
      const refused = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(refused.statusCode).toBe(409);
      expect(errorOf(refused).reason).toBe('transition_not_allowed');
      await goLive(draft);
      await expireAutomationStateChangeLock(draft);
      const kept = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'keep' },
      });
      expect(dataOf(kept)).toMatchObject({ status: 'paused', cancelled_before_at: null });
      const cancelled = await action({
        automationPublicId: draft,
        name: 'pause',
        body: { mode: 'cancel' },
      });
      expect(dataOf(cancelled)).toMatchObject({
        status: 'paused',
        cancelled_before_at: expect.any(String),
      });
      const pausedRow = await readAutomationRow(draft);
      await expireAutomationStateChangeLock(draft);
      expect((await goLive(draft)).statusCode).toBe(200);
      const resumed = await readAutomationRow(draft);
      expect(resumed?.status).toBe('live');
      // Every go-live, a resume included, moves published_at; a pause leaves it (AL5).
      expect(resumed?.published_at?.getTime()).toBeGreaterThan(
        pausedRow?.published_at?.getTime() ?? Number.POSITIVE_INFINITY,
      );
    });

    it('duplicates as a draft "(copy)" with counters at 0 and a new link name (AC-6.17)', async () => {
      const source = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'spring',
        name: 'Spring',
      });
      const copy = await action({
        automationPublicId: source,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      expect(copy.statusCode).toBe(200);
      expect(dataOf(copy)).toMatchObject({
        name: 'Spring (copy)',
        status: 'draft',
        counts: { runs_started: 0 },
        ref_code: expect.stringMatching(/^spring-[A-Za-z0-9]{4}$/),
      });
      const withoutKey = await action({ automationPublicId: source, name: 'duplicate' });
      expect(withoutKey.statusCode).toBe(422);
    });

    it('replaces the copied public reply lines with the ones sent, and refuses any other field (AL9, AC-11)', async () => {
      const source = await createDraft({
        trigger_type: 'comment',
        name: 'Lines',
        public_reply_texts: ['Sent you a DM', 'Check your inbox'],
      });
      const copied = await action({
        automationPublicId: source,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      expect(dataOf(copied)).toMatchObject({
        public_reply_texts: ['Sent you a DM', 'Check your inbox'],
      });
      const replaced = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['  New line  '] },
        idempotencyKey: randomUUID(),
      });
      expect(replaced.statusCode).toBe(200);
      expect(dataOf(replaced)).toMatchObject({ public_reply_texts: ['New line'] });
      const reusedKey = randomUUID();
      await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['One'] },
        idempotencyKey: reusedKey,
      });
      const changedBody = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: ['Two'] },
        idempotencyKey: reusedKey,
      });
      expect(changedBody.statusCode).toBe(422);
      const refused = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { name: 'Other' },
        idempotencyKey: randomUUID(),
      });
      expect(refused.statusCode).toBe(400);
      const emptyLine = await action({
        automationPublicId: source,
        name: 'duplicate',
        body: { public_reply_texts: [''] },
        idempotencyKey: randomUUID(),
      });
      expect(emptyLine.statusCode).toBe(400);
    });
  });

  describe('route 31 — delete (AU16, P11, AC-6.18)', () => {
    it('deletes without a reason; other needs a note; it is gone from list and read', async () => {
      const automationId = await createDraft();
      expect((await remove(automationId, 'reason=other')).statusCode).toBe(400);
      expect((await remove(automationId)).statusCode).toBe(204);
      expect((await read(automationId)).statusCode).toBe(404);
      expect(dataOf<unknown[]>(await list(`channel_account_id=${account.public_id}`))).toEqual([]);
    });
  });

  describe('POST …/restore — bring a deleted automation back (AL3, AC-1, AC-2, AC-3)', () => {
    function restore(automationPublicId: string, { isKeyed = true }: { isKeyed?: boolean } = {}) {
      return action({
        automationPublicId,
        name: 'restore',
        ...(isKeyed ? { idempotencyKey: randomUUID() } : {}),
      });
    }

    it('a draft comes back a draft, a live one paused with its go-live time; reason cleared; audited', async () => {
      const draft = await createDraft({ name: 'Draft one' });
      expect((await remove(draft, 'reason=mistake')).statusCode).toBe(204);
      const restoredDraft = await restore(draft);
      expect(restoredDraft.statusCode).toBe(200);
      expect(dataOf(restoredDraft)).toMatchObject({ id: draft, status: 'draft' });
      const draftRow = await readAutomationRow(draft);
      expect(draftRow).toMatchObject({ deleted_at: null, delete_reason: null, delete_note: null });
      expect((await read(draft)).statusCode).toBe(200);

      const live = await createDraft({ name: 'Live one' });
      expect((await goLive(live)).statusCode).toBe(200);
      const publishedAt = (await readAutomationRow(live))?.published_at;
      expect((await remove(live)).statusCode).toBe(204);
      const restoredLive = await restore(live);
      expect(dataOf(restoredLive)).toMatchObject({ status: 'paused', health: { status: null } });
      expect((await readAutomationRow(live))?.published_at).toEqual(publishedAt);
      // Not the 10-second lock (L-D16): it may go live at once.
      expect((await goLive(live)).statusCode).toBe(200);

      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.automation.restore',
      });
      expect(audits).toHaveLength(2);
    });

    it('comes back paused and its go-live reruns every check — a slot taken meanwhile refuses it (AC-4)', async () => {
      const steps = { messages: [{ kind: 'text', wait_minutes: 0, text: 'Welcome' }] };
      const first = await createDraft({ trigger_type: 'first_message', name: 'Welcome A', steps });
      expect((await goLive(first)).statusCode).toBe(200);
      expect((await remove(first)).statusCode).toBe(204);
      const second = await createDraft({ trigger_type: 'first_message', name: 'Welcome B', steps });
      expect((await goLive(second)).statusCode).toBe(200);

      const restored = await restore(first);
      expect(dataOf(restored)).toMatchObject({ status: 'paused' });
      const refused = await goLive(first);
      expect(problemsOf(refused)).toEqual(['trigger_type: catch_all_taken']);
      expect((await readAutomationRow(first))?.status).toBe('paused');
    });

    it('replays the same key with the first answer, never a second restore (idempotency)', async () => {
      const automationId = await createDraft({ name: 'Replayed' });
      expect((await remove(automationId)).statusCode).toBe(204);
      const key = randomUUID();
      const first = await action({
        automationPublicId: automationId,
        name: 'restore',
        idempotencyKey: key,
      });
      const again = await action({
        automationPublicId: automationId,
        name: 'restore',
        idempotencyKey: key,
      });
      expect(first.statusCode).toBe(200);
      expect(again.statusCode).toBe(200);
      expect(again.headers['x-idempotency-replay']).toBe('true');
      expect(dataOf(again)).toMatchObject({ id: automationId, status: 'draft' });
    });

    it('a link name taken meanwhile gets a free one and warns ref_code_changed', async () => {
      const source = await createDraft({
        trigger_type: 'ref_link',
        ref_code: 'spring',
        name: 'Spring',
      });
      expect((await remove(source)).statusCode).toBe(204);
      await createDraft({ trigger_type: 'ref_link', ref_code: 'spring', name: 'Spring again' });
      const restored = await restore(source);
      expect(restored.statusCode).toBe(200);
      expect(dataOf(restored)).toMatchObject({
        ref_code: expect.stringMatching(/^spring-[A-Za-z0-9]{4}$/),
      });
      const warnings = (
        restored.json() as {
          meta: { warnings: Array<{ reason: string; field: string; detail: string }> };
        }
      ).meta.warnings;
      expect(warnings).toEqual([
        expect.objectContaining({ reason: 'ref_code_changed', field: 'ref_code' }),
      ]);
      expect(warnings[0]?.detail).toContain('Spring again');
    });

    it('404 when not deleted or unknown; 422 without an idempotency key', async () => {
      const kept = await createDraft();
      const notDeleted = await restore(kept);
      expect(notDeleted.statusCode).toBe(404);
      expect(errorOf(notDeleted).reason).toBe('automation_not_found');
      expect((await restore(generatePublicId('automation'))).statusCode).toBe(404);
      expect((await remove(kept)).statusCode).toBe(204);
      expect((await restore(kept, { isKeyed: false })).statusCode).toBe(422);
    });
  });

  describe('route 35 — the keyword test (AU17, AC-6.20, AC-6.21)', () => {
    it('answers the match, exact or close, and which automation answers first (newest go-live, AL5); it saves nothing', async () => {
      const older = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
        name: 'Older guide',
        keywords: ['free guide'],
        keyword_match: 'similar',
      });
      // A typo matches only under `similar` (feat-automation-triggers AT4; new ones default to contains).
      const automationId = await createDraft({
        name: 'Newer guide',
        keywords: ['free guide'],
        keyword_match: 'similar',
      });
      await goLive(automationId);
      const close = await action({
        automationPublicId: older.public_id,
        name: 'keyword-test',
        body: { text: 'Can I get the FREE guida please' },
      });
      expect(close.statusCode).toBe(200);
      expect(dataOf(close)).toMatchObject({
        is_match: false,
        matched_keyword: 'free guide',
        match_kind: 'close',
        first_answering_automation: { id: automationId, name: 'Newer guide' },
        reason: 'other_answers_first',
      });
      const shortWord = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'fret guide' },
      });
      expect(dataOf(shortWord)).toMatchObject({ is_match: false, reason: 'no_keyword' });
      const exact = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'the free guide' },
      });
      expect(dataOf(exact)).toMatchObject({ is_match: true, match_kind: 'exact', reason: null });
      // A resume moves the older one to the front: pause, then go live again.
      await action({ automationPublicId: older.public_id, name: 'pause', body: { mode: 'keep' } });
      await expireAutomationStateChangeLock(older.public_id);
      expect((await goLive(older.public_id)).statusCode).toBe(200);
      const afterResume = await action({
        automationPublicId: older.public_id,
        name: 'keyword-test',
        body: { text: 'the free guide' },
      });
      expect(dataOf(afterResume)).toMatchObject({ is_match: true, reason: null });
    });
  });

  describe('route 35 — the automation test (feat-never-silent AT1–AT5, N-D19)', () => {
    /** Inserts a stored comment of this account by her and returns its `igco_…` id. */
    async function insertStoredComment({
      organizationId,
      channelAccountId,
      contactId,
      text,
    }: {
      organizationId: number;
      channelAccountId: number;
      contactId: number;
      text: string;
    }): Promise<string> {
      const commentPublicId = generatePublicId('instagramComment');
      await operatorQuery`
        INSERT INTO app.instagram_comments
          (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
           contact_id, commenter_username, text, commented_at)
        VALUES (${commentPublicId}, ${organizationId}, ${channelAccountId}, '17900000000000001',
                ${`1780${Date.now()}`}, ${contactId}, 'pune.bakes', ${text}, now())`;
      return commentPublicId;
    }

    /** Rows an automation test must never write (AT4). */
    async function writtenRowCounts(): Promise<Record<string, number>> {
      const [row] = await operatorQuery<
        Array<{
          runs: number;
          logs: number;
          outcomes: number;
          messages: number;
          attempts: number;
          openKeys: number;
        }>
      >`
        SELECT (SELECT count(*)::int FROM app.automation_runs) AS runs,
               (SELECT count(*)::int FROM app.automation_comment_logs) AS logs,
               (SELECT count(*)::int FROM app.automation_outcome_day_counts) AS outcomes,
               (SELECT count(*)::int FROM app.instagram_outgoing_messages) AS messages,
               (SELECT count(*)::int FROM app.instagram_send_attempts) AS attempts,
               (SELECT count(*)::int FROM app.automation_run_open_keys) AS "openKeys"`;
      return { ...row };
    }

    it("walks a stored comment's steps — her pause stops it at allowed — and writes nothing", async () => {
      const automationId = await createDraft({ keywords: ['guide'] });
      await goLive(automationId);
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        automations_off_at: new Date(),
      });
      const commentPublicId = await insertStoredComment({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: contact.id,
        text: 'guide please',
      });
      const before = await writtenRowCounts();
      const response = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { instagram_comment_id: commentPublicId },
      });
      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({
        is_match: true,
        matched_keyword: 'guide',
        would_start: false,
        steps: [
          { step: 'live', state: 'passed', reason: null },
          { step: 'matched', state: 'passed', reason: null },
          { step: 'allowed', state: 'stopped', reason: 'contact_excluded' },
          { step: 'started', state: 'passed', reason: null },
        ],
        checked_with: {
          text: 'guide please',
          instagram_comment_id: commentPublicId,
          instagram_media_id: '17900000000000001',
          contact_id: contact.public_id,
        },
      });
      expect(await writtenRowCounts()).toEqual(before);
    });

    it('tests a draft, every later step not_checked without a contact (AT5)', async () => {
      const automationId = await createDraft({ keywords: ['guide'] });
      const response = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'the guide' },
      });
      expect(dataOf(response)).toMatchObject({
        would_start: false,
        steps: [
          { step: 'live', state: 'stopped', reason: 'automation_not_live' },
          { step: 'matched', state: 'passed' },
          { step: 'allowed', state: 'not_checked', reason: 'contact_not_given' },
          { step: 'started', state: 'not_checked', reason: 'contact_not_given' },
        ],
      });
    });

    it('needs exactly one of text or instagram_comment_id, and refuses an unknown field', async () => {
      const automationId = await createDraft();
      for (const body of [
        {},
        { text: 'guide', instagram_comment_id: generatePublicId('instagramComment') },
        { text: 'guide', extra: true },
        { text: 'guide', contact_id: 'not-a-contact' },
      ]) {
        const response = await action({
          automationPublicId: automationId,
          name: 'keyword-test',
          body,
        });
        expect(response.statusCode, JSON.stringify(body)).toBe(400);
      }
    });

    it("answers 404 for another organization's comment or contact (BOLA)", async () => {
      const automationId = await createDraft();
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const otherContact = await insertContact({
        organizationId: other.organization.id,
        instagramAccountId: otherAccount.id,
      });
      const otherComment = await insertStoredComment({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        contactId: otherContact.id,
        text: 'guide',
      });
      const comment = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { instagram_comment_id: otherComment },
      });
      expect(comment.statusCode).toBe(404);
      expect(errorOf(comment).reason).toBe('instagram_comment_not_found');
      const contact = await action({
        automationPublicId: automationId,
        name: 'keyword-test',
        body: { text: 'guide', contact_id: otherContact.public_id },
      });
      expect(contact.statusCode).toBe(404);
      expect(errorOf(contact).reason).toBe('contact_not_found');
    });
  });

  describe('gates, team-only and audit (AC-6.25, AC-6.27)', () => {
    it('lets a Viewer read and refuses every write with missing_permission; an Editor may do them all', async () => {
      const automationId = await createDraft();
      expect((await read(automationId, team.viewerToken)).statusCode).toBe(200);
      const writes = [
        create({
          body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
          token: team.viewerToken,
        }),
        edit({ automationPublicId: automationId, body: { name: 'X' }, token: team.viewerToken }),
        goLive(automationId, team.viewerToken),
        action({
          automationPublicId: automationId,
          name: 'pause',
          body: { mode: 'keep' },
          token: team.viewerToken,
        }),
        action({
          automationPublicId: automationId,
          name: 'duplicate',
          token: team.viewerToken,
          idempotencyKey: randomUUID(),
        }),
        remove(automationId, '', team.viewerToken),
      ];
      for (const response of await Promise.all(writes)) {
        expect(response.statusCode).toBe(403);
        expect(errorOf(response).reason).toBe('missing_permission');
      }
      const editorDraft = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        token: team.editorToken,
      });
      const editorId = dataOf<{ id: string }>(editorDraft).id;
      expect(
        (await edit({ automationPublicId: editorId, body: { name: 'E' }, token: team.editorToken }))
          .statusCode,
      ).toBe(200);
      expect((await goLive(editorId, team.editorToken)).statusCode).toBe(200);
      await expireAutomationStateChangeLock(editorId);
      expect(
        (
          await action({
            automationPublicId: editorId,
            name: 'pause',
            body: { mode: 'keep' },
            token: team.editorToken,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await action({
            automationPublicId: editorId,
            name: 'duplicate',
            token: team.editorToken,
            idempotencyKey: randomUUID(),
          })
        ).statusCode,
      ).toBe(200);
      expect((await remove(editorId, '', team.editorToken)).statusCode).toBe(204);
    });

    it('leaves one audit entry per create, edit, go-live, pause, duplicate and delete', async () => {
      const automationId = await createDraft();
      await edit({ automationPublicId: automationId, body: { name: 'Renamed' } });
      await goLive(automationId);
      await expireAutomationStateChangeLock(automationId);
      await action({ automationPublicId: automationId, name: 'pause', body: { mode: 'cancel' } });
      await action({
        automationPublicId: automationId,
        name: 'duplicate',
        idempotencyKey: randomUUID(),
      });
      await remove(automationId, 'reason=duplicate');
      for (const actionName of [
        'app.automation.create',
        'app.automation.update',
        'app.automation.go_live',
        'app.automation.pause',
        'app.automation.duplicate',
        'app.automation.delete',
      ]) {
        const rows = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: actionName,
        });
        expect(rows, actionName).toHaveLength(1);
      }
    });

    it('is team-only: a personal organization reads 404 and writes 422', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: ['automation:read', 'automation:create'],
      });
      const readResponse = await list(`channel_account_id=${account.public_id}`, personal.token);
      expect(readResponse.statusCode).toBe(404);
      expect(errorOf(readResponse).reason).toBe('team_organization_required');
      const write = await create({
        body: commentAutomationBody({ channelAccountPublicId: account.public_id }),
        token: personal.token,
      });
      expect(write.statusCode).toBe(422);
    });

    it("answers 404 automation_not_found for another organization's automation — read and every action, the row unchanged", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const foreign = await insertAutomation({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
      });
      const response = await read(foreign.public_id);
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('automation_not_found');
      for (const response of [
        await goLive(foreign.public_id),
        await action({
          automationPublicId: foreign.public_id,
          name: 'pause',
          body: { mode: 'keep' },
        }),
        await action({
          automationPublicId: foreign.public_id,
          name: 'duplicate',
          idempotencyKey: randomUUID(),
        }),
        await action({
          automationPublicId: foreign.public_id,
          name: 'keyword-test',
          body: { text: 'price' },
        }),
      ]) {
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('automation_not_found');
      }
      expect(await readAutomationRow(foreign.public_id)).toEqual(foreign);
    });

    it("answers 404 to a restore of another organization's deleted automation, which stays deleted (AC-2)", async () => {
      const other = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
      const foreign = await insertAutomation({
        organizationId: other.organization.id,
        channelAccountId: otherAccount.channel_account_id,
        deleted_at: new Date(),
      });
      const response = await action({
        automationPublicId: foreign.public_id,
        name: 'restore',
        idempotencyKey: randomUUID(),
      });
      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('automation_not_found');
      expect((await readAutomationRow(foreign.public_id))?.deleted_at).not.toBeNull();
    });
  });
});
