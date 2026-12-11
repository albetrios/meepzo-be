import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';

const { messages, attempts, dayCounts, minuteCounts, monthCounts, afterCommit } = vi.hoisted(
  () => ({
    messages: {
      claimWaiting: vi.fn(),
      finishSending: vi.fn(),
      putBackWaiting: vi.fn(),
      endWaiting: vi.fn(),
      findRunTriggerType: vi.fn(),
      findChatWindowFacts: vi.fn(),
      lockRunPlace: vi.fn(),
      insertWaiting: vi.fn(),
      hasTextBeside: vi.fn(),
    },
    attempts: { start: vi.fn(), finish: vi.fn() },
    dayCounts: { addToToday: vi.fn() },
    minuteCounts: { subtractFromMinute: vi.fn() },
    monthCounts: { subtractFromMonth: vi.fn() },
    afterCommit: vi.fn(),
  }),
);

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({ handle: 'unit' }),
    ),
  };
});
vi.mock('@/core/events/event-bus.js', () => ({ runEnqueueAfterCommit: afterCommit }));
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js',
  () => ({
    InstagramOutgoingMessageRepository: vi.fn(function construct() {
      return messages;
    }),
  }),
);
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-send-attempt.repository.js',
  () => ({
    InstagramSendAttemptRepository: vi.fn(function construct() {
      return attempts;
    }),
  }),
);
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-send-day-count.repository.js',
  () => ({
    InstagramSendDayCountRepository: vi.fn(function construct() {
      return dayCounts;
    }),
  }),
);
vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-send-minute-count.repository.js',
  () => ({
    InstagramSendMinuteCountRepository: vi.fn(function construct() {
      return minuteCounts;
    }),
  }),
);
vi.mock('@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js', () => ({
  MessageMonthCountRepository: vi.fn(function construct() {
    return monthCounts;
  }),
}));
vi.mock('@/domains/app/sub-domains/instagram-sending/message-month-count.cache.js', () => ({
  settleCachedMessageMonthCountAfterWrite: vi.fn(),
}));

import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import type {
  InstagramOutgoingMessageBroadcastResultPort,
  InstagramOutgoingMessageOpeningPort,
  InstagramOutgoingMessageRunResultPort,
  InstagramSendResultInput,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.types.js';

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const scope: OrganizationPrincipalDatabaseScope = PRINCIPAL_SCOPE.JOB({
  organizationPublicId: ORGANIZATION_PUBLIC_ID,
});
const STARTED_AT = new Date('2026-11-25T08:00:00.000Z');
const KEY = {
  organizationId: 7,
  publicId: 'igm_aaaaaaaaaaaaaaaaaaaaa',
  automationRunStartedAt: STARTED_AT,
};

/** A message row as the repository answers it; a run's list message 2 unless overridden. */
function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 41,
    public_id: KEY.publicId,
    organization_id: 7,
    channel_account_id: 11,
    automation_id: 5,
    automation_run_id: 9,
    automation_run_started_at: STARTED_AT,
    broadcast_id: null,
    contact_id: 3,
    message_type: 'message',
    message_number: 2,
    is_counted_as_direct_message: true,
    ...overrides,
  };
}

function resultInput(overrides: Partial<InstagramSendResultInput> = {}): InstagramSendResultInput {
  return {
    scope,
    key: KEY,
    attempt: { organizationId: 7, id: 100, startedAt: STARTED_AT },
    status: 'sent',
    reason: null,
    instagramMessageId: 'mid-1',
    errorCode: null,
    errorSubcode: null,
    resultGroup: 'sent',
    httpStatus: 200,
    durationMilliseconds: 120,
    ...overrides,
  } as InstagramSendResultInput;
}

/**
 * Instagram's message service with its repositories and the database unit faked (routes-final
 * § 6.B — SN3, SN4; AC-7.2–AC-7.9; BC18): the claim opens an attempt only for a claimed row, the one
 * result save reports a run's message to the engine and a broadcast's to its recipients in the same
 * unit, a "back to waiting" reports nothing and gives the claim's counts back, a repeat save does
 * nothing, an opening DM moves the contact's bookkeeping, and cancel / skip refuse an unknown
 * reason. The database side is `instagram-outgoing-message.service.db.unit.test.ts` and
 * `instagram-outgoing-message.repository.db.unit.test.ts`.
 */
