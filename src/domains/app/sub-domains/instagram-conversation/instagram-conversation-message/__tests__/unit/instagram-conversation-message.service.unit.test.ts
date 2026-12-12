import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { CONTACT_CHAT_WINDOW_MS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { InstagramConversationViewRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import {
  InstagramConversationMessageService,
  type InstagramConversationMessageServiceDependencies,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';

/** The repositories the service builds with `new`, and the untested-Meta-feature list. */
const mocks = vi.hoisted(() => ({
  conversations: {
    findViewByPublicId: vi.fn(),
    findActiveMembershipIdOfUser: vi.fn(),
    update: vi.fn(),
  },
  messages: {
    list: vi.fn(),
    insert: vi.fn(),
    finishTeamReply: vi.fn(),
    findViewByPublicId: vi.fn(),
    findTapNames: vi.fn(),
  },
  savedReplies: {
    findByPublicId: vi.fn(),
    recordUse: vi.fn(),
  },
  untested: { features: ['mark_seen'] as string[] },
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    InstagramConversationRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.conversations;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    InstagramConversationMessageRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.messages;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/saved-reply/saved-reply.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    SavedReplyRepository: class {
      constructor() {
        // biome-ignore lint/correctness/noConstructorReturn: the shared mock stands in for every instance.
        return mocks.savedReplies;
      }
    },
  }),
);

vi.mock(
  '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      get APP_UNTESTED_META_FEATURES() {
        return mocks.untested.features;
      },
    };
  },
);

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const CONVERSATION_PUBLIC_ID = 'igcv_a1b2c3d4e5f6g7h8i9j0k';
const MESSAGE_PUBLIC_ID = 'igcm_a1b2c3d4e5f6g7h8i9j0k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };

/** Her conversation as the repository reads it; her last DM `minutesAgo` ago (the window's start). */
function conversationRow(
  overrides: Partial<InstagramConversationViewRow> & { minutesAgo?: number } = {},
): InstagramConversationViewRow {
  const { minutesAgo = 10, ...rest } = overrides;
  return {
    id: 31,
    public_id: CONVERSATION_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 5,
    contact_id: 41,
    state: 'waiting_on_us',
    taken_by: null,
    taken_by_membership_id: null,
    taken_at: null,
    last_team_message_at: null,
    snoozed_until: null,
    unread_count: 1,
    last_read_at: null,
    last_message_at: new Date(Date.now() - minutesAgo * 60_000),
    last_message_sender_type: 'contact',
    last_message_preview: 'Hello',
    first_response_at: null,
    last_response_at: null,
    meta_conversation_id: null,
    created_at: new Date('2026-11-27T09:00:00.000Z'),
    updated_at: new Date('2026-11-27T09:00:00.000Z'),
    contact_public_id: 'con_a1b2c3d4e5f6g7h8i9j0k',
    contact_username: 'riya',
    contact_full_name: 'Riya Shah',
    contact_profile_picture_url: null,
    channel_account_public_id: 'cha_a1b2c3d4e5f6g7h8i9j0k',
    taken_by_membership_public_id: null,
    last_direct_message_received_at: new Date(Date.now() - minutesAgo * 60_000),
    last_message_kind: 'text',
    contact_instagram_user_id: '17841400000000001',
    ...rest,
  } as InstagramConversationViewRow;
}

/** One message view row as the repository reads it. */
function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 51,
    public_id: MESSAGE_PUBLIC_ID,
    organization_id: 7,
    instagram_conversation_id: 31,
    channel_account_id: 5,
    contact_id: 41,
    sender_type: 'team_member',
    kind: 'text',
    text: 'On its way',
    attachments: [],
    sent_content: null,
    tap_payload: null,
    reply_to_meta_message_id: null,
    reaction: null,
    meta_message_id: 'm_meta_1',
    automation_id: null,
    automation_run_id: null,
    broadcast_id: null,
    instagram_outgoing_message_id: null,
    sent_by_membership_id: 61,
    send_status: 'sent',
    failure_reason: null,
    is_edited: false,
    edited_at: null,
    is_unsent: false,
    seen_at: null,
    sent_at: new Date('2026-11-28T09:00:00.000Z'),
    created_at: new Date('2026-11-28T09:00:00.000Z'),
    automation_public_id: null,
    automation_name: null,
    broadcast_public_id: null,
    broadcast_name: null,
    sent_by_membership_public_id: 'mem_a1b2c3d4e5f6g7h8i9j0k',
    sent_by_first_name: 'Ada',
    sent_by_last_name: null,
    reply_to_public_id: null,
    ...overrides,
  };
}

