import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { ForbiddenError, NotFoundError } from '@/shared/errors/index.js';
import type { InstagramConversationNoteViewRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.repository.js';
import { InstagramConversationNoteService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.service.js';

// Hoisted with the mocks below: the service's modules import the repositories first.
const { noteRepository, conversationRepository } = vi.hoisted(() => ({
  noteRepository: {
    list: vi.fn(),
    insert: vi.fn(),
    findLiveViewByPublicId: vi.fn(),
    softDelete: vi.fn(),
  },
  conversationRepository: {
    findViewByPublicId: vi.fn(),
    findActiveMembershipIdOfUser: vi.fn(),
  },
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
// The service builds its repositories inside the unit; both stand in for them here.
vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.repository.js',
  () => ({
    InstagramConversationNoteRepository: vi.fn(function noteRepositoryStandIn() {
      return noteRepository;
    }),
  }),
);
vi.mock(
  '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js',
  () => ({
    InstagramConversationRepository: vi.fn(function conversationRepositoryStandIn() {
      return conversationRepository;
    }),
  }),
);

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const CONVERSATION_PUBLIC_ID = 'igcv_abcdefghij0123456789k';
const NOTE_PUBLIC_ID = 'igcn_k2m4n6p8q1r3s5t7v9w2x';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };

/** A note view row as the repository reads it, any column overridden. */
function noteRow(
  overrides: Partial<InstagramConversationNoteViewRow> = {},
): InstagramConversationNoteViewRow {
  const createdAt = new Date('2026-11-27T10:00:00.000Z');
  return {
    id: 1,
    public_id: NOTE_PUBLIC_ID,
    organization_id: 7,
    instagram_conversation_id: 4,
    author_membership_id: 11,
    text: 'Asked for the Pune price list',
    deleted_at: null,
    created_at: createdAt,
    updated_at: createdAt,
    author_membership_public_id: 'mem_p3q8r2s7t1u6v4w9x5y0z',
    author_user_id: 21,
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
 * The team inbox's note service (feat-instagram-inbox routes-final § 2.C, routes 167–169) with the
 * repositories mocked: the conversation's 404, the author as the caller's membership, an API key,
 * and who may remove a note.
 */
describe('InstagramConversationNoteService', () => {
  let organizationType: string;
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: organizationType })),
    resolveUserNamesByInternalIds: vi.fn(
      async () => new Map([[21, { first_name: 'Asha', last_name: 'Rao' }]]),
    ),
  };
  const service = () => new InstagramConversationNoteService(organizationService as never);

  beforeEach(() => {
    organizationType = 'TEAM';
    for (const mock of [
      ...Object.values(noteRepository),
      ...Object.values(conversationRepository),
    ]) {
      mock.mockReset();
    }
    conversationRepository.findViewByPublicId.mockResolvedValue({ id: 4 });
    conversationRepository.findActiveMembershipIdOfUser.mockResolvedValue(11);
    noteRepository.list.mockResolvedValue({
      items: [noteRow()],
      limit: 25,
      has_more: false,
      next_cursor: null,
    });
    noteRepository.insert.mockResolvedValue(undefined);
    noteRepository.findLiveViewByPublicId.mockResolvedValue(noteRow());
    noteRepository.softDelete.mockResolvedValue(true);
  });

  it('lists the conversation’s notes with the organization and conversation ids', async () => {
    const page = await service().listNotes({
      scope,
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      query: { limit: 25, after: undefined },
    });
    expect(page.items.map((note) => note.id)).toEqual([NOTE_PUBLIC_ID]);
    expect(noteRepository.list).toHaveBeenCalledWith({
      organizationId: 7,
      conversationId: 4,
      limit: 25,
      after: undefined,
    });
  });

  it('answers 404 instagram_conversation_not_found for another organization’s conversation', async () => {
    conversationRepository.findViewByPublicId.mockResolvedValue(null);
    expect(
      await reasonOf(
        service().listNotes({
          scope,
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          query: { limit: 25, after: undefined },
        }),
      ),
    ).toBe('instagram_conversation_not_found');
  });

  it('adds a note with the caller’s membership as its author', async () => {
    const note = await service().addNote({
      caller,
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      input: { text: 'Asked for the Pune price list' },
    });
    expect(note.author?.member_id).toBe('mem_p3q8r2s7t1u6v4w9x5y0z');
    expect(noteRepository.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: 7,
        instagram_conversation_id: 4,
        author_membership_id: 11,
        text: 'Asked for the Pune price list',
        public_id: expect.stringMatching(/^igcn_/),
      }),
    );
  });

  it('answers 403 membership_required for an API key, and writes nothing', async () => {
    const refused = service().addNote({
      caller: { scope, userPublicId: null },
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      input: { text: 'Hi' },
    });
    await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
    expect(await reasonOf(refused)).toBe('membership_required');
    expect(noteRepository.insert).not.toHaveBeenCalled();
  });

  it('answers 422 on a write for a personal organization', async () => {
    organizationType = 'PERSONAL';
    await expect(
      service().addNote({
        caller,
        conversationPublicId: CONVERSATION_PUBLIC_ID,
        input: { text: 'Hi' },
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it('removes the author’s own note without contact:delete', async () => {
    await service().deleteNote({
      caller: { ...caller, canDeleteAnyNote: false },
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      notePublicId: NOTE_PUBLIC_ID,
    });
    expect(noteRepository.softDelete).toHaveBeenCalledWith({ organizationId: 7, noteId: 1 });
  });

  it('refuses another member’s note without contact:delete (403 instagram_conversation_note_not_author)', async () => {
    conversationRepository.findActiveMembershipIdOfUser.mockResolvedValue(99);
    const refused = service().deleteNote({
      caller: { ...caller, canDeleteAnyNote: false },
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      notePublicId: NOTE_PUBLIC_ID,
    });
    await expect(refused).rejects.toBeInstanceOf(ForbiddenError);
    expect(await reasonOf(refused)).toBe('instagram_conversation_note_not_author');
    expect(noteRepository.softDelete).not.toHaveBeenCalled();
  });

  it('removes another member’s note with contact:delete', async () => {
    conversationRepository.findActiveMembershipIdOfUser.mockResolvedValue(99);
    await service().deleteNote({
      caller: { ...caller, canDeleteAnyNote: true },
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      notePublicId: NOTE_PUBLIC_ID,
    });
    expect(noteRepository.softDelete).toHaveBeenCalledWith({ organizationId: 7, noteId: 1 });
  });

  it('answers 404 instagram_conversation_note_not_found for a removed note, or a lost delete race', async () => {
    noteRepository.findLiveViewByPublicId.mockResolvedValueOnce(null);
    const missing = service().deleteNote({
      caller: { ...caller, canDeleteAnyNote: true },
      conversationPublicId: CONVERSATION_PUBLIC_ID,
      notePublicId: NOTE_PUBLIC_ID,
    });
    await expect(missing).rejects.toBeInstanceOf(NotFoundError);
    expect(await reasonOf(missing)).toBe('instagram_conversation_note_not_found');

    noteRepository.softDelete.mockResolvedValueOnce(false);
    expect(
      await reasonOf(
        service().deleteNote({
          caller: { ...caller, canDeleteAnyNote: true },
          conversationPublicId: CONVERSATION_PUBLIC_ID,
          notePublicId: NOTE_PUBLIC_ID,
        }),
      ),
    ).toBe('instagram_conversation_note_not_found');
  });
});
