import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';

const { contextCalls } = vi.hoisted(() => ({ contextCalls: { count: 0 } }));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/database/contexts/database-context.js')>();
  return {
    ...actual,
    withAppDatabaseContext: async ({ callback }: { callback: (handle: unknown) => unknown }) => {
      contextCalls.count += 1;
      return callback({ fake: 'handle' });
    },
  };
});

vi.mock('@/infrastructure/database/transaction.js', () => ({
  withSavepoint: (callback: () => Promise<unknown>) => callback(),
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  type InstagramWebhookIntakeServices,
  describeInstagramWebhookIntakeError,
  processInstagramWebhookIntakeJob,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-intake.processor.js';
import { InstagramWebhookEventPermanentError } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS } from '@/shared/constants/instagram.constants.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

/**
 * Intake per kind with fakes (feat-instagram-dm-sending § 5 WH10, WH12, WH13, WH27; WHC7–WHC9,
 * WHC16): which entry point each normalized kind reaches and with what, the owner's echo and quiet
 * time, the follow-ups per group (comments in every slot, the lowest priority while flooded), the
 * new contact's profile read after the commit, the late comment's time failing open, the database
 * limiter around each unit, and the error codes.
 */

const ORGANIZATION_PUBLIC_ID = 'org_acmeshop0000000000001';
const ACCOUNT_PUBLIC_ID = 'cha_acmeshop0000000000001';
const SENDER = '17841400000000777';

const CONTACT = {
  id: 41,
  public_id: 'con_acmeshop0000000000001',
  channel_account_id: 13,
  first_message_at: null,
};

interface FakeEvent {
  event_kind: string;
  payload: Record<string, unknown>;
  created_at?: Date;
  occurred_at?: Date | null;
  attempt_count?: number;
}

let queue: FakeEvent[];
let services: InstagramWebhookIntakeServices;
let engine: {
  startCommentRun: ReturnType<typeof vi.fn>;
  handleDirectMessage: ReturnType<typeof vi.fn>;
  handleButtonClick: ReturnType<typeof vi.fn>;
  startMentionRun?: ReturnType<typeof vi.fn>;
  endUnsentMessageRuns: ReturnType<typeof vi.fn>;
};
let messages: {
  findOwnSentMessageIds: ReturnType<typeof vi.fn>;
  matchEchoedMessage: ReturnType<typeof vi.fn>;
};
let events: Record<string, ReturnType<typeof vi.fn>>;
let isNewContact: boolean;

function stored(event: FakeEvent, index: number) {
  return {
    id: index + 1,
    public_id: `iwe_${index}`,
    event_kind: event.event_kind,
    event_key: `${event.event_kind}:${index}`,
    payload: event.payload,
    contact_instagram_user_id: SENDER,
    attempt_count: event.attempt_count ?? 1,
    created_at: event.created_at ?? new Date(),
    occurred_at: event.occurred_at ?? null,
  };
}

beforeEach(() => {
  contextCalls.count = 0;
  queue = [];
  isNewContact = false;
  let claimedCount = 0;
  events = {
    claimNextEvent: vi.fn(async () => {
      const next = queue.shift();
      if (next === undefined) return null;
      claimedCount += 1;
      return { outcome: 'claimed', event: stored(next, claimedCount) };
    }),
    markEventProcessed: vi.fn(async () => true),
    recordEventIgnoredReason: vi.fn(async () => true),
    markEventSkipped: vi.fn(async () => true),
    markEventFailed: vi.fn(async () => true),
    releaseEventClaim: vi.fn(async () => true),
    countContactMessageEventsSince: vi.fn(async () => 0),
    listEchoMessageIdsSince: vi.fn(async () => []),
    countWaitingEvents: vi.fn(async () => 0),
    hasRecentUnsend: vi.fn(async () => false),
    findContactErasedAt: vi.fn(async () => null),
  };
  engine = {
    startCommentRun: vi.fn(async () => ({ outcome: 'run_started', runPublicIds: ['run_1'] })),
    handleDirectMessage: vi.fn(async () => ({ outcome: 'run_started', runPublicIds: [] })),
    handleButtonClick: vi.fn(async () => ({ outcome: 'run_continued', runPublicIds: [] })),
    endUnsentMessageRuns: vi.fn(async () => 0),
  };
  messages = {
    findOwnSentMessageIds: vi.fn(async () => new Set<string>()),
    matchEchoedMessage: vi.fn(async () => 'none'),
  };
  services = {
    instagramAccountService: {
      findWebhookProcessingAccount: vi.fn(async () => ({
        instagramAccount: { organizationId: 7, instagramAccountId: 3 },
        channelAccountId: 13,
        instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
        connectionStatus: 'connected',
        isAutomationEnabled: true,
        encryptedAccessToken: null,
      })),
    },
    channelAccountService: { markAccountBroken: vi.fn(async () => true) },
    broadcastRecipientService: {
      recordContactReply: vi.fn(async () => 0),
      handleChatOpened: vi.fn(async () => 0),
    },
    instagramAccountSettingsService: {
      findSettings: vi.fn(async () => ({ extra_stop_words: ['basta'] })),
    },
    instagramWebhookEventService: events,
    contactService: {
      lockInboundContact: vi.fn(async () => 1),
      recordInboundContactEvent: vi.fn(async () => ({
        contact: CONTACT,
        isNewContact,
        isFirstMessage: true,
      })),
      recordContactOptOut: vi.fn(async () => CONTACT),
    },
    instagramMediaService: {
      findStoredMedia: vi.fn(async () => null),
      upsertFromInstagram: vi.fn(async () => null),
    },
    automationService: { linkNextPostAutomations: vi.fn(async () => []) },
    automationRunService: engine,
    instagramOutgoingMessageService: messages,
  } as unknown as InstagramWebhookIntakeServices;
});

function run({
  intakeKind = 'messages',
  ...options
}: Partial<Parameters<typeof processInstagramWebhookIntakeJob>[0]> & {
  intakeKind?: 'messages' | 'live' | 'comments';
} = {}) {
  return processInstagramWebhookIntakeJob({
    jobData: {
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
      intakeKind,
    },
    services,
    jobId: 'job-1',
    enqueueFollowUp: async () => undefined,
    ...options,
  });
}

const messaging = (item: Record<string, unknown>) => ({ sender: { id: SENDER }, ...item });

describe('processInstagramWebhookIntakeJob — the entry point of each kind (WH27)', () => {
  it('a DM reaches handleDirectMessage with her first message and the quiet time', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_1', text: 'hi' } }),
    });
    events.listEchoMessageIdsSince?.mockResolvedValueOnce(['m_owner']);

    await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(engine.handleDirectMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'message',
        text: 'hi',
        channelAccountPublicId: ACCOUNT_PUBLIC_ID,
        isFirstMessage: true,
        isOwnerChatting: true,
      }),
    );
    expect(services.contactService.recordInboundContactEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', providerUserId: SENDER, channelAccountId: 13 }),
    );
  });

  it('a DM records her reply to a broadcast and her chat opening in its commit (BC17); a comment does not', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_r', text: 'hi' } }),
    });
    await run();
    queue.push({
      event_kind: 'comment',
      payload: { field: 'comments', value: { id: '18000009', media: { id: '17900009' } } },
    });
    await run({ intakeKind: 'comments' });

    expect(services.broadcastRecipientService.recordContactReply).toHaveBeenCalledTimes(1);
    expect(services.broadcastRecipientService.recordContactReply).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: CONTACT.id, organizationId: 7 }),
    );
    // Her chat opened: the "when her chat opens" hook runs in the same commit (BC17, R47).
    expect(services.broadcastRecipientService.handleChatOpened).toHaveBeenCalledTimes(1);
    expect(services.broadcastRecipientService.handleChatOpened).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: CONTACT.id, organizationId: 7, isOwnerChatting: false }),
    );
  });

  it('an echo of ours (the 6-hour window) does not count as the owner chatting', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_2', text: 'hi' } }),
    });
    events.listEchoMessageIdsSince?.mockResolvedValueOnce(['m_ours']);
    messages.findOwnSentMessageIds.mockResolvedValueOnce(new Set(['m_ours']));

    await run();

    expect(engine.handleDirectMessage).toHaveBeenCalledWith(
      expect.objectContaining({ isOwnerChatting: false }),
    );
  });

  it.each([
    {
      name: 'a starter question',
      event_kind: 'ice_breaker',
      payload: messaging({ postback: { title: 'Prices?', payload: 'starter:x' } }),
      expected: { kind: 'starter_question', starterQuestion: 'Prices?' },
    },
    {
      name: 'a link',
      event_kind: 'referral',
      payload: messaging({ referral: { ref: 'SPRING' } }),
      expected: { kind: 'ref_link', refCode: 'SPRING', adId: null },
    },
    {
      name: 'an ad "Send message"',
      event_kind: 'referral',
      payload: messaging({ referral: { ad_id: '238500001', source: 'ADS' } }),
      expected: { kind: 'ad_message', refCode: null, adId: '238500001' },
    },
  ])('$name reaches handleButtonClick', async ({ event_kind, payload, expected }) => {
    queue.push({ event_kind, payload });

    await run();

    expect(engine.handleButtonClick).toHaveBeenCalledWith(expect.objectContaining(expected));
  });

  it('a Live comment and an ad comment reach startCommentRun with their kinds', async () => {
    queue.push({
      event_kind: 'live_comment',
      payload: { field: 'live_comments', value: { id: '18000001', media: { id: '17900001' } } },
    });
    await run({ intakeKind: 'live' });
    queue.push({
      event_kind: 'comment',
      payload: {
        field: 'comments',
        value: { id: '18000002', media: { id: '17900002', ad_id: '2385' }, from: { id: SENDER } },
      },
    });
    await run({ intakeKind: 'comments' });

    expect(engine.startCommentRun.mock.calls.map(([input]) => input.kind)).toEqual([
      'live_comment',
      'ad_comment',
    ]);
    expect(engine.startCommentRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ adId: '2385', commentId: '18000002', isOwnComment: false }),
    );
  });

  it('a comment, matched by an automation or not, is stored once for the comment inbox (WC-1); a DM is not', async () => {
    const recordWebhookComment = vi.fn(async () => true);
    services = { ...services, instagramCommentRecorder: { recordWebhookComment } };
    engine.startCommentRun.mockResolvedValueOnce({ outcome: 'not_matched', runPublicIds: [] });
    const occurredAt = new Date('2026-11-27T10:00:00.000Z');
    queue.push({
      event_kind: 'comment',
      occurred_at: occurredAt,
      created_at: occurredAt,
      payload: {
        field: 'comments',
        value: {
          id: '18000003',
          parent_id: '18000001',
          text: 'Price?',
          media: { id: '17900003' },
          from: { id: SENDER, username: 'pune.bakes' },
        },
      },
    });
    await run({ intakeKind: 'comments' });
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm1', text: 'hi' } }),
    });
    await run();

    expect(recordWebhookComment).toHaveBeenCalledTimes(1);
    expect(recordWebhookComment).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 7,
        channelAccountId: 13,
        contactId: CONTACT.id,
        instagramCommentId: '18000003',
        instagramMediaId: '17900003',
        parentInstagramCommentId: '18000001',
        username: 'pune.bakes',
        commenterInstagramUserId: SENDER,
        text: 'Price?',
        commentedAt: occurredAt,
      }),
    );
  });

  it('with the automation switch off a comment is stored for the comment inbox and nothing starts (IC1)', async () => {
    const recordWebhookComment = vi.fn(async () => true);
    services = { ...services, instagramCommentRecorder: { recordWebhookComment } };
    vi.mocked(services.instagramAccountService.findWebhookProcessingAccount).mockResolvedValue({
      instagramAccount: { organizationId: 7, instagramAccountId: 3 },
      channelAccountId: 13,
      instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
      connectionStatus: 'connected',
      isAutomationEnabled: false,
      encryptedAccessToken: null,
    } as never);
    queue.push({
      event_kind: 'comment',
      payload: {
        field: 'comments',
        value: {
          id: '18000004',
          text: 'Price?',
          media: { id: '17900004' },
          from: { id: SENDER, username: 'pune.bakes' },
        },
      },
    });

    await run({ intakeKind: 'comments' });

    expect(recordWebhookComment).toHaveBeenCalledTimes(1);
    expect(recordWebhookComment).toHaveBeenCalledWith(
      expect.objectContaining({ instagramCommentId: '18000004', contactId: CONTACT.id }),
    );
    expect(Object.values(engine).every((call) => call.mock.calls.length === 0)).toBe(true);
  });

  it('a reaction refreshes her window only — no engine call', async () => {
    queue.push({ event_kind: 'reaction', payload: messaging({ reaction: { mid: 'm_3' } }) });

    await run();

    expect(services.contactService.recordInboundContactEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'reaction' }),
    );
    expect(Object.values(engine).every((call) => call.mock.calls.length === 0)).toBe(true);
  });

  it('the owner’s echo matches our unconfirmed message or starts the quiet time — no contact, no engine (WH10)', async () => {
    // A webhook backlog: Meta's echo 23 minutes before the intake takes it (fix-late-send-proof B3).
    const echoedAt = new Date(Date.now() - 23 * 60_000);
    queue.push({
      event_kind: 'echo',
      occurred_at: echoedAt,
      created_at: echoedAt,
      payload: { message: { mid: 'm_echo', is_echo: true } },
    });

    await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(messages.matchEchoedMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        contactInstagramUserId: SENDER,
        instagramMessageId: 'm_echo',
        withinMinutes: 10,
        // The window is measured from the echo's own time, not the processing time.
        echoOccurredAt: echoedAt,
      }),
    );
    expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
    expect(engine.handleDirectMessage).not.toHaveBeenCalled();
  });

  it('keeps the engine’s ignored reason on the processed event; a started run keeps none (fix-instagram-automation-test-run WH1)', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_held', text: 'price' } }),
    });
    engine.handleDirectMessage?.mockResolvedValueOnce({
      outcome: 'ignored',
      runPublicIds: [],
      failedErrorType: null,
      ignoredReason: 'once_per_day',
    } as never);

    await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(events.markEventProcessed).toHaveBeenCalledTimes(1);
    expect(events.recordEventIgnoredReason).toHaveBeenCalledWith(
      expect.objectContaining({
        ignoredReason: 'once_per_day',
        claim: expect.objectContaining({ claimedAttemptCount: 1 }),
      }),
    );

    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_started', text: 'price' } }),
    });
    await run();
    expect(events.recordEventIgnoredReason).toHaveBeenCalledTimes(1);
  });

  it('a stop word (the account’s own too) opts her out and starts nothing', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_4', text: 'Basta' } }),
    });

    await run();

    expect(services.contactService.recordContactOptOut).toHaveBeenCalledWith(
      expect.objectContaining({ contactId: CONTACT.id }),
    );
    expect(engine.handleDirectMessage).not.toHaveBeenCalled();
    expect(events.markEventProcessed).toHaveBeenCalled();
  });

  it('a flood skips the event `flood` — a stop word inside it still opts her out (WH16)', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_5', text: 'stop' } }),
    });
    events.countContactMessageEventsSince?.mockResolvedValueOnce(21);

    await expect(run()).resolves.toMatchObject({ skippedEventCount: 1 });

    expect(events.markEventSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ skipReason: 'flood' }),
    );
    expect(services.contactService.recordContactOptOut).toHaveBeenCalled();
    expect(engine.handleDirectMessage).not.toHaveBeenCalled();
  });

  it('an event another job already marked changes nothing (the guarded first statement)', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_6', text: 'hi' } }),
    });
    events.markEventProcessed?.mockResolvedValueOnce(false);

    await expect(run()).resolves.toMatchObject({ processedEventCount: 0 });

    expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
    expect(engine.handleDirectMessage).not.toHaveBeenCalled();
  });
});

