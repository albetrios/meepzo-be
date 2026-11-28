import type { InstagramConversationNoteViewRow } from './instagram-conversation-note.repository.js';
import type { InstagramConversationNoteOutput } from './instagram-conversation-note.types.js';

/**
 * Maps one note row to the Instagram conversation note object (feat-instagram-inbox routes-final §
 * 2.C.6). Pure; never fails. The author's name is their first and last names, or `null` when they
 * have none (a member who left keeps their notes).
 */
export function serializeInstagramConversationNote(
  row: InstagramConversationNoteViewRow,
): InstagramConversationNoteOutput {
  const name = [row.author_first_name, row.author_last_name]
    .filter((part): part is string => part !== null && part.length > 0)
    .join(' ');
  return {
    id: row.public_id,
    text: row.text,
    author: {
      member_id: row.author_membership_public_id,
      name: name.length > 0 ? name : null,
    },
    created_at: row.created_at.toISOString(),
  };
}
