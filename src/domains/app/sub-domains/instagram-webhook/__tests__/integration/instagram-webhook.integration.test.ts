import { createHmac } from 'node:crypto';
import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { INSTAGRAM_WEBHOOK_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env, getEnv, resetEnvCacheForTests } from '@/shared/config/env.config.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  getOperatorPool,
  operatorQuery,
  withOperatorTransaction,
} from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { type InjectHttpResult, injectRoute } from '@/tests/helpers/test-http-inject.helper.js';
import { buildStripeWebhookTestSignatureHeader } from '@/tests/contract/helpers/stripe-signature.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  TEST_CONTACT_INSTAGRAM_USER_ID,
  type TestInstagramAccount,
  insertTestInstagramAccount,
  insertTestInstagramAccountWithUserId,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/__tests__/factories/instagram-webhook-event.factory.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';

/**
 * The delivery's Meta times: an hour ago, so the store function's 8-day replay guard (WH9 step 5,
 * feat-instagram-dm-sending R16) keeps them.
 */
const ENTRY_TIME_SECONDS = Math.floor(Date.now() / 1000) - 3600;
const ITEM_TIME_MILLISECONDS = ENTRY_TIME_SECONDS * 1000 + 1234;
/**
 * Routes 60–61, Meta's Instagram webhook (feat-instagram-dm-sending routes-final § 5.A, ROUTE R17;
 * launch ROUTE R13) over HTTP with the real database: the subscription check (WH7), the signature first (WH8), each event stored once before
 * `OK` (WH9, WH10), the account no team holds (WH4), the skip reasons, the body rules — and the
 * Stripe receiver still verifying through the shared raw-body registry (WH2).
 */

const WEBHOOK_PATH = testApiPath('/app/social/channel-connections/meta/webhooks/instagram');

interface StoredEvent {
  event_kind: string;
  event_key: string;
  status: string;
  skip_reason: string | null;
  instagram_user_id: string;
  contact_instagram_user_id: string | null;
  request_id: string | null;
  processed_at: Date | null;
  occurred_at: Date | null;
}

/** The organization's stored events, oldest first — read as the operator. */
async function storedEvents(organizationId: number): Promise<StoredEvent[]> {
  return operatorQuery<StoredEvent[]>`
    SELECT event_kind, event_key, status, skip_reason, instagram_user_id,
           contact_instagram_user_id, request_id, processed_at, occurred_at
    FROM app.instagram_webhook_events
    WHERE organization_id = ${organizationId}
    ORDER BY created_at, id`;
}

/** Every stored event, any organization — for "nothing stored". */
async function countAllEvents(): Promise<number> {
  const [row] = await operatorQuery<Array<{ count: string }>>`
    SELECT count(*)::text AS count FROM app.instagram_webhook_events`;
  return Number(row?.count ?? 0);
}