describeWithHardeningFlags({
  title:
    'processInstagramWebhookIntakeJob — a skipped event of hers still counts for her broadcast (fix-instagram-automation-test-run WH3)',
  body: (isOn) => {
    const broadcastPublicId = generatePublicId('broadcast');
    const messagePublicId = generatePublicId('instagramMessage');
    let broadcasts: {
      recordContactReply: ReturnType<typeof vi.fn>;
      handleChatOpened: ReturnType<typeof vi.fn>;
      findBroadcastTap: ReturnType<typeof vi.fn>;
      recordBroadcastTap: ReturnType<typeof vi.fn>;
    };
    let markTappedMessageSent: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      broadcasts = {
        recordContactReply: vi.fn(async () => 1),
        handleChatOpened: vi.fn(async () => 1),
        findBroadcastTap: vi.fn(async () => ({ broadcastId: 77, startAutomationPublicId: null })),
        recordBroadcastTap: vi.fn(async () => undefined),
      };
      markTappedMessageSent = vi.fn(async () => true);
      services = {
        ...services,
        broadcastRecipientService: broadcasts,
        instagramOutgoingMessageService: { ...messages, markTappedMessageSent },
      } as unknown as InstagramWebhookIntakeServices;
    });

    function switchAutomationsOff() {
      vi.mocked(services.instagramAccountService.findWebhookProcessingAccount).mockResolvedValue({
        instagramAccount: { organizationId: 7, instagramAccountId: 3 },
        channelAccountId: 13,
        instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
        connectionStatus: 'connected',
        isAutomationEnabled: false,
        encryptedAccessToken: null,
      } as never);
    }

    function pushReplyAndTap() {
      queue.push({
        event_kind: 'message',
        payload: messaging({ message: { mid: 'm_reply', text: 'thanks!' } }),
      });
      queue.push({
        event_kind: 'postback',
        payload: messaging({
          postback: { mid: 'm_tap', payload: `${broadcastPublicId}::${messagePublicId}` },
        }),
      });
    }

    function expectBroadcastCounted({ isOwnerChatting }: { isOwnerChatting: boolean }) {
      // Her reply and her chat opening (the DM), her tap's proof and the tap (the button).
      expect(broadcasts.recordContactReply).toHaveBeenCalledTimes(1);
      expect(broadcasts.recordContactReply).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, contactId: CONTACT.id }),
      );
      expect(broadcasts.handleChatOpened).toHaveBeenCalledTimes(1);
      expect(broadcasts.handleChatOpened).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 7,
          channelAccountId: 13,
          contactId: CONTACT.id,
          isOwnerChatting,
        }),
      );
      expect(markTappedMessageSent).toHaveBeenCalledTimes(1);
      expect(markTappedMessageSent).toHaveBeenCalledWith(
        // The intake's scope: the proof tells the message's run (fix-late-send-proof B2).
        expect.objectContaining({ organizationId: 7, messagePublicId, scope: expect.anything() }),
      );
      expect(broadcasts.findBroadcastTap).toHaveBeenCalledWith(
        expect.objectContaining({ broadcastPublicId }),
      );
      expect(broadcasts.recordBroadcastTap).toHaveBeenCalledTimes(1);
      expect(broadcasts.recordBroadcastTap).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, broadcastId: 77 }),
      );
    }

    function expectNothingCounted() {
      expect(broadcasts.recordContactReply).not.toHaveBeenCalled();
      expect(broadcasts.handleChatOpened).not.toHaveBeenCalled();
      expect(markTappedMessageSent).not.toHaveBeenCalled();
      expect(broadcasts.findBroadcastTap).not.toHaveBeenCalled();
      expect(broadcasts.recordBroadcastTap).not.toHaveBeenCalled();
    }

    it('automations switched off: her reply, chat opening and tap are recorded, no run starts, the events stay skipped `automation_disabled`', async () => {
      switchAutomationsOff();
      pushReplyAndTap();

      await expect(run()).resolves.toMatchObject({ skippedEventCount: 2 });

      expectBroadcastCounted({ isOwnerChatting: false });
      expect(Object.values(engine).every((call) => call.mock.calls.length === 0)).toBe(true);
      expect(events.markEventSkipped).toHaveBeenCalledTimes(2);
      expect(
        events.markEventSkipped?.mock.calls.every(
          ([input]) => (input as { skipReason: string }).skipReason === 'automation_disabled',
        ),
      ).toBe(true);
      expect(events.markEventProcessed).not.toHaveBeenCalled();
      expect(events.recordEventIgnoredReason).not.toHaveBeenCalled();
    });

    it('a flood: her reply, chat opening (the owner chatting read) and tap are recorded, no run starts, the events stay skipped `flood`', async () => {
      events.countContactMessageEventsSince?.mockResolvedValue(21);
      events.listEchoMessageIdsSince?.mockResolvedValue(['m_owner']);
      pushReplyAndTap();

      await expect(run()).resolves.toMatchObject({ skippedEventCount: 2 });

      expectBroadcastCounted({ isOwnerChatting: true });
      expect(Object.values(engine).every((call) => call.mock.calls.length === 0)).toBe(true);
      expect(
        events.markEventSkipped?.mock.calls.map(
          ([input]) => (input as { skipReason: string }).skipReason,
        ),
      ).toEqual(['flood', 'flood']);
    });

    it.runIf(isOn)(
      'an event from before her erasure (`erased`) and a message she took back (`unsent`) record nothing for her broadcast',
      async () => {
        events.findContactErasedAt?.mockResolvedValueOnce(new Date(Date.now() + 60_000));
        queue.push({
          event_kind: 'postback',
          payload: messaging({
            postback: { mid: 'm_tap', payload: `${broadcastPublicId}::${messagePublicId}` },
          }),
        });
        events.hasRecentUnsend?.mockResolvedValueOnce(true);
        queue.push({
          event_kind: 'message',
          payload: messaging({ message: { mid: 'm_unsent', text: 'thanks!' } }),
        });

        await expect(run()).resolves.toMatchObject({ skippedEventCount: 2 });

        expect(
          events.markEventSkipped?.mock.calls.map(
            ([input]) => (input as { skipReason: string }).skipReason,
          ),
        ).toEqual(['erased', 'unsent']);
        expectNothingCounted();
        expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
      },
    );

    it.runIf(!isOn)(
      'flag off there is no `erased` / `unsent` skip: her message is taken in and counts as any other',
      async () => {
        events.findContactErasedAt?.mockResolvedValue(new Date(Date.now() + 60_000));
        events.hasRecentUnsend?.mockResolvedValue(true);
        queue.push({
          event_kind: 'message',
          payload: messaging({ message: { mid: 'm_late', text: 'thanks!' } }),
        });

        await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

        expect(events.findContactErasedAt).not.toHaveBeenCalled();
        expect(events.hasRecentUnsend).not.toHaveBeenCalled();
        expect(broadcasts.recordContactReply).toHaveBeenCalledTimes(1);
      },
    );
  },
});

