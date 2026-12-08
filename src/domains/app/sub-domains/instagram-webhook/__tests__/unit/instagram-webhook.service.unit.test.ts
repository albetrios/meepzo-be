import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, ServiceUnavailableError, ValidationError } from '@/shared/errors/index.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramWebhookAccountState } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import type { NewInstagramWebhookEvent } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import type { InstagramWebhookIntakeEnqueue } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';

const mockEnvironment = vi.hoisted(() => ({
  META_WEBHOOK_VERIFY_TOKEN: 'unit-test-verify-token-of-thirty-two-chars' as string | undefined,
  // Off here — today's first-come store; the fair store's tests turn it on (WH3).
  FAIR_SENDING_ENABLED: false,
  DATABASE_POOL_MAX: 80,
}));
const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
const recordUnknownAccountEntry = vi.hoisted(() => vi.fn());
const recordEntryStoreRefused = vi.hoisted(() => vi.fn());
const openedScopes = vi.hoisted(() => [] as unknown[]);

vi.mock('@/shared/config/env.config.js', () => ({ getEnv: () => mockEnvironment }));
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({ logger }));
vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', () => ({
  recordInstagramWebhookUnknownAccountEntry: recordUnknownAccountEntry,
  recordInstagramWebhookEntryStoreRefused: recordEntryStoreRefused,
  // The store limiter observes each wait (fix-instagram-pipeline-tuning T1).
  recordWorkerDatabaseSlotWait: () => undefined,
}));
vi.mock('@/infrastructure/database/contexts/database-context.js', () => ({
  PRINCIPAL_SCOPE: {
    VERIFIED: (identity: Record<string, unknown>) => ({ ...identity, source: 'verified' }),
  },
  withAppDatabaseContext: async ({
    scope,
    callback,
  }: {
    scope: unknown;
    callback: () => Promise<unknown>;
  }) => {
    openedScopes.push(scope);
    return callback();
  },
}));

const { InstagramWebhookService } = await import(
  '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.service.js'
);

/**
 * The Instagram webhook receiver's service (routes-final § 4.A, WH7, WH10) with its collaborators
 * faked: the subscription check, and the store of a delivery — what is read, resolved, classified,
 * stored and logged, and R14's enqueue hook. The database-backed path is the integration suite's.
 */

const INSTAGRAM_USER_ID = '17841400000000001';
const ORGANIZATION_PUBLIC_ID = 'org_aaaaaaaaaaaaaaaaaaaaa';
const CONTACT_ID = '17841400000000777';
const REQUEST_ID = 'req-instagram-service';

function accountState(
  overrides: Partial<InstagramWebhookAccountState> = {},
): InstagramWebhookAccountState {
  return {
    instagramAccount: { organizationId: 7, instagramAccountId: 11 },
    channelAccountId: 13,
    instagramAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
    instagramUserId: INSTAGRAM_USER_ID,
    connectionStatus: 'connected',
    isAutomationEnabled: true,
    messagesWebhookSeenAt: new Date(),
    isMessagesWebhookMissing: false,
    ...overrides,
  };
}

function comment(id: string, text = 'Price please?') {
  return { field: 'comments', value: { id, from: { id: CONTACT_ID }, text } };
}

function delivery(entry: Record<string, unknown>[]): Record<string, unknown> {
  return { object: 'instagram', entry };
}

function setup({
  organizationPublicId = ORGANIZATION_PUBLIC_ID,
  account = accountState(),
  enqueue,
}: {
  organizationPublicId?: string | null;
  account?: InstagramWebhookAccountState | null;
  enqueue?: InstagramWebhookIntakeEnqueue;
} = {}) {
  let nextEventId = 100;
  const accountService = {
    resolveOrganizationPublicIdForInstagramUser: vi.fn(
      async (_instagramUserId: string): Promise<string | null> => organizationPublicId,
    ),
    findWebhookAccountState: vi.fn(async () => account),
    recordMessagesWebhookSeen: vi.fn(async () => true),
    recordRoutingOwnedElsewhere: vi.fn(async () => undefined),
  };
  const recordReceivedEvents = vi.fn(
    async ({ events }: { events: readonly NewInstagramWebhookEvent[] }) =>
      events.map((event) => ({
        id: nextEventId++,
        status: event.skipReason === null ? 'received' : 'skipped',
        event_key: event.eventKey,
        intake_group:
          event.eventKind === 'comment'
            ? 'comments'
            : event.eventKind === 'live_comment'
              ? 'live'
              : 'messages',
      })),
  );
  const eventService = {
    recordReceivedEvents,
    limitStoreStatementTime: vi.fn(async () => undefined),
  };
  const service = new InstagramWebhookService(
    accountService as unknown as InstagramAccountService,
    eventService as unknown as InstagramWebhookEventService,
    enqueue,
  );
  return { service, accountService, eventService };
}

/** The events the service handed to the store (the first call). */
function storedEvents(eventService: {
  recordReceivedEvents: ReturnType<typeof vi.fn>;
}): NewInstagramWebhookEvent[] {
  const firstCall = eventService.recordReceivedEvents.mock.calls[0]?.[0] as
    | { events: NewInstagramWebhookEvent[] }
    | undefined;
  if (firstCall === undefined) throw new Error('nothing was stored');
  return firstCall.events;
}

async function reasonOf(action: () => unknown): Promise<string | undefined> {
  try {
    await action();
  } catch (error) {
    return error instanceof AppError ? error.reason : undefined;
  }
  return undefined;
}

beforeEach(() => {
  mockEnvironment.META_WEBHOOK_VERIFY_TOKEN = 'unit-test-verify-token-of-thirty-two-chars';
  mockEnvironment.FAIR_SENDING_ENABLED = false;
  for (const log of Object.values(logger)) log.mockReset();
  recordUnknownAccountEntry.mockReset();
  recordEntryStoreRefused.mockReset();
  openedScopes.length = 0;
});

describe('verifySubscription (route 60, WH4)', () => {
  const check = {
    mode: 'subscribe',
    verifyToken: 'unit-test-verify-token-of-thirty-two-chars',
    challenge: '1158201444',
  };

  it('returns the challenge when the mode is subscribe and the token matches', () => {
    expect(setup().service.verifySubscription(check)).toBe('1158201444');
  });

  it.each([
    ['a wrong token', { ...check, verifyToken: 'unit-test-verify-token-of-thirty-two-charz' }],
    ['a token of another length', { ...check, verifyToken: 'short' }],
    ['a mode other than subscribe', { ...check, mode: 'unsubscribe' }],
  ])('refuses %s with 400 invalid_webhook_verify_token', async (_label, input) => {
    const { service } = setup();
    expect(() => service.verifySubscription(input)).toThrow(ValidationError);
    expect(await reasonOf(() => service.verifySubscription(input))).toBe(
      'invalid_webhook_verify_token',
    );
  });

  it('answers 503 instagram_webhook_not_configured without the setting — fails closed', async () => {
    mockEnvironment.META_WEBHOOK_VERIFY_TOKEN = undefined;
    const { service } = setup();
    expect(() => service.verifySubscription(check)).toThrow(ServiceUnavailableError);
    expect(await reasonOf(() => service.verifySubscription(check))).toBe(
      'instagram_webhook_not_configured',
    );
  });
});