/** The account's send access: sendable with a token. */
const access = {
  channelAccount: { organizationId: 7, channelAccountId: 5 },
  channelAccountPublicId: 'cha_a1b2c3d4e5f6g7h8i9j0k',
  channelConnection: { organizationId: 7, channelConnectionId: 3 },
  channelConnectionPublicId: 'chc_a1b2c3d4e5f6g7h8i9j0k',
  clientBusinessId: null,
  instagramUserId: '17841400000000099',
  encryptedAccessToken: 'encrypted-token',
  isSendable: true,
};

/** The team reply's parsed body. */
function replyInput(overrides: Record<string, unknown> = {}) {
  return {
    text: 'On its way',
    uploadPublicId: undefined,
    replyToMessagePublicId: undefined,
    savedReplyPublicId: undefined,
    ...overrides,
  };
}

/**
 * The team inbox's message service decisions (feat-instagram-inbox routes-final § 2.B, ROUTE row
 * R8, I-D9, I-D10) with every repository, the send access and Meta mocked: the team reply's guards
 * (the window, the account's stops, Meta's usage), its direct send and saved result, the saved-reply
 * use, the thread list, reactions and typing inside the window, and mark seen behind its setting
 * and Meta's test.
 */
describe('InstagramConversationMessageService', () => {
  let dependencies: {
    organizationService: {
      requireOrganizationByPublicId: ReturnType<typeof vi.fn>;
      resolveUserNamesByInternalIds: ReturnType<typeof vi.fn>;
    };
    sendAccessService: {
      readSendAccess: ReturnType<typeof vi.fn>;
      readSendPace: ReturnType<typeof vi.fn>;
      buildUsageRecorder: ReturnType<typeof vi.fn>;
    };
    laneService: { readActiveStop: ReturnType<typeof vi.fn> };
    breakPort: {
      markConnectionBroken: ReturnType<typeof vi.fn>;
      markAccountBroken: ReturnType<typeof vi.fn>;
    };
    attachmentService: { findOrUploadAttachment: ReturnType<typeof vi.fn> };
    filePort: { findUsableMessageFile: ReturnType<typeof vi.fn> };
    settingsService: { findSettings: ReturnType<typeof vi.fn> };
    metaClient: {
      sendMessage: ReturnType<typeof vi.fn>;
      sendSenderAction: ReturnType<typeof vi.fn>;
      sendReaction: ReturnType<typeof vi.fn>;
    };
  };

  function service() {
    return new InstagramConversationMessageService(
      dependencies as unknown as InstagramConversationMessageServiceDependencies,
    );
  }

  beforeEach(() => {
    mocks.untested.features = ['mark_seen'];
    for (const group of [mocks.conversations, mocks.messages, mocks.savedReplies]) {
      for (const fn of Object.values(group)) fn.mockReset();
    }
    mocks.conversations.findViewByPublicId.mockResolvedValue(conversationRow());
    mocks.conversations.findActiveMembershipIdOfUser.mockResolvedValue(61);
    mocks.conversations.update.mockResolvedValue(true);
    mocks.messages.insert.mockResolvedValue({ id: 51, public_id: MESSAGE_PUBLIC_ID });
    mocks.messages.finishTeamReply.mockResolvedValue(true);
    mocks.messages.findViewByPublicId.mockResolvedValue(messageRow());
    mocks.messages.findTapNames.mockResolvedValue({
      automations: new Map(),
      broadcasts: new Map(),
    });
    dependencies = {
      organizationService: {
        requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: 'TEAM' })),
        resolveUserNamesByInternalIds: vi.fn(async () => new Map()),
      },
      sendAccessService: {
        readSendAccess: vi.fn(async () => access),
        readSendPace: vi.fn(async () => ({ pace: 'go', waitUntil: null })),
        buildUsageRecorder: vi.fn(() => vi.fn()),
      },
      laneService: { readActiveStop: vi.fn(async () => null) },
      breakPort: { markConnectionBroken: vi.fn(), markAccountBroken: vi.fn() },
      attachmentService: { findOrUploadAttachment: vi.fn() },
      filePort: { findUsableMessageFile: vi.fn() },
      settingsService: {
        findSettings: vi.fn(async () => ({ is_mark_seen_on_open_enabled: true })),
      },
      metaClient: {
        sendMessage: vi.fn(async () => ({ messageId: 'm_meta_1' })),
        sendSenderAction: vi.fn(async () => undefined),
        sendReaction: vi.fn(async () => undefined),
      },
    };
  });

  describe('sendTeamReply (route 165)', () => {
    function sendReply(input = replyInput()) {
      return service().sendTeamReply({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input,
      });
    }

    it('sends directly, saves it sending first, then sent with Meta’s id, and takes a free conversation', async () => {
      const answer = await sendReply();

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          recipient: { id: '17841400000000001' },
          message: { text: 'On its way' },
        }),
      );
      expect(mocks.messages.insert).toHaveBeenCalledWith(
        expect.objectContaining({
          sender_type: 'team_member',
          send_status: 'sending',
          sent_by_membership_id: 61,
          text: 'On its way',
        }),
      );
      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({
          sendStatus: 'sent',
          metaMessageId: 'm_meta_1',
          failureReason: null,
        }),
      );
      expect(mocks.conversations.update).toHaveBeenCalledWith(
        expect.objectContaining({
          change: expect.objectContaining({
            state: 'waiting_on_contact',
            taken_by: 'team_member',
            taken_by_membership_id: 61,
          }),
        }),
      );
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID, send_status: 'sent' });
    });

    it('answers 409 instagram_conversation_window_closed with window_ends_at outside the 24-hour window and saves nothing', async () => {
      const lastReceivedAt = new Date(Date.now() - CONTACT_CHAT_WINDOW_MS - 60_000);
      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_direct_message_received_at: lastReceivedAt }),
      );

      await expect(sendReply()).rejects.toMatchObject({
        statusCode: 409,
        reason: 'instagram_conversation_window_closed',
        fields: {
          window_ends_at: new Date(lastReceivedAt.getTime() + CONTACT_CHAT_WINDOW_MS).toISOString(),
        },
      });
      expect(mocks.messages.insert).not.toHaveBeenCalled();
      expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
    });

    it.each(['login_expired', 'access_off', 'account_not_shared'])(
      'answers 409 instagram_account_sending_stopped for the account’s %s stop',
      async (stopReason) => {
        dependencies.laneService.readActiveStop.mockResolvedValue({ reason: stopReason });

        await expect(sendReply()).rejects.toMatchObject({
          statusCode: 409,
          reason: 'instagram_account_sending_stopped',
          fields: { stop_reason: stopReason },
        });
        expect(mocks.messages.insert).not.toHaveBeenCalled();
      },
    );

    it('answers 409 login_expired when the account is not sendable', async () => {
      dependencies.sendAccessService.readSendAccess.mockResolvedValue({
        ...access,
        isSendable: false,
      });

      await expect(sendReply()).rejects.toMatchObject({
        reason: 'instagram_account_sending_stopped',
        fields: { stop_reason: 'login_expired' },
      });
    });

    it('answers 429 meta_usage_wait with a Retry-After while Meta’s usage is at the wait percent', async () => {
      dependencies.sendAccessService.readSendPace.mockResolvedValue({
        pace: 'wait',
        waitUntil: new Date(Date.now() + 90_000),
      });

      const refusal = sendReply();

      await expect(refusal).rejects.toMatchObject({ statusCode: 429, reason: 'meta_usage_wait' });
      const error = (await refusal.catch((caught: unknown) => caught)) as {
        retryAfterSeconds: number;
      };
      expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(89);
      expect(mocks.messages.insert).not.toHaveBeenCalled();
    });

    it('answers 503 instagram_unavailable when Meta is down and keeps the reply failed', async () => {
      dependencies.metaClient.sendMessage.mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(sendReply()).rejects.toMatchObject({
        statusCode: 503,
        reason: 'instagram_unavailable',
      });
      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({ sendStatus: 'failed', metaMessageId: null }),
      );
    });

    it('answers a file + text reply whose file went and whose text did not as sent text_not_sent — never a 503 that would let a retry send the file twice', async () => {
      dependencies.filePort.findUsableMessageFile.mockResolvedValue({ content_type: 'image/png' });
      dependencies.attachmentService.findOrUploadAttachment.mockResolvedValue({
        status: 'ready',
        attachmentId: 'att_1',
      });
      dependencies.metaClient.sendMessage
        .mockResolvedValueOnce({ messageId: 'm_file' })
        .mockRejectedValueOnce(new Error('connect ECONNREFUSED'));

      const answer = await sendReply(replyInput({ uploadPublicId: 'upl_a1b2c3d4e5f6g7h8i9j0k' }));

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledTimes(2);
      expect(mocks.messages.finishTeamReply).toHaveBeenCalledWith(
        expect.objectContaining({
          sendStatus: 'sent',
          metaMessageId: 'm_file',
          failureReason: 'text_not_sent',
        }),
      );
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID });
    });

    it('never answers an error once Meta took the reply: a failing save is tried twice, then the reply is answered from memory', async () => {
      mocks.messages.insert.mockResolvedValue(
        messageRow({ id: 51, public_id: MESSAGE_PUBLIC_ID, send_status: 'sending' }),
      );
      mocks.messages.finishTeamReply.mockRejectedValue(new Error('connection reset'));

      const answer = await sendReply();

      expect(mocks.messages.finishTeamReply).toHaveBeenCalledTimes(2);
      expect(answer).toMatchObject({ id: MESSAGE_PUBLIC_ID, send_status: 'sent' });
    });

    it('counts one response for a reply answering her, and none for a second reply after ours (AN1, WC-4)', async () => {
      const dayCounts = vi.fn(async () => undefined);
      (dependencies as unknown as { dayCounts: typeof dayCounts }).dayCounts = dayCounts;
      await sendReply();
      expect(dayCounts).toHaveBeenCalledTimes(1);
      expect(dayCounts).toHaveBeenCalledWith(
        expect.objectContaining({
          contactId: 41,
          counts: expect.objectContaining({ responses: 1 }),
        }),
      );
      // The first reply made the team the last sender: the next reply answers no one.
      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_message_sender_type: 'team_member' }),
      );
      await sendReply(replyInput());
      expect(dayCounts).toHaveBeenCalledTimes(1);
    });

    it('answers 403 membership_required for a caller without a membership (an API key)', async () => {
      await expect(
        service().sendTeamReply({
          caller: { scope, userPublicId: null },
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: replyInput(),
        }),
      ).rejects.toMatchObject({ statusCode: 403, reason: 'membership_required' });
    });

    it('fills a saved reply’s placeholders and counts its use in the reply’s commit', async () => {
      mocks.savedReplies.findByPublicId.mockResolvedValue({
        id: 4,
        text: 'Hi {first_name}, thanks!',
      });

      await sendReply(
        replyInput({ text: undefined, savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' }),
      );

      expect(dependencies.metaClient.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ message: { text: 'Hi Riya, thanks!' } }),
      );
      expect(mocks.savedReplies.recordUse).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, savedReplyId: 4 }),
      );
    });

    it('answers 404 saved_reply_not_found for another organization’s saved reply and sends nothing', async () => {
      mocks.savedReplies.findByPublicId.mockResolvedValue(null);

      await expect(
        sendReply(replyInput({ savedReplyPublicId: 'svr_a1b2c3d4e5f6g7h8i9j0k' })),
      ).rejects.toMatchObject({ statusCode: 404, reason: 'saved_reply_not_found' });
      expect(dependencies.metaClient.sendMessage).not.toHaveBeenCalled();
      expect(mocks.messages.insert).not.toHaveBeenCalled();
    });

    it('answers 404 instagram_conversation_not_found for another organization’s conversation', async () => {
      mocks.conversations.findViewByPublicId.mockResolvedValue(null);

      await expect(sendReply()).rejects.toMatchObject({
        statusCode: 404,
        reason: 'instagram_conversation_not_found',
      });
    });
  });

  describe('listMessages (route 164)', () => {
    it('reads the thread of this organization’s conversation with its filters and serializes each row', async () => {
      mocks.messages.list.mockResolvedValue({
        items: [messageRow()],
        limit: 25,
        has_more: false,
        next_cursor: null,
      });

      const page = await service().listMessages({
        scope,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        query: { kind: 'text', senderType: 'contact', limit: 25, after: undefined },
      });

      expect(mocks.messages.list).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 31,
        query: { kind: 'text', senderType: 'contact', limit: 25, after: undefined },
      });
      expect(page).toMatchObject({
        limit: 25,
        has_more: false,
        items: [{ id: MESSAGE_PUBLIC_ID }],
      });
    });
  });

  describe('reactToMessage (route 166) and sendTyping (route 163)', () => {
    it('reacts inside the window through Meta', async () => {
      await service().reactToMessage({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        messagePublicId: MESSAGE_PUBLIC_ID,
        input: { reaction: 'love' },
      });

      expect(dependencies.metaClient.sendReaction).toHaveBeenCalledWith(
        expect.objectContaining({ metaMessageId: 'm_meta_1', reaction: 'love' }),
      );
    });

    it('answers 404 for a message without Meta’s id, and 409 window closed outside the window', async () => {
      mocks.messages.findViewByPublicId.mockResolvedValueOnce(
        messageRow({ meta_message_id: null }),
      );
      await expect(
        service().reactToMessage({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          messagePublicId: MESSAGE_PUBLIC_ID,
          input: { reaction: 'love' },
        }),
      ).rejects.toMatchObject({ reason: 'instagram_conversation_message_not_found' });

      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ last_direct_message_received_at: null }),
      );
      await expect(
        service().reactToMessage({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          messagePublicId: MESSAGE_PUBLIC_ID,
          input: { reaction: 'love' },
        }),
      ).rejects.toMatchObject({ reason: 'instagram_conversation_window_closed' });
      expect(dependencies.metaClient.sendReaction).not.toHaveBeenCalled();
    });

    it('sends typing inside the window and refuses it once the window closed', async () => {
      await service().sendTyping({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID });
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'typing_on' }),
      );

      mocks.conversations.findViewByPublicId.mockResolvedValue(
        conversationRow({ minutesAgo: CONTACT_CHAT_WINDOW_MS / 60_000 + 5 }),
      );
      await expect(
        service().sendTyping({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 409, reason: 'instagram_conversation_window_closed' });
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledTimes(1);
    });
  });

  describe('sendMarkSeenOnOpen (route 162)', () => {
    it('is off while Meta’s test of mark_seen has not passed — no settings read, no Meta call', async () => {
      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('off');

      expect(dependencies.settingsService.findSettings).not.toHaveBeenCalled();
      expect(dependencies.metaClient.sendSenderAction).not.toHaveBeenCalled();
    });

    it('once the test passed, sends mark_seen only when the account’s setting is on', async () => {
      mocks.untested.features = [];

      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('sent');
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'mark_seen' }),
      );

      dependencies.settingsService.findSettings.mockResolvedValue({
        is_mark_seen_on_open_enabled: false,
      });
      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('off');
      expect(dependencies.metaClient.sendSenderAction).toHaveBeenCalledTimes(1);
    });

    it('answers failed, never throws, when Meta refuses it', async () => {
      mocks.untested.features = [];
      dependencies.metaClient.sendSenderAction.mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(
        service().sendMarkSeenOnOpen({ scope, conversation: conversationRow() }),
      ).resolves.toBe('failed');
    });
  });
});