describe('processInstagramWebhookIntakeJob — around the transaction (WH12, S11, WH25)', () => {
  it('a new contact’s profile read is handed to a task after the commit, never read here', async () => {
    isNewContact = true;
    queue.push({ event_kind: 'message', payload: messaging({ message: { mid: 'm_7' } }) });
    const enqueueProfileRead = vi.fn(async () => undefined);

    await run({ enqueueProfileRead });

    expect(enqueueProfileRead).toHaveBeenCalledWith({
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
      contactPublicId: CONTACT.public_id,
    });
  });

  it('a late comment reads its own time, failing open to the received time when the read throws', async () => {
    const createdAt = new Date();
    const occurredAt = new Date(createdAt.getTime() - 2 * 60 * 60_000);
    queue.push({
      event_kind: 'comment',
      created_at: createdAt,
      occurred_at: occurredAt,
      payload: { field: 'comments', value: { id: '18000003', media: { id: '17900003' } } },
    });
    const readLateCommentTime = vi.fn(async () => {
      throw new Error('circuit open');
    });

    await expect(run({ intakeKind: 'comments', readLateCommentTime })).resolves.toMatchObject({
      processedEventCount: 1,
    });

    expect(readLateCommentTime).toHaveBeenCalledWith(
      expect.objectContaining({ instagramCommentId: '18000003' }),
    );
    expect(engine.startCommentRun).toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ occurredAt }) }),
    );
  });

  it('after 25 events comments go on in every slot, at the lowest priority while over 500 wait', async () => {
    for (let index = 0; index < 25; index += 1) {
      queue.push({
        event_kind: 'comment',
        payload: { field: 'comments', value: { id: `1800${index}`, media: { id: '17900004' } } },
      });
    }
    events.countWaitingEvents?.mockResolvedValueOnce(501);
    const enqueueFollowUp = vi.fn(
      async (_request: { slot?: number; priority?: number }) => undefined,
    );

    await expect(run({ intakeKind: 'comments', enqueueFollowUp })).resolves.toMatchObject({
      outcome: 'yielded',
    });

    expect(
      enqueueFollowUp.mock.calls.map(([request]) => [request?.slot, request?.priority]),
    ).toEqual([
      [0, 10],
      [1, 10],
      [2, 10],
      [3, 10],
    ]);
  });

  it('every unit of work takes a database slot (SN24)', async () => {
    queue.push({ event_kind: 'message', payload: messaging({ message: { mid: 'm_8' } }) });
    const runInSlot = vi.fn(({ callback }: { callback: () => Promise<unknown> }) => callback());

    await run({ limiter: { runInSlot } as never });

    // account, claim, account again, the reads, the transaction, the last empty claim
    expect(runInSlot.mock.calls.length).toBeGreaterThanOrEqual(5);
  });

  it('a refusal fails the event at once with no next try; the error codes carry no text', async () => {
    queue.push({ event_kind: 'message', payload: messaging({}) });

    await expect(run()).resolves.toMatchObject({ failedEventCount: 1 });

    expect(events.markEventFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        errorMessage: 'event_payload_invalid:message_missing',
        retryAfterMinutes: null,
      }),
    );
    expect(
      describeInstagramWebhookIntakeError(new InstagramWebhookEventPermanentError('x:y')),
    ).toBe('x:y');
    expect(
      describeInstagramWebhookIntakeError(Object.assign(new Error('secret'), { code: '40P01' })),
    ).toBe('processing_error:Error:40P01');
  });

  it('a deadlock retries the transaction (3 times at most) without using a try', async () => {
    queue.push({
      event_kind: 'message',
      payload: messaging({ message: { mid: 'm_9', text: 'hi' } }),
    });
    engine.handleDirectMessage.mockRejectedValueOnce(
      Object.assign(new Error('deadlock detected'), { code: '40P01' }),
    );

    await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(engine.handleDirectMessage).toHaveBeenCalledTimes(2);
    expect(events.releaseEventClaim).not.toHaveBeenCalled();
  });
});

