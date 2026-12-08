import type { FastifyInstance } from 'fastify';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { getEnv } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  MetaGraphApiError,
  buildMetaGraphMalformedAnswerError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { debugMetaToken } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertChannelConnection,
  readChannelConnectionTokenCiphertexts,
} from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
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
import { replaceChannelConnectionTokensAsReconnect } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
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

/** One organization's callback checks with their tries (B-02), read as the operator, oldest first. */
async function readCheckTries(
  organizationId: number,
): Promise<Array<{ id: number; result: string; attempt_count: number; next_attempt_at: Date }>> {
  return operatorQuery`
    SELECT id::int AS id, result, attempt_count, next_attempt_at FROM app.channel_connection_checks
    WHERE organization_id = ${organizationId} ORDER BY id`;
}

/** Meta answered 429: its usage is over the limit (a `throttled` failure). */
function throttledError(): MetaGraphApiError {
  return new MetaGraphApiError({
    errorClass: 'throttled',
    category: 'http_4xx',
    httpStatus: 429,
    fallbackMessage: 'Meta throttled',
  });
}

/** Meta is down: a 503 answer (an `outage` the outbound layer saw). */
function outageError(): MetaGraphApiError {
  return new MetaGraphApiError({
    errorClass: 'outage',
    category: 'http_5xx',
    httpStatus: 503,
    fallbackMessage: 'Meta is down',
  });
}