describe('receiveDelivery — what is not read (WH10)', () => {
  it('a signed body that is not JSON stores nothing and leaves a warning', async () => {
    const { service, accountService, eventService } = setup();

    const result = await service.receiveDelivery({ body: undefined, requestId: REQUEST_ID });

    expect(result.ignoredBecause).toBe('unreadable_body');
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).not.toHaveBeenCalled();
    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      { requestId: REQUEST_ID },
      'instagram.webhook.unreadable_body',
    );
  });

  it('an object other than instagram stores nothing and leaves a warning', async () => {
    const { service, eventService } = setup();

    const result = await service.receiveDelivery({
      body: { object: 'page', entry: [{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }] },
      requestId: REQUEST_ID,
    });

    expect(result.ignoredBecause).toBe('unsupported_object');
    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      { requestId: REQUEST_ID },
      'instagram.webhook.unsupported_object',
    );
  });

  it.each([
    ['no id', { changes: [comment('1')] }],
    ['an id that is not digits', { id: 'abc', changes: [comment('1')] }],
  ])('an entry with %s is dropped with a log line; the others are stored', async (_label, bad) => {
    const { service, eventService } = setup();

    const result = await service.receiveDelivery({
      body: delivery([bad, { id: INSTAGRAM_USER_ID, changes: [comment('2')] }]),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({ entryCount: 2, droppedEntryCount: 1, storedEventCount: 1 });
    expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, entryIndex: 0 },
      'instagram.webhook.entry_without_account_id',
    );
  });
});

describe('receiveDelivery — an account no team holds (WH4, WQ1)', () => {
  it('an unknown or revoked account (the resolver finds none): 200, one log line, the metric, nothing stored', async () => {
    const { service, accountService, eventService } = setup({ organizationPublicId: null });

    const result = await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1'), comment('2')] }]),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({ unknownAccountEntryCount: 1, storedEventCount: 0 });
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).toHaveBeenCalledWith(
      INSTAGRAM_USER_ID,
    );
    expect(accountService.findWebhookAccountState).not.toHaveBeenCalled();
    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    expect(recordUnknownAccountEntry).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, instagramUserId: INSTAGRAM_USER_ID, eventCount: 2 },
      'instagram.webhook.unknown_account',
    );
  });

  it('an account revoked after the resolver ran (no live account in its scope) is treated the same', async () => {
    const { service, eventService } = setup({ account: null });

    const result = await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
      requestId: REQUEST_ID,
    });

    expect(result.unknownAccountEntryCount).toBe(1);
    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    expect(recordUnknownAccountEntry).toHaveBeenCalledTimes(1);
  });
});

