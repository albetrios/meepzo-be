import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/shared/errors/index.js';
import type {
  InstagramConversationRepository,
  InstagramConversationViewRow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import { InstagramConversationService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.service.js';
import type {
  InstagramConversationListQuery,
  InstagramConversationUpdateInput,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';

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

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const CONVERSATION_PUBLIC_ID = 'igcv_abcdefghij0123456789k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };
const apiKeyCaller = { scope, userPublicId: null };
const at = new Date('2026-11-27T08:00:00.000Z');

/** A conversation view row as the repository reads it, any column overridden. */
function conversationRow(
  overrides: Partial<InstagramConversationViewRow> = {},
): InstagramConversationViewRow {
  return {
    id: 4,
    public_id: CONVERSATION_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 3,
    contact_id: 9,
    state: 'waiting_on_us',
    taken_by: null,
    taken_by_membership_id: null,
    taken_at: null,
    last_team_message_at: null,
    snoozed_until: null,
    unread_count: 2,
    last_read_at: null,
    last_message_at: at,
    last_message_sender_type: 'contact',
    last_message_preview: 'Hello',
    first_response_at: null,
    last_response_at: null,
    meta_conversation_id: null,
    created_at: at,
    updated_at: at,
    contact_public_id: 'con_abcdefghij0123456789k',
    contact_username: 'jane.doe',
    contact_full_name: 'Jane Doe',
    contact_profile_picture_url: null,
    channel_account_public_id: 'cha_abcdefghij0123456789k',
    taken_by_membership_public_id: null,
    last_direct_message_received_at: at,
    ad_conversation_started_at: null,
    last_message_kind: 'text',
    contact_instagram_user_id: '17841400000000001',
    ...overrides,
  };
}

/** Route 155's parsed query with no filter, any field overridden. */
function listQuery(
  overrides: Partial<InstagramConversationListQuery> = {},
): InstagramConversationListQuery {
  return {
    state: undefined,
    assignee: undefined,
    isUnread: undefined,
    isWindowClosing: undefined,
    channelAccountPublicId: undefined,
    tag: undefined,
    q: undefined,
    limit: 25,
    after: undefined,
    ...overrides,
  };
}

/** Route 159's parsed body with nothing to change, any field overridden. */
function updateInput(
  overrides: Partial<InstagramConversationUpdateInput> = {},
): InstagramConversationUpdateInput {
  return {
    state: undefined,
    takenByMemberPublicId: undefined,
    snoozedUntil: undefined,
    expectedUpdatedAt: undefined,
    ...overrides,
  };
}

/** The reason a refused call answered. */
async function reasonOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { reason?: string }).reason;
  }
}

/**
 * The team inbox's conversation service (feat-instagram-inbox routes-final § 2.A, routes 155–162)
 * with the repository mocked: the team check, the assignee and account filters, the changes
 * cursor, the 404, the change rules, take / release and mark read.
 */