describe('processInstagramWebhookIntakeJob — a mention (feat-instagram-engage WC-3, ROUTE row R6)', () => {
  const MEDIA = '17900000000000005';
  const COMMENT = '17800000000000005';
  const MENTION_ROW = { id: 9, public_id: 'igmn_aaaaaaaaaaaaaaaaaaaaa' };
  let mentions: { recordMention: ReturnType<typeof vi.fn> };
  let readComment: ReturnType<typeof vi.fn>;
  let readCaption: ReturnType<typeof vi.fn>;

  function account(overrides: Record<string, unknown> = {}) {
    return {
      instagramAccount: { organizationId: 7, instagramAccountId: 3 },
      channelAccountId: 13,
      instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
      connectionStatus: 'connected',
      isAutomationEnabled: true,
      encryptedAccessToken: 'v1:fake-ciphertext',
      instagramUserId: '17841400000000001',
      username: 'acme.shop',
      ...overrides,
    };
  }

  function mentionEvent(value: Record<string, unknown>): FakeEvent {
    return {
      event_kind: 'mention',
      payload: { field: 'mentions', value },
      occurred_at: new Date('2026-11-28T08:00:00.000Z'),
    };
  }

  function runMention() {
    return run({
      instagramClient: {
        readInstagramMediaItem: vi.fn(),
        readInstagramMentionedComment: readComment,
        readInstagramMentionedMedia: readCaption,
      } as never,
    });
  }

  beforeEach(() => {
    mentions = { recordMention: vi.fn(async () => MENTION_ROW) };
    readComment = vi.fn(async () => ({
      text: 'cc @acme.shop',
      username: 'maria.makes',
      timestamp: new Date('2026-11-28T09:05:00.000Z'),
      permalink: null,
      mediaType: null,
      authorInstagramUserId: null,
    }));
    readCaption = vi.fn(async () => ({
      text: 'Love it @acme.shop',
      username: 'maria.makes',
      timestamp: new Date('2026-11-28T09:00:00.000Z'),
      permalink: 'https://www.instagram.com/p/MariaPost/',
      mediaType: 'image',
      authorInstagramUserId: null,
    }));
    Object.assign(engine, {
      startMentionRun: vi.fn(async () => ({ outcome: 'run_started', runPublicIds: ['run_9'] })),
    });
    Object.assign(services, { instagramMentionService: mentions });
    Object.assign(services.contactService, {
      findLiveContactByUsername: vi.fn(async () => CONTACT),
    });
    vi.mocked(services.instagramAccountService.findWebhookProcessingAccount).mockResolvedValue(
      account() as never,
    );
  });

  it("a comment mention without the writer's id: its text read once, stored with her contact by username, and its run started once", async () => {
    queue.push(mentionEvent({ media_id: MEDIA, comment_id: COMMENT }));

    await expect(runMention()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(readComment).toHaveBeenCalledWith(
      expect.objectContaining({
        instagramUserId: '17841400000000001',
        instagramCommentId: COMMENT,
      }),
    );
    expect(readCaption).not.toHaveBeenCalled();
    expect(mentions.recordMention).toHaveBeenCalledWith({
      databaseHandle: { fake: 'handle' },
      mention: {
        organizationId: 7,
        channelAccountId: 13,
        source: 'comment',
        instagramMediaId: MEDIA,
        instagramCommentId: COMMENT,
        contactId: CONTACT.id,
        mentionedByUsername: 'maria.makes',
        mentionedByInstagramUserId: null,
        text: 'cc @acme.shop',
        isTextRead: true,
        permalink: null,
        mediaType: null,
        // The event's time, never Meta's (an old post's caption would land in the DEFAULT part).
        mentionedAt: new Date('2026-11-28T08:00:00.000Z'),
      },
    });
    expect(engine.startMentionRun).toHaveBeenCalledWith(
      expect.objectContaining({
        channelAccountPublicId: ACCOUNT_PUBLIC_ID,
        contact: CONTACT,
        source: 'comment',
        mediaId: MEDIA,
        commentId: COMMENT,
        event: expect.objectContaining({ eventId: MENTION_ROW.public_id }),
      }),
    );
    expect(events.markEventProcessed).toHaveBeenCalledTimes(1);
    // Never the contact or the run engine's general seams.
    expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
  });

  it('a caption mention of someone not yet a contact is stored without a run', async () => {
    vi.mocked(
      (services.contactService as unknown as { findLiveContactByUsername: () => unknown })
        .findLiveContactByUsername,
    ).mockResolvedValueOnce(null);
    queue.push(mentionEvent({ media_id: MEDIA }));

    await runMention();

    expect(readCaption).toHaveBeenCalledWith(expect.objectContaining({ instagramMediaId: MEDIA }));
    expect(mentions.recordMention).toHaveBeenCalledWith(
      expect.objectContaining({
        mention: expect.objectContaining({
          source: 'caption',
          contactId: null,
          permalink: 'https://www.instagram.com/p/MariaPost/',
          mediaType: 'image',
        }),
      }),
    );
    expect(engine.startMentionRun).not.toHaveBeenCalled();
  });

  /** Meta's refusal of the read: a permission code (`auth`, not 190) or a refused token (190). */
  function metaRefusal(code: number) {
    return new MetaGraphApiError({
      errorClass: 'auth',
      category: 'http_4xx',
      httpStatus: 400,
      details: { code, subcode: null, type: 'OAuthException', fbtraceId: null },
      fallbackMessage: 'refused',
    });
  }

  it("a permission refusal of the read stores the mention with no text and the event's time — the account is not broken", async () => {
    readCaption.mockRejectedValueOnce(metaRefusal(10));
    queue.push(mentionEvent({ media_id: MEDIA }));

    await expect(runMention()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(services.channelAccountService.markAccountBroken).not.toHaveBeenCalled();
    expect(mentions.recordMention).toHaveBeenCalledWith(
      expect.objectContaining({
        mention: expect.objectContaining({
          text: null,
          isTextRead: false,
          mentionedByUsername: null,
          contactId: null,
          mentionedAt: new Date('2026-11-28T08:00:00.000Z'),
        }),
      }),
    );
    expect(engine.startMentionRun).not.toHaveBeenCalled();
  });

  it('a refused token (190) breaks the account and fails the event at once', async () => {
    readCaption.mockRejectedValueOnce(metaRefusal(190));
    queue.push(mentionEvent({ media_id: MEDIA }));

    await expect(runMention()).resolves.toMatchObject({ failedEventCount: 1 });

    expect(services.channelAccountService.markAccountBroken).toHaveBeenCalledTimes(1);
    expect(events.markEventFailed).toHaveBeenCalledWith(
      expect.objectContaining({ retryAfterMinutes: null }),
    );
    expect(mentions.recordMention).not.toHaveBeenCalled();
  });

  it('Meta down while tries are left: the event is tried again and nothing is stored', async () => {
    readCaption.mockRejectedValueOnce(new Error('socket hang up'));
    queue.push(mentionEvent({ media_id: MEDIA }));

    await expect(runMention()).rejects.toThrow('socket hang up');

    expect(events.releaseEventClaim).toHaveBeenCalledWith(
      expect.objectContaining({ isAttemptSpent: true }),
    );
    expect(mentions.recordMention).not.toHaveBeenCalled();
  });

  it('Meta down on the last try: the mention is stored without its text', async () => {
    readCaption.mockRejectedValueOnce(new Error('socket hang up'));
    queue.push({
      ...mentionEvent({ media_id: MEDIA }),
      attempt_count: INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS,
    });

    await expect(runMention()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(mentions.recordMention).toHaveBeenCalledWith(
      expect.objectContaining({
        mention: expect.objectContaining({ text: null, isTextRead: false }),
      }),
    );
  });

  it("Meta's usage says wait: no read, the mention stored without text; otherwise the read records usage", async () => {
    const recordUsage = vi.fn();
    const sendAccess = {
      readSendAccess: vi.fn(async () => ({ channelConnectionPublicId: 'chc_x' })),
      readSendPace: vi.fn(async () => ({ pace: 'wait', waitUntil: null })),
      buildUsageRecorder: vi.fn(() => recordUsage),
    };
    Object.assign(services, { instagramSendAccessService: sendAccess });
    queue.push(mentionEvent({ media_id: MEDIA }));

    await runMention();

    expect(readCaption).not.toHaveBeenCalled();
    expect(mentions.recordMention).toHaveBeenCalledWith(
      expect.objectContaining({ mention: expect.objectContaining({ isTextRead: false }) }),
    );

    sendAccess.readSendPace.mockResolvedValueOnce({ pace: 'normal', waitUntil: null });
    queue.push(mentionEvent({ media_id: '17900000000000006' }));
    await runMention();
    expect(readCaption).toHaveBeenCalledWith(expect.objectContaining({ recordUsage }));
  });

  it('a mention by the account itself is skipped own_comment and never stored', async () => {
    readCaption.mockResolvedValueOnce({
      text: 'Our new drop @acme.shop',
      username: 'acme.shop',
      timestamp: null,
      permalink: null,
      mediaType: null,
    });
    queue.push(mentionEvent({ media_id: MEDIA }));

    await expect(runMention()).resolves.toMatchObject({ skippedEventCount: 1 });

    expect(events.markEventSkipped).toHaveBeenCalledWith(
      expect.objectContaining({ skipReason: 'own_comment' }),
    );
    expect(mentions.recordMention).not.toHaveBeenCalled();
  });

  it('with the automation switch off the mention is stored and nothing starts', async () => {
    vi.mocked(services.instagramAccountService.findWebhookProcessingAccount).mockResolvedValue(
      account({ isAutomationEnabled: false }) as never,
    );
    queue.push(mentionEvent({ media_id: MEDIA, comment_id: COMMENT }));
    await runMention();
    expect(mentions.recordMention).toHaveBeenCalledTimes(1);
    expect(engine.startMentionRun).not.toHaveBeenCalled();
  });

  it('a repeat delivery (the mention already stored) starts nothing', async () => {
    mentions.recordMention.mockResolvedValueOnce(null);
    queue.push(mentionEvent({ media_id: MEDIA, comment_id: COMMENT }));
    await runMention();
    expect(mentions.recordMention).toHaveBeenCalledTimes(1);
    expect(engine.startMentionRun).not.toHaveBeenCalled();
  });

  describe('Meta names the writer (change-instagram-ux-polish MN1–MN3, WC-6)', () => {
    const AUTHOR = '17841400000000888';

    beforeEach(() => {
      readComment.mockResolvedValue({
        text: 'cc @acme.shop',
        username: 'new.person',
        timestamp: null,
        permalink: null,
        mediaType: null,
        authorInstagramUserId: AUTHOR,
      });
      readCaption.mockResolvedValue({
        text: 'Love it @acme.shop',
        username: 'new.person',
        timestamp: null,
        permalink: null,
        mediaType: 'image',
        authorInstagramUserId: AUTHOR,
      });
    });

    it('a new person: her lock first, then the mark, then her one contact through the seam kind mention; the run starts; her profile read after the commit', async () => {
      isNewContact = true;
      const order: string[] = [];
      vi.mocked(services.contactService.lockInboundContact).mockImplementationOnce(async () => {
        order.push('lock');
        return null;
      });
      events.markEventProcessed?.mockImplementationOnce(async () => {
        order.push('mark');
        return true;
      });
      vi.mocked(services.contactService.recordInboundContactEvent).mockImplementationOnce(
        async () => {
          order.push('contact');
          return { contact: CONTACT, isNewContact: true, isFirstMessage: false } as never;
        },
      );
      const enqueueProfileRead = vi.fn(async () => undefined);
      queue.push(mentionEvent({ media_id: MEDIA, comment_id: COMMENT }));

      await expect(
        run({
          instagramClient: {
            readInstagramMediaItem: vi.fn(),
            readInstagramMentionedComment: readComment,
            readInstagramMentionedMedia: readCaption,
          } as never,
          enqueueProfileRead,
        }),
      ).resolves.toMatchObject({ processedEventCount: 1 });

      expect(order).toEqual(['lock', 'mark', 'contact']);
      expect(services.contactService.lockInboundContact).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: 7,
          channelAccountId: 13,
          providerUserId: AUTHOR,
        }),
      );
      expect(services.contactService.recordInboundContactEvent).toHaveBeenCalledWith({
        databaseHandle: { fake: 'handle' },
        organizationId: 7,
        channelAccountId: 13,
        providerUserId: AUTHOR,
        kind: 'mention',
        occurredAt: new Date('2026-11-28T08:00:00.000Z'),
        username: 'new.person',
      });
      expect(
        (services.contactService as unknown as { findLiveContactByUsername: () => unknown })
          .findLiveContactByUsername,
      ).not.toHaveBeenCalled();
      expect(mentions.recordMention).toHaveBeenCalledWith(
        expect.objectContaining({
          mention: expect.objectContaining({
            contactId: CONTACT.id,
            mentionedByInstagramUserId: AUTHOR,
            mentionedByUsername: 'new.person',
          }),
        }),
      );
      expect(engine.startMentionRun).toHaveBeenCalledWith(
        expect.objectContaining({ contact: CONTACT, source: 'comment', commentId: COMMENT }),
      );
      expect(enqueueProfileRead).toHaveBeenCalledWith({
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        channelAccountPublicId: ACCOUNT_PUBLIC_ID,
        contactPublicId: CONTACT.public_id,
      });
    });

    it('a caption mention from a new person reaches the run engine (which ends it no_message_path); an existing contact gets no profile read', async () => {
      const enqueueProfileRead = vi.fn(async () => undefined);
      queue.push(mentionEvent({ media_id: MEDIA }));

      await run({
        instagramClient: {
          readInstagramMediaItem: vi.fn(),
          readInstagramMentionedComment: readComment,
          readInstagramMentionedMedia: readCaption,
        } as never,
        enqueueProfileRead,
      });

      expect(engine.startMentionRun).toHaveBeenCalledWith(
        expect.objectContaining({ contact: CONTACT, source: 'caption', commentId: null }),
      );
      expect(enqueueProfileRead).not.toHaveBeenCalled();
    });

    it('a mention whose writer id is the account itself is skipped own_comment — no contact, nothing stored', async () => {
      readCaption.mockResolvedValueOnce({
        text: 'Our drop @acme.shop',
        username: 'someone.else',
        timestamp: null,
        permalink: null,
        mediaType: null,
        authorInstagramUserId: '17841400000000001',
      });
      queue.push(mentionEvent({ media_id: MEDIA }));

      await expect(runMention()).resolves.toMatchObject({ skippedEventCount: 1 });

      expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
      expect(mentions.recordMention).not.toHaveBeenCalled();
    });
  });

  describeWithHardeningFlags({
    title: "Meta's answer without the mentioned field (fix-instagram-automation-test-run WH4)",
    body: () => {
      it.each([
        { kind: 'caption', value: { media_id: MEDIA } },
        { kind: 'comment', value: { media_id: MEDIA, comment_id: COMMENT } },
      ])(
        'a $kind mention whose read answers nothing is stored not read, with no text, no contact and no run; the event is processed with no ignored reason',
        async ({ value }) => {
          readCaption.mockResolvedValueOnce(null);
          readComment.mockResolvedValueOnce(null);
          queue.push(mentionEvent(value));

          await expect(runMention()).resolves.toMatchObject({ processedEventCount: 1 });

          expect(mentions.recordMention).toHaveBeenCalledWith(
            expect.objectContaining({
              mention: expect.objectContaining({
                text: null,
                isTextRead: false,
                mentionedByUsername: null,
                contactId: null,
                permalink: null,
                mediaType: null,
              }),
            }),
          );
          expect(engine.startMentionRun).not.toHaveBeenCalled();
          expect(events.markEventProcessed).toHaveBeenCalledTimes(1);
          expect(events.markEventSkipped).not.toHaveBeenCalled();
          expect(events.recordEventIgnoredReason).not.toHaveBeenCalled();
          expect(services.channelAccountService.markAccountBroken).not.toHaveBeenCalled();
        },
      );
    },
  });
});