describe('receiveDelivery — the store (WH3, WH9, WH10)', () => {
  it("stores the entry's events in the organization's VERIFIED scope, one call, each classified", async () => {
    const { service, accountService, eventService } = setup();

    const result = await service.receiveDelivery({
      body: delivery([
        {
          id: INSTAGRAM_USER_ID,
          time: 1_763_726_400,
          changes: [comment('18000000000000001')],
          messaging: [
            {
              sender: { id: INSTAGRAM_USER_ID },
              recipient: { id: CONTACT_ID },
              message: { mid: 'm_echo', is_echo: true },
            },
            { sender: { id: CONTACT_ID }, read: { mid: 'm_echo' } },
          ],
        },
      ]),
      requestId: REQUEST_ID,
    });

    const scope = { organizationPublicId: ORGANIZATION_PUBLIC_ID, source: 'verified' };
    expect(openedScopes).toEqual([scope]);
    expect(accountService.findWebhookAccountState).toHaveBeenCalledWith({
      scope,
      instagramUserId: INSTAGRAM_USER_ID,
    });
    expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
    expect(eventService.recordReceivedEvents.mock.calls[0]?.[0]).toMatchObject({
      scope,
      channelAccount: { organizationId: 7, channelAccountId: 13 },
      requestId: REQUEST_ID,
    });
    expect(
      storedEvents(eventService).map(({ eventKind, eventKey, skipReason, instagramUserId }) => ({
        eventKind,
        eventKey,
        skipReason,
        instagramUserId,
      })),
    ).toEqual([
      {
        eventKind: 'comment',
        eventKey: 'comment:18000000000000001',
        skipReason: null,
        instagramUserId: INSTAGRAM_USER_ID,
      },
      {
        eventKind: 'echo',
        eventKey: 'echo:m_echo',
        skipReason: null,
        instagramUserId: INSTAGRAM_USER_ID,
      },
      // Her read receipt is saved for the team inbox (CV9 — feat-instagram-inbox R11).
      {
        eventKind: 'seen',
        eventKey: 'seen:m_echo',
        skipReason: null,
        instagramUserId: INSTAGRAM_USER_ID,
      },
    ]);
    expect(result).toMatchObject({
      entryCount: 1,
      storedEventCount: 3,
      duplicateEventCount: 0,
      droppedEventCount: 0,
    });
  });

  it('caps the store unit at 3 s before anything else in it (WH2, WHC2)', async () => {
    const { service, accountService, eventService } = setup();

    await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
      requestId: REQUEST_ID,
    });

    expect(eventService.limitStoreStatementTime).toHaveBeenCalledWith({
      scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID, source: 'verified' },
      milliseconds: 3_000,
    });
    expect(eventService.limitStoreStatementTime.mock.invocationCallOrder[0]).toBeLessThan(
      accountService.findWebhookAccountState.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('drops the echoes the own-message lookup knows as ours; a hand-typed one is saved (WH9 step 3, WH10)', async () => {
    const findOwnSentMessageIds = vi.fn(async () => new Set(['m_ours']));
    const { accountService, eventService } = setup();
    const service = new InstagramWebhookService(
      accountService as unknown as InstagramAccountService,
      eventService as unknown as InstagramWebhookEventService,
      undefined,
      findOwnSentMessageIds,
    );
    const echo = (mid: string) => ({
      sender: { id: INSTAGRAM_USER_ID },
      recipient: { id: CONTACT_ID },
      message: { mid, is_echo: true },
    });

    const result = await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [echo('m_ours'), echo('m_by_hand')] }]),
      requestId: REQUEST_ID,
    });

    expect(findOwnSentMessageIds).toHaveBeenCalledWith({
      scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID, source: 'verified' },
      channelAccount: { organizationId: 7, channelAccountId: 13 },
      messageIds: ['m_ours', 'm_by_hand'],
    });
    expect(storedEvents(eventService).map((event) => [event.eventKey, event.skipReason])).toEqual([
      ['echo:m_by_hand', null],
    ]);
    expect(result).toMatchObject({ storedEventCount: 1, droppedEventCount: 1 });
  });

  it('asks the own-message lookup nothing when the entry holds no echo', async () => {
    const findOwnSentMessageIds = vi.fn(async () => new Set<string>());
    const { accountService, eventService } = setup();
    const service = new InstagramWebhookService(
      accountService as unknown as InstagramAccountService,
      eventService as unknown as InstagramWebhookEventService,
      undefined,
      findOwnSentMessageIds,
    );

    await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
      requestId: REQUEST_ID,
    });

    expect(findOwnSentMessageIds).not.toHaveBeenCalled();
  });

  it.each([
    ['a statement cancelled by the 3 s statement_timeout', '57014'],
    ['a lock wait cancelled by lock_timeout', '55P03'],
  ])('a store over its time (%s) answers 503 — Meta delivers again (WH2)', async (_label, code) => {
    const { service, eventService } = setup();
    eventService.recordReceivedEvents.mockRejectedValueOnce(
      Object.assign(new Error('canceling statement due to statement timeout'), { code }),
    );

    const failure = await service
      .receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
        requestId: REQUEST_ID,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServiceUnavailableError);
    expect((failure as ServiceUnavailableError).statusCode).toBe(503);
  });

  describe('a deadlock or serialization failure (fix-webhook-deadlock-answer, TB-27)', () => {
    /** A Drizzle-wrapped driver error carrying `code` on its `cause`, as the store throws it. */
    const lockConflict = (code: string) =>
      Object.assign(new Error(`Database query failed (SQLSTATE ${code})`), {
        cause: Object.assign(new Error('deadlock detected'), { code }),
      });
    const oneComment = () => delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]);

    it.each([
      ['a deadlock', '40P01'],
      ['a serialization failure', '40001'],
    ])(
      'the store meeting %s once is tried once more and the event stored (200)',
      async (_label, code) => {
        const { service, eventService } = setup();
        eventService.recordReceivedEvents.mockRejectedValueOnce(lockConflict(code));

        const result = await service.receiveDelivery({ body: oneComment(), requestId: REQUEST_ID });

        expect(result).toMatchObject({ storedEventCount: 1, failedEntryCount: 0 });
        expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledWith(
          { requestId: REQUEST_ID, entryIndex: 0, code },
          'instagram.webhook.entry_store_lock_retry',
        );
        expect(logger.error).not.toHaveBeenCalled();
      },
    );

    it('a deadlock again on the retry answers 503 with Retry-After 1 — never 409', async () => {
      const { service, eventService } = setup();
      eventService.recordReceivedEvents
        .mockRejectedValueOnce(lockConflict('40P01'))
        .mockRejectedValueOnce(lockConflict('40P01'));

      const failure = await service
        .receiveDelivery({ body: oneComment(), requestId: REQUEST_ID })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ServiceUnavailableError);
      expect((failure as ServiceUnavailableError).statusCode).toBe(503);
      expect((failure as ServiceUnavailableError).retryAfterSeconds).toBe(1);
      expect((failure as ServiceUnavailableError).logReason).toBe(
        'instagram_webhook_store_lock_conflict',
      );
      expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(2);
    });

    it('a deadlock in the organization lookup is retried the same way', async () => {
      const { service, accountService, eventService } = setup();
      accountService.resolveOrganizationPublicIdForInstagramUser.mockRejectedValueOnce(
        lockConflict('40P01'),
      );

      const result = await service.receiveDelivery({ body: oneComment(), requestId: REQUEST_ID });

      expect(result).toMatchObject({ storedEventCount: 1, failedEntryCount: 0 });
      expect(accountService.resolveOrganizationPublicIdForInstagramUser).toHaveBeenCalledTimes(2);
      expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
    });

    it('a timeout is not retried in the request — one try, then 503', async () => {
      const { service, eventService } = setup();
      eventService.recordReceivedEvents.mockRejectedValueOnce(
        Object.assign(new Error('canceling statement due to statement timeout'), {
          code: '57014',
        }),
      );

      await expect(
        service.receiveDelivery({ body: oneComment(), requestId: REQUEST_ID }),
      ).rejects.toBeInstanceOf(ServiceUnavailableError);
      expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
    });

    it('a batch deadlocked twice is a 503 for the delivery, not retried entry by entry', async () => {
      const { service, eventService } = setup();
      eventService.recordReceivedEvents
        .mockRejectedValueOnce(lockConflict('40P01'))
        .mockRejectedValueOnce(lockConflict('40P01'));

      await expect(
        service.receiveDelivery({
          body: delivery([
            { id: INSTAGRAM_USER_ID, changes: [comment('1')] },
            { id: INSTAGRAM_USER_ID, changes: [comment('2')] },
          ]),
          requestId: REQUEST_ID,
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableError);
      expect(
        eventService.recordReceivedEvents.mock.calls.map(([input]) => input.events.length),
      ).toEqual([2, 2]);
    });
  });

  it.each([
    // I-D22, IC1: the switch stops automations, not the inboxes — a comment and an edit are kept.
    ['the automation switch off', { isAutomationEnabled: false }],
    // WH3: an `error` account's events are saved `received` — they wait in its stopped lanes.
    ['an error account', { connectionStatus: 'error' as const }],
    [
      'the switch off on an error account',
      { isAutomationEnabled: false, connectionStatus: 'error' as const },
    ],
  ])(
    'with %s, a comment (the comment inbox, IC1) and an edit (the team inbox, I-D22) are born received; kind skips keep their own reason',
    async (_label, overrides) => {
      const { service, eventService } = setup({ account: accountState(overrides) });

      await service.receiveDelivery({
        body: delivery([
          {
            id: INSTAGRAM_USER_ID,
            changes: [comment('1')],
            messaging: [
              { sender: { id: CONTACT_ID }, message_edit: { mid: 'm', num_edit: 1 } },
              { sender: { id: CONTACT_ID }, message: { mid: 'm_x', is_unsupported: true } },
            ],
          },
        ]),
        requestId: REQUEST_ID,
      });

      expect(storedEvents(eventService).map((event) => event.skipReason)).toEqual([
        null,
        null,
        'unsupported',
      ]);
    },
  );

  describe('the messaging-webhook mark (P358)', () => {
    const message = { sender: { id: CONTACT_ID }, message: { mid: 'm_mark' } };

    it('a messaging item for a flagged account clears the flag at once and logs it', async () => {
      const { service, accountService } = setup({
        account: accountState({ isMessagesWebhookMissing: true }),
      });

      await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [message] }]),
        requestId: REQUEST_ID,
      });

      expect(accountService.recordMessagesWebhookSeen).toHaveBeenCalledWith({
        scope: expect.objectContaining({ organizationPublicId: ORGANIZATION_PUBLIC_ID }),
        instagramAccount: { organizationId: 7, instagramAccountId: 11 },
      });
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa' }),
        'app.instagram_account.messages_webhook_restored',
      );
    });

    it('writes the seen mark the first time and when it is over an hour old, not on every delivery', async () => {
      const first = setup({ account: accountState({ messagesWebhookSeenAt: null }) });
      await first.service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [message] }]),
        requestId: REQUEST_ID,
      });
      expect(first.accountService.recordMessagesWebhookSeen).toHaveBeenCalledTimes(1);

      const recent = setup({ account: accountState({ messagesWebhookSeenAt: new Date() }) });
      await recent.service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [message] }]),
        requestId: REQUEST_ID,
      });
      expect(recent.accountService.recordMessagesWebhookSeen).not.toHaveBeenCalled();
    });

    it('a comment is no messaging item — the mark stays', async () => {
      const { service, accountService } = setup({
        account: accountState({ messagesWebhookSeenAt: null, isMessagesWebhookMissing: true }),
      });

      await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('c1')] }]),
        requestId: REQUEST_ID,
      });

      expect(accountService.recordMessagesWebhookSeen).not.toHaveBeenCalled();
    });
  });

  describe('one lock order — the event keys, then the account row (fix-store-lock-order)', () => {
    const message = { sender: { id: CONTACT_ID }, message: { mid: 'm_order' } };
    const handoffNotice = {
      sender: { id: CONTACT_ID },
      message: { mid: 'm_order_handoff', admin_text: 'Handed off', handoff_reason: 'other' },
    };

    /** Whether `later` was first called after `earlier` (vi's global invocation order). */
    function isCalledAfter({
      later,
      earlier,
    }: {
      later: ReturnType<typeof vi.fn>;
      earlier: ReturnType<typeof vi.fn>;
    }) {
      const laterOrder = later.mock.invocationCallOrder[0];
      const earlierOrder = earlier.mock.invocationCallOrder[0];
      return laterOrder !== undefined && earlierOrder !== undefined && laterOrder > earlierOrder;
    }

    it('the seen mark is written after the store function (keys → account row)', async () => {
      const { service, accountService, eventService } = setup({
        account: accountState({ messagesWebhookSeenAt: null }),
      });

      await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [message] }]),
        requestId: REQUEST_ID,
      });

      expect(accountService.recordMessagesWebhookSeen).toHaveBeenCalledTimes(1);
      expect(
        isCalledAfter({
          later: accountService.recordMessagesWebhookSeen,
          earlier: eventService.recordReceivedEvents,
        }),
      ).toBe(true);
    });

    it('the hand-off routing fact is written after the store function (keys → account row)', async () => {
      const { service, accountService, eventService } = setup();

      await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [handoffNotice] }]),
        requestId: REQUEST_ID,
      });

      expect(accountService.recordRoutingOwnedElsewhere).toHaveBeenCalledTimes(1);
      expect(
        isCalledAfter({
          later: accountService.recordRoutingOwnedElsewhere,
          earlier: eventService.recordReceivedEvents,
        }),
      ).toBe(true);
    });

    it('an entry that stores nothing new still writes both, after the store function', async () => {
      const { service, accountService, eventService } = setup({
        account: accountState({ messagesWebhookSeenAt: null }),
      });
      eventService.recordReceivedEvents.mockResolvedValueOnce([]);

      await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, messaging: [message, handoffNotice] }]),
        requestId: REQUEST_ID,
      });

      expect(accountService.recordMessagesWebhookSeen).toHaveBeenCalledTimes(1);
      expect(accountService.recordRoutingOwnedElsewhere).toHaveBeenCalledTimes(1);
      expect(
        isCalledAfter({
          later: accountService.recordMessagesWebhookSeen,
          earlier: eventService.recordReceivedEvents,
        }),
      ).toBe(true);
      expect(
        isCalledAfter({
          later: accountService.recordRoutingOwnedElsewhere,
          earlier: eventService.recordReceivedEvents,
        }),
      ).toBe(true);
    });
  });

  it('a repeat delivery inserts nothing — counted as duplicates', async () => {
    const { service, eventService } = setup();
    eventService.recordReceivedEvents.mockResolvedValueOnce([]);

    const result = await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1'), comment('2')] }]),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({ storedEventCount: 0, duplicateEventCount: 2 });
  });

  it('an item Meta repeats inside one entry is stored once (first wins)', async () => {
    const { service, eventService } = setup();

    await service.receiveDelivery({
      body: delivery([
        {
          id: INSTAGRAM_USER_ID,
          changes: [
            {
              field: 'messages',
              value: { sender: { id: CONTACT_ID }, message: { mid: 'm_same' } },
            },
          ],
          messaging: [{ sender: { id: CONTACT_ID }, message: { mid: 'm_same' } }],
        },
      ]),
      requestId: REQUEST_ID,
    });

    expect(storedEvents(eventService).map((event) => event.eventKey)).toEqual(['message:m_same']);
  });

  it('stores each entry in its own unit, in order; an unknown one does not stop the rest', async () => {
    const { service, accountService, eventService } = setup();
    accountService.resolveOrganizationPublicIdForInstagramUser
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(ORGANIZATION_PUBLIC_ID);

    const result = await service.receiveDelivery({
      body: delivery([
        { id: '17841400000000999', changes: [comment('1')] },
        { id: INSTAGRAM_USER_ID, changes: [comment('2')] },
      ]),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({
      entryCount: 2,
      unknownAccountEntryCount: 1,
      storedEventCount: 1,
    });
    expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
  });

  it('an entry with no items resolves and stores nothing', async () => {
    const { service, accountService, eventService } = setup();

    await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [], messaging: [] }]),
      requestId: REQUEST_ID,
    });

    expect(accountService.resolveOrganizationPublicIdForInstagramUser).not.toHaveBeenCalled();
    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
  });

  it('a store failure propagates — Meta must not get a 200 (WH10)', async () => {
    const { service, eventService } = setup();
    eventService.recordReceivedEvents.mockRejectedValueOnce(new Error('connection terminated'));

    await expect(
      service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
        requestId: REQUEST_ID,
      }),
    ).rejects.toThrow('connection terminated');
  });

  it('a failing entry never stops the others; the delivery still fails, so Meta delivers it again (D53)', async () => {
    const { service, eventService } = setup();
    const recordReceivedEvents = eventService.recordReceivedEvents.getMockImplementation();
    // fix-webhook-intake-load P-D4: the account's batch fails on its data error, then each entry is
    // stored on its own — so only the entries the database refuses fail.
    eventService.recordReceivedEvents.mockImplementation(
      async (input: { events: readonly NewInstagramWebhookEvent[] }) => {
        const keys = input.events.map((event) => event.eventKey);
        if (keys.includes('comment:1')) throw new Error('unsupported Unicode escape sequence');
        if (keys.includes('comment:2')) throw new Error('connection terminated');
        return recordReceivedEvents?.(input) ?? [];
      },
    );

    await expect(
      service.receiveDelivery({
        body: delivery([
          { id: INSTAGRAM_USER_ID, changes: [comment('1', 'a private text')] },
          { id: INSTAGRAM_USER_ID, changes: [comment('2', 'a private text')] },
          { id: INSTAGRAM_USER_ID, changes: [comment('3', 'a private text')] },
        ]),
        requestId: REQUEST_ID,
      }),
      // The first failure is the one Meta's answer is made from.
    ).rejects.toThrow('unsupported Unicode escape sequence');

    expect(
      eventService.recordReceivedEvents.mock.calls.map(([input]) =>
        input.events.map((event) => event.eventKey),
      ),
    ).toEqual([
      ['comment:1', 'comment:2', 'comment:3'],
      ['comment:1'],
      ['comment:2'],
      ['comment:3'],
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, entryIndex: 0, entryCount: 3, errorName: 'Error' },
      'instagram.webhook.entry_batch_store_failed',
    );
    expect(logger.error.mock.calls).toEqual([
      [
        { requestId: REQUEST_ID, entryIndex: 0, errorName: 'Error' },
        'instagram.webhook.entry_store_failed',
      ],
      [
        { requestId: REQUEST_ID, entryIndex: 1, errorName: 'Error' },
        'instagram.webhook.entry_store_failed',
      ],
    ]);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ entryCount: 3, failedEntryCount: 2, storedEventCount: 1 }),
      'instagram.webhook.delivery_received',
    );
    expect(JSON.stringify([logger.error.mock.calls, logger.info.mock.calls])).not.toContain(
      'a private text',
    );
  });

  describe('an entry the database refuses for its data is given up (fix-webhook-poison-entry)', () => {
    /** A Drizzle-wrapped driver error carrying a data-class SQLSTATE on its `cause`. */
    const refusal = (code: string) =>
      Object.assign(new Error(`Database query failed (SQLSTATE ${code})`), {
        cause: Object.assign(new Error('value refused'), { code }),
      });
    /** The store refuses every unit that holds `refusedKey`, and stores the rest. */
    const refuseKey = ({
      eventService,
      refusedKey,
      code = '22P05',
    }: {
      eventService: ReturnType<typeof setup>['eventService'];
      refusedKey: string;
      code?: string;
    }) => {
      const recordReceivedEvents = eventService.recordReceivedEvents.getMockImplementation();
      eventService.recordReceivedEvents.mockImplementation(
        async (input: { events: readonly NewInstagramWebhookEvent[] }) => {
          if (input.events.some((event) => event.eventKey === refusedKey)) throw refusal(code);
          return recordReceivedEvents?.(input) ?? [];
        },
      );
    };
    const threeComments = () =>
      delivery([
        { id: INSTAGRAM_USER_ID, changes: [comment('1', 'a private text')] },
        { id: INSTAGRAM_USER_ID, changes: [comment('2', 'a private text')] },
        { id: INSTAGRAM_USER_ID, changes: [comment('3', 'a private text')] },
      ]);

    it('one refused entry among good ones: the good ones stored, the delivery resolves (200), one refused line and one metric tick (AC-1, AC-2)', async () => {
      const { service, eventService } = setup();
      refuseKey({ eventService, refusedKey: 'comment:2' });

      const result = await service.receiveDelivery({
        body: threeComments(),
        requestId: REQUEST_ID,
      });

      expect(result).toMatchObject({
        entryCount: 3,
        storedEventCount: 2,
        failedEntryCount: 0,
        refusedEntryCount: 1,
      });
      // The batch failed first, then each entry on its own (P-D4) — only entry 1 is refused.
      expect(
        eventService.recordReceivedEvents.mock.calls.map(([input]) =>
          input.events.map((event) => event.eventKey),
        ),
      ).toEqual([
        ['comment:1', 'comment:2', 'comment:3'],
        ['comment:1'],
        ['comment:2'],
        ['comment:3'],
      ]);
      expect(logger.error.mock.calls).toEqual([
        [
          {
            requestId: REQUEST_ID,
            entryIndex: 1,
            instagramUserId: INSTAGRAM_USER_ID,
            itemCount: 1,
            code: '22P05',
            errorName: 'Error',
          },
          'instagram.webhook.entry_store_refused',
        ],
      ]);
      expect(recordEntryStoreRefused).toHaveBeenCalledTimes(1);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ refusedEntryCount: 1, failedEntryCount: 0 }),
        'instagram.webhook.delivery_received',
      );
      expect(
        JSON.stringify([logger.error.mock.calls, logger.warn.mock.calls, logger.info.mock.calls]),
      ).not.toContain('a private text');
    });

    it('the same body delivered again resolves again — Meta gets its 200, no loop (AC-3)', async () => {
      const { service, eventService } = setup();
      refuseKey({ eventService, refusedKey: 'comment:2' });

      for (const _attempt of [1, 2]) {
        await expect(
          service.receiveDelivery({ body: threeComments(), requestId: REQUEST_ID }),
        ).resolves.toMatchObject({ refusedEntryCount: 1, failedEntryCount: 0 });
      }
      expect(recordEntryStoreRefused).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a data exception', '22P05'],
      ['a value too long', '22001'],
      ['a check violation', '23514'],
      ['a not-null violation', '23502'],
    ])('a one-entry delivery refused with %s (%s) is given up at once', async (_label, code) => {
      const { service, eventService } = setup();
      refuseKey({ eventService, refusedKey: 'comment:1', code });

      const result = await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
        requestId: REQUEST_ID,
      });

      expect(result).toMatchObject({
        storedEventCount: 0,
        failedEntryCount: 0,
        refusedEntryCount: 1,
      });
      expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(1);
      expect(recordEntryStoreRefused).toHaveBeenCalledTimes(1);
    });

    it('a refusal in the organization lookup is given up too — nothing stored for it', async () => {
      const { service, accountService, eventService } = setup();
      accountService.resolveOrganizationPublicIdForInstagramUser.mockRejectedValueOnce(
        refusal('22P02'),
      );

      const result = await service.receiveDelivery({
        body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
        requestId: REQUEST_ID,
      });

      expect(result).toMatchObject({ failedEntryCount: 0, refusedEntryCount: 1 });
      expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    });

    it.each([
      ['the refused entry first', ['1', '2']],
      ['the timed-out entry first', ['2', '1']],
    ] as const)(
      'a refused entry and a timed-out account: the timeout decides — 503, %s (AC-5)',
      async (_order, commentOrder) => {
        const { service, eventService } = setup();
        const otherInstagramUserId = '17841400000000002';
        const recordReceivedEvents = eventService.recordReceivedEvents.getMockImplementation();
        eventService.recordReceivedEvents.mockImplementation(
          async (input: { events: readonly NewInstagramWebhookEvent[] }) => {
            const keys = input.events.map((event) => event.eventKey);
            if (keys.includes('comment:1')) throw refusal('22P05');
            if (keys.includes('comment:2')) {
              throw Object.assign(new Error('canceling statement due to statement timeout'), {
                code: '57014',
              });
            }
            return recordReceivedEvents?.(input) ?? [];
          },
        );

        await expect(
          service.receiveDelivery({
            body: delivery(
              commentOrder.map((commentId) => ({
                id: commentId === '1' ? INSTAGRAM_USER_ID : otherInstagramUserId,
                changes: [comment(commentId)],
              })),
            ),
            requestId: REQUEST_ID,
          }),
        ).rejects.toBeInstanceOf(ServiceUnavailableError);
        expect(recordEntryStoreRefused).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith(
          expect.objectContaining({ refusedEntryCount: 1, failedEntryCount: 1 }),
          'instagram.webhook.delivery_received',
        );
      },
    );

    it.each([
      [
        'an error with no SQLSTATE (a code bug)',
        () => new Error('Cannot read properties of undefined'),
      ],
      ['a SQL error outside class 22 / 23 (42703)', () => refusal('42703')],
      [
        'a timeout (57014)',
        () => Object.assign(new Error('canceling statement'), { code: '57014' }),
      ],
      [
        'Postgres unreachable (ECONNREFUSED)',
        () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      ],
    ])('%s still fails the delivery — never given up (AC-4)', async (_label, makeError) => {
      const { service, eventService } = setup();
      eventService.recordReceivedEvents.mockRejectedValueOnce(makeError());

      await expect(
        service.receiveDelivery({
          body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
          requestId: REQUEST_ID,
        }),
      ).rejects.toBeDefined();
      expect(recordEntryStoreRefused).not.toHaveBeenCalled();
    });
  });

  it('stores up to 8 accounts at once, one account’s entries in delivery order (one batch); one failure still stores the others and fails the delivery with the first failed entry (WH2, D53)', async () => {
    const { service, accountService, eventService } = setup();
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async () => ORGANIZATION_PUBLIC_ID,
    );
    let running = 0;
    let mostRunning = 0;
    const order: string[] = [];
    const units: string[][] = [];
    eventService.recordReceivedEvents.mockImplementation(
      async ({ events }: { events: readonly NewInstagramWebhookEvent[] }) => {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        const key = events[0]?.eventKey ?? '';
        order.push(key);
        units.push(events.map((event) => event.eventKey));
        if (key === 'comment:5' || key === 'comment:3') throw new Error(`store failed ${key}`);
        return events.map((event, index) => ({
          id: index,
          status: 'received',
          event_key: event.eventKey,
          intake_group: 'comments',
        }));
      },
    );
    // Twelve accounts, the first one twice (its two entries must keep their order).
    const accountIdOf = (index: number) => `1784140000000${String(index).padStart(4, '0')}`;
    const entries = [
      { id: accountIdOf(0), changes: [comment('0')] },
      ...Array.from({ length: 11 }, (_, index) => ({
        id: accountIdOf(index + 1),
        changes: [comment(String(index + 1))],
      })),
      { id: accountIdOf(0), changes: [comment('12')] },
    ];

    await expect(
      service.receiveDelivery({ body: delivery(entries), requestId: REQUEST_ID }),
    ).rejects.toThrow('store failed comment:3');

    expect(mostRunning).toBe(8);
    // fix-webhook-intake-load: the first account's two entries are one batch, in delivery order.
    expect(order).toHaveLength(12);
    expect(units).toContainEqual(['comment:0', 'comment:12']);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ entryCount: 13, failedEntryCount: 2, storedEventCount: 11 }),
      'instagram.webhook.delivery_received',
    );
  });

  it('the cap of 8 is process-wide: two deliveries in flight together never store more than 8 entries at once (P262)', async () => {
    const { service, accountService, eventService } = setup();
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async () => ORGANIZATION_PUBLIC_ID,
    );
    let running = 0;
    let mostRunning = 0;
    eventService.recordReceivedEvents.mockImplementation(
      async ({ events }: { events: readonly NewInstagramWebhookEvent[] }) => {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
        return events.map((event, index) => ({
          id: index,
          status: 'received',
          event_key: event.eventKey,
          intake_group: 'comments',
        }));
      },
    );
    const entriesFrom = (first: number) =>
      Array.from({ length: 8 }, (_, index) => ({
        id: `1784150000000${String(first + index).padStart(4, '0')}`,
        changes: [comment(String(first + index))],
      }));

    await Promise.all([
      service.receiveDelivery({ body: delivery(entriesFrom(0)), requestId: REQUEST_ID }),
      service.receiveDelivery({ body: delivery(entriesFrom(100)), requestId: REQUEST_ID }),
    ]);

    expect(mostRunning).toBe(8);
  });

  it('an entry with only `changed_fields` (the app’s "Include values" off) stores nothing and warns', async () => {
    const { service, eventService } = setup();

    await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, time: 1, changed_fields: ['comments'] }]),
      requestId: REQUEST_ID,
    });

    expect(eventService.recordReceivedEvents).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, instagramUserId: INSTAGRAM_USER_ID },
      'instagram.webhook.entry_without_values',
    );
  });

  it('a failing organization lookup is an entry failure too — the next account is stored', async () => {
    const { service, accountService, eventService } = setup();
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async (instagramUserId: string) => {
        if (instagramUserId === '17841400000000999') throw new Error('resolver down');
        return ORGANIZATION_PUBLIC_ID;
      },
    );

    await expect(
      service.receiveDelivery({
        body: delivery([
          { id: '17841400000000999', changes: [comment('1')] },
          { id: INSTAGRAM_USER_ID, changes: [comment('2')] },
        ]),
        requestId: REQUEST_ID,
      }),
    ).rejects.toThrow('resolver down');
    expect(storedEvents(eventService).map((event) => event.eventKey)).toEqual(['comment:2']);
  });

  it('stores one account’s entries in batches of up to 250 events: one lookup and one unit per batch, in delivery order (fix-webhook-intake-load)', async () => {
    const { service, accountService, eventService } = setup();
    const entries = Array.from({ length: 1000 }, (_, index) => ({
      id: INSTAGRAM_USER_ID,
      changes: [comment(String(index))],
    }));

    const result = await service.receiveDelivery({
      body: delivery(entries),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({ entryCount: 1000, storedEventCount: 1000, failedEntryCount: 0 });
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).toHaveBeenCalledTimes(4);
    expect(eventService.recordReceivedEvents).toHaveBeenCalledTimes(4);
    const units = eventService.recordReceivedEvents.mock.calls.map(([input]) =>
      (input as { events: NewInstagramWebhookEvent[] }).events.map((event) => event.eventKey),
    );
    expect(units.map((keys) => keys.length)).toEqual([250, 250, 250, 250]);
    expect(units.flat()).toEqual(entries.map((_, index) => `comment:${index}`));
    expect(
      logger.info.mock.calls.filter(([, message]) => message === 'instagram.webhook.entry_stored'),
    ).toHaveLength(4);
  });

  it('an entry with more than 250 items is a batch alone; a timeout fails the whole batch without a retry entry by entry (P-D4, P-D5)', async () => {
    const { service, eventService } = setup();
    const timeout = Object.assign(new Error('canceling statement due to statement timeout'), {
      code: '57014',
    });
    eventService.recordReceivedEvents.mockRejectedValueOnce(timeout);
    const big = Array.from({ length: 251 }, (_, index) => comment(`big${index}`));

    await expect(
      service.receiveDelivery({
        body: delivery([
          { id: INSTAGRAM_USER_ID, changes: [comment('1')] },
          { id: INSTAGRAM_USER_ID, changes: [comment('2')] },
          { id: INSTAGRAM_USER_ID, changes: big },
        ]),
        requestId: REQUEST_ID,
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);

    // The first batch (entries 0–1) timed out: no retry one by one; the big entry is its own batch.
    expect(
      eventService.recordReceivedEvents.mock.calls.map(([input]) => input.events.length),
    ).toEqual([2, 251]);
    expect(logger.error).toHaveBeenCalledWith(
      { requestId: REQUEST_ID, entryIndex: 0, entryCount: 2, errorName: 'Error' },
      'instagram.webhook.entry_store_failed',
    );
  });

  it('cleans the text Postgres refuses — the stored payload and the event key (D53)', async () => {
    const { service, eventService } = setup();

    const result = await service.receiveDelivery({
      body: delivery([
        {
          id: INSTAGRAM_USER_ID,
          changes: [
            {
              field: 'comments',
              value: {
                id: '1800\u0000001',
                from: { id: CONTACT_ID, 'user\u0000name': 'acme\ud83d_customer' },
                text: 'Price\u0000 please? \ud83d\ude00 \udead',
              },
            },
          ],
          messaging: [
            {
              sender: { id: CONTACT_ID },
              message: { mid: 'm_\u0000dm\ud83d', text: 'hello\u0000' },
            },
          ],
        },
      ]),
      requestId: REQUEST_ID,
    });

    expect(result).toMatchObject({ failedEntryCount: 0, storedEventCount: 2 });
    expect(
      storedEvents(eventService).map(({ eventKey, payload }) => ({ eventKey, payload })),
    ).toEqual([
      {
        eventKey: 'comment:1800001',
        payload: {
          field: 'comments',
          value: {
            id: '1800001',
            from: { id: CONTACT_ID, username: 'acme\ufffd_customer' },
            text: 'Price please? \ud83d\ude00 \ufffd',
          },
        },
      },
      {
        eventKey: 'message:m_dm\ufffd',
        payload: {
          sender: { id: CONTACT_ID },
          message: { mid: 'm_dm\ufffd', text: 'hello' },
        },
      },
    ]);
  });
});

/**
 * fix-dm-engine-hardening WH3, D20, WHC8 (`FAIR_SENDING_ENABLED`): the fair store — 8 slots per
 * process, at most 2 per organization, organizations in turn; an entry that waits past 2 s is a
 * 503, so Meta delivers it again.
 */
describe('receiveDelivery — the fair store (WH3, D20)', () => {
  beforeEach(() => {
    mockEnvironment.FAIR_SENDING_ENABLED = true;
  });

  /** A store that records how many units of each organization run at once. */
  function trackingStore({
    eventService,
    holdMilliseconds = 5,
  }: {
    eventService: { recordReceivedEvents: ReturnType<typeof vi.fn> };
    holdMilliseconds?: number;
  }) {
    const runningByOrganization = new Map<string, number>();
    const peakByOrganization = new Map<string, number>();
    let running = 0;
    let peak = 0;
    eventService.recordReceivedEvents.mockImplementation(
      async ({
        scope,
        events,
      }: {
        scope: { organizationPublicId: string };
        events: readonly NewInstagramWebhookEvent[];
      }) => {
        const organization = scope.organizationPublicId;
        running += 1;
        peak = Math.max(peak, running);
        const now = (runningByOrganization.get(organization) ?? 0) + 1;
        runningByOrganization.set(organization, now);
        peakByOrganization.set(
          organization,
          Math.max(peakByOrganization.get(organization) ?? 0, now),
        );
        await new Promise((resolve) => setTimeout(resolve, holdMilliseconds));
        running -= 1;
        runningByOrganization.set(organization, (runningByOrganization.get(organization) ?? 1) - 1);
        return events.map((event, index) => ({
          id: index,
          status: 'received',
          event_key: event.eventKey,
          intake_group: 'comments',
        }));
      },
    );
    return { peakByOrganization, peakOf: () => peak };
  }

  it('a viral organization never holds more than 2 store slots; the other organizations still store beside it', async () => {
    const { service, accountService, eventService } = setup();
    const viralAccount = (index: number) => `1784160000000${String(index).padStart(4, '0')}`;
    const quietAccount = (index: number) => `1784170000000${String(index).padStart(4, '0')}`;
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async (instagramUserId: string) =>
        instagramUserId.startsWith('178416')
          ? 'org_viralviralviralviral1'
          : `org_quiet${instagramUserId.slice(-4)}aaaaaaaaaaaa`,
    );
    const { peakByOrganization, peakOf } = trackingStore({ eventService });
    // Three deliveries in flight, each with the viral tenant's accounts and one quiet tenant.
    const deliveryOf = (first: number) => [
      ...Array.from({ length: 6 }, (_, index) => ({
        id: viralAccount(first + index),
        changes: [comment(`v${first + index}`)],
      })),
      { id: quietAccount(first), changes: [comment(`q${first}`)] },
    ];

    const results = await Promise.all(
      [0, 10, 20].map((first) =>
        service.receiveDelivery({ body: delivery(deliveryOf(first)), requestId: REQUEST_ID }),
      ),
    );

    expect(peakByOrganization.get('org_viralviralviralviral1')).toBe(2);
    expect(peakOf()).toBeLessThanOrEqual(8);
    for (const first of [0, 10, 20]) {
      expect(peakByOrganization.get(`org_quiet${quietAccount(first).slice(-4)}aaaaaaaaaaaa`)).toBe(
        1,
      );
    }
    expect(results.every((result) => result.failedEntryCount === 0)).toBe(true);
  });

  it('the organization is resolved before its store slot is taken; the store unit runs in its scope', async () => {
    const { service, accountService, eventService } = setup();
    await service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('1')] }]),
      requestId: REQUEST_ID,
    });
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).toHaveBeenCalledWith(
      INSTAGRAM_USER_ID,
    );
    expect(storedEvents(eventService).map((event) => event.eventKey)).toEqual(['comment:1']);
  });

  it('an entry still without a slot after 2 s is a 503 — Meta delivers it again; the others are stored', async () => {
    const { service, accountService, eventService } = setup();
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async () => 'org_viralviralviralviral1',
    );
    trackingStore({ eventService, holdMilliseconds: 2_300 });
    const accountOf = (index: number) => `1784180000000${String(index).padStart(4, '0')}`;
    const entries = Array.from({ length: 3 }, (_, index) => ({
      id: accountOf(index),
      changes: [comment(`w${index}`)],
    }));

    const failure = await service
      .receiveDelivery({ body: delivery(entries), requestId: REQUEST_ID })
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(ServiceUnavailableError);
    expect((failure as ServiceUnavailableError).logReason).toBe('instagram_webhook_store_full');
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ entryCount: 3, failedEntryCount: 1, storedEventCount: 2 }),
      'instagram.webhook.delivery_received',
    );
  });

  it('the organization lookups take slots of their own limiter: lookups and stores in flight together never pass 8 each', async () => {
    const { service, accountService, eventService } = setup();
    let lookingUp = 0;
    let lookupPeak = 0;
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async (instagramUserId: string) => {
        lookingUp += 1;
        lookupPeak = Math.max(lookupPeak, lookingUp);
        await new Promise((resolve) => setTimeout(resolve, 5));
        lookingUp -= 1;
        return `org_lookup${instagramUserId.slice(-4)}aaaaaaaaaaa`;
      },
    );
    const { peakOf } = trackingStore({ eventService });
    const accountOf = (index: number) => `1784190000000${String(index).padStart(4, '0')}`;
    // Three deliveries of 8 accounts each: up to 24 lookups would start at once without the cap.
    const deliveryOf = (first: number) =>
      Array.from({ length: 8 }, (_, index) => ({
        id: accountOf(first + index),
        changes: [comment(`l${first + index}`)],
      }));

    const results = await Promise.all(
      [0, 10, 20].map((first) =>
        service.receiveDelivery({ body: delivery(deliveryOf(first)), requestId: REQUEST_ID }),
      ),
    );

    expect(lookupPeak).toBe(8);
    expect(peakOf()).toBeLessThanOrEqual(8);
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).toHaveBeenCalledTimes(24);
    expect(results.every((result) => result.failedEntryCount === 0)).toBe(true);
  });

  it('an entry still without a lookup slot after 2 s is a 503 with Retry-After — Meta delivers it again', async () => {
    const { service, accountService, eventService } = setup();
    const slowAccount = (index: number) => `1784200000000${String(index).padStart(4, '0')}`;
    const waitingAccount = '17842100000000001';
    accountService.resolveOrganizationPublicIdForInstagramUser.mockImplementation(
      async (instagramUserId: string) => {
        if (instagramUserId !== waitingAccount) {
          await new Promise((resolve) => setTimeout(resolve, 2_300));
        }
        return ORGANIZATION_PUBLIC_ID;
      },
    );
    trackingStore({ eventService });
    // Eight slow lookups fill the lookup limiter; the next delivery's lookup waits past 2 s.
    const slowDelivery = service.receiveDelivery({
      body: delivery(
        Array.from({ length: 8 }, (_, index) => ({
          id: slowAccount(index),
          changes: [comment(`s${index}`)],
        })),
      ),
      requestId: REQUEST_ID,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const failure = await service
      .receiveDelivery({
        body: delivery([{ id: waitingAccount, changes: [comment('waits')] }]),
        requestId: REQUEST_ID,
      })
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(ServiceUnavailableError);
    expect((failure as ServiceUnavailableError).logReason).toBe('instagram_webhook_store_full');
    expect((failure as ServiceUnavailableError).retryAfterSeconds).toBe(1);
    expect(accountService.resolveOrganizationPublicIdForInstagramUser).not.toHaveBeenCalledWith(
      waitingAccount,
    );
    await expect(slowDelivery).resolves.toMatchObject({ failedEntryCount: 0, storedEventCount: 8 });
  });
});