describe('InstagramConversationService', () => {
  let repository: Record<string, ReturnType<typeof vi.fn>>;
  let organizationType: string;
  const markSeen = vi.fn(async () => undefined);
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: organizationType })),
    resolveUserPublicIdByInternalId: vi.fn(async () => caller.userPublicId),
  } as unknown as OrganizationService;

  function service() {
    return new InstagramConversationService(
      repository as unknown as InstagramConversationRepository,
      organizationService,
      { sendMarkSeenOnOpen: markSeen },
    );
  }

  beforeEach(() => {
    organizationType = 'TEAM';
    markSeen.mockClear();
    repository = {
      findSummaryByContactId: vi.fn(async () => null),
      list: vi.fn(async () => ({ items: [], limit: 25, has_more: false, next_cursor: null })),
      counts: vi.fn(async () => ({ unread: 1, mine: 2, unassigned: 3, waiting_on_us: 4 })),
      listChangedAfter: vi.fn(async () => []),
      findViewByPublicId: vi.fn(async () => conversationRow()),
      findActiveMembershipId: vi.fn(async () => 12),
      findActiveMembershipIdOfUser: vi.fn(async () => 11),
      findChannelAccountId: vi.fn(async () => 3),
      findMessageSentAt: vi.fn(async () => at),
      countContactMessagesAfter: vi.fn(async () => 1),
      update: vi.fn(async () => true),
    };
  });

  describe('reads', () => {
    it('lists with the organization id and the caller as "me"', async () => {
      await service().listConversations({ caller, query: listQuery({ assignee: 'me' }) });

      expect(repository.findActiveMembershipIdOfUser).toHaveBeenCalledWith({
        organizationId: 7,
        userPublicId: caller.userPublicId,
      });
      expect(repository.list).toHaveBeenCalledWith({
        organizationId: 7,
        query: expect.objectContaining({ takenByMembershipId: 11, limit: 25 }),
      });
    });

    it('gives an empty page for "me" from an API key, an unknown member or an unknown account', async () => {
      const empty = { items: [], limit: 25, has_more: false, next_cursor: null };
      await expect(
        service().listConversations({ caller: apiKeyCaller, query: listQuery({ assignee: 'me' }) }),
      ).resolves.toEqual(empty);
      repository.findActiveMembershipId?.mockResolvedValueOnce(null);
      await expect(
        service().listConversations({
          caller,
          query: listQuery({ assignee: 'mem_abcdefghij0123456789k' }),
        }),
      ).resolves.toEqual(empty);
      repository.findChannelAccountId?.mockResolvedValueOnce(null);
      await expect(
        service().listConversations({
          caller,
          query: listQuery({ channelAccountPublicId: 'cha_abcdefghij0123456789k' }),
        }),
      ).resolves.toEqual(empty);
      expect(repository.list).not.toHaveBeenCalled();
    });

    it('answers 404 team_organization_required on a personal organization', async () => {
      organizationType = 'PERSONAL';
      expect(await reasonOf(service().listConversations({ caller, query: listQuery() }))).toBe(
        'team_organization_required',
      );
    });

    it('counts with the caller membership', async () => {
      await expect(service().getCounts({ caller })).resolves.toEqual({
        unread: 1,
        mine: 2,
        unassigned: 3,
        waiting_on_us: 4,
      });
      expect(repository.counts).toHaveBeenCalledWith({ organizationId: 7, callerMembershipId: 11 });
    });

    it('polls changes after a first-poll time, and asks for a full reload past 24 hours', async () => {
      const recent = new Date(Date.now() - 60_000).toISOString();
      const changes = await service().listChanges({ caller, since: recent });
      expect(changes.is_full_reload_needed).toBe(false);
      expect(repository.listChangedAfter).toHaveBeenCalledWith(
        expect.objectContaining({ organizationId: 7, changedAfter: recent, afterId: 0 }),
      );

      const old = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
      const reload = await service().listChanges({ caller, since: old });
      expect(reload).toMatchObject({ items: [], is_full_reload_needed: true });
      expect(repository.listChangedAfter).toHaveBeenCalledTimes(1);
    });

    it('refuses a malformed cursor with 400 on since', async () => {
      await expect(service().listChanges({ caller, since: 'not-a-cursor' })).rejects.toBeInstanceOf(
        ValidationError,
      );
    });

    it('opens one conversation, else 404 instagram_conversation_not_found', async () => {
      await expect(
        service().getConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).resolves.toMatchObject({ id: CONVERSATION_PUBLIC_ID, unread_count: 2 });
      repository.findViewByPublicId?.mockResolvedValueOnce(null);
      const refused = service().getConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(NotFoundError);
    });

    it('hands the contact summary through to the repository', async () => {
      await service().findContactSummary({ organizationId: 7, contactId: 9 });
      expect(repository.findSummaryByContactId).toHaveBeenCalledWith({
        organizationId: 7,
        contactId: 9,
      });
    });
  });

  describe('route 159 — the change', () => {
    it('writes only the fields that differ and names them', async () => {
      const result = await service().updateConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: updateInput({ state: 'closed', takenByMemberPublicId: 'mem_abcdefghij0123456789k' }),
      });

      expect(result.changedFields).toEqual(['state', 'taken_by_member_id']);
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({
          state: 'closed',
          taken_by: 'team_member',
          taken_by_membership_id: 12,
        }),
      });
    });

    it('writes nothing when nothing changed', async () => {
      const result = await service().updateConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: updateInput({ state: 'waiting_on_us' }),
      });
      expect(result.changedFields).toEqual([]);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 409 record_changed on a stale expected_updated_at', async () => {
      expect(
        await reasonOf(
          service().updateConversation({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
            input: updateInput({ state: 'closed', expectedUpdatedAt: '2026-11-26T08:00:00.000Z' }),
          }),
        ),
      ).toBe('record_changed');
    });

    it('answers 400 for a holder who is not an active member here', async () => {
      repository.findActiveMembershipId?.mockResolvedValueOnce(null);
      await expect(
        service().updateConversation({
          caller,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          input: updateInput({ takenByMemberPublicId: 'mem_abcdefghij0123456789k' }),
        }),
      ).rejects.toBeInstanceOf(ValidationError);
    });
  });

  describe('routes 160–161 — take and release', () => {
    it('takes a conversation nobody holds', async () => {
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(true);
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({ taken_by: 'team_member', taken_by_membership_id: 11 }),
      });
    });

    it('takes over one the Instagram app holds', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'instagram_app', taken_at: at }),
      );
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(true);
    });

    it('keeps a repeat by the holder unchanged', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 11, taken_at: at }),
      );
      const result = await service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      expect(result.isChanged).toBe(false);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 409 instagram_conversation_taken when another member holds it', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 99, taken_at: at }),
      );
      const refused = service().takeConversation({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(ConflictError);
      expect(await reasonOf(refused)).toBe('instagram_conversation_taken');
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('answers 403 membership_required for an API key', async () => {
      const refused = service().takeConversation({
        caller: apiKeyCaller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
      });
      await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
    });

    it('answers 422 for a personal organization on a write', async () => {
      organizationType = 'PERSONAL';
      await expect(
        service().takeConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
      ).rejects.toMatchObject({ statusCode: 422 });
    });

    it('releases a held conversation, and answers 409 instagram_conversation_not_taken when nobody holds it', async () => {
      repository.findViewByPublicId?.mockResolvedValueOnce(
        conversationRow({ taken_by: 'team_member', taken_by_membership_id: 99, taken_at: at }),
      );
      await service().releaseConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID });
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: { taken_by: null, taken_by_membership_id: null, taken_at: null },
      });

      expect(
        await reasonOf(
          service().releaseConversation({ caller, conversationPublicId: CONVERSATION_PUBLIC_ID }),
        ),
      ).toBe('instagram_conversation_not_taken');
    });
  });

  describe('route 162 — mark read', () => {
    it('marks all read and hands the read conversation to the mark-seen sender after the unit', async () => {
      await service().markConversationRead({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        upToMessagePublicId: undefined,
      });
      expect(repository.update).toHaveBeenCalledWith({
        organizationId: 7,
        conversationId: 4,
        change: expect.objectContaining({ unread_count: 0 }),
      });
      expect(markSeen).toHaveBeenCalledWith({
        scope,
        conversation: expect.objectContaining({ id: 4 }),
      });
    });

    it('keeps her messages after the one read unread', async () => {
      await service().markConversationRead({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        upToMessagePublicId: 'igcm_abcdefghij0123456789k',
      });
      expect(repository.update).toHaveBeenCalledWith(
        expect.objectContaining({ change: expect.objectContaining({ unread_count: 1 }) }),
      );
    });

    it('answers 404 instagram_conversation_message_not_found for a message not of this conversation', async () => {
      repository.findMessageSentAt?.mockResolvedValueOnce(null);
      expect(
        await reasonOf(
          service().markConversationRead({
            caller,
            conversationPublicId: CONVERSATION_PUBLIC_ID,
            upToMessagePublicId: 'igcm_abcdefghij0123456789k',
          }),
        ),
      ).toBe('instagram_conversation_message_not_found');
      expect(markSeen).not.toHaveBeenCalled();
    });
  });
});