describe('processInstagramWebhookIntakeJob — a story insight (feat-instagram-insights WC-3, ROUTE row R9)', () => {
  const STORY = '17900000000000006';

  function storyInsightEvent(value: Record<string, unknown>): FakeEvent {
    return {
      event_kind: 'story_insight',
      payload: { field: 'story_insights', value },
      occurred_at: new Date('2026-11-28T08:00:00.000Z'),
    };
  }

  it("stores an ended story's numbers once, at the event's time, in the event's own unit — no contact, no run", async () => {
    const recordStoryInsight = vi.fn(async () => ({ isNew: true }));
    Object.assign(services, { instagramStoryInsightService: { recordStoryInsight } });
    vi.mocked(services.instagramAccountService.findWebhookProcessingAccount).mockResolvedValue({
      instagramAccount: { organizationId: 7, instagramAccountId: 3 },
      channelAccountId: 13,
      instagramAccountPublicId: ACCOUNT_PUBLIC_ID,
      connectionStatus: 'connected',
      isAutomationEnabled: true,
      encryptedAccessToken: 'v1:fake-ciphertext',
      instagramUserId: '17841400000000001',
      username: 'acme.shop',
    } as never);
    queue.push(storyInsightEvent({ media_id: STORY, reach: 40, replies: 2 }));

    await expect(run()).resolves.toMatchObject({ processedEventCount: 1 });

    expect(recordStoryInsight).toHaveBeenCalledTimes(1);
    expect(recordStoryInsight).toHaveBeenCalledWith(
      expect.objectContaining({
        storyInsight: expect.objectContaining({
          channelAccount: { organizationId: 7, channelAccountId: 13 },
          instagramStoryId: STORY,
          receivedAt: new Date('2026-11-28T08:00:00.000Z'),
        }),
      }),
    );
    expect(events.markEventProcessed).toHaveBeenCalledTimes(1);
    expect(services.contactService.recordInboundContactEvent).not.toHaveBeenCalled();
  });

  it('stores nothing when the claim was lost (the event already marked) — a retried job never writes twice', async () => {
    const recordStoryInsight = vi.fn(async () => ({ isNew: true }));
    Object.assign(services, { instagramStoryInsightService: { recordStoryInsight } });
    vi.mocked(
      events.markEventProcessed as (...args: unknown[]) => Promise<boolean>,
    ).mockResolvedValueOnce(false);
    queue.push(storyInsightEvent({ media_id: STORY, reach: 40 }));

    await run();

    expect(recordStoryInsight).not.toHaveBeenCalled();
  });
});
