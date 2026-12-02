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

/** The Instagram account health object, as far as the suite reads it (§ 3.6). */
interface AccountHealthAnswer {
  channel_account_id: string;
  connection: { status: string | null; last_check_error: string | null };
  permissions: { missing: string[]; fix: string | null };
  webhooks: { last_event_received_at: string | null; silent_since: string | null };
  message_access: { state: string };
  conversation_routing: {
    owned_elsewhere_since: string | null;
    last_handoff_reason: string | null;
    fix: string | null;
  };
  sending: unknown;
  meta_usage: { percent: number; band: string };
  meta_state: unknown;
  open_problems: Array<{ id: string; kind: string }>;
}

let sequence = 0;

/** A fresh Meta id of 17 digits. */
function metaId(prefix: string): string {
  sequence += 1;
  return `${prefix}${`${Date.now()}${sequence}`.slice(-12).padStart(12, '0')}`;
}

/**
 * Route 7 (feat-automation-health routes-final § 3.7, ROUTE row R3) over HTTP: one read composes
 * the connection, permissions, webhooks, message access, sending status, Meta's usage and state and
 * the open problems; the last check error is a code only; a disconnected account still answers;
 * another organization's account is 404 (BOLA).
 */
describe('Instagram account health route', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let accountPublicId: string;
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
    const { pick } = await connectInstagramAccountsThroughRoutes({
      app,
      token: team.ownerToken,
      accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
    });
    const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
    accountPublicId = result?.channel_account?.id ?? '';
    const [account] = await operatorQuery<Array<{ id: string }>>`
      SELECT id::text FROM app.channel_accounts WHERE public_id = ${accountPublicId}`;
    channelAccountId = Number(account?.id);
  });

  function get(publicId = accountPublicId, token = team.viewerToken): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'GET',
      url: testApiPath(`/app/social/instagram/accounts/${publicId}/health`),
      token,
    });
  }

  it('composes every part in one read, the last check error as a code only', async () => {
    const silentSince = new Date('2026-11-30T08:00:00.000Z');
    await operatorQuery`UPDATE app.instagram_accounts SET webhooks_silent_since = ${silentSince}
      WHERE channel_account_id = ${channelAccountId}`;
    await operatorQuery`UPDATE app.channel_connections
      SET last_check_error = 'token_expires_soon (expires_at 2026-12-04T00:00:00.000Z)'
      WHERE organization_id = ${team.organization.id}`;
    const problemPublicId = generatePublicId('healthProblem');
    await operatorQuery`
      INSERT INTO app.health_problems (public_id, organization_id, subject, kind, channel_account_id)
      VALUES (${problemPublicId}, ${team.organization.id}, 'instagram_account', 'webhooks_silent', ${channelAccountId})`;

    const response = await get();

    expect(response.statusCode).toBe(200);
    const data = (response.json() as { data: AccountHealthAnswer }).data;
    expect(data.channel_account_id).toBe(accountPublicId);
    expect(data.connection).toMatchObject({
      status: 'connected',
      last_check_error: 'token_expires_soon',
    });
    expect(data.webhooks.silent_since).toBe(silentSince.toISOString());
    expect(data.meta_usage).toMatchObject({ percent: 0, band: 'normal' });
    expect(data.meta_state).toBeNull();
    expect(data.sending).not.toBeNull();
    expect(data.open_problems.map((problem) => problem.id)).toEqual([problemPublicId]);
    expect(data.conversation_routing).toEqual({
      owned_elsewhere_since: null,
      last_handoff_reason: null,
      fix: null,
    });
  });

  it('shows the routing state while a conversation_routing problem is open (feat-never-silent RG4)', async () => {
    await operatorQuery`UPDATE app.instagram_accounts
      SET routing_owned_elsewhere_at = now(), last_handoff_reason = 'purchase_intent'
      WHERE channel_account_id = ${channelAccountId}`;
    const openedAt = new Date('2026-12-02T09:00:00.000Z');
    await operatorQuery`
      INSERT INTO app.health_problems
        (public_id, organization_id, subject, kind, channel_account_id, opened_at, last_seen_at)
      VALUES (${generatePublicId('healthProblem')}, ${team.organization.id}, 'instagram_account',
              'conversation_routing', ${channelAccountId}, ${openedAt}, ${openedAt})`;

    const data = ((await get()).json() as { data: AccountHealthAnswer }).data;

    expect(data.conversation_routing).toEqual({
      owned_elsewhere_since: openedAt.toISOString(),
      last_handoff_reason: 'purchase_intent',
      fix: 'check_conversation_routing',
    });
    expect(data.open_problems.map((problem) => problem.kind)).toEqual(['conversation_routing']);
  });

  it('still answers for a disconnected account — its sending status empty', async () => {
    await operatorQuery`UPDATE app.channel_accounts
      SET connection_status = 'revoked', disconnected_at = now() WHERE id = ${channelAccountId}`;

    const response = await get();

    expect(response.statusCode).toBe(200);
    expect((response.json() as { data: AccountHealthAnswer }).data.sending).toBeNull();
  });

  it("answers 404 channel_account_not_found for another organization's account (BOLA)", async () => {
    const other = await createInstagramTeam();

    const response = await get(accountPublicId, other.ownerToken);

    expect(response.statusCode).toBe(404);
    expect((response.json() as { error: { reason?: string } }).error.reason).toBe(
      'channel_account_not_found',
    );
  });
});