describe('InstagramOutgoingMessageService', () => {
  let recordRunMessageResult: ReturnType<typeof vi.fn<InstagramOutgoingMessageRunResultPort>>;
  let recordBroadcastMessageResult: ReturnType<
    typeof vi.fn<InstagramOutgoingMessageBroadcastResultPort>
  >;
  let recordContactOpeningMessage: ReturnType<typeof vi.fn<InstagramOutgoingMessageOpeningPort>>;
  let service: InstagramOutgoingMessageService;

  beforeEach(() => {
    vi.clearAllMocks();
    recordRunMessageResult = vi.fn<InstagramOutgoingMessageRunResultPort>(async () => {});
    recordBroadcastMessageResult = vi.fn<InstagramOutgoingMessageBroadcastResultPort>(
      async () => {},
    );
    recordContactOpeningMessage = vi.fn<InstagramOutgoingMessageOpeningPort>(async () => {});
    service = new InstagramOutgoingMessageService({
      recordRunMessageResult,
      recordBroadcastMessageResult,
      recordContactOpeningMessage,
    });
    messages.finishSending.mockResolvedValue(messageRow());
    messages.putBackWaiting.mockResolvedValue(messageRow());
    messages.hasTextBeside.mockResolvedValue(false);
  });

  it('opens an attempt only when the waiting row was claimed', async () => {
    const claim = {
      scope,
      key: KEY,
      lane: 'fast' as const,
      channel: 'direct' as const,
      countGroup: 'fast' as const,
    };
    messages.claimWaiting.mockResolvedValueOnce(null);
    expect(await service.claimMessage(claim as never)).toBeNull();
    expect(attempts.start).not.toHaveBeenCalled();

    messages.claimWaiting.mockResolvedValueOnce(messageRow({ status: 'sending' }));
    attempts.start.mockResolvedValueOnce({ id: 100, startedAt: STARTED_AT });
    const claimed = await service.claimMessage(claim as never);
    expect(claimed?.attempt).toEqual({ id: 100, startedAt: STARTED_AT });
    expect(attempts.start).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 41, lane: 'fast', countGroup: 'fast' }),
    );
  });

  it("reports a run's message to the engine, never to the broadcast recipients", async () => {
    await service.saveSendResult(resultInput());
    expect(attempts.finish).toHaveBeenCalledTimes(1);
    expect(recordRunMessageResult).toHaveBeenCalledWith(
      expect.objectContaining({
        automationRunId: 9,
        messagePublicId: KEY.publicId,
        messageNumber: 2,
        result: 'sent',
        databaseHandle: { handle: 'unit' },
      }),
    );
    expect(recordBroadcastMessageResult).not.toHaveBeenCalled();
  });

  it("reports a broadcast's message to its recipients in the same unit, `expired` as skipped (R23)", async () => {
    messages.finishSending.mockResolvedValueOnce(
      messageRow({
        automation_run_id: null,
        automation_id: null,
        broadcast_id: 21,
        message_type: 'broadcast',
        message_number: 1,
      }),
    );
    await service.saveSendResult(resultInput({ status: 'expired', reason: 'expired' }));
    expect(recordBroadcastMessageResult).toHaveBeenCalledWith({
      databaseHandle: { handle: 'unit' },
      organizationId: 7,
      broadcastId: 21,
      contactId: 3,
      messagePublicId: KEY.publicId,
      messageNumber: 1,
      result: 'skipped',
      reason: 'expired',
      occurredAt: expect.any(Date),
    });
    expect(recordRunMessageResult).not.toHaveBeenCalled();
  });

  it('a message back to waiting reports nothing and gives the claim counts back', async () => {
    const claimedAt = new Date('2026-11-25T09:00:00.000Z');
    await service.saveSendResult(
      resultInput({
        status: 'waiting',
        instagramMessageId: null,
        isTryUsed: true,
        giveBack: { countGroup: 'fast', claimedAt },
      }),
    );
    expect(messages.putBackWaiting).toHaveBeenCalledWith(
      expect.objectContaining({ key: KEY, isTryUsed: true }),
    );
    expect(minuteCounts.subtractFromMinute).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 11,
      countGroup: 'fast',
      count: 1,
      claimedAt,
    });
    expect(monthCounts.subtractFromMonth).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 11,
      count: 1,
    });
    expect(afterCommit).toHaveBeenCalledTimes(1);
    expect(dayCounts.addToToday).not.toHaveBeenCalled();
    expect(recordRunMessageResult).not.toHaveBeenCalled();
    expect(recordBroadcastMessageResult).not.toHaveBeenCalled();
  });

  it('a repeat save for a settled message changes nothing', async () => {
    messages.finishSending.mockResolvedValueOnce(null);
    expect(await service.saveSendResult(resultInput())).toBeNull();
    expect(attempts.finish).not.toHaveBeenCalled();
    expect(recordRunMessageResult).not.toHaveBeenCalled();
  });

  it("an opening DM sent moves the contact's opening bookkeeping", async () => {
    messages.finishSending.mockResolvedValueOnce(messageRow({ message_type: 'opening_message' }));
    await service.saveSendResult(resultInput({ attempt: null }));
    expect(recordContactOpeningMessage).toHaveBeenCalledWith({
      databaseHandle: { handle: 'unit' },
      organizationId: 7,
      contactId: 3,
      sentAt: expect.any(Date),
    });
    expect(attempts.finish).not.toHaveBeenCalled();
  });

  it('a no-hello first DM sent or unknown as a private reply moves her opening bookkeeping; a plain direct DM never does (fix-private-reply-person-gap AC-1, AC-3)', async () => {
    for (const status of ['sent', 'unknown'] as const) {
      recordContactOpeningMessage.mockClear();
      messages.finishSending.mockResolvedValueOnce(
        messageRow({ message_type: 'message', message_number: 1, channel: 'private_reply' }),
      );
      await service.saveSendResult(resultInput({ attempt: null, status }));
      expect(recordContactOpeningMessage).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, contactId: 3, sentAt: expect.any(Date) }),
      );
    }

    recordContactOpeningMessage.mockClear();
    messages.finishSending.mockResolvedValueOnce(
      messageRow({ message_type: 'message', channel: 'direct' }),
    );
    await service.saveSendResult(resultInput({ attempt: null }));
    // A private reply that failed never moves it.
    messages.finishSending.mockResolvedValueOnce(
      messageRow({ message_type: 'message', channel: 'private_reply' }),
    );
    await service.saveSendResult(
      resultInput({ attempt: null, status: 'failed', reason: 'tries_used_up' }),
    );
    expect(recordContactOpeningMessage).not.toHaveBeenCalled();
    // A hello stays her opening DM in any channel (D8), as before.
    messages.finishSending.mockResolvedValueOnce(
      messageRow({ message_type: 'opening_message', channel: 'direct' }),
    );
    await service.saveSendResult(resultInput({ attempt: null }));
    expect(recordContactOpeningMessage).toHaveBeenCalledTimes(1);
  });

  it('cancels and skips with a known reason, and refuses an unknown one', async () => {
    messages.endWaiting.mockResolvedValue(2);
    const selection = { organizationId: 7, by: 'run' as const, id: 9 };
    expect(
      await service.cancelWaitingMessages({ ...selection, reason: 'cancelled_by_owner' }),
    ).toBe(2);
    expect(messages.endWaiting).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'cancelled', reason: 'cancelled_by_owner' }),
    );
    await service.skipWaitingMessages({ ...selection, reason: 'replaced' });
    expect(messages.endWaiting).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'skipped', reason: 'replaced' }),
    );
    await expect(
      service.cancelWaitingMessages({ ...selection, reason: 'no_such_reason' }),
    ).rejects.toThrow('unknown reason');
  });

  describe("a text's picture row (feat-automation-messages AS8, M-D20 — F2)", () => {
    const PICTURE = 'upl_pictureaaaaaaaaaaaaaa';
    const NOT_BEFORE = new Date('2026-12-10T10:30:00.000Z');

    /** A run's list message 2 saved through the port, her chat open. */
    function saveInput(overrides: Record<string, unknown> = {}) {
      return {
        databaseHandle: { handle: 'unit' },
        organizationId: 7,
        channelAccountId: 11,
        contactId: 3,
        source: { automationId: 5, automationRunId: 9, automationRunStartedAt: STARTED_AT },
        step: 'messages',
        messageNumber: 2,
        versionNumber: 2,
        wordingNumber: null,
        messageKind: 'text',
        content: { stepPath: 'steps.messages.1', uploadPublicIds: [PICTURE] },
        notBefore: NOT_BEFORE,
        triggerOccurredAt: STARTED_AT,
        answersEventId: null,
        ...overrides,
      } as never;
    }

    beforeEach(() => {
      messages.findRunTriggerType.mockResolvedValue('comment');
      messages.findChatWindowFacts.mockResolvedValue({
        lastDirectMessageReceivedAt: new Date(),
        adConversationStartedAt: null,
      });
      messages.lockRunPlace.mockResolvedValue(null);
      let next = 0;
      messages.insertWaiting.mockImplementation(async (values: { messageKind: string }) => {
        next += 1;
        return {
          public_id: `igm_${values.messageKind.padEnd(20, String(next))}`,
          automation_run_started_at: STARTED_AT,
          tries: 0,
        };
      });
    });

    it('saves the picture as an `image` row just before the text, same number, version and time', async () => {
      const result = await service.saveWaitingMessage(saveInput());
      const kinds = messages.insertWaiting.mock.calls.map(([values]) => values.messageKind);
      expect(kinds).toEqual(['image', 'text']);
      for (const [values] of messages.insertWaiting.mock.calls) {
        expect(values).toMatchObject({
          messageType: 'message',
          messageNumber: 2,
          versionNumber: 2,
          notBefore: NOT_BEFORE,
          lane: 'fast',
          channel: 'direct',
          automationRunId: 9,
        });
      }
      // The caller hears the text's row: only the text moves the run.
      expect(result).toEqual({
        messagePublicId: expect.stringMatching(/^igm_text/),
        status: 'waiting',
      });
    });

    it("saves a broadcast text's picture beside it the same way", async () => {
      await service.saveWaitingMessage(
        saveInput({
          step: 'broadcast',
          messageNumber: 1,
          source: {
            broadcastId: 21,
            broadcastRecipientId: 4,
            broadcastRecipientCreatedAt: STARTED_AT,
          },
        }),
      );
      expect(messages.insertWaiting.mock.calls.map(([values]) => values.messageKind)).toEqual([
        'image',
        'text',
      ]);
      expect(messages.insertWaiting.mock.calls[0]?.[0]).toMatchObject({
        messageType: 'broadcast',
        broadcastId: 21,
        lane: 'broadcast',
        versionNumber: 2,
      });
      expect(messages.lockRunPlace).not.toHaveBeenCalled();
    });

    it('adds no picture row for a text without one, another kind, or a text answering her comment', async () => {
      await service.saveWaitingMessage(
        saveInput({ content: { stepPath: 'steps.messages.1', uploadPublicIds: [] } }),
      );
      await service.saveWaitingMessage(
        saveInput({
          messageKind: 'image',
          content: { stepPath: 'steps.messages.1', uploadPublicIds: [PICTURE] },
        }),
      );
      expect(messages.insertWaiting.mock.calls.map(([values]) => values.messageKind)).toEqual([
        'text',
        'image',
      ]);
      // Her chat closed and the text answers her comment: one private reply, the text alone.
      messages.insertWaiting.mockClear();
      messages.findChatWindowFacts.mockResolvedValue({
        lastDirectMessageReceivedAt: null,
        adConversationStartedAt: null,
      });
      await service.saveWaitingMessage(saveInput({ answersEventId: '17900000000000001' }));
      expect(messages.insertWaiting.mock.calls.map(([values]) => values.messageKind)).toEqual([
        'text',
      ]);
    });

    it("leaves the picture alone while the text's place is waiting or ended for good", async () => {
      for (const status of ['waiting', 'failed'] as const) {
        messages.insertWaiting.mockClear();
        messages.lockRunPlace.mockReset();
        messages.lockRunPlace.mockImplementation(async (place: { messageKind: string }) =>
          place.messageKind === 'text' ? messageRow({ status, message_kind: 'text' }) : null,
        );
        await service.saveWaitingMessage(saveInput());
        expect(messages.insertWaiting).not.toHaveBeenCalled();
        expect(
          messages.lockRunPlace.mock.calls.every(([place]) => place.messageKind === 'text'),
        ).toBe(true);
      }
    });

    it("a picture row's result moves neither the run nor the broadcast, whatever it is", async () => {
      messages.hasTextBeside.mockResolvedValue(true);
      for (const status of ['sent', 'failed'] as const) {
        messages.finishSending.mockResolvedValueOnce(messageRow({ message_kind: 'image' }));
        await service.saveSendResult(
          resultInput({ status, reason: status === 'failed' ? 'tries_used_up' : null }),
        );
        messages.finishSending.mockResolvedValueOnce(
          messageRow({
            message_kind: 'image',
            automation_run_id: null,
            automation_id: null,
            broadcast_id: 21,
            message_type: 'broadcast',
            message_number: 1,
          }),
        );
        await service.saveSendResult(
          resultInput({ status, reason: status === 'failed' ? 'tries_used_up' : null }),
        );
      }
      expect(messages.hasTextBeside).toHaveBeenCalledTimes(4);
      expect(recordRunMessageResult).not.toHaveBeenCalled();
      expect(recordBroadcastMessageResult).not.toHaveBeenCalled();
      // Its day line is still kept: the picture is a DM of its own.
      expect(dayCounts.addToToday).toHaveBeenCalled();
    });

    it('an image message of its own (no text beside it) still moves the run', async () => {
      messages.finishSending.mockResolvedValueOnce(messageRow({ message_kind: 'image' }));
      await service.saveSendResult(resultInput());
      expect(messages.hasTextBeside).toHaveBeenCalledTimes(1);
      expect(recordRunMessageResult).toHaveBeenCalledWith(
        expect.objectContaining({ messageNumber: 2, result: 'sent' }),
      );
    });
  });
});
