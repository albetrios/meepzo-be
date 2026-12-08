import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import {
  META_ASSIGNED_ACCOUNTS_MAX_PAGES,
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { INSTAGRAM_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import { INSTAGRAM_ACCOUNT_SETUP_JOB_NAME } from '@/domains/app/sub-domains/instagram-account/queues/instagram-account-tasks.queue.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import { createTestSubscription } from '@/domains/billing/__tests__/factories/subscription.factory.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { getEnv, resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { decryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';
import { createTestPlan } from '@/tests/factories/plan.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  readInstagramAccountRows,
  readStagedAuditRows,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CHANNEL_CONNECTIONS_PATH,
  TEST_META_SYSTEM_USER_TOKEN,
  type TestAssignedAccount,
  channelAccountPickPath,
  channelConnectCallbackPath,
  channelConnectStartPath,
  channelConnectionPath,
  channelReconnectPath,
  connectInstagramAccountsThroughRoutes,
  mockMetaLogin,
  mockMetaPick,
  nextClientBusinessId,
  readChannelConnectionRows,
  readChannelConnectionTokenCiphertexts,
  readChannelConnectionTokenExpiries,
  readStateFromLoginUrl,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  readRunRow,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  readLaneRows,
  readStopRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';

let accountSequence = 0;

/** A fresh assigned Instagram account (unique per call). */
function nextAccount(): TestAssignedAccount {
  accountSequence += 1;
  const suffix = `${Date.now()}${accountSequence}`.slice(-11).padStart(11, '0');
  return { id: `17841${suffix}`, username: `shop.${suffix}` };
}

/** `data` of a JSON answer. */
function dataOf<TData = Record<string, unknown>>(response: InjectHttpResult): TData {
  return (response.json() as { data: TData }).data;
}

/** `error.reason` of an error answer. */
function reasonOf(response: InjectHttpResult): string | undefined {
  return (response.json() as { error?: { reason?: string } }).error?.reason;
}

/**
 * Routes 1–5, 40 and 42 of the channel connection (feat-instagram-dm-sending routes-final § 1,
 * ROUTE R3) over HTTP: the one-use state, the callback's refusals, one connection per business with
 * its encrypted token, the pick under the plan's limit (the organization lock), connected elsewhere
 * and not assigned, the reconnect that moves an account, the list and one read, "Disconnect
 * business", the gates (P59), team-only and idempotency. Meta is mocked with nock; the database,
 * Redis, auth, permissions and idempotency are real.
 */
describe('Channel connection routes', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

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
  });

  afterEach(async () => {
    nock.cleanAll();
    await metaGraphCircuit.reset();
  });

  /** Gives the team the Creator plan (3 accounts). */
  async function useCreatorPlan(organizationId = team.organization.id): Promise<void> {
    const plan = await createTestPlan({
      features: CREATOR_PLAN_FEATURES,
      priceMonthly: '29.00',
      priceYearly: '276.00',
    });
    await createTestSubscription({ organizationId, planId: plan.id, status: 'ACTIVE' });
  }

  /** Route 1, answering the state it minted. */
  async function start(token = team.ownerToken): Promise<string> {
    const response = await injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectStartPath(),
      token,
    });
    expect(response.statusCode, response.body).toBe(200);
    return readStateFromLoginUrl(dataOf<{ login_url: string }>(response).login_url);
  }

  /** Route 2 with a fresh key. */
  function callback({
    state,
    token = team.ownerToken,
    idempotencyKey = `channel-connect:${state}`,
  }: {
    state: string;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: channelConnectCallbackPath(),
      token,
      payload: { code: 'AQB-test-code#_', state },
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** Route 3 with a fresh key. */
  function pick({
    channelConnectionPublicId,
    providerAccountIds,
    token = team.ownerToken,
    idempotencyKey = `pick-${randomUUID()}`,
  }: {
    channelConnectionPublicId: string;
    providerAccountIds: string[];
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: channelAccountPickPath(channelConnectionPublicId),
      token,
      payload: { channel: 'instagram', provider_account_ids: providerAccountIds },
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  describe('start (route 1) and the callback (route 2)', () => {
    it('answers the Meta login address with a one-use state and its end', async () => {
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectStartPath(),
        token: team.ownerToken,
      });
      expect(response.statusCode).toBe(200);
      const data = dataOf<{ login_url: string; state_expires_at: string }>(response);
      const loginUrl = new URL(data.login_url);
      expect(loginUrl.origin + loginUrl.pathname).toBe('https://www.facebook.com/dialog/oauth');
      expect(loginUrl.searchParams.get('prompt')).toBe('login');
      expect(loginUrl.searchParams.get('response_type')).toBe('code');
      expect(loginUrl.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(new Date(data.state_expires_at).getTime()).toBeGreaterThan(Date.now());
    });

    it('refuses any provider but meta with 400 provider', async () => {
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectStartPath('tiktok'),
        token: team.ownerToken,
      });
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(response.json())).toContain('provider');
    });

    it('stores one connection with its permissions and an encrypted token, and answers the picker (AC-1.3)', async () => {
      const state = await start();
      const assigned = [nextAccount(), nextAccount()];
      const clientBusinessId = nextClientBusinessId();
      mockMetaLogin({
        clientBusinessId,
        assignedAccounts: assigned,
        grantedPermissions: [
          'instagram_basic',
          'instagram_manage_messages',
          'instagram_manage_comments',
          'ads_read',
        ],
      });
      const response = await callback({ state });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.body).not.toContain(TEST_META_SYSTEM_USER_TOKEN);
      const data = dataOf<{
        is_reconnect: boolean;
        channel_connection: { id: string; status: string; has_ads_access: boolean };
        accounts: Array<{ provider_account_id: string; state: string }>;
        plan_room: { accounts_max: number; accounts_used: number; accounts_free: number };
      }>(response);
      expect(data.is_reconnect).toBe(false);
      expect(data.channel_connection.id).toMatch(/^chc_[a-z0-9]{21}$/);
      expect(data.channel_connection.status).toBe('connected');
      expect(data.channel_connection.has_ads_access).toBe(true);
      expect(data.accounts.map((account) => account.state)).toEqual(['free', 'free']);
      expect(data.plan_room.accounts_used).toBe(0);
      const [row] = await readChannelConnectionRows(team.organization.id);
      expect(row?.client_business_id).toBe(clientBusinessId);
      const [ciphertext] = await readChannelConnectionTokenCiphertexts({
        organizationId: team.organization.id,
      });
      expect(ciphertext).not.toContain(TEST_META_SYSTEM_USER_TOKEN);
      expect(decryptFieldSecret(ciphertext as string)).toBe(TEST_META_SYSTEM_USER_TOKEN);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.channel_connection.connect',
      });
      expect(audit).toHaveLength(1);
    });

    it("stores the start's login configuration and the token's end from Meta's expires_in (P355, P356)", async () => {
      const state = await start();
      const configAtStart = getEnv().META_CONFIG_ID;
      const saved = process.env.META_CONFIG_ID;
      process.env.META_CONFIG_ID = 'config-changed-meanwhile';
      resetEnvCacheForTests();
      try {
        mockMetaLogin({
          clientBusinessId: nextClientBusinessId(),
          assignedAccounts: [nextAccount()],
          expiresInSeconds: 60 * 24 * 60 * 60,
        });
        const before = Date.now();
        const warnings = vi.spyOn(logger, 'warn');
        const response = await callback({ state });
        expect(response.statusCode, response.body).toBe(200);
        const [row] = await readChannelConnectionRows(team.organization.id);
        expect(row?.config_id).toBe(configAtStart);
        // F4 (AF-8): a dated token is flagged at connect, with the configuration and no token.
        const dated = warnings.mock.calls.filter(
          ([, message]) => message === 'app.channel_connection.token_dated',
        );
        expect(dated).toHaveLength(1);
        expect(dated[0]?.[0]).toMatchObject({
          configId: configAtStart,
          channelConnectionPublicId: row?.public_id,
        });
        expect(JSON.stringify(dated[0]?.[0])).not.toContain(TEST_META_SYSTEM_USER_TOKEN);
        warnings.mockRestore();
        const [expiresAt] = await readChannelConnectionTokenExpiries(team.organization.id);
        expect(expiresAt?.getTime()).toBeGreaterThanOrEqual(before + 60 * 24 * 60 * 60 * 1000);
        expect(expiresAt?.getTime()).toBeLessThanOrEqual(Date.now() + 60 * 24 * 60 * 60 * 1000);
      } finally {
        process.env.META_CONFIG_ID = saved;
        resetEnvCacheForTests();
      }
    });

    it("stores the token's Meta system user on connect, updates it on reconnect, and never answers it (F3, AF-6)", async () => {
      const clientBusinessId = nextClientBusinessId();
      const account = nextAccount();
      mockMetaLogin({ clientBusinessId, assignedAccounts: [account], systemUserId: '20001' });
      const first = await callback({ state: await start() });
      expect(first.statusCode, first.body).toBe(200);
      expect(first.body).not.toContain('provider_user_id');
      expect(first.body).not.toContain('20001');
      const [connected] = await readChannelConnectionRows(team.organization.id);
      expect(connected?.provider_user_id).toBe('20001');

      mockMetaLogin({ clientBusinessId, assignedAccounts: [account], systemUserId: '20002' });
      const again = await callback({ state: await start() });
      expect(again.statusCode, again.body).toBe(200);
      const rows = await readChannelConnectionRows(team.organization.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.provider_user_id).toBe('20002');

      // A reconnect whose `/me` names no system user keeps the known one (review 2).
      mockMetaLogin({ clientBusinessId, assignedAccounts: [account], systemUserId: null });
      expect((await callback({ state: await start() })).statusCode).toBe(200);
      const [kept] = await readChannelConnectionRows(team.organization.id);
      expect(kept?.provider_user_id).toBe('20002');
    });

    it('keeps no end for a token Meta names none for (a configuration whose token never ends)', async () => {
      const state = await start();
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [nextAccount()],
      });
      const warnings = vi.spyOn(logger, 'warn');
      expect((await callback({ state })).statusCode).toBe(200);
      expect(await readChannelConnectionTokenExpiries(team.organization.id)).toEqual([null]);
      // F4 (AF-8): a never-ending token is not flagged.
      expect(
        warnings.mock.calls.some(([, message]) => message === 'app.channel_connection.token_dated'),
      ).toBe(false);
      warnings.mockRestore();
    });

    it('refuses a used, foreign or unknown state with 400 channel_connect_state_invalid and saves nothing (AC-1.1)', async () => {
      const state = await start();
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [nextAccount()],
      });
      expect((await callback({ state })).statusCode).toBe(200);
      const used = await callback({ state, idempotencyKey: `again-${randomUUID()}` });
      expect(used.statusCode).toBe(400);
      expect(reasonOf(used)).toBe('channel_connect_state_invalid');

      const adminState = await start(team.adminToken);
      const foreign = await callback({ state: adminState });
      expect(foreign.statusCode).toBe(400);
      expect(reasonOf(foreign)).toBe('channel_connect_state_invalid');

      const unknown = await callback({ state: 'A'.repeat(43) });
      expect(reasonOf(unknown)).toBe('channel_connect_state_invalid');
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(1);
    });

    it('refuses a missing required permission with 422 and saves nothing (AC-1.2)', async () => {
      const state = await start();
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [nextAccount()],
        grantedPermissions: ['instagram_basic'],
      });
      const response = await callback({ state });
      expect(response.statusCode).toBe(422);
      expect(reasonOf(response)).toBe('provider_permissions_missing');
      // CN3: the answer names exactly the missing ones.
      expect((response.json() as { error: { missing_permissions: string[] } }).error).toMatchObject(
        {
          missing_permissions: ['instagram_manage_messages', 'instagram_manage_comments'],
        },
      );
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(0);
    });

    it('answers 422 provider_code_invalid when Meta refuses the code', async () => {
      const state = await start();
      mockMetaLogin({ clientBusinessId: '1', assignedAccounts: [], exchange: 'refused' });
      const response = await callback({ state });
      expect(response.statusCode).toBe(422);
      expect(reasonOf(response)).toBe('provider_code_invalid');
    });

    it('requires the idempotency key and replays the first answer (AC-1.16)', async () => {
      const state = await start();
      const missing = await callback({ state, idempotencyKey: null });
      expect(missing.statusCode).toBe(422);

      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [nextAccount()],
      });
      const first = await callback({ state });
      expect(first.statusCode).toBe(200);
      const replay = await callback({ state });
      expect(replay.statusCode).toBe(200);
      expect(dataOf(replay)).toEqual(dataOf(first));
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(1);
    });
  });

  describe('the pick (route 3)', () => {
    it('connects the picks, marks one elsewhere and one not assigned, and keeps the others (AC-1.5, AC-1.6, AC-1.7)', async () => {
      await useCreatorPlan();
      const otherTeam = await createInstagramTeam();
      const elsewhere = nextAccount();
      await connectInstagramAccountsThroughRoutes({
        app,
        token: otherTeam.ownerToken,
        accounts: [elsewhere],
      });

      const state = await start();
      const free = nextAccount();
      const gone = nextAccount();
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [free, elsewhere],
      });
      const connected = await callback({ state });
      const data = dataOf<{
        channel_connection: { id: string };
        accounts: Array<{ provider_account_id: string; state: string }>;
      }>(connected);
      expect(
        data.accounts.find((account) => account.provider_account_id === elsewhere.id)?.state,
      ).toBe('connected_elsewhere');

      mockMetaPick({ assignedAccounts: [free, elsewhere], pickedAccounts: [free] });
      const response = await pick({
        channelConnectionPublicId: data.channel_connection.id,
        providerAccountIds: [free.id, elsewhere.id, gone.id],
      });
      expect(response.statusCode, response.body).toBe(200);
      const results = dataOf<{
        results: Array<{ provider_account_id: string; result: string }>;
        plan_room: { accounts_used: number; accounts_max: number };
      }>(response);
      expect(results.results.map((item) => item.result)).toEqual([
        'connected',
        'connected_elsewhere',
        'not_assigned',
      ]);
      expect(results.plan_room).toMatchObject({ accounts_used: 1, accounts_max: 3 });
      const rows = await readInstagramAccountRows(team.organization.id);
      expect(rows.map((row) => row.instagram_user_id)).toEqual([free.id]);
      // AC-1.7 (R40): the set-up at Meta is an `instagram-account-setup` task after the commit —
      // until it runs the account stays connected and shown as not subscribed.
      expect(rows[0]?.webhook_subscribed_at).toBeNull();
      expect(rows[0]?.connection_status).toBe('connected');
      const tasksQueue = new Queue(INSTAGRAM_TASKS_QUEUE_NAME, {
        connection: getBullMQConnectionOptions(),
        prefix: getBullMQKeyPrefix(),
      });
      try {
        const jobs = await tasksQueue.getJobs(['waiting', 'delayed', 'prioritized']);
        expect(
          jobs
            .filter((job) => job.name === INSTAGRAM_ACCOUNT_SETUP_JOB_NAME)
            .map((job) => job.data.taskInput?.channelAccountPublicId),
        ).toContain(rows[0]?.public_id);
      } finally {
        await tasksQueue.close();
      }
      const settings = await operatorQuery<Array<{ id: string }>>`
        SELECT id FROM app.instagram_account_settings WHERE organization_id = ${team.organization.id}`;
      expect(settings).toHaveLength(1);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.channel_account.connect',
      });
      expect(audit).toHaveLength(1);
    });

    it('refuses picks over the plan limit with 409 plan_account_limit and saves nothing (AC-1.4)', async () => {
      const state = await start();
      const assigned = [nextAccount(), nextAccount()];
      mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: assigned });
      const connection = dataOf<{ channel_connection: { id: string } }>(await callback({ state }))
        .channel_connection.id;
      mockMetaPick({ assignedAccounts: assigned, pickedAccounts: assigned, subscription: 'none' });
      const response = await pick({
        channelConnectionPublicId: connection,
        providerAccountIds: assigned.map((account) => account.id),
      });
      expect(response.statusCode).toBe(409);
      expect(reasonOf(response)).toBe('plan_account_limit');
      // The plan refusal contract (P269): Free's one account, none connected yet.
      expect((response.json() as { error: object }).error).toMatchObject({
        limit: 1,
        used: 0,
        upgrade_required: true,
        // CN6: the same room the successful answers carry.
        plan_room: { accounts_max: 1, accounts_used: 0, accounts_free: 1 },
      });
      // change-plan-gates AP4: the entitlement module's refusal builder answers the body the pick
      // built itself before — every field, its value and its order.
      const refusal = (response.json() as { error: Record<string, unknown> }).error;
      expect(refusal).toEqual({
        type: 'request_error',
        code: 'conflict',
        reason: 'plan_account_limit',
        detail:
          'Your plan has no room for these accounts. Pick fewer accounts or upgrade your plan.',
        limit: 1,
        used: 0,
        upgrade_required: true,
        plan_room: { accounts_max: 1, accounts_used: 0, accounts_free: 1 },
        documentation_url: expect.stringMatching(/\/errors\/conflict$/),
      });
      expect(Object.keys(refusal)).toEqual([
        'type',
        'code',
        'reason',
        'detail',
        'limit',
        'used',
        'upgrade_required',
        'plan_room',
        'documentation_url',
      ]);
      expect(await readInstagramAccountRows(team.organization.id)).toHaveLength(0);
    });

    it('lets only one of two racing picks pass the limit (the organization lock, AC-1.4)', async () => {
      const state = await start();
      const first = nextAccount();
      const second = nextAccount();
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [first, second],
      });
      const connection = dataOf<{ channel_connection: { id: string } }>(await callback({ state }))
        .channel_connection.id;
      nock.cleanAll();
      // Both picks read the same assigned list and one profile each.
      mockMetaPick({
        assignedAccounts: [first, second],
        pickedAccounts: [first],
        subscription: 'none',
      });
      mockMetaPick({
        assignedAccounts: [first, second],
        pickedAccounts: [second],
        subscription: 'none',
      });
      nock(/graph\.facebook\.com/)
        .persist()
        .post(/subscribed_apps/)
        .query(true)
        .reply(200, { success: true });
      const answers = await Promise.all([
        pick({ channelConnectionPublicId: connection, providerAccountIds: [first.id] }),
        pick({ channelConnectionPublicId: connection, providerAccountIds: [second.id] }),
      ]);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
      const live = (await readInstagramAccountRows(team.organization.id)).filter(
        (row) => row.connection_status !== 'revoked',
      );
      expect(live).toHaveLength(1);
    });

    it('lets only one of two organizations picking the same account at the same moment connect it: the other 409 instagram_account_connected_elsewhere (MC7)', async () => {
      const otherTeam = await createInstagramTeam();
      const shared = nextAccount();
      const connectionOf = async (token: string) => {
        const state = await start(token);
        mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: [shared] });
        const response = await callback({ state, token });
        expect(response.statusCode, response.body).toBe(200);
        return dataOf<{ channel_connection: { id: string } }>(response).channel_connection.id;
      };
      const ours = await connectionOf(team.ownerToken);
      const theirs = await connectionOf(otherTeam.ownerToken);
      nock.cleanAll();
      // Both picks read "not live elsewhere" before either commits: each profile read is held.
      for (let index = 0; index < 2; index += 1) {
        mockMetaPick({
          assignedAccounts: [shared],
          pickedAccounts: [shared],
          subscription: 'none',
          profileDelayMilliseconds: 500,
        });
      }
      nock(/graph\.facebook\.com/)
        .persist()
        .post(/subscribed_apps/)
        .query(true)
        .reply(200, { success: true });
      const answers = await Promise.all([
        pick({ channelConnectionPublicId: ours, providerAccountIds: [shared.id] }),
        pick({
          channelConnectionPublicId: theirs,
          providerAccountIds: [shared.id],
          token: otherTeam.ownerToken,
        }),
      ]);
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
      const won = answers.find((answer) => answer.statusCode === 200)!;
      const lost = answers.find((answer) => answer.statusCode === 409)!;
      expect(
        dataOf<{ results: Array<{ result: string }> }>(won).results.map((item) => item.result),
      ).toEqual(['connected']);
      expect(reasonOf(lost)).toBe('instagram_account_connected_elsewhere');
      const live = [
        ...(await readInstagramAccountRows(team.organization.id)),
        ...(await readInstagramAccountRows(otherTeam.organization.id)),
      ].filter((row) => row.connection_status !== 'revoked');
      expect(live.map((row) => row.instagram_user_id)).toEqual([shared.id]);
    });

    it('answers already_connected for an account already here, and requires the key (AC-1.16)', async () => {
      const account = nextAccount();
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
      });
      const missing = await pick({
        channelConnectionPublicId,
        providerAccountIds: [account.id],
        idempotencyKey: null,
      });
      expect(missing.statusCode).toBe(422);
      mockMetaPick({
        assignedAccounts: [account],
        pickedAccounts: [account],
        subscription: 'none',
      });
      const again = await pick({ channelConnectionPublicId, providerAccountIds: [account.id] });
      expect(again.statusCode).toBe(200);
      expect(dataOf<{ results: Array<{ result: string }> }>(again).results[0]?.result).toBe(
        'already_connected',
      );
    });

    it('refuses a malformed body and an unknown connection', async () => {
      const malformed = await injectAuthenticated(app, {
        method: 'POST',
        url: channelAccountPickPath('chc_000000000000000000000'),
        token: team.ownerToken,
        payload: { channel: 'instagram', provider_account_ids: ['1', '1'] },
        headers: { 'x-idempotency-key': `pick-${randomUUID()}` },
      });
      expect(malformed.statusCode).toBe(400);
      const unknown = await pick({
        channelConnectionPublicId: 'chc_000000000000000000000',
        providerAccountIds: ['1'],
      });
      expect(unknown.statusCode).toBe(404);
      expect(reasonOf(unknown)).toBe('channel_connection_not_found');
    });
  });

  describe('every connect outcome (feat-meta-connect-flow R3)', () => {
    /** Route 2 with Meta's cancel instead of a code. */
    function cancel(state: string): Promise<InjectHttpResult> {
      return injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectCallbackPath(),
        token: team.ownerToken,
        payload: { state, error: 'access_denied', error_reason: 'user_denied' },
        headers: { 'x-idempotency-key': `channel-connect:${state}` },
      });
    }

    /** Route 151. */
    function sharedAssets(channelConnectionPublicId: string, token = team.ownerToken) {
      return injectAuthenticated(app, {
        method: 'GET',
        url: `${channelConnectionPath(channelConnectionPublicId)}/shared-assets`,
        token,
      });
    }

    /** Meta's assigned list for route 151 (one page). */
    function mockAssignedList(accounts: readonly { id: string; username: string }[]) {
      return nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/me/assigned_instagram_accounts`)
        .query(true)
        .reply(200, { data: accounts });
    }

    it("answers Meta's cancel with outcome cancelled, spends the state and saves nothing (CN1, AC-1.1)", async () => {
      const state = await start();
      const response = await cancel(state);
      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf<{ outcome: string }>(response)).toEqual({ outcome: 'cancelled' });
      expect((response.json() as { meta: { error_reason: string } }).meta.error_reason).toBe(
        'user_denied',
      );
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(0);
      mockMetaLogin({
        clientBusinessId: nextClientBusinessId(),
        assignedAccounts: [nextAccount()],
      });
      const reused = await callback({ state, idempotencyKey: `again-${randomUUID()}` });
      expect(reasonOf(reused)).toBe('channel_connect_state_invalid');
      nock.cleanAll();
    });

    it('replays a repeated cancel under its key, and refuses a cancel without a key (CN1, idempotency)', async () => {
      const state = await start();
      const first = await cancel(state);
      const again = await cancel(state);
      expect(again.statusCode, again.body).toBe(200);
      expect(dataOf<{ outcome: string }>(again)).toEqual({ outcome: 'cancelled' });
      expect(again.headers['x-idempotency-replay']).toBeDefined();
      expect(dataOf(again)).toEqual(dataOf(first));

      const otherState = await start();
      const keyless = await injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectCallbackPath(),
        token: team.ownerToken,
        payload: { state: otherState, error: 'access_denied' },
      });
      expect(keyless.statusCode).toBe(422);
    });

    it('refuses a body with both a code and a cancel (CN1)', async () => {
      const state = await start();
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectCallbackPath(),
        token: team.ownerToken,
        payload: { state, code: 'AQB', error: 'access_denied' },
        headers: { 'x-idempotency-key': `channel-connect:${state}` },
      });
      expect(response.statusCode).toBe(400);
    });

    it('names the outcome of a first connect and of a reconnect (CN2, AC-1.2)', async () => {
      const clientBusinessId = nextClientBusinessId();
      const account = nextAccount();
      mockMetaLogin({ clientBusinessId, assignedAccounts: [account] });
      const first = await callback({ state: await start() });
      expect(dataOf<{ outcome: string }>(first).outcome).toBe('connected');
      mockMetaLogin({ clientBusinessId, assignedAccounts: [account] });
      const again = await callback({ state: await start() });
      expect(dataOf<{ outcome: string }>(again).outcome).toBe('reconnected');
    });

    it('refuses a first connect that shares no Instagram account and saves nothing (CN4, AC-1.5)', async () => {
      mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: [] });
      const response = await callback({ state: await start() });
      expect(response.statusCode).toBe(422);
      expect(reasonOf(response)).toBe('provider_no_accounts_shared');
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(0);
    });

    it('keeps a reconnect that shares none: token stored, its accounts marked not shared (CN4, CN5, AC-1.5)', async () => {
      const account = nextAccount();
      const { clientBusinessId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
      });
      mockMetaLogin({ clientBusinessId, assignedAccounts: [] });
      const response = await callback({ state: await start() });
      expect(response.statusCode, response.body).toBe(200);
      const data = dataOf<{ outcome: string; marked_not_shared_account_ids: string[] }>(response);
      expect(data.outcome).toBe('no_accounts_shared');
      expect(data.marked_not_shared_account_ids).toHaveLength(1);
      const [row] = await readInstagramAccountRows(team.organization.id);
      expect(row?.connection_status).toBe('error');
      expect(
        await readChannelConnectionTokenCiphertexts({ organizationId: team.organization.id }),
      ).toHaveLength(1);
    });

    it('keeps the unpicked clock on a login that shares nothing again (C-D21)', async () => {
      const clientBusinessId = nextClientBusinessId();
      mockMetaLogin({ clientBusinessId, assignedAccounts: [nextAccount()] });
      const first = await callback({ state: await start() });
      expect(first.statusCode, first.body).toBe(200);
      await operatorQuery`
        UPDATE app.channel_connections SET connected_at = now() - interval '8 days'
        WHERE organization_id = ${team.organization.id}`;
      mockMetaLogin({ clientBusinessId, assignedAccounts: [] });

      const again = await callback({ state: await start() });

      expect(dataOf<{ outcome: string }>(again).outcome).toBe('no_accounts_shared');
      const [row] = await readChannelConnectionRows(team.organization.id);
      expect(row?.connected_at.getTime()).toBeLessThan(Date.now() - 7 * 24 * 3_600_000);
    });

    it('marks only the accounts a complete list no longer shares (CN5, AC-1.6)', async () => {
      await useCreatorPlan();
      const [kept, dropped] = [nextAccount(), nextAccount()];
      const { clientBusinessId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [kept, dropped],
      });
      mockMetaLogin({ clientBusinessId, assignedAccounts: [kept] });
      const response = await callback({ state: await start() });
      expect(response.statusCode, response.body).toBe(200);
      expect(
        dataOf<{ marked_not_shared_account_ids: string[] }>(response).marked_not_shared_account_ids,
      ).toHaveLength(1);
      const rows = await readInstagramAccountRows(team.organization.id);
      expect(rows.find((row) => row.instagram_user_id === kept.id)?.connection_status).toBe(
        'connected',
      );
      expect(rows.find((row) => row.instagram_user_id === dropped.id)?.connection_status).toBe(
        'error',
      );
    });

    it('lists what the login shares now with each pick state, re-read from Meta (CN7, AC-2.1)', async () => {
      await useCreatorPlan();
      const [here, gone] = [nextAccount(), nextAccount()];
      const fresh = nextAccount();
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [here, gone],
      });
      mockAssignedList([here, fresh]);
      const response = await sharedAssets(channelConnectionPublicId, team.viewerToken);
      expect(response.statusCode, response.body).toBe(200);
      const assets =
        dataOf<Array<{ provider_account_id: string; state: string; channel: string }>>(response);
      const stateOf = (id: string) =>
        assets.find((asset) => asset.provider_account_id === id)?.state;
      expect(stateOf(here.id)).toBe('connected_here');
      expect(stateOf(fresh.id)).toBe('free');
      expect(stateOf(gone.id)).toBe('not_shared_any_more');
      expect(assets.every((asset) => asset.channel === 'instagram')).toBe(true);
      const meta = (response.json() as { meta: { is_complete: boolean; plan_room: object } }).meta;
      expect(meta).toMatchObject({
        is_complete: true,
        plan_room: { accounts_max: 3, accounts_used: 2, accounts_free: 1 },
      });
    });

    it('never names an account not shared any more from a list the page cap cut (CN7, P353)', async () => {
      await useCreatorPlan();
      const [here, maybeLater] = [nextAccount(), nextAccount()];
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [here, maybeLater],
      });
      const nextPage = { next: 'https://graph.facebook.com/next', cursors: { after: 'cursor' } };
      const scope = nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/me/assigned_instagram_accounts`)
        .query(true)
        .reply(200, { data: [here], paging: nextPage })
        .get(`/${META_GRAPH_VERSION}/me/assigned_instagram_accounts`)
        .query(true)
        .times(META_ASSIGNED_ACCOUNTS_MAX_PAGES - 1)
        .reply(200, { data: [], paging: nextPage });

      const response = await sharedAssets(channelConnectionPublicId);

      expect(response.statusCode, response.body).toBe(200);
      expect(scope.isDone()).toBe(true);
      const assets = dataOf<Array<{ provider_account_id: string; state: string }>>(response);
      expect(assets.map((asset) => asset.state)).toEqual(['connected_here']);
      expect((response.json() as { meta: { is_complete: boolean } }).meta.is_complete).toBe(false);
    });

    it('breaks the connection when Meta refuses its token on the shared-assets read (CN7, AC-2.2)', async () => {
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [nextAccount()],
      });
      nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/me/assigned_instagram_accounts`)
        .query(true)
        .reply(400, {
          error: { message: 'Error validating access token', type: 'OAuthException', code: 190 },
        });
      const response = await sharedAssets(channelConnectionPublicId);
      expect(response.statusCode).toBe(409);
      expect(reasonOf(response)).toBe('channel_connection_not_connected');
      const [connection] = await readChannelConnectionRows(team.organization.id);
      expect(connection?.status).toBe('error');
      const again = await sharedAssets(channelConnectionPublicId);
      expect(reasonOf(again)).toBe('channel_connection_not_connected');
    });

    it('refuses a pick whose connection the unpicked clean-up revoked while it read Meta (CN9 race)', async () => {
      const account = nextAccount();
      const state = await start();
      mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: [account] });
      const connected = await callback({ state });
      expect(connected.statusCode, connected.body).toBe(200);
      const channelConnectionPublicId = dataOf<{ channel_connection: { id: string } }>(connected)
        .channel_connection.id;
      // The pick's Meta re-read: meanwhile the token check revokes the unpicked connection.
      nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/me/assigned_instagram_accounts`)
        .query(true)
        .reply(async () => {
          await operatorQuery`
            UPDATE app.channel_connections
            SET status = 'revoked', status_changed_at = now(), disconnected_at = now()
            WHERE public_id = ${channelConnectionPublicId}`;
          return [200, { data: [account] }];
        });
      nock(META_GRAPH_BASE_URL)
        .get(`/${META_GRAPH_VERSION}/${account.id}`)
        .query(true)
        .reply(200, { id: account.id, username: account.username });

      const refused = await pick({ channelConnectionPublicId, providerAccountIds: [account.id] });

      expect(refused.statusCode, refused.body).toBe(409);
      expect(reasonOf(refused)).toBe('channel_connection_not_connected');
      const accounts = await operatorQuery<Array<{ id: string }>>`
        SELECT id::text FROM app.channel_accounts WHERE organization_id = ${team.organization.id}`;
      expect(accounts).toHaveLength(0);
    });

    it('answers the connect options for an owner, a viewer and an unconfigured Meta (CN8, AC-1.8)', async () => {
      const read = (token: string) =>
        injectAuthenticated(app, {
          method: 'GET',
          url: `${CHANNEL_CONNECTIONS_PATH}/meta/connect-options`,
          token,
        });
      const owner = await read(team.ownerToken);
      expect(owner.statusCode, owner.body).toBe(200);
      expect(dataOf<object>(owner)).toMatchObject({
        provider: 'meta',
        is_configured: true,
        can_manage: true,
        plan_room: { accounts_max: 1, accounts_used: 0, accounts_free: 1 },
      });
      expect(dataOf<{ can_manage: boolean }>(await read(team.viewerToken)).can_manage).toBe(false);
      const savedPageConfig = process.env.META_PAGE_CONFIG_ID;
      try {
        process.env.META_PAGE_CONFIG_ID = '1234567890123';
        resetEnvCacheForTests();
        const withPage = dataOf<{ is_page_login_offered: boolean }>(await read(team.ownerToken));
        expect(withPage.is_page_login_offered).toBe(true);
        delete process.env.META_PAGE_CONFIG_ID;
        resetEnvCacheForTests();
        const withoutPage = dataOf<{ is_page_login_offered: boolean }>(await read(team.ownerToken));
        expect(withoutPage.is_page_login_offered).toBe(false);
      } finally {
        if (savedPageConfig === undefined) delete process.env.META_PAGE_CONFIG_ID;
        else process.env.META_PAGE_CONFIG_ID = savedPageConfig;
        resetEnvCacheForTests();
      }
      const saved = process.env.META_REDIRECT_URI;
      delete process.env.META_REDIRECT_URI;
      resetEnvCacheForTests();
      try {
        const unconfigured = await read(team.ownerToken);
        expect(unconfigured.statusCode).toBe(200);
        expect(dataOf<{ is_configured: boolean }>(unconfigured).is_configured).toBe(false);
      } finally {
        process.env.META_REDIRECT_URI = saved;
        resetEnvCacheForTests();
      }
    });
  });

  describe('reconnect (routes 40 and 2)', () => {
    it('puts an error connection back, reconnects its account, and refuses another business (AC-1.8)', async () => {
      const account = nextAccount();
      const { channelConnectionPublicId, clientBusinessId } =
        await connectInstagramAccountsThroughRoutes({
          app,
          token: team.ownerToken,
          accounts: [account],
        });
      await operatorQuery`
        UPDATE app.channel_connections SET status = 'error' WHERE public_id = ${channelConnectionPublicId}`;
      await operatorQuery`
        UPDATE app.channel_accounts SET connection_status = 'error'
        WHERE organization_id = ${team.organization.id}`;

      const mismatchStart = await injectAuthenticated(app, {
        method: 'POST',
        url: channelReconnectPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      expect(mismatchStart.statusCode).toBe(200);
      const mismatchState = readStateFromLoginUrl(
        dataOf<{ login_url: string }>(mismatchStart).login_url,
      );
      mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: [account] });
      const mismatch = await callback({ state: mismatchState });
      expect(mismatch.statusCode).toBe(409);
      expect(reasonOf(mismatch)).toBe('channel_connection_business_mismatch');
      // CN3: the business the reconnect expected is named.
      expect((mismatch.json() as { error: object }).error).toMatchObject({
        expected_client_business_id: clientBusinessId,
      });

      const reconnectStart = await injectAuthenticated(app, {
        method: 'POST',
        url: channelReconnectPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      const state = readStateFromLoginUrl(dataOf<{ login_url: string }>(reconnectStart).login_url);
      mockMetaLogin({ clientBusinessId, assignedAccounts: [account] });
      const response = await callback({ state });
      expect(response.statusCode, response.body).toBe(200);
      const data = dataOf<{
        is_reconnect: boolean;
        channel_connection: { status: string };
        reconnected_account_ids: string[];
      }>(response);
      expect(data.is_reconnect).toBe(true);
      expect(data.channel_connection.status).toBe('connected');
      expect(data.reconnected_account_ids).toHaveLength(1);
      const [row] = await readInstagramAccountRows(team.organization.id);
      expect(row?.connection_status).toBe('connected');
    });

    it('moves an account that moved to another portfolio, and revokes the emptied connection (AC-1.9)', async () => {
      const account = nextAccount();
      const { channelConnectionPublicId: oldConnection } =
        await connectInstagramAccountsThroughRoutes({
          app,
          token: team.ownerToken,
          accounts: [account],
        });
      const state = await start();
      mockMetaLogin({ clientBusinessId: nextClientBusinessId(), assignedAccounts: [account] });
      const response = await callback({ state });
      expect(response.statusCode, response.body).toBe(200);
      const newConnection = dataOf<{
        channel_connection: { id: string; channel_accounts: Array<{ id: string }> };
        reconnected_account_ids: string[];
      }>(response);
      expect(newConnection.reconnected_account_ids).toHaveLength(1);
      expect(newConnection.channel_connection.channel_accounts).toHaveLength(1);
      const rows = await readChannelConnectionRows(team.organization.id);
      expect(rows.find((row) => row.public_id === oldConnection)?.status).toBe('revoked');
      const ciphertexts = await readChannelConnectionTokenCiphertexts({
        organizationId: team.organization.id,
      });
      expect(ciphertexts).toHaveLength(1);
    });

    it('answers 404 for a revoked connection', async () => {
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [nextAccount()],
      });
      await operatorQuery`
        UPDATE app.channel_connections SET status = 'revoked', disconnected_at = now()
        WHERE public_id = ${channelConnectionPublicId}`;
      const response = await injectAuthenticated(app, {
        method: 'POST',
        url: channelReconnectPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      expect(response.statusCode).toBe(404);
      expect(reasonOf(response)).toBe('channel_connection_not_found');
    });
  });

  describe('list, read and disconnect (routes 4, 42, 5)', () => {
    it('lists the connections with their accounts, never a token; reads one; another organization reads 404', async () => {
      const account = nextAccount();
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
      });
      const list = await injectAuthenticated(app, {
        method: 'GET',
        url: CHANNEL_CONNECTIONS_PATH,
        token: team.viewerToken,
      });
      expect(list.statusCode).toBe(200);
      expect(list.body).not.toContain('encrypted_access_token');
      const connections =
        dataOf<
          Array<{ id: string; channel_accounts: Array<{ channel: string; display_name: string }> }>
        >(list);
      expect(connections).toHaveLength(1);
      expect(connections[0]?.channel_accounts[0]).toMatchObject({
        channel: 'instagram',
        display_name: `@${account.username}`,
      });

      const one = await injectAuthenticated(app, {
        method: 'GET',
        url: channelConnectionPath(channelConnectionPublicId),
        token: team.editorToken,
      });
      expect(one.statusCode).toBe(200);

      const otherTeam = await createInstagramTeam();
      const foreign = await injectAuthenticated(app, {
        method: 'GET',
        url: channelConnectionPath(channelConnectionPublicId),
        token: otherTeam.ownerToken,
      });
      expect(foreign.statusCode).toBe(404);
      expect(reasonOf(foreign)).toBe('channel_connection_not_found');
    });

    it('disconnects the business: accounts revoked, token erased, the list hides it; a repeat is 404 (AC-1.10)', async () => {
      const accounts = [nextAccount()];
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts,
      });
      nock('https://graph.facebook.com')
        .delete(/subscribed_apps/)
        .query(true)
        .reply(200, { success: true });
      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelConnectionPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      expect(response.statusCode).toBe(204);
      const rows = await readInstagramAccountRows(team.organization.id);
      expect(rows.every((row) => row.connection_status === 'revoked')).toBe(true);
      expect(
        await readChannelConnectionTokenCiphertexts({ organizationId: team.organization.id }),
      ).toHaveLength(0);
      const list = await injectAuthenticated(app, {
        method: 'GET',
        url: CHANNEL_CONNECTIONS_PATH,
        token: team.ownerToken,
      });
      expect(dataOf<unknown[]>(list)).toHaveLength(0);
      const withRevoked = await injectAuthenticated(app, {
        method: 'GET',
        url: `${CHANNEL_CONNECTIONS_PATH}?include_revoked=true`,
        token: team.ownerToken,
      });
      expect(dataOf<Array<{ status: string }>>(withRevoked)[0]?.status).toBe('revoked');
      const repeat = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelConnectionPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      expect(repeat.statusCode).toBe(404);
      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.channel_connection.disconnect',
      });
      expect(audit).toHaveLength(1);
    });

    it("stops every account's sending lanes and keeps their automations, contacts and history (AC-1.10, MC8)", async () => {
      await useCreatorPlan();
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [nextAccount(), nextAccount()],
      });
      const organizationId = team.organization.id;
      const accounts = await readInstagramAccountRows(organizationId);
      expect(accounts).toHaveLength(2);
      const kept = [];
      for (const account of accounts) {
        const channelAccountId = Number(account.channel_account_id);
        // The pick left four ready lanes (SN12).
        expect((await readLaneRows(channelAccountId)).map((lane) => lane.state)).toEqual([
          'ready',
          'ready',
          'ready',
          'ready',
        ]);
        const automation = await insertAutomation({
          organizationId,
          instagramAccountId: Number(account.id),
          status: 'live',
        });
        const contact = await insertContact({
          organizationId,
          instagramAccountId: Number(account.id),
          tags: ['vip'],
          note: 'Asked about the spring sale',
        });
        const run = await insertAutomationRun({
          organizationId,
          automationId: automation.id,
          contactId: contact.id,
        });
        // An ended stop of the account's sending history (SN13).
        await operatorQuery`
          INSERT INTO app.instagram_send_stops
            (organization_id, channel_account_id, lane, reason, started_at, ended_at, ended_by)
          VALUES (${organizationId}, ${channelAccountId}, 'fast', 'too_fast',
                  now() - interval '2 hours', now() - interval '1 hour', 'time')`;
        kept.push({
          channelAccountId,
          automation: await readAutomationRow(automation.public_id),
          contact: await readContactRow(contact.id),
          run: await readRunRow(run.id),
          stops: await readStopRows(channelAccountId),
        });
      }
      nock('https://graph.facebook.com')
        .delete(/subscribed_apps/)
        .query(true)
        .times(2)
        .reply(200, { success: true });

      const response = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelConnectionPath(channelConnectionPublicId),
        token: team.ownerToken,
      });

      expect(response.statusCode, response.body).toBe(204);
      expect(
        (await readInstagramAccountRows(organizationId)).map((row) => row.connection_status),
      ).toEqual(['revoked', 'revoked']);
      expect(await readChannelConnectionTokenCiphertexts({ organizationId })).toHaveLength(0);
      for (const account of kept) {
        const lanes = await readLaneRows(account.channelAccountId);
        expect(lanes).toHaveLength(4);
        for (const lane of lanes) {
          expect(lane).toMatchObject({ state: 'stopped', working_turn: null, next_run_at: null });
        }
        expect(await readAutomationRow(account.automation?.public_id ?? '')).toEqual(
          account.automation,
        );
        expect(await readContactRow(account.contact?.id ?? 0)).toEqual(account.contact);
        expect(await readRunRow(account.run?.id ?? 0)).toEqual(account.run);
        expect(await readStopRows(account.channelAccountId)).toEqual(account.stops);
      }
    });

    /** The account's lanes with their wait reason, slow first. */
    function readLaneWaits(channelAccountId: number) {
      return operatorQuery<
        Array<{
          lane: string;
          state: string;
          wait_reason: string | null;
          stop_reason: string | null;
        }>
      >`
        SELECT lane, state, wait_reason, stop_reason FROM app.instagram_send_lanes
        WHERE channel_account_id = ${channelAccountId}
        ORDER BY array_position(ARRAY['slow', 'reply', 'fast', 'broadcast']::varchar[], lane)`;
    }

    /** Connects one account, then "Disconnect business"; answers the account's channel account id. */
    async function connectThenDisconnect({
      account,
      clientBusinessId,
      beforeDisconnect,
    }: {
      account: TestAssignedAccount;
      clientBusinessId: string;
      beforeDisconnect?: (channelAccountId: number) => Promise<void>;
    }): Promise<number> {
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
        clientBusinessId,
      });
      const [row] = await readInstagramAccountRows(team.organization.id);
      const channelAccountId = Number(row?.channel_account_id);
      await beforeDisconnect?.(channelAccountId);
      nock('https://graph.facebook.com')
        .delete(/subscribed_apps/)
        .query(true)
        .reply(200, { success: true });
      const disconnect = await injectAuthenticated(app, {
        method: 'DELETE',
        url: channelConnectionPath(channelConnectionPublicId),
        token: team.ownerToken,
      });
      expect(disconnect.statusCode, disconnect.body).toBe(204);
      expect((await readLaneRows(channelAccountId)).map((lane) => lane.state)).toEqual([
        'stopped',
        'stopped',
        'stopped',
        'stopped',
      ]);
      return channelAccountId;
    }

    it('wakes the lanes of a disconnected account picked again through the login and the picker (fix-reconnect-lane-wake AC-1)', async () => {
      const account = nextAccount();
      const clientBusinessId = nextClientBusinessId();
      const channelAccountId = await connectThenDisconnect({ account, clientBusinessId });
      const turnsBefore = (await readLaneRows(channelAccountId)).map((lane) =>
        Number(lane.turn_number),
      );

      // The owner connects the same account again: the login, then the picker.
      await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
        clientBusinessId,
      });

      // The pick brought the same channel account back (the organization's own revoked row).
      const rows = await readInstagramAccountRows(team.organization.id);
      expect(rows.map((row) => [Number(row.channel_account_id), row.connection_status])).toEqual([
        [channelAccountId, 'connected'],
      ]);
      expect(await readLaneWaits(channelAccountId)).toEqual([
        { lane: 'slow', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'reply', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'fast', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'broadcast', state: 'ready', wait_reason: null, stop_reason: null },
      ]);
      const lanes = await readLaneRows(channelAccountId);
      for (const [index, lane] of lanes.entries()) {
        // A new turn: the disconnect's stopped turn is never claimed again.
        expect(Number(lane.turn_number)).toBe((turnsBefore[index] ?? 0) + 1);
        if (lane.lane === 'fast') expect(lane.next_run_at).toBeNull();
        else expect(lane.next_run_at?.getTime()).toBeLessThanOrEqual(Date.now());
      }
      expect(
        (await readStopRows(channelAccountId)).filter((stop) => stop.ended_at === null),
      ).toEqual([]);
    });

    it('ends a login stop the account held when it was disconnected, then wakes its lanes on the pick (fix-reconnect-lane-wake AC-2)', async () => {
      const account = nextAccount();
      const clientBusinessId = nextClientBusinessId();
      const channelAccountId = await connectThenDisconnect({
        account,
        clientBusinessId,
        // The login broke before the owner disconnected: every lane holds `login_expired` (CA4).
        beforeDisconnect: async (heldId) => {
          await operatorQuery`
            UPDATE app.instagram_send_lanes
            SET state = 'stopped', wait_reason = 'stop', next_run_at = NULL,
                stop_reason = 'login_expired', stop_count = 1
            WHERE channel_account_id = ${heldId}`;
          await operatorQuery`
            INSERT INTO app.instagram_send_stops
              (organization_id, channel_account_id, lane, reason, started_at)
            VALUES (${team.organization.id}, ${heldId}, 'all', 'login_expired', now())`;
        },
      });
      expect((await readLaneRows(channelAccountId)).map((lane) => lane.stop_reason)).toEqual([
        'login_expired',
        'login_expired',
        'login_expired',
        'login_expired',
      ]);

      await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [account],
        clientBusinessId,
      });

      expect(await readLaneWaits(channelAccountId)).toEqual([
        { lane: 'slow', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'reply', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'fast', state: 'ready', wait_reason: null, stop_reason: null },
        { lane: 'broadcast', state: 'ready', wait_reason: null, stop_reason: null },
      ]);
      expect(await readStopRows(channelAccountId)).toEqual([
        expect.objectContaining({
          lane: 'all',
          reason: 'login_expired',
          ended_at: expect.any(Date),
          ended_by: 'owner',
        }),
      ]);
    });
  });

  describe("another organization's connection (BOLA)", () => {
    it('reads, lists shared assets, reconnects, picks and disconnects nothing of another organization: 404, the row unchanged', async () => {
      const { channelConnectionPublicId } = await connectInstagramAccountsThroughRoutes({
        app,
        token: team.ownerToken,
        accounts: [nextAccount()],
      });
      const otherTeam = await createInstagramTeam();
      const attempts = await Promise.all([
        injectAuthenticated(app, {
          method: 'GET',
          url: channelConnectionPath(channelConnectionPublicId),
          token: otherTeam.ownerToken,
        }),
        injectAuthenticated(app, {
          method: 'GET',
          url: `${channelConnectionPath(channelConnectionPublicId)}/shared-assets`,
          token: otherTeam.ownerToken,
        }),
        injectAuthenticated(app, {
          method: 'POST',
          url: channelReconnectPath(channelConnectionPublicId),
          token: otherTeam.ownerToken,
        }),
        pick({
          channelConnectionPublicId,
          providerAccountIds: ['17841400000000001'],
          token: otherTeam.ownerToken,
        }),
        injectAuthenticated(app, {
          method: 'DELETE',
          url: channelConnectionPath(channelConnectionPublicId),
          token: otherTeam.ownerToken,
        }),
      ]);
      for (const attempt of attempts) {
        expect(attempt.statusCode).toBe(404);
        expect(reasonOf(attempt)).toBe('channel_connection_not_found');
      }
      const [row] = await readChannelConnectionRows(team.organization.id);
      expect(row?.status).toBe('connected');
      expect(
        await readChannelConnectionTokenCiphertexts({ organizationId: team.organization.id }),
      ).toHaveLength(1);
    });

    it("refuses a state another organization's Owner started, and saves nothing", async () => {
      const otherTeam = await createInstagramTeam();
      const foreignState = await start(otherTeam.ownerToken);
      const response = await callback({ state: foreignState });
      expect(response.statusCode).toBe(400);
      expect(reasonOf(response)).toBe('channel_connect_state_invalid');
      expect(await readChannelConnectionRows(team.organization.id)).toHaveLength(0);
      expect(await readChannelConnectionRows(otherTeam.organization.id)).toHaveLength(0);
    });
  });

  describe('gates and team-only (P59, K1)', () => {
    it('lets an Editor and a Viewer read and refuses them every write with missing_permission (AC-1.15)', async () => {
      for (const token of [team.editorToken, team.viewerToken]) {
        const list = await injectAuthenticated(app, {
          method: 'GET',
          url: CHANNEL_CONNECTIONS_PATH,
          token,
        });
        expect(list.statusCode).toBe(200);
        const writes = await Promise.all([
          injectAuthenticated(app, { method: 'POST', url: channelConnectStartPath(), token }),
          injectAuthenticated(app, {
            method: 'POST',
            url: channelConnectCallbackPath(),
            token,
            payload: { code: 'x', state: 'A'.repeat(43) },
            headers: { 'x-idempotency-key': `k-${randomUUID()}` },
          }),
          injectAuthenticated(app, {
            method: 'POST',
            url: channelReconnectPath('chc_000000000000000000000'),
            token,
          }),
          injectAuthenticated(app, {
            method: 'POST',
            url: channelAccountPickPath('chc_000000000000000000000'),
            token,
            payload: { channel: 'instagram', provider_account_ids: ['1'] },
            headers: { 'x-idempotency-key': `k-${randomUUID()}` },
          }),
          injectAuthenticated(app, {
            method: 'DELETE',
            url: channelConnectionPath('chc_000000000000000000000'),
            token,
          }),
        ]);
        for (const write of writes) {
          expect(write.statusCode).toBe(403);
          expect(reasonOf(write)).toBe('missing_permission');
        }
      }
    });

    it('refuses a personal organization: 422 on a write, 404 team_organization_required on a read', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [
          APP_PERMISSIONS.CHANNEL_ACCOUNT_READ,
          APP_PERMISSIONS.CHANNEL_ACCOUNT_MANAGE,
        ],
      });
      const write = await injectAuthenticated(app, {
        method: 'POST',
        url: channelConnectStartPath(),
        token: personal.token,
      });
      expect(write.statusCode).toBe(422);
      const read = await injectAuthenticated(app, {
        method: 'GET',
        url: CHANNEL_CONNECTIONS_PATH,
        token: personal.token,
      });
      expect(read.statusCode).toBe(404);
      expect(reasonOf(read)).toBe('team_organization_required');
    });
  });
});
