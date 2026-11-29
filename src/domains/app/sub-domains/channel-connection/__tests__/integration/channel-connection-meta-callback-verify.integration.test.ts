import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { getEnv } from '@/shared/config/env.config.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectRoute, type InjectHttpResult } from '@/tests/helpers/test-http-inject.helper.js';
import {
  buildInstagramProfile,
  connectInstagramAccount,
  createInstagramTeam,
  readInstagramAccountRows,
  readInstagramTokenCiphertexts,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  FORM_CONTENT_TYPE,
  META_DATA_DELETION_PATH,
  META_DEAUTHORIZE_PATH,
  buildMetaSignedRequest,
  metaCallbackFormBody,
  metaIssuedAtAfterConnections,
  metaSignedRequestPayload,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection-meta-callback.factory.js';
import {
  type ChannelConnectionTokenCheckServices,
  channelConnectionCallbackChecksPerMinute,
  runChannelConnectionCallbackChecks,
} from '@/domains/app/sub-domains/channel-connection/workers/channel-connection-token-check.processor.js';

/** The person `/me` names in every mocked login (`mockMetaLogin`) — the connections' maker. */
const CONNECTING_PERSON_ID = '10001';
/** Meta signs after the connections of a test (D53). */
const ISSUED_AT = metaIssuedAtAfterConnections() + 60 * 60;

/** One organization's callback checks, read as the operator, oldest first. */
async function readChecks(
  organizationId: number,
): Promise<Array<{ reason: string; result: string; checked_at: Date | null }>> {
  return operatorQuery`
    SELECT reason, result, checked_at FROM app.channel_connection_checks
    WHERE organization_id = ${organizationId} ORDER BY id`;
}

/** One organization's connections, read as the operator. */
async function readConnections(organizationId: number): Promise<
  Array<{
    status: string;
    provider_user_id: string | null;
    token_verified_at: Date | null;
  }>
> {
  return operatorQuery`
    SELECT status, provider_user_id, token_verified_at FROM app.channel_connections
    WHERE organization_id = ${organizationId} ORDER BY id`;
}

/**
 * Routes 16–17 with verify before revoke (fix-dm-engine-hardening R20, routes-final § 2 CC1–CC4,
 * RC-3, RC-4; AC-14), `META_CALLBACK_VERIFY_ENABLED` on (the harness): the callbacks revoke nothing
 * — they queue one token check per matched connection (the person who made it first, CC3); a
 * data-deletion request erases that person's id only (CC2); an unmatched id queues a paced check of
 * every live connection; then the paced duty asks Meta's `debug_token` (faked) and revokes only a
 * connection whose token Meta says is invalid — an ex-employee's removal revokes nothing that
 * works, and the owner is told. Meta's login is mocked with nock; the database is real.
 */
describe('Meta callbacks — verify before revoke (R20)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let appSecret: string;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    appSecret = getEnv().META_APP_SECRET as string;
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

  function postCallback({
    url,
    userId,
  }: {
    url: string;
    userId: string;
  }): Promise<InjectHttpResult> {
    return injectRoute(app, {
      method: 'POST',
      url,
      headers: { 'content-type': FORM_CONTENT_TYPE },
      payload: metaCallbackFormBody(
        buildMetaSignedRequest({
          payload: metaSignedRequestPayload({ userId, issuedAt: ISSUED_AT }),
          appSecret,
        }),
      ),
    });
  }

  /** The paced duty's services: the app's own, with a fake `debug_token` and notice recorder. */
  function dutyServices({
    debugToken,
    notices,
  }: {
    debugToken: NonNullable<ChannelConnectionTokenCheckServices['debugToken']>;
    notices: Array<{ type: string; key: string }>;
  }): ChannelConnectionTokenCheckServices {
    return {
      connectionService: app.appDomain.channelConnectionService,
      accountPort: app.appDomain.channelAccountService,
      metaCallbackService: app.appDomain.channelConnectionMetaCallbackService,
      debugToken,
      notifyOrganization: (async (input: { type: string; copy: { key: string } }) => {
        notices.push({ type: input.type, key: input.copy.key });
        return { recipientCount: 1 };
      }) as never,
    };
  }

  it('the connect flow stores the person `/me` names (CC3)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });

    expect(await readConnections(team.organization.id)).toEqual([
      expect.objectContaining({ status: 'connected', provider_user_id: CONNECTING_PERSON_ID }),
    ]);
  });

  it('deauthorize revokes nothing at once: one pending check, 200 { data: null }, audited with the count (RC-3)', async () => {
    const profile = buildInstagramProfile();
    await connectInstagramAccount({ app, token: team.ownerToken, profile });

    const response = await postCallback({
      url: META_DEAUTHORIZE_PATH,
      userId: CONNECTING_PERSON_ID,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: null, meta: { request_id: expect.any(String) } });
    const [account] = await readInstagramAccountRows(team.organization.id);
    expect(account?.connection_status).toBe('connected');
    expect(await readInstagramTokenCiphertexts(team.organization.id)).toHaveLength(1);
    expect(await readChecks(team.organization.id)).toEqual([
      { reason: 'deauthorize', result: 'pending', checked_at: null },
    ]);
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.channel_connection.deauthorize',
    });
    expect(audit[0]?.metadata).toMatchObject({ match: 'provider_user', queued_check_count: 1 });

    // A repeat joins the pending check.
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    expect(await readChecks(team.organization.id)).toHaveLength(1);
  });

  it('an ex-employee’s removal revokes nothing that works: the check is valid and the owner is told (AC-14)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    const notices: Array<{ type: string; key: string }> = [];
    const debugToken = vi.fn(async () => ({ isValid: true }));

    const result = await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken, notices }),
      requestId: 'test-callback-checks',
    });

    expect(result).toMatchObject({ listedCount: 1, validCount: 1, invalidCount: 0 });
    expect(debugToken).toHaveBeenCalledTimes(1);
    expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'valid' });
    const [connection] = await readConnections(team.organization.id);
    expect(connection?.status).toBe('connected');
    expect(connection?.token_verified_at).not.toBeNull();
    expect((await readInstagramAccountRows(team.organization.id))[0]?.connection_status).toBe(
      'connected',
    );
    expect(notices).toEqual([
      { type: 'automation.stopped', key: 'metaAppRemovedConnectionActive' },
    ]);
  });

  it('a token Meta says is invalid revokes the connection, its account and token; the owner is told (CC1)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    const notices: Array<{ type: string; key: string }> = [];

    const result = await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken: async () => ({ isValid: false }), notices }),
      requestId: 'test-callback-checks',
    });

    expect(result).toMatchObject({ invalidCount: 1 });
    expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'invalid' });
    expect((await readConnections(team.organization.id))[0]?.status).toBe('revoked');
    expect((await readInstagramAccountRows(team.organization.id))[0]?.connection_status).toBe(
      'revoked',
    );
    expect(await readInstagramTokenCiphertexts(team.organization.id)).toEqual([]);
    expect(notices).toEqual([
      { type: 'instagram.reconnect_required', key: 'metaAppRemovedConnectionRevoked' },
    ]);
  });

  it('Meta down leaves the check pending for a later minute; a full app usage pauses the duty', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    const outage = async () => {
      throw new MetaGraphApiError({
        errorClass: 'outage',
        category: 'unknown',
        httpStatus: 503,
        fallbackMessage: 'Meta is down',
      });
    };

    const result = await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken: outage, notices: [] }),
      requestId: 'test-callback-checks',
    });

    expect(result).toMatchObject({ deferredCount: 1 });
    expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'pending' });
    expect(channelConnectionCallbackChecksPerMinute(null)).toBe(60);
    expect(channelConnectionCallbackChecksPerMinute(85)).toBe(10);
    expect(channelConnectionCallbackChecksPerMinute(96)).toBe(0);
  });

  it('data deletion erases that person’s id only and queues a check; contacts and the account stay (RC-4, CC2)', async () => {
    const profile = buildInstagramProfile();
    await connectInstagramAccount({ app, token: team.ownerToken, profile });

    const response = await postCallback({
      url: META_DATA_DELETION_PATH,
      userId: CONNECTING_PERSON_ID,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      url: expect.stringContaining('/instagram/data-deletion?code='),
      confirmation_code: expect.stringMatching(/^[a-z0-9]{21}$/),
    });
    expect(await readConnections(team.organization.id)).toEqual([
      expect.objectContaining({ status: 'connected', provider_user_id: null }),
    ]);
    const [account] = await readInstagramAccountRows(team.organization.id);
    expect(account).toMatchObject({ connection_status: 'connected', username: profile.username });
    expect(await readChecks(team.organization.id)).toEqual([
      { reason: 'data_deletion', result: 'pending', checked_at: null },
    ]);
    const audit = await readStagedAuditRows({
      organizationPublicId: team.organization.public_id,
      action: 'app.channel_connection.data_deletion',
    });
    expect(audit[0]?.metadata).toMatchObject({
      match: 'provider_user',
      queued_check_count: 1,
      erased_person_connection_count: 1,
    });
  });

  it('a data-deletion check Meta confirms invalid also erases the business’s profile (D3: the business data goes only now)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DATA_DELETION_PATH, userId: CONNECTING_PERSON_ID });

    await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken: async () => ({ isValid: false }), notices: [] }),
      requestId: 'test-callback-checks',
    });

    const [account] = await operatorQuery<Array<{ profile_erased_at: Date | null }>>`
      SELECT profile_erased_at FROM app.instagram_accounts
      WHERE organization_id = ${team.organization.id}`;
    expect(account?.profile_erased_at).not.toBeNull();
    expect((await readConnections(team.organization.id))[0]?.status).toBe('revoked');
  });

  it('an unmatched id queues a paced check of every live connection, in every organization, and audits none (CC1)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    const otherTeam = await createInstagramTeam();
    await connectInstagramAccount({
      app,
      token: otherTeam.ownerToken,
      profile: buildInstagramProfile(),
    });

    const response = await postCallback({ url: META_DEAUTHORIZE_PATH, userId: '99999999' });

    expect(response.statusCode).toBe(200);
    for (const organization of [team.organization, otherTeam.organization]) {
      expect(await readChecks(organization.id)).toEqual([
        { reason: 'scheduled', result: 'pending', checked_at: null },
      ]);
      expect(
        await readStagedAuditRows({
          organizationPublicId: organization.public_id,
          action: 'app.channel_connection.deauthorize',
        }),
      ).toEqual([]);
    }
    // A scheduled check found valid tells nobody.
    const notices: Array<{ type: string; key: string }> = [];
    await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken: async () => ({ isValid: true }), notices }),
      requestId: 'test-callback-checks',
    });
    expect(notices).toEqual([]);
  });
});
