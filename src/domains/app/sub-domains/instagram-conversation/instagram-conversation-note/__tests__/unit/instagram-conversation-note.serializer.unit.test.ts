import { describe, expect, it } from 'vitest';
import type { InstagramConversationNoteNamedRow } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.repository.js';
import { serializeInstagramConversationNote } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.serializer.js';

/** A note row as route 167 reads it, any column overridden. */
function rowOf(
  overrides: Partial<InstagramConversationNoteNamedRow> = {},
): InstagramConversationNoteNamedRow {
  const createdAt = new Date('2026-11-27T10:00:00.000Z');
  return {
    id: 1,
    public_id: 'igcn_k2m4n6p8q1r3s5t7v9w2x',
    organization_id: 7,
    instagram_conversation_id: 3,
    author_membership_id: 11,
    text: 'Asked for the Pune price list',
    deleted_at: null,
    created_at: createdAt,
    updated_at: createdAt,
    author_membership_public_id: 'mem_p3q8r2s7t1u6v4w9x5y0z',
    author_user_id: 5,
    author_first_name: 'Asha',
    author_last_name: 'Rao',
    ...overrides,
  };
}

/** The Instagram conversation note object (feat-instagram-inbox routes-final § 2.C.6, ROUTE row R9). */
describe('serializeInstagramConversationNote', () => {
  it('shows the note with its author and time, and no internal id', () => {
    expect(serializeInstagramConversationNote(rowOf())).toEqual({
      id: 'igcn_k2m4n6p8q1r3s5t7v9w2x',
      text: 'Asked for the Pune price list',
      author: { member_id: 'mem_p3q8r2s7t1u6v4w9x5y0z', name: 'Asha Rao' },
      created_at: '2026-11-27T10:00:00.000Z',
    });
  });

  it('names the author by the parts they have, or null', () => {
    expect(serializeInstagramConversationNote(rowOf({ author_last_name: null })).author?.name).toBe(
      'Asha',
    );
    expect(
      serializeInstagramConversationNote(rowOf({ author_first_name: null, author_last_name: '' }))
        .author?.name,
    ).toBeNull();
  });

  it("shows no author once the author's user was purged (the key set null)", () => {
    expect(
      serializeInstagramConversationNote(
        rowOf({
          author_membership_id: null,
          author_membership_public_id: null,
          author_user_id: null,
          author_first_name: null,
          author_last_name: null,
        }),
      ).author,
    ).toBeNull();
  });
});