/** A stored ciphertext with its auth tag flipped — what a retired key or a tampered row decrypts as. */
function tamperCiphertext(stored: string): string {
  const separator = stored.indexOf(':');
  const payload = Buffer.from(stored.slice(separator + 1), 'base64');
  for (const index of [12, 13, 14, 15]) payload[index] = (payload[index] ?? 0) ^ 0xff;
  return `${stored.slice(0, separator)}:${payload.toString('base64')}`;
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
    vi.restoreAllMocks();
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

  it('Meta calling the old token invalid revokes nothing after a reconnect: the check stays pending (fix-check-reconnect-race, AC-4)', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    const notices: Array<{ type: string; key: string }> = [];
    let reconnectedCiphertext: string | undefined;
    // The owner reconnects while Meta answers about the token the check read.
    const debugToken = async () => {
      reconnectedCiphertext = await replaceChannelConnectionTokensAsReconnect({
        organizationId: team.organization.id,
      });
      return { isValid: false };
    };

    const result = await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken, notices }),
      requestId: 'test-callback-checks',
    });

    // D-3: a reconnect is not a try — the check stays due, its try count unchanged.
    expect(result).toMatchObject({ invalidCount: 0, deferredCount: 0 });
    expect((await readCheckTries(team.organization.id))[0]).toMatchObject({
      result: 'pending',
      attempt_count: 0,
    });
    expect((await readConnections(team.organization.id))[0]?.status).toBe('connected');
    expect((await readInstagramAccountRows(team.organization.id))[0]?.connection_status).toBe(
      'connected',
    );
    expect(await readInstagramTokenCiphertexts(team.organization.id)).toEqual([
      reconnectedCiphertext,
    ]);
    expect(notices).toEqual([]);
  });

  it('Meta down leaves the check pending for a later minute; a full app usage pauses the duty', async () => {
    await connectInstagramAccount({
      app,
      token: team.ownerToken,
      profile: buildInstagramProfile(),
    });
    await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
    const outage = async () => {
      throw outageError();
    };

    const result = await runChannelConnectionCallbackChecks({
      services: dutyServices({ debugToken: outage, notices: [] }),
      requestId: 'test-callback-checks',
    });

    expect(result).toMatchObject({ deferredCount: 1 });
    expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'pending' });
    expect((await readCheckTries(team.organization.id))[0]).toMatchObject({ attempt_count: 1 });
    expect(channelConnectionCallbackChecksPerMinute(null)).toBe(60);
    expect(channelConnectionCallbackChecksPerMinute(85)).toBe(10);
    expect(channelConnectionCallbackChecksPerMinute(96)).toBe(0);
  });

  describe('a check that can never succeed never blocks the queue (B-02)', () => {
    it('a token that cannot be decrypted fails its check in the first round — not left pending (AC-1)', async () => {
      await connectInstagramAccount({
        app,
        token: team.ownerToken,
        profile: buildInstagramProfile(),
      });
      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      const [stored] = await readChannelConnectionTokenCiphertexts({
        organizationId: team.organization.id,
      });
      await operatorQuery`
        UPDATE app.channel_connection_tokens SET encrypted_access_token = ${tamperCiphertext(stored as string)}
        WHERE organization_id = ${team.organization.id}`;

      const result = await runChannelConnectionCallbackChecks({
        services: dutyServices({ debugToken: debugMetaToken, notices: [] }),
        requestId: 'test-callback-checks',
      });

      expect(result).toMatchObject({ listedCount: 1, failedCount: 1, deferredCount: 0 });
      expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'failed' });
      expect((await readConnections(team.organization.id))[0]?.status).toBe('connected');
    });

    it('a debug_token answer without data.is_valid fails the check (AC-2)', async () => {
      await connectInstagramAccount({
        app,
        token: team.ownerToken,
        profile: buildInstagramProfile(),
      });
      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      const malformed = async () => {
        throw buildMetaGraphMalformedAnswerError({
          operation: '/debug_token',
          missing: 'data.is_valid',
        });
      };

      const result = await runChannelConnectionCallbackChecks({
        services: dutyServices({ debugToken: malformed, notices: [] }),
        requestId: 'test-callback-checks',
      });

      expect(result).toMatchObject({ failedCount: 1, deferredCount: 0 });
      expect((await readChecks(team.organization.id))[0]).toMatchObject({ result: 'failed' });
    });

    it('Meta busy or down: one more try, the next one a minute later, not read again before then; a repeated callback keeps the wait (AC-3, P-D9)', async () => {
      await connectInstagramAccount({
        app,
        token: team.ownerToken,
        profile: buildInstagramProfile(),
      });
      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      const before = Date.now();

      const first = await runChannelConnectionCallbackChecks({
        services: dutyServices({
          debugToken: async () => {
            throw throttledError();
          },
          notices: [],
        }),
        requestId: 'test-callback-checks',
      });

      expect(first).toMatchObject({ listedCount: 1, deferredCount: 1 });
      const [deferred] = await readCheckTries(team.organization.id);
      expect(deferred).toMatchObject({ result: 'pending', attempt_count: 1 });
      const waitMs = (deferred?.next_attempt_at.getTime() ?? 0) - before;
      expect(waitMs).toBeGreaterThanOrEqual(55_000);
      expect(waitMs).toBeLessThanOrEqual(65_000);

      const debugToken = vi.fn(async () => ({ isValid: true }));
      const second = await runChannelConnectionCallbackChecks({
        services: dutyServices({ debugToken, notices: [] }),
        requestId: 'test-callback-checks',
      });
      expect(second).toMatchObject({ listedCount: 0 });
      expect(debugToken).not.toHaveBeenCalled();

      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      expect((await readCheckTries(team.organization.id))[0]).toMatchObject({
        attempt_count: 1,
        next_attempt_at: deferred?.next_attempt_at,
      });
    });

    it('a check whose database step throws is counted as a try and moved back too (P-D10)', async () => {
      await connectInstagramAccount({
        app,
        token: team.ownerToken,
        profile: buildInstagramProfile(),
      });
      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      const services = dutyServices({ debugToken: async () => ({ isValid: false }), notices: [] });

      const result = await runChannelConnectionCallbackChecks({
        services: {
          ...services,
          metaCallbackService: {
            revokeConfirmedInvalidConnection: async () => {
              throw new Error('database step failed');
            },
          },
        },
        requestId: 'test-callback-checks',
      });

      expect(result).toMatchObject({ deferredCount: 1 });
      const [movedBack] = await readCheckTries(team.organization.id);
      expect(movedBack).toMatchObject({ result: 'pending', attempt_count: 1 });
      expect(new Date(movedBack?.next_attempt_at ?? 0).getTime()).toBeGreaterThan(Date.now());
    });

    it('the 8th retryable failure gives the check up as failed (AC-5)', async () => {
      await connectInstagramAccount({
        app,
        token: team.ownerToken,
        profile: buildInstagramProfile(),
      });
      await postCallback({ url: META_DEAUTHORIZE_PATH, userId: CONNECTING_PERSON_ID });
      await operatorQuery`
        UPDATE app.channel_connection_checks
        SET attempt_count = 7, next_attempt_at = now() - interval '1 second'
        WHERE organization_id = ${team.organization.id}`;
      const warn = vi.spyOn(logger, 'warn');

      const result = await runChannelConnectionCallbackChecks({
        services: dutyServices({
          debugToken: async () => {
            throw outageError();
          },
          notices: [],
        }),
        requestId: 'test-callback-checks',
      });

      expect(result).toMatchObject({ listedCount: 1, failedCount: 1, deferredCount: 0 });
      expect((await readCheckTries(team.organization.id))[0]).toMatchObject({
        result: 'failed',
        attempt_count: 8,
      });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ attemptCount: 8, reason: 'deauthorize' }),
        'app.channel_connection.callback_check.gave_up',
      );
    });

    it('head of line: ten older checks Meta keeps deferring no longer stop a newer deauthorize check at the slow rate (AC-4)', async () => {
      const olderConnections = [];
      for (let index = 0; index < 10; index += 1) {
        olderConnections.push(
          await insertChannelConnection({ organizationId: team.organization.id }),
        );
      }
      for (const connection of olderConnections) {
        await operatorQuery`
          INSERT INTO app.channel_connection_checks (organization_id, channel_connection_id, reason, requested_at)
          VALUES (${team.organization.id}, ${connection.id}, 'deauthorize', now() - interval '1 hour')`;
      }
      const newer = await insertChannelConnection({ organizationId: team.organization.id });
      await operatorQuery`
        INSERT INTO app.channel_connection_checks (organization_id, channel_connection_id, reason)
        VALUES (${team.organization.id}, ${newer.id}, 'deauthorize')`;
      const slowUsage = {
        buildUsageRecorder: () => undefined,
        readAppUsagePercent: () => 85,
      } as unknown as ChannelConnectionTokenCheckServices['usageService'];
      let round = 0;
      const debugToken = async () => {
        if (round === 1) throw outageError();
        return { isValid: true };
      };

      round = 1;
      const first = await runChannelConnectionCallbackChecks({
        services: { ...dutyServices({ debugToken, notices: [] }), usageService: slowUsage },
        requestId: 'test-callback-checks',
      });
      round = 2;
      const second = await runChannelConnectionCallbackChecks({
        services: { ...dutyServices({ debugToken, notices: [] }), usageService: slowUsage },
        requestId: 'test-callback-checks',
      });

      expect(first).toMatchObject({ limit: 10, listedCount: 10, deferredCount: 10 });
      expect(second).toMatchObject({ listedCount: 1, validCount: 1 });
      const checks = await readCheckTries(team.organization.id);
      expect(checks.at(-1)).toMatchObject({ result: 'valid' });
      expect(checks.slice(0, 10).every((check) => check.result === 'pending')).toBe(true);
    });

    it.each([
      ['a throttled answer', throttledError],
      [
        'an open circuit',
        () =>
          new MetaGraphApiError({
            errorClass: 'outage',
            category: 'circuit_open',
            fallbackMessage: 'circuit open',
          }),
      ],
    ])(
      '%s stops the round: the checks after it are not called and stay due (AC-10, P-D18)',
      async (_label, buildError) => {
        for (let index = 0; index < 3; index += 1) {
          const connection = await insertChannelConnection({
            organizationId: team.organization.id,
          });
          await operatorQuery`
          INSERT INTO app.channel_connection_checks (organization_id, channel_connection_id, reason)
          VALUES (${team.organization.id}, ${connection.id}, 'deauthorize')`;
        }
        let callCount = 0;
        const debugToken = async () => {
          callCount += 1;
          throw buildError();
        };

        const result = await runChannelConnectionCallbackChecks({
          services: dutyServices({ debugToken, notices: [] }),
          requestId: 'test-callback-checks',
        });

        expect(callCount).toBe(1);
        expect(result).toMatchObject({ listedCount: 3, deferredCount: 1, failedCount: 0 });
        const [first, ...rest] = await readCheckTries(team.organization.id);
        expect(first).toMatchObject({ result: 'pending', attempt_count: 1 });
        for (const check of rest) {
          expect(check).toMatchObject({ result: 'pending', attempt_count: 0 });
          expect(new Date(check.next_attempt_at).getTime()).toBeLessThanOrEqual(Date.now());
        }
      },
    );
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