/** `sha256=` + the HMAC of the exact bytes with the harness's fake Instagram app secret. */
function signatureFor(rawBody: string, secret = getEnv().META_APP_SECRET ?? ''): string {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

function errorOf(response: InjectHttpResult): { reason?: string; code?: string } {
  return (response.json() as { error: { reason?: string; code?: string } }).error;
}

describe('Instagram webhook — routes 16–17', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: TestInstagramAccount;

  /** A reader of the event-processing queue the receiver adds to (WH5) — never a worker. */
  let processingQueue: Queue<{
    organizationPublicId: string;
    channelAccountPublicId: string;
    requestId?: string;
  }>;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    processingQueue = new Queue(INSTAGRAM_WEBHOOK_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
  });

  afterAll(async () => {
    await processingQueue.obliterate({ force: true });
    await processingQueue.close();
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertTestInstagramAccount(team.organization.id);
  });

  /** Posts `rawBody` exactly as given, signed (or with the given header) as Meta would. */
  function deliver({
    rawBody,
    signature = signatureFor(rawBody),
    contentType = 'application/json',
  }: {
    rawBody: string;
    signature?: string | null;
    contentType?: string;
  }): Promise<InjectHttpResult> {
    return injectRoute(app, {
      method: 'POST',
      url: WEBHOOK_PATH,
      headers: {
        'content-type': contentType,
        ...(signature === null ? {} : { 'x-hub-signature-256': signature }),
      },
      payload: Buffer.from(rawBody),
    });
  }

  /** A delivery for the test account: one comment by the contact and the given extra items. */
  function deliveryBody({
    instagramUserId = account.instagramUserId,
    changes = [
      {
        field: 'comments',
        value: {
          id: '18000000000000001',
          from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
          text: 'Price please?',
        },
      },
    ],
    messaging = [],
  }: {
    instagramUserId?: string;
    changes?: unknown[];
    messaging?: unknown[];
  } = {}): string {
    return JSON.stringify({
      object: 'instagram',
      entry: [{ id: instagramUserId, time: ENTRY_TIME_SECONDS, changes, messaging }],
    });
  }

  async function setAutomationEnabled(isAutomationEnabled: boolean): Promise<void> {
    // The switch is the channel account's since ROUTE row R7 (P42).
    await operatorQuery`
      UPDATE app.channel_accounts SET is_automation_enabled = ${isAutomationEnabled}
      WHERE id = (SELECT channel_account_id FROM app.instagram_accounts WHERE id = ${account.id})`;
  }

  async function setConnectionStatus(status: 'expired' | 'error' | 'revoked'): Promise<void> {
    await operatorQuery`
      UPDATE app.channel_accounts
      SET connection_status = ${status === 'expired' ? 'error' : status},
          disconnected_at = ${status === 'revoked' ? new Date() : null}
      WHERE id = (SELECT channel_account_id FROM app.instagram_accounts WHERE id = ${account.id})`;
  }

  describe('GET /app/social/channel-connections/meta/webhooks/instagram — the subscription check (route 16, WH7)', () => {
    function check(query: Record<string, string>): Promise<InjectHttpResult> {
      return injectRoute(app, { method: 'GET', url: WEBHOOK_PATH, query });
    }
    const validQuery = () => ({
      'hub.mode': 'subscribe',
      'hub.verify_token': getEnv().META_WEBHOOK_VERIFY_TOKEN ?? '',
      'hub.challenge': '1158201444',
    });

    it('echoes the challenge as text/plain when the mode is subscribe and the token matches', async () => {
      const response = await check(validQuery());

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^text\/plain/);
      expect(response.body).toBe('1158201444');
    });

    it('ignores other parameters Meta adds', async () => {
      const response = await check({ ...validQuery(), 'hub.topic': 'instagram' });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('1158201444');
    });

    it('answers 400 invalid_webhook_verify_token for a wrong token', async () => {
      const response = await check({ ...validQuery(), 'hub.verify_token': 'not-the-token' });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_verify_token');
    });

    it('answers 400 invalid_webhook_verify_token for a mode other than subscribe', async () => {
      const response = await check({ ...validQuery(), 'hub.mode': 'unsubscribe' });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_verify_token');
    });

    it.each(['hub.mode', 'hub.verify_token', 'hub.challenge'])(
      'answers 400 invalid_field when %s is missing',
      async (missing) => {
        const query: Record<string, string> = validQuery();
        delete query[missing];

        const response = await check(query);

        expect(response.statusCode).toBe(400);
        expect(errorOf(response).code).toBe('invalid_field');
      },
    );

    it('answers 400 invalid_field for a challenge over 256 characters', async () => {
      const response = await check({ ...validQuery(), 'hub.challenge': 'c'.repeat(257) });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).code).toBe('invalid_field');
    });

    it('answers 503 instagram_webhook_not_configured without the verify token setting', async () => {
      const savedVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN;
      delete process.env.META_WEBHOOK_VERIFY_TOKEN;
      resetEnvCacheForTests();
      try {
        const response = await check({ ...validQuery(), 'hub.verify_token': 'anything' });

        expect(response.statusCode).toBe(503);
        expect(errorOf(response).reason).toBe('instagram_webhook_not_configured');
      } finally {
        process.env.META_WEBHOOK_VERIFY_TOKEN = savedVerifyToken;
        resetEnvCacheForTests();
      }
    });

    it('takes no Authorization header — Meta calls it unauthenticated', async () => {
      const response = await check(validQuery());
      expect(response.statusCode).not.toBe(401);
    });
  });

  describe('POST /app/social/channel-connections/meta/webhooks/instagram — the signature first (route 17, WH8)', () => {
    it('answers 400 invalid_webhook_signature and stores nothing for a wrong signature', async () => {
      const rawBody = deliveryBody();
      const response = await deliver({
        rawBody,
        signature: signatureFor(rawBody, 'another-secret'),
      });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_signature');
      expect(await countAllEvents()).toBe(0);
    });

    it('answers 400 invalid_webhook_signature for a missing or malformed header', async () => {
      const rawBody = deliveryBody();
      for (const signature of [null, 'sha256=abc', signatureFor(rawBody).replace('sha256=', '')]) {
        const response = await deliver({ rawBody, signature });
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).reason).toBe('invalid_webhook_signature');
      }
      expect(await countAllEvents()).toBe(0);
    });

    it('checks the raw bytes — the same JSON re-serialized does not verify', async () => {
      const rawBody = deliveryBody();
      const reformatted = JSON.stringify(JSON.parse(rawBody), null, 2);
      const response = await deliver({ rawBody: reformatted, signature: signatureFor(rawBody) });

      expect(response.statusCode).toBe(400);
      expect(await countAllEvents()).toBe(0);
    });

    it('answers 503 instagram_webhook_not_configured without the app secret, storing nothing', async () => {
      const rawBody = deliveryBody();
      const signature = signatureFor(rawBody);
      const savedAppSecret = process.env.META_APP_SECRET;
      delete process.env.META_APP_SECRET;
      resetEnvCacheForTests();
      try {
        const response = await deliver({ rawBody, signature });

        expect(response.statusCode).toBe(503);
        expect(errorOf(response).reason).toBe('instagram_webhook_not_configured');
        expect(await countAllEvents()).toBe(0);
      } finally {
        process.env.META_APP_SECRET = savedAppSecret;
        resetEnvCacheForTests();
      }
    });

    it('answers 415 for a body that is not application/json', async () => {
      const rawBody = deliveryBody();
      const response = await deliver({ rawBody, contentType: 'text/plain' });

      expect(response.statusCode).toBe(415);
      expect(await countAllEvents()).toBe(0);
    });
  });

  describe('nothing is parsed before the signature passed (D53)', () => {
    const STRIPE_WEBHOOK_PATH = testApiPath('/billing/webhook');
    const MARKER = 'never-parsed-before-the-signature';

    /** How often `JSON.parse` was given the delivered text while `act` ran. */
    async function countParsesOfTheBody(act: () => Promise<InjectHttpResult>) {
      const parse = vi.spyOn(JSON, 'parse');
      try {
        const response = await act();
        const parsedTimes = parse.mock.calls.filter(([text]) =>
          String(text).includes(MARKER),
        ).length;
        return { response, parsedTimes };
      } finally {
        parse.mockRestore();
      }
    }

    it.each([
      ['a wrong signature', 'application/json', `{"object":"instagram","marker":"${MARKER}"}`],
      ['a wrong signature over malformed JSON', 'application/json', `{"marker":"${MARKER}`],
      ['a charset on the content type', 'application/json; charset=utf-8', `{"m":"${MARKER}"}`],
    ])('%s: the signature answer, the body never parsed', async (_label, contentType, rawBody) => {
      const { response, parsedTimes } = await countParsesOfTheBody(() =>
        deliver({ rawBody, contentType, signature: signatureFor(rawBody, 'another-secret') }),
      );

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_signature');
      expect(parsedTimes).toBe(0);
    });

    it('a percent-encoded path reaches the same route and parses nothing either', async () => {
      const rawBody = `{"object":"instagram","marker":"${MARKER}"}`;
      const { response, parsedTimes } = await countParsesOfTheBody(() =>
        injectRoute(app, {
          method: 'POST',
          url: WEBHOOK_PATH.replace('/webhook', '/web%68ook'),
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': signatureFor(rawBody, 'another-secret'),
          },
          payload: Buffer.from(rawBody),
        }),
      );

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_signature');
      expect(parsedTimes).toBe(0);
    });

    it('no signature header: refused before the body is read — a content type it never looked at', async () => {
      const { response, parsedTimes } = await countParsesOfTheBody(() =>
        deliver({ rawBody: `<xml>${MARKER}</xml>`, signature: null, contentType: 'text/xml' }),
      );

      // Were the body looked at first, this would be the content type's 415.
      expect(response.statusCode).toBe(400);
      expect(errorOf(response).reason).toBe('invalid_webhook_signature');
      expect(parsedTimes).toBe(0);
    });

    it('a signed delivery is parsed once, after its signature', async () => {
      const rawBody = `{"object":"page","entry":[],"marker":"${MARKER}"}`;
      const { response, parsedTimes } = await countParsesOfTheBody(() => deliver({ rawBody }));

      expect(response.statusCode).toBe(200);
      expect(parsedTimes).toBe(1);
    });

    it('the Stripe receiver: a wrong signature is never parsed', async () => {
      const rawPayload = `{"id":"evt_${MARKER}","object":"event"}`;
      const { response, parsedTimes } = await countParsesOfTheBody(() =>
        injectRoute(app, {
          method: 'POST',
          url: STRIPE_WEBHOOK_PATH,
          headers: {
            'content-type': 'application/json',
            'stripe-signature': buildStripeWebhookTestSignatureHeader({
              rawPayload,
              webhookSigningSecret: 'another-signing-secret',
            }),
          },
          payload: Buffer.from(rawPayload),
        }),
      );

      expect(response.statusCode).toBe(400);
      expect(parsedTimes).toBe(0);
    });

    it('the Stripe receiver: no signature header keeps its answer, before the body is read', async () => {
      const missing = (contentType: string) =>
        injectRoute(app, {
          method: 'POST',
          url: STRIPE_WEBHOOK_PATH,
          headers: { 'content-type': contentType },
          payload: Buffer.from(`{"marker":"${MARKER}"}`),
        });

      for (const contentType of ['application/json', 'text/xml']) {
        const { response, parsedTimes } = await countParsesOfTheBody(() => missing(contentType));
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).code).toBe('invalid_field');
        expect((response.json() as { error: { detail: string } }).error.detail).toBe(
          'Missing stripe-signature header',
        );
        expect(parsedTimes).toBe(0);
      }
    });
  });

  describe('POST /app/social/channel-connections/meta/webhooks/instagram — stored once, then OK (WH9, WH10)', () => {
    it('stores one row per event, adds one intake job per kind group, leaves the rows received (S25) and answers OK', async () => {
      const rawBody = deliveryBody({
        messaging: [
          {
            sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
            recipient: { id: account.instagramUserId },
            timestamp: ITEM_TIME_MILLISECONDS,
            message: { mid: 'm_dm_1', text: 'hello' },
          },
        ],
      });

      const response = await deliver({ rawBody });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toMatch(/^text\/plain/);
      expect(response.body).toBe('OK');
      const events = await storedEvents(team.organization.id);
      expect(
        events.map(({ event_kind, event_key, status, skip_reason }) => ({
          event_kind,
          event_key,
          status,
          skip_reason,
        })),
      ).toEqual([
        {
          event_kind: 'comment',
          event_key: 'comment:18000000000000001',
          status: 'received',
          skip_reason: null,
        },
        {
          event_kind: 'message',
          event_key: 'message:m_dm_1',
          status: 'received',
          skip_reason: null,
        },
      ]);
      // WH5: after the commit, one intake job per kind group that got events, with its organization.
      const processingJobs = await processingQueue.getJobs(['waiting', 'delayed', 'prioritized']);
      const intakeJobs = processingJobs.filter(
        (job) => job.data.organizationPublicId === team.organization.public_id,
      );
      expect(
        intakeJobs
          .map((job) => ({ name: job.name, priority: job.opts.priority, data: job.data }))
          .sort((left, right) => left.name.localeCompare(right.name)),
      ).toEqual([
        {
          name: 'intake-comments',
          priority: 5,
          data: expect.objectContaining({
            organizationPublicId: team.organization.public_id,
            channelAccountPublicId: account.channelAccountPublicId,
            intakeKind: 'comments',
            requestId: expect.any(String),
          }),
        },
        {
          name: 'intake-messages',
          priority: 1,
          data: expect.objectContaining({ intakeKind: 'messages' }),
        },
      ]);
      for (const event of events) {
        expect(event.instagram_user_id).toBe(account.instagramUserId);
        expect(event.contact_instagram_user_id).toBe(TEST_CONTACT_INSTAGRAM_USER_ID);
        expect(event.request_id).toEqual(expect.any(String));
        expect(event.processed_at).toBeNull();
      }
      expect(events[1]?.occurred_at?.toISOString()).toBe(
        new Date(ITEM_TIME_MILLISECONDS).toISOString(),
      );
    });

    it('stores every live account’s entry when one organization holds three accounts (fix-instagram-multi-account-webhook)', async () => {
      // The beforeEach account connected first, then two more — the store used to read only the
      // oldest-connected account and drop the others' entries as an unknown account.
      const secondAccount = await insertTestInstagramAccountWithUserId({
        organizationId: team.organization.id,
        instagramUserId: '17841400000000002',
      });
      const thirdAccount = await insertTestInstagramAccountWithUserId({
        organizationId: team.organization.id,
        instagramUserId: '17841400000000003',
      });
      const accounts = [account, secondAccount, thirdAccount];
      for (const [index, connected] of accounts.entries()) {
        await operatorQuery`
          UPDATE app.channel_accounts
          SET connected_at = now() - (${30 - index * 10}::int * interval '1 minute')
          WHERE id = ${connected.channelAccountId}`;
      }
      const rawBody = JSON.stringify({
        object: 'instagram',
        entry: accounts.map((connected, index) => ({
          id: connected.instagramUserId,
          time: ENTRY_TIME_SECONDS,
          changes: [
            {
              field: 'comments',
              value: {
                id: `1800000000000010${index + 1}`,
                from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
                text: 'Price please?',
              },
            },
          ],
        })),
      });

      const response = await deliver({ rawBody });

      expect(response.statusCode).toBe(200);
      const events = await storedEvents(team.organization.id);
      expect(
        events
          .map(({ instagram_user_id, event_key }) => ({ instagram_user_id, event_key }))
          .sort((left, right) => left.event_key.localeCompare(right.event_key)),
      ).toEqual(
        accounts.map((connected, index) => ({
          instagram_user_id: connected.instagramUserId,
          event_key: `comment:1800000000000010${index + 1}`,
        })),
      );
      // Each account's events reach the intake: one comments intake job per account.
      const processingJobs = await processingQueue.getJobs(['waiting', 'delayed', 'prioritized']);
      expect(
        new Set(
          processingJobs
            .filter((job) => job.data.organizationPublicId === team.organization.public_id)
            .map((job) => job.data.channelAccountPublicId),
        ),
      ).toEqual(new Set(accounts.map((connected) => connected.channelAccountPublicId)));
    });

    describe('a delivery of 1,000 entries of one account (fix-webhook-intake-load, TB-28)', () => {
      const ENTRY_COUNT = 1000;

      /** Entry `index`: a comment (even) or a DM (odd) of the contact, one item each, as Meta batches them. */
      function manyEntriesBody(): string {
        return JSON.stringify({
          object: 'instagram',
          entry: Array.from({ length: ENTRY_COUNT }, (_, index) =>
            index % 2 === 0
              ? {
                  id: account.instagramUserId,
                  time: ENTRY_TIME_SECONDS,
                  changes: [
                    {
                      field: 'comments',
                      value: {
                        id: `1810000000${String(index).padStart(5, '0')}`,
                        from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
                        text: 'Price please?',
                      },
                    },
                  ],
                }
              : {
                  id: account.instagramUserId,
                  time: ENTRY_TIME_SECONDS,
                  messaging: [
                    {
                      sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
                      recipient: { id: account.instagramUserId },
                      timestamp: ITEM_TIME_MILLISECONDS,
                      message: { mid: `m_many_${index}`, text: 'hello' },
                    },
                  ],
                },
          ),
        });
      }

      /** The event key entry `index` of {@link manyEntriesBody} carries. */
      function manyEntriesKey(index: number): string {
        return index % 2 === 0
          ? `comment:1810000000${String(index).padStart(5, '0')}`
          : `message:m_many_${index}`;
      }

      it('stores all 1,000 events once, in delivery order, in at most 4 store units, and answers OK fast', async () => {
        const eventService = app.appDomain.instagramWebhookEventService;
        const store = vi.spyOn(eventService, 'recordReceivedEvents');
        try {
          const startedAt = performance.now();
          const response = await deliver({ rawBody: manyEntriesBody() });
          const elapsedMilliseconds = performance.now() - startedAt;

          expect(response.statusCode).toBe(200);
          // One store unit (its key insert and its event insert) per batch of up to 250 events —
          // not one per entry (1,000 before the fix).
          expect(store.mock.calls.length).toBeLessThanOrEqual(4);
          expect(elapsedMilliseconds).toBeLessThan(5000);
          const events = await storedEvents(team.organization.id);
          expect(events).toHaveLength(ENTRY_COUNT);
          expect(events.map((event) => event.event_key)).toEqual(
            Array.from({ length: ENTRY_COUNT }, (_, index) => manyEntriesKey(index)),
          );
          expect(new Set(events.map((event) => event.status))).toEqual(new Set(['received']));
        } finally {
          store.mockRestore();
        }
      });

      it('the same delivery again stores nothing new and answers OK', async () => {
        const rawBody = manyEntriesBody();

        expect((await deliver({ rawBody })).statusCode).toBe(200);
        const repeat = await deliver({ rawBody });

        expect(repeat.statusCode).toBe(200);
        expect(await storedEvents(team.organization.id)).toHaveLength(ENTRY_COUNT);
      });
    });

    it('one entry the database refuses inside an account’s batch: the account’s other entries stored, 500 (D53, fix-webhook-intake-load)', async () => {
      const commentEntry = (commentId: string) => ({
        id: account.instagramUserId,
        time: ENTRY_TIME_SECONDS,
        changes: [
          {
            field: 'comments',
            value: { id: commentId, from: { id: TEST_CONTACT_INSTAGRAM_USER_ID }, text: 'Hi' },
          },
        ],
      });
      const rawBody = JSON.stringify({
        object: 'instagram',
        entry: [commentEntry('1800005'), commentEntry('1800006'), commentEntry('1800007')],
      });
      const eventService = app.appDomain.instagramWebhookEventService;
      const recordReceivedEvents = eventService.recordReceivedEvents.bind(eventService);
      const store = vi
        .spyOn(eventService, 'recordReceivedEvents')
        .mockImplementation(async (input) => {
          if (input.events.some((event) => event.eventKey === 'comment:1800006')) {
            throw new Error('the database refused this insert');
          }
          return recordReceivedEvents(input);
        });
      try {
        const response = await deliver({ rawBody });

        expect(response.statusCode).toBe(500);
        expect(
          (await storedEvents(team.organization.id)).map(({ event_key }) => event_key),
        ).toEqual(['comment:1800005', 'comment:1800007']);
      } finally {
        store.mockRestore();
      }
    });

    it('a repeat delivery stores nothing new and still answers OK', async () => {
      const rawBody = deliveryBody();

      const first = await deliver({ rawBody });
      const repeat = await deliver({ rawBody });

      expect(first.statusCode).toBe(200);
      expect(repeat.statusCode).toBe(200);
      expect(repeat.body).toBe('OK');
      expect(await storedEvents(team.organization.id)).toHaveLength(1);
    });

    it('a later delivery adds only its new events', async () => {
      await deliver({ rawBody: deliveryBody() });
      const later = deliveryBody({
        changes: [
          {
            field: 'comments',
            value: { id: '18000000000000001', from: { id: TEST_CONTACT_INSTAGRAM_USER_ID } },
          },
          {
            field: 'comments',
            value: { id: '18000000000000002', from: { id: TEST_CONTACT_INSTAGRAM_USER_ID } },
          },
        ],
      });

      await deliver({ rawBody: later });

      expect((await storedEvents(team.organization.id)).map((event) => event.event_key)).toEqual([
        'comment:18000000000000001',
        'comment:18000000000000002',
      ]);
    });

    it('saves each kind as 5.A.10 says: own comment skipped, a mention, a hand-typed echo, a reaction, a read receipt and an edit received (WH8, WHC5; the inbox R11)', async () => {
      const rawBody = deliveryBody({
        changes: [
          {
            field: 'comments',
            value: { id: '18000000000000003', from: { id: account.instagramUserId } },
          },
          { field: 'mentions', value: { media_id: '1' } },
        ],
        messaging: [
          {
            sender: { id: account.instagramUserId },
            recipient: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
            message: { mid: 'm_echo', is_echo: true },
          },
          { sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID }, read: { mid: 'm_echo' } },
          {
            sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
            timestamp: ITEM_TIME_MILLISECONDS,
            reaction: { mid: 'm_echo', action: 'react' },
          },
          {
            sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
            message_edit: { mid: 'm_echo', num_edit: 1 },
          },
        ],
      });

      await deliver({ rawBody });

      const events = await storedEvents(team.organization.id);
      expect(
        events.map(({ event_kind, skip_reason, status }) => ({ event_kind, skip_reason, status })),
      ).toEqual([
        { event_kind: 'comment', skip_reason: 'own_comment', status: 'skipped' },
        // A `mentions` change is a mention (feat-instagram-engage R6, WC-3) — received for intake.
        { event_kind: 'mention', skip_reason: null, status: 'received' },
        // Not one of our sent messages (the own-message lookup, R19) — the owner's quiet time.
        { event_kind: 'echo', skip_reason: null, status: 'received' },
        // Her read receipt and her edit go to the team inbox (CV9, WC-2 — R11).
        { event_kind: 'seen', skip_reason: null, status: 'received' },
        { event_kind: 'reaction', skip_reason: null, status: 'received' },
        { event_kind: 'edit', skip_reason: null, status: 'received' },
      ]);
    });

    it('saves nothing for the echo of our own sent message, found by its Meta id (WH9 step 3, WHQ1, P62, AC-16.3)', async () => {
      const contact = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        instagram_user_id: TEST_CONTACT_INSTAGRAM_USER_ID,
      });
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        channelAccountId: account.channelAccountId,
      });
      const run = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channelAccountId,
        status: 'sent',
        reason: null,
        sent_at: new Date(),
        instagram_message_id: 'm_ours',
      });
      const echoOf = (mid: string) => ({
        sender: { id: account.instagramUserId },
        recipient: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
        timestamp: ITEM_TIME_MILLISECONDS,
        message: { mid, is_echo: true },
      });

      await deliver({
        rawBody: deliveryBody({ changes: [], messaging: [echoOf('m_ours'), echoOf('m_hand')] }),
      });

      const events = await storedEvents(team.organization.id);
      expect(events.map(({ event_kind, event_key }) => [event_kind, event_key])).toEqual([
        ['echo', expect.stringContaining('m_hand')],
      ]);
    });

    it('saves the new kinds received: a Live comment, a story mention, a shared post, a starter tap, a referral (WH8)', async () => {
      const contact = { id: TEST_CONTACT_INSTAGRAM_USER_ID };
      const rawBody = deliveryBody({
        changes: [
          {
            field: 'live_comments',
            value: { id: '18000000000000077', from: contact, media: { id: '1790000000001' } },
          },
        ],
        messaging: [
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            message: { mid: 'm_mention', attachments: [{ type: 'story_mention', payload: {} }] },
          },
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            message: { mid: 'm_share', attachments: [{ type: 'share', payload: {} }] },
          },
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            postback: { mid: 'm_starter', payload: 'starter:prices' },
          },
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            referral: { ref: 'summer', source: 'SHORTLINK' },
          },
        ],
      });

      await deliver({ rawBody });

      expect(
        (await storedEvents(team.organization.id)).map(({ event_kind, status }) => [
          event_kind,
          status,
        ]),
      ).toEqual([
        ['live_comment', 'received'],
        ['story_mention', 'received'],
        ['shared_post', 'received'],
        ['ice_breaker', 'received'],
        ['referral', 'received'],
      ]);
    });

    it('saves Meta docs’ corner cases as their kind says: a Unified Login comment by `comment_id` received; unsupported media, a handoff notice and an unreact skipped (webhook gaps 1, 5, 6)', async () => {
      const contact = { id: TEST_CONTACT_INSTAGRAM_USER_ID };
      const rawBody = deliveryBody({
        changes: [
          {
            field: 'comments',
            value: {
              from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
              comment_id: '18000000000000088',
              text: 'price?',
              media: { id: '1790000000001' },
            },
          },
        ],
        messaging: [
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            message: { mid: 'm_unsupported', is_unsupported: true },
          },
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            message: { mid: 'm_handoff', admin_text: 'Handed off', handoff_reason: 'other' },
          },
          {
            sender: contact,
            timestamp: ITEM_TIME_MILLISECONDS,
            reaction: { mid: 'm_text', action: 'unreact' },
          },
        ],
      });

      await deliver({ rawBody });

      expect(
        (await storedEvents(team.organization.id)).map(
          ({ event_kind, event_key, skip_reason, status }) => ({
            event_kind,
            event_key,
            skip_reason,
            status,
          }),
        ),
      ).toEqual([
        {
          event_kind: 'comment',
          event_key: 'comment:18000000000000088',
          skip_reason: null,
          status: 'received',
        },
        {
          event_kind: 'unknown',
          event_key: 'unsupported:m_unsupported',
          skip_reason: 'unsupported',
          status: 'skipped',
        },
        {
          event_kind: 'unknown',
          event_key: 'handoff:m_handoff',
          skip_reason: 'unsupported',
          status: 'skipped',
        },
        {
          event_kind: 'reaction',
          event_key: `reaction:m_text:unreact:${ITEM_TIME_MILLISECONDS}`,
          skip_reason: 'unsupported',
          status: 'skipped',
        },
      ]);
    });

    it('an event whose Meta time is over 8 days old saves nothing — the replay guard (WH9 step 5)', async () => {
      const nineDaysAgoSeconds = Math.floor(Date.now() / 1000) - 9 * 24 * 3600;
      const rawBody = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: account.instagramUserId,
            time: nineDaysAgoSeconds,
            changes: [
              {
                field: 'comments',
                value: { id: '18000000000000099', from: { id: TEST_CONTACT_INSTAGRAM_USER_ID } },
              },
            ],
          },
        ],
      });

      const response = await deliver({ rawBody });

      expect(response.statusCode).toBe(200);
      expect(await countAllEvents()).toBe(0);
    });

    it('a save over its 3 s answers 503, keeps nothing, and Meta’s next delivery saves once (WH2, AC-16.5)', async () => {
      const rawBody = deliveryBody();

      const slow = await withOperatorTransaction(async (transaction) => {
        // Every insert into the key table waits behind this lock until the unit's time runs out.
        await transaction`LOCK TABLE app.instagram_webhook_event_keys IN SHARE MODE`;
        return deliver({ rawBody });
      });

      expect(slow.statusCode).toBe(503);
      expect(await countAllEvents()).toBe(0);
      const repeat = await deliver({ rawBody });
      expect(repeat.statusCode).toBe(200);
      expect(await storedEvents(team.organization.id)).toHaveLength(1);
    }, 20_000);

    describe('a store killed as a deadlock victim (fix-webhook-deadlock-answer, TB-27)', () => {
      /** What the store throws when Postgres picks it as the deadlock victim (Drizzle-wrapped). */
      const deadlock = () =>
        Object.assign(new Error('Database query failed (SQLSTATE 40P01)'), {
          cause: Object.assign(new Error('deadlock detected'), { code: '40P01' }),
        });

      it('once: tried again in the request — 200 and the event stored once', async () => {
        const store = vi
          .spyOn(app.appDomain.instagramWebhookEventService, 'recordReceivedEvents')
          .mockRejectedValueOnce(deadlock());
        try {
          const response = await deliver({ rawBody: deliveryBody() });

          expect(response.statusCode).toBe(200);
          expect(store).toHaveBeenCalledTimes(2);
          expect(await storedEvents(team.organization.id)).toHaveLength(1);
        } finally {
          store.mockRestore();
        }
      });

      it('twice: 503 with Retry-After — never 409 — nothing kept, and the next delivery saves once', async () => {
        const rawBody = deliveryBody();
        const store = vi
          .spyOn(app.appDomain.instagramWebhookEventService, 'recordReceivedEvents')
          .mockRejectedValueOnce(deadlock())
          .mockRejectedValueOnce(deadlock());
        let refused: InjectHttpResult;
        try {
          refused = await deliver({ rawBody });
        } finally {
          store.mockRestore();
        }

        expect(refused.statusCode).toBe(503);
        expect(refused.headers['retry-after']).toBe('1');
        expect(await countAllEvents()).toBe(0);
        const repeat = await deliver({ rawBody });
        expect(repeat.statusCode).toBe(200);
        expect(await storedEvents(team.organization.id)).toHaveLength(1);
      });
    });

    describe('an entry the database refuses for its data (fix-webhook-poison-entry)', () => {
      /** What the store throws when Postgres refuses a value (Drizzle-wrapped, SQLSTATE 22P05). */
      const refusal = () =>
        Object.assign(new Error('Database query failed (SQLSTATE 22P05)'), {
          cause: Object.assign(new Error('unsupported Unicode escape sequence'), { code: '22P05' }),
        });
      const commentChange = (id: string) => ({
        field: 'comments',
        value: { id, from: { id: TEST_CONTACT_INSTAGRAM_USER_ID }, text: 'Price please?' },
      });
      const twoEntries = () =>
        JSON.stringify({
          object: 'instagram',
          entry: [
            {
              id: account.instagramUserId,
              time: ENTRY_TIME_SECONDS,
              changes: [commentChange('18000000000000011')],
            },
            {
              id: account.instagramUserId,
              time: ENTRY_TIME_SECONDS,
              changes: [commentChange('18000000000000012')],
            },
          ],
        });

      it('is given up: 200, the other entry stored once, and a redelivery answers 200 again (AC-1, AC-3)', async () => {
        const eventService = app.appDomain.instagramWebhookEventService;
        const recordReceivedEvents = eventService.recordReceivedEvents.bind(eventService);
        const store = vi
          .spyOn(eventService, 'recordReceivedEvents')
          .mockImplementation(async (input) => {
            if (input.events.some((event) => event.eventKey === 'comment:18000000000000012')) {
              throw refusal();
            }
            return recordReceivedEvents(input);
          });
        try {
          const rawBody = twoEntries();
          const first = await deliver({ rawBody });
          const again = await deliver({ rawBody });

          expect(first.statusCode).toBe(200);
          expect(again.statusCode).toBe(200);
          expect(
            (await storedEvents(team.organization.id)).map((event) => event.event_key),
          ).toEqual(['comment:18000000000000011']);
        } finally {
          store.mockRestore();
        }
      });
    });

    describe('two deliveries of one account take one lock order — keys, then the account row (fix-store-lock-order)', () => {
      /** A promise with its resolve handed out — the race's two signals. */
      function signal(): { promise: Promise<void>; resolve: () => void } {
        let resolve = () => {};
        const promise = new Promise<void>((resolvePromise) => {
          resolve = resolvePromise;
        });
        return { promise, resolve };
      }

      it('a delivery whose seen mark is due and one already holding the shared key never deadlock: both 200, no lock retry, each event stored once', async () => {
        // Both account writes due: the seen mark (never written) and the last-event stamp (never).
        await operatorQuery`
          UPDATE app.instagram_accounts
          SET messages_webhook_seen_at = NULL, last_event_received_at = NULL
          WHERE id = ${account.id}`;
        const sharedComment = {
          field: 'comments',
          value: {
            id: '18000000000000777',
            from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
            text: 'Price please?',
          },
        };
        // A: a messaging item (its seen mark due) and the shared comment; B: the shared comment alone.
        const bodyOfA = deliveryBody({
          changes: [sharedComment],
          messaging: [
            {
              sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
              recipient: { id: account.instagramUserId },
              timestamp: ITEM_TIME_MILLISECONDS,
              message: { mid: 'm_lock_order', text: 'hi' },
            },
          ],
        });
        const bodyOfB = deliveryBody({ changes: [sharedComment] });

        const eventService = app.appDomain.instagramWebhookEventService;
        const originalStore = eventService.recordReceivedEvents.bind(eventService);
        const aAtItsKeys = signal();
        const bHoldsItsKeys = signal();
        // Counted here: mockRestore() below clears the spy's own record.
        let storeCallCount = 0;
        // A waits just before its key locks until B holds the shared key. Whatever A locked
        // before that point (on the old order: its account row) is what B then queues on.
        const store = vi
          .spyOn(eventService, 'recordReceivedEvents')
          .mockImplementation(async (input) => {
            storeCallCount += 1;
            const isDeliveryA = input.events.some((event) => event.eventKind !== 'comment');
            if (isDeliveryA) {
              aAtItsKeys.resolve();
              await bHoldsItsKeys.promise;
            }
            return originalStore(input);
          });
        // B reaches its last-event stamp holding its key locks (WH7) and the shared key's row.
        const originalStamp = InstagramAccountRepository.prototype.recordEventReceived;
        const stamp = vi
          .spyOn(InstagramAccountRepository.prototype, 'recordEventReceived')
          .mockImplementation(function (this: InstagramAccountRepository, input) {
            bHoldsItsKeys.resolve();
            return originalStamp.call(this, input);
          });
        let responses: InjectHttpResult[];
        try {
          const deliveryA = deliver({ rawBody: bodyOfA });
          await aAtItsKeys.promise;
          const deliveryB = deliver({ rawBody: bodyOfB });
          responses = await Promise.all([deliveryA, deliveryB]);
        } finally {
          store.mockRestore();
          stamp.mockRestore();
        }

        expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
        // One store call per delivery: a 40P01 would have made the receiver run one again.
        expect(storeCallCount).toBe(2);
        const events = await storedEvents(team.organization.id);
        expect(events.map((event) => event.event_key).sort()).toEqual(
          ['comment:18000000000000777', 'message:m_lock_order'].sort(),
        );
        const [row] = await operatorQuery<
          Array<{ messages_webhook_seen_at: Date | null; last_event_received_at: Date | null }>
        >`
          SELECT messages_webhook_seen_at, last_event_received_at
          FROM app.instagram_accounts WHERE id = ${account.id}`;
        expect(row?.messages_webhook_seen_at).not.toBeNull();
        expect(row?.last_event_received_at).not.toBeNull();
      }, 20_000);
    });

    describe('every unit inserts its event keys in one sorted order (fix-lock-order-upkeep-keys)', () => {
      const savedScaledSweeps = env.SCALED_SWEEPS_ENABLED;

      it('with SCALED_SWEEPS_ENABLED off, a delivery listing its keys in the opposite order to another unit never deadlocks: 200, no lock retry, each key once', async () => {
        // Off: no sorted key locks before the insert — the insert's own order is the lock order.
        env.SCALED_SWEEPS_ENABLED = false;
        const [accountRow] = await operatorQuery<Array<{ channel_account_id: number }>>`
          SELECT channel_account_id FROM app.instagram_accounts WHERE id = ${account.id}`;
        const channelAccountId = accountRow?.channel_account_id as number;
        const eventDay = new Date(ENTRY_TIME_SECONDS * 1000).toISOString().slice(0, 10);
        const firstKey = 'comment:18000000000000881';
        const secondKey = 'comment:18000000000000882';
        const comment = (id: string) => ({
          field: 'comments',
          value: {
            id,
            from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
            text: 'Price please?',
          },
        });
        const eventService = app.appDomain.instagramWebhookEventService;
        const originalStore = eventService.recordReceivedEvents.bind(eventService);
        // Counted here: mockRestore() below clears the spy's own record.
        let storeCallCount = 0;
        const store = vi
          .spyOn(eventService, 'recordReceivedEvents')
          .mockImplementation(async (input) => {
            storeCallCount += 1;
            return originalStore(input);
          });
        // The other unit inserts in the sorted order: the first key, then (below) the second.
        const otherUnit = await getOperatorPool().connect();
        let response: InjectHttpResult;
        try {
          await otherUnit.query('BEGIN');
          const keyInsert = (eventKey: string) =>
            otherUnit.query(
              `INSERT INTO app.instagram_webhook_event_keys (organization_id, channel_account_id, event_key, event_day)
               VALUES ($1, $2, $3, $4::date)`,
              [team.organization.id, channelAccountId, eventKey, eventDay],
            );
          await keyInsert(firstKey);
          const otherPid = (
            await otherUnit.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
          ).rows[0]?.pid as number;
          // The delivery lists the second key first.
          const delivery = deliver({
            rawBody: deliveryBody({
              changes: [comment('18000000000000882'), comment('18000000000000881')],
            }),
          });
          // Until the delivery's insert waits on the other unit's first key.
          const deadline = Date.now() + 5_000;
          let sawWait = false;
          while (Date.now() < deadline && !sawWait) {
            const [row] = await operatorQuery<Array<{ waiting: number }>>`
              SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND pid <> ${otherPid} AND datname = current_database()`;
            sawWait = (row?.waiting ?? 0) > 0;
            if (!sawWait) await new Promise((resolve) => setTimeout(resolve, 20));
          }
          // The race happened: the delivery waited on the other unit's key.
          expect(sawWait).toBe(true);
          await keyInsert(secondKey);
          await otherUnit.query('COMMIT');
          response = await delivery;
        } finally {
          await otherUnit.query('ROLLBACK').catch(() => undefined);
          otherUnit.release();
          store.mockRestore();
          env.SCALED_SWEEPS_ENABLED = savedScaledSweeps;
        }

        expect(response.statusCode).toBe(200);
        // One store call: a 40P01 would have made the receiver run it again.
        expect(storeCallCount).toBe(1);
        const keys = await operatorQuery<Array<{ event_key: string; count: number }>>`
          SELECT event_key, count(*)::int AS count FROM app.instagram_webhook_event_keys
          WHERE organization_id = ${team.organization.id} AND event_key IN (${firstKey}, ${secondKey})
          GROUP BY event_key ORDER BY event_key`;
        expect(keys).toEqual([
          { event_key: firstKey, count: 1 },
          { event_key: secondKey, count: 1 },
        ]);
      }, 20_000);
    });

    it('with the automation switch off, a comment is still saved received for the comment inbox (IC1)', async () => {
      await setAutomationEnabled(false);

      await deliver({ rawBody: deliveryBody() });

      expect(await storedEvents(team.organization.id)).toMatchObject([
        { status: 'received', skip_reason: null },
      ]);
    });

    it('with the automation switch off, a DM is still saved received for the team inbox (I-D22)', async () => {
      await setAutomationEnabled(false);

      await deliver({
        rawBody: deliveryBody({
          changes: [],
          messaging: [
            {
              sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
              recipient: { id: account.instagramUserId },
              timestamp: Date.now(),
              message: { mid: 'm_switch_off', text: 'Hello?' },
            },
          ],
        }),
      });

      expect(await storedEvents(team.organization.id)).toMatchObject([
        { status: 'received', skip_reason: null },
      ]);
    });

    it('a direct message clears the missing-messages flag and marks the account seen; a comment alone does not (P358)', async () => {
      await operatorQuery`
        UPDATE app.instagram_accounts
        SET webhook_subscribed_at = now() - interval '2 days',
            messages_webhook_missing_at = now() - interval '1 hour'
        WHERE id = ${account.id}`;
      const readMarks = async () => {
        const [row] = await operatorQuery<
          Array<{ messages_webhook_seen_at: Date | null; messages_webhook_missing_at: Date | null }>
        >`
          SELECT messages_webhook_seen_at, messages_webhook_missing_at
          FROM app.instagram_accounts WHERE id = ${account.id}`;
        return row;
      };

      expect((await deliver({ rawBody: deliveryBody() })).statusCode).toBe(200);
      expect(await readMarks()).toMatchObject({ messages_webhook_seen_at: null });
      expect((await readMarks())?.messages_webhook_missing_at).toBeInstanceOf(Date);

      const response = await deliver({
        rawBody: deliveryBody({
          changes: [],
          messaging: [
            {
              sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
              recipient: { id: account.instagramUserId },
              timestamp: ITEM_TIME_MILLISECONDS,
              message: { mid: 'm_page_less_fixed', text: 'hello again' },
            },
          ],
        }),
      });
      expect(response.statusCode).toBe(200);
      const marks = await readMarks();
      expect(marks?.messages_webhook_missing_at).toBeNull();
      expect(marks?.messages_webhook_seen_at).toBeInstanceOf(Date);
    });

    it("a Meta Business Agent hand-off notice records the account's routing fact and stays skipped (feat-never-silent RG3)", async () => {
      const response = await deliver({
        rawBody: deliveryBody({
          changes: [],
          messaging: [
            {
              sender: { id: TEST_CONTACT_INSTAGRAM_USER_ID },
              recipient: { id: account.instagramUserId },
              timestamp: ITEM_TIME_MILLISECONDS,
              message: {
                mid: 'm_handoff_notice',
                admin_text: 'Conversation handed off',
                handoff_reason: 'human_requested',
              },
            },
          ],
        }),
      });
      expect(response.statusCode).toBe(200);
      const [row] = await operatorQuery<
        Array<{ routing_owned_elsewhere_at: Date | null; last_handoff_reason: string | null }>
      >`
        SELECT routing_owned_elsewhere_at, last_handoff_reason
        FROM app.instagram_accounts WHERE id = ${account.id}`;
      expect(row?.routing_owned_elsewhere_at?.getTime()).toBe(ITEM_TIME_MILLISECONDS);
      expect(row?.last_handoff_reason).toBe('human_requested');
      expect(await storedEvents(team.organization.id)).toMatchObject([
        { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported' },
      ]);
    });

    it('an error account’s comment is saved received — it waits in its stopped lanes (WH3)', async () => {
      await setConnectionStatus('error');

      await deliver({ rawBody: deliveryBody() });

      expect(await storedEvents(team.organization.id)).toMatchObject([
        { event_kind: 'comment', status: 'received', skip_reason: null },
      ]);
    });

    it('an account no team holds: OK, nothing stored (WH4)', async () => {
      const response = await deliver({
        rawBody: deliveryBody({ instagramUserId: '17841499999999999' }),
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('OK');
      expect(await countAllEvents()).toBe(0);
    });

    it('a revoked account: OK, nothing stored (WH4)', async () => {
      await setConnectionStatus('revoked');

      const response = await deliver({ rawBody: deliveryBody() });

      expect(response.statusCode).toBe(200);
      expect(await countAllEvents()).toBe(0);
    });

    it('an entry without an Instagram user id is dropped; the others are stored', async () => {
      const rawBody = JSON.stringify({
        object: 'instagram',
        entry: [
          {
            changes: [
              {
                field: 'comments',
                value: { id: '1', from: { id: TEST_CONTACT_INSTAGRAM_USER_ID } },
              },
            ],
          },
          JSON.parse(deliveryBody()).entry[0],
        ],
      });

      const response = await deliver({ rawBody });

      expect(response.statusCode).toBe(200);
      expect(await storedEvents(team.organization.id)).toHaveLength(1);
    });

    describe('text Postgres refuses, and an entry that cannot be stored (D53)', () => {
      const POISONED_TEXT = 'Price\u0000 please? \udead';

      /** One entry: a comment whose id and text are given, on the account `instagramUserId`. */
      function commentEntry({
        instagramUserId,
        commentId,
        text = 'Price please?',
      }: {
        instagramUserId: string;
        commentId: string;
        text?: string;
      }) {
        return {
          id: instagramUserId,
          time: ENTRY_TIME_SECONDS,
          changes: [
            {
              field: 'comments',
              value: {
                id: commentId,
                from: { id: TEST_CONTACT_INSTAGRAM_USER_ID, username: 'acme_customer' },
                text,
              },
            },
          ],
        };
      }

      it('stores a poisoned entry cleaned, and the next organization’s beside it', async () => {
        const otherTeam = await createInstagramTeam();
        const otherAccount = await insertTestInstagramAccount(otherTeam.organization.id);
        // JSON.stringify writes both characters as escapes — the bytes Meta would sign and send.
        const rawBody = JSON.stringify({
          object: 'instagram',
          entry: [
            commentEntry({
              instagramUserId: account.instagramUserId,
              commentId: '1800\u0000001',
              text: POISONED_TEXT,
            }),
            commentEntry({ instagramUserId: otherAccount.instagramUserId, commentId: '1800002' }),
          ],
        });
        expect(rawBody).toContain('\\u0000');

        const response = await deliver({ rawBody });

        expect(response.statusCode).toBe(200);
        expect(
          (await storedEvents(team.organization.id)).map(({ event_key }) => event_key),
        ).toEqual(['comment:1800001']);
        const [stored] = await operatorQuery<Array<{ text: string }>>`
          SELECT payload #>> '{value,text}' AS text FROM app.instagram_webhook_events
          WHERE organization_id = ${team.organization.id}`;
        expect(stored?.text).toBe('Price please? \ufffd');
        expect(
          (await storedEvents(otherTeam.organization.id)).map(({ event_key }) => event_key),
        ).toEqual(['comment:1800002']);

        // Cleaned the same way again, so a repeat dedupes on the cleaned key.
        expect((await deliver({ rawBody })).statusCode).toBe(200);
        expect(await countAllEvents()).toBe(2);
      });

      it('an entry the database refuses: the others stored, 500 — and Meta’s retry stores it', async () => {
        const otherTeam = await createInstagramTeam();
        const otherAccount = await insertTestInstagramAccount(otherTeam.organization.id);
        const rawBody = JSON.stringify({
          object: 'instagram',
          entry: [
            commentEntry({ instagramUserId: account.instagramUserId, commentId: '1800003' }),
            commentEntry({ instagramUserId: otherAccount.instagramUserId, commentId: '1800004' }),
          ],
        });
        const eventService = app.appDomain.instagramWebhookEventService;
        const recordReceivedEvents = eventService.recordReceivedEvents.bind(eventService);
        // Refuse the first account's entry by its comment, not by call order: the store runs the
        // accounts' entries at once (P253), so either may reach the database first.
        let refused = false;
        const store = vi
          .spyOn(eventService, 'recordReceivedEvents')
          .mockImplementation(async (input) => {
            const isFirstAccount = JSON.stringify(input.events).includes('1800003');
            if (isFirstAccount && !refused) {
              refused = true;
              throw new Error('the database refused this insert');
            }
            return recordReceivedEvents(input);
          });
        try {
          const response = await deliver({ rawBody });

          expect(response.statusCode).toBe(500);
          expect(await storedEvents(team.organization.id)).toEqual([]);
          expect(
            (await storedEvents(otherTeam.organization.id)).map(({ event_key }) => event_key),
          ).toEqual(['comment:1800004']);
        } finally {
          store.mockRestore();
        }

        const retry = await deliver({ rawBody });

        expect(retry.statusCode).toBe(200);
        expect(
          (await storedEvents(team.organization.id)).map(({ event_key }) => event_key),
        ).toEqual(['comment:1800003']);
        expect(await storedEvents(otherTeam.organization.id)).toHaveLength(1);
      });
    });

    it.each([
      ['not JSON', 'this is not json'],
      ['about another object', JSON.stringify({ object: 'page', entry: [] })],
      ['without entries', JSON.stringify({ object: 'instagram' })],
    ])('a signed body %s: OK, nothing stored (WH10)', async (_label, rawBody) => {
      const response = await deliver({ rawBody });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe('OK');
      expect(await countAllEvents()).toBe(0);
    });

    it("stores one organization's events only under that organization", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertTestInstagramAccount(otherTeam.organization.id);

      await deliver({ rawBody: deliveryBody({ instagramUserId: otherAccount.instagramUserId }) });

      expect(await storedEvents(team.organization.id)).toHaveLength(0);
      expect(await storedEvents(otherTeam.organization.id)).toHaveLength(1);
    });
  });

  describe('the Stripe receiver still verifies through the shared raw-body registry (WH2)', () => {
    const STRIPE_WEBHOOK_PATH = testApiPath('/billing/webhook');

    it('accepts a correctly signed Stripe event (200)', async () => {
      const webhookSigningSecret = getEnv().STRIPE_WEBHOOK_SECRET ?? '';
      const rawPayload = JSON.stringify({
        id: `evt_shared_registry_${Date.now()}`,
        object: 'event',
        type: 'customer.created',
        created: Math.floor(Date.now() / 1000),
        data: { object: { id: 'cus_shared_registry', object: 'customer' } },
      });

      const response = await injectRoute(app, {
        method: 'POST',
        url: STRIPE_WEBHOOK_PATH,
        headers: {
          'content-type': 'application/json',
          'stripe-signature': buildStripeWebhookTestSignatureHeader({
            rawPayload,
            webhookSigningSecret,
          }),
        },
        payload: Buffer.from(rawPayload),
      });

      expect(response.statusCode, response.body).toBe(200);
    });

    it('still answers 400 for a signed body that is not JSON', async () => {
      const webhookSigningSecret = getEnv().STRIPE_WEBHOOK_SECRET ?? '';
      const rawPayload = 'not json at all';

      const response = await injectRoute(app, {
        method: 'POST',
        url: STRIPE_WEBHOOK_PATH,
        headers: {
          'content-type': 'application/json',
          'stripe-signature': buildStripeWebhookTestSignatureHeader({
            rawPayload,
            webhookSigningSecret,
          }),
        },
        payload: Buffer.from(rawPayload),
      });

      expect(response.statusCode).toBe(400);
    });

    it('does not keep the raw body for the Instagram header on the Stripe route', async () => {
      const rawPayload = JSON.stringify({ id: 'evt_wrong_header', object: 'event' });

      const response = await injectRoute(app, {
        method: 'POST',
        url: STRIPE_WEBHOOK_PATH,
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signatureFor(rawPayload),
        },
        payload: Buffer.from(rawPayload),
      });

      expect(response.statusCode).toBe(400);
    });
  });
});
