import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';

/** The diagnostics object, as far as the suite reads it (routes-final § 4.6). */
interface DiagnosticsAnswer {
  generated_at: string;
  channel_account_id: string;
  account_health: { channel_account_id: string };
  open_problems: Array<{ kind: string }>;
  funnel: {
    today: { triggered: number };
    last_7_days: { triggered: number; skipped: { total: number; by_reason: unknown[] } };
  };
  comment_trace: { comment: Record<string, unknown>; steps: unknown[] } | null;
}

const COMMENT_TEXT = 'my secret phone is 555-0100';
const COMMENTER = 'pune.bakes.private';

let sequence = 0;

/** A fresh Meta id of 17 digits. */
function metaId(prefix: string): string {
  sequence += 1;
  return `${prefix}${`${Date.now()}${sequence}`.slice(-12).padStart(12, '0')}`;
}

/**
 * Route 4 — the support diagnostics (feat-never-silent routes-final § 4, SD1–SD4) over HTTP: one read
 * bundles the account health, its open problems, the account's funnel and an optional comment trace;
 * nothing personal anywhere in the JSON (no comment text, commenter or account username); a comment
 * that is not the account's is 404; another organization's account is 404 (BOLA); a malformed id 400.
 */
describe('Instagram account diagnostics route', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let accountPublicId: string;
  let accountUsername: string;
  let channelAccountId: number;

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
    const instagramUserId = metaId('17845');
    accountUsername = `shop.${instagramUserId.slice(-6)}`;
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [{ id: instagramUserId, username: accountUsername }],
    });
    const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
    accountPublicId = result?.channel_account?.id ?? '';
    const [account] = await operatorQuery<Array<{ id: string }>>`
      SELECT id::text FROM app.channel_accounts WHERE public_id = ${accountPublicId}`;
    channelAccountId = Number(account?.id);
  });

  function get({
    publicId = accountPublicId,
    query = '',
    token = team.viewerToken,
  }: {
    publicId?: string;
    query?: string;
    token?: string;
  } = {}): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(`/app/social/instagram/accounts/${publicId}/diagnostics${query}`),
      token,
    });
  }

  /** A stored comment of the account with personal text and a commenter; returns its `igco_…` id. */
  async function insertComment(): Promise<string> {
    const commentPublicId = generatePublicId('instagramComment');
    await operatorQuery`
      INSERT INTO app.instagram_comments
        (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
         commenter_username, text, commented_at)
      VALUES (${commentPublicId}, ${team.organization.id}, ${channelAccountId}, '17900000000000001',
              ${metaId('17800')}, ${COMMENTER}, ${COMMENT_TEXT}, now())`;
    return commentPublicId;
  }

  it('bundles the health, problems, the funnel and the trace — with no personal data anywhere', async () => {
    const automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId,
      status: 'live',
    });
    await operatorQuery`
      INSERT INTO app.automation_outcome_day_counts
        (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
      VALUES (${team.organization.id}, ${channelAccountId}, ${automation.id}, current_date - 1, 'triggered', '', 0, 5),
             (${team.organization.id}, ${channelAccountId}, ${automation.id}, current_date - 1, 'skipped',
              'conversation_owned_elsewhere', 0, 2)`;
    const commentPublicId = await insertComment();

    const response = await get({ query: `?instagram_comment_id=${commentPublicId}` });

    expect(response.statusCode).toBe(200);
    const data = (response.json() as { data: DiagnosticsAnswer }).data;
    expect(data.channel_account_id).toBe(accountPublicId);
    expect(data.account_health.channel_account_id).toBe(accountPublicId);
    expect(data.funnel.last_7_days.triggered).toBe(5);
    expect(data.funnel.last_7_days.skipped).toEqual({
      total: 2,
      by_reason: [{ reason: 'conversation_owned_elsewhere', count: 2 }],
    });
    // An allow-list: exactly these three keys (SD2).
    expect(Object.keys(data.comment_trace?.comment ?? {}).sort()).toEqual([
      'commented_at',
      'id',
      'media_id',
    ]);
    expect(data.comment_trace?.comment).toEqual({
      id: commentPublicId,
      media_id: '17900000000000001',
      commented_at: expect.any(String),
    });
    expect(data.comment_trace?.steps.length).toBeGreaterThan(0);
    // SD2: nothing personal in the whole answer.
    const body = response.body;
    for (const personal of [COMMENT_TEXT, COMMENTER, accountUsername, '"text"', 'username']) {
      expect(body, personal).not.toContain(personal);
    }
  });

  it('answers without a comment trace when no comment is given', async () => {
    const data = ((await get()).json() as { data: DiagnosticsAnswer }).data;

    expect(data.comment_trace).toBeNull();
    expect(data.funnel.today.triggered).toBe(0);
  });

  it('refuses a comment of another account (404), a malformed id or an unknown field (400)', async () => {
    const unknown = await get({
      query: `?instagram_comment_id=${generatePublicId('instagramComment')}`,
    });
    expect(unknown.statusCode).toBe(404);
    expect((unknown.json() as { error: { reason?: string } }).error.reason).toBe(
      'instagram_comment_not_found',
    );
    expect((await get({ query: '?instagram_comment_id=not-a-comment' })).statusCode).toBe(400);
    expect((await get({ query: '?extra=1' })).statusCode).toBe(400);
  });

  it("answers 404 channel_account_not_found for another organization's account (BOLA)", async () => {
    const other = await createInstagramTeam();

    const response = await get({ token: other.ownerToken });

    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { reason?: string } }).error.reason).toBe(
      'channel_account_not_found',
    );
  });
});