describe('receiveDelivery — the intake enqueue per kind group (WH5, WH9 step 8, S25)', () => {
  const body = delivery([
    {
      id: INSTAGRAM_USER_ID,
      changes: [comment('1')],
      messaging: [
        { sender: { id: CONTACT_ID }, message: { mid: 'm_1', text: 'hi' } },
        { sender: { id: CONTACT_ID }, message_edit: { mid: 'm', num_edit: 1 } },
      ],
    },
  ]);

  it('unwired: nothing is enqueued', async () => {
    const { service } = setup();

    await expect(service.receiveDelivery({ body, requestId: REQUEST_ID })).resolves.toMatchObject({
      storedEventCount: 3,
    });
  });

  it('wired: one job per kind group that got received events, in the groups’ order — no `queued` update', async () => {
    const enqueue = vi.fn(async (_request: unknown) => undefined);
    const { service, eventService } = setup({ enqueue });

    await service.receiveDelivery({ body, requestId: REQUEST_ID });

    expect(enqueue.mock.calls.map(([request]) => request)).toEqual([
      {
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
        intakeKind: 'comments',
        requestId: REQUEST_ID,
      },
      {
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
        intakeKind: 'messages',
        requestId: REQUEST_ID,
      },
    ]);
    expect(Object.keys(eventService)).not.toContain('markEventsQueued');
  });

  it('wired, nothing received (all skipped or repeated): no job is added', async () => {
    const enqueue = vi.fn(async () => undefined);
    const { service } = setup({ enqueue });

    // Unsupported items only: each is born skipped by its kind (WH8) — nothing to take in.
    await service.receiveDelivery({
      body: delivery([
        {
          id: INSTAGRAM_USER_ID,
          messaging: [
            { sender: { id: CONTACT_ID }, message: { mid: 'm_u1', is_unsupported: true } },
            { sender: { id: CONTACT_ID }, message: { mid: 'm_u2', is_unsupported: true } },
          ],
        },
      ]),
      requestId: REQUEST_ID,
    });

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('a failed add is logged and left to the stuck-event pick-up — it never fails the answer, the next group is still added', async () => {
    const enqueue = vi.fn(async () => {
      throw new Error('redis down');
    });
    const { service } = setup({ enqueue });

    await expect(service.receiveDelivery({ body, requestId: REQUEST_ID })).resolves.toMatchObject({
      storedEventCount: 3,
    });
    expect(enqueue).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      {
        requestId: REQUEST_ID,
        channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
        intakeKind: 'comments',
        errorName: 'Error',
      },
      'instagram.webhook.intake_enqueue_failed',
    );
  });
});

describe('receiveDelivery — logs never carry the payload (WH6, WHC5)', () => {
  it('no log line holds message or comment text, emails, phone numbers or the payload', async () => {
    const { service } = setup();
    const secretText = 'my email is person@example.com call +919876543210';

    await service.receiveDelivery({
      body: delivery([
        {
          id: INSTAGRAM_USER_ID,
          changes: [comment('1', secretText)],
          messaging: [{ sender: { id: CONTACT_ID }, message: { mid: 'm_text', text: secretText } }],
        },
        { changes: [comment('2', secretText)] },
      ]),
      requestId: REQUEST_ID,
    });
    // An unknown account's entry too.
    const unknown = setup({ organizationPublicId: null });
    await unknown.service.receiveDelivery({
      body: delivery([{ id: INSTAGRAM_USER_ID, changes: [comment('3', secretText)] }]),
      requestId: REQUEST_ID,
    });

    const logged = JSON.stringify(Object.values(logger).map((log) => log.mock.calls));
    expect(logged).toContain('instagram.webhook.entry_stored');
    for (const forbidden of [
      'person@example.com',
      '+919876543210',
      'my email is',
      '"text"',
      'payload',
    ]) {
      expect(logged).not.toContain(forbidden);
    }
  });
});
