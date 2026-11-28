import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';

/** Route 167's parsed query (2.C.8). */
export interface InstagramConversationNoteListInput {
  limit: number;
  after: string | undefined;
}

/** Route 168's parsed body (2.C.8): the note's text, trimmed. */
export interface InstagramConversationNoteInput {
  text: string;
}

/**
 * Who deletes a note (route 169): the caller, and whether it may delete another member's note
 * (`contact:delete`, read by the controller — the route's gate is `contact:update`).
 */
export interface InstagramConversationNoteDeleteCaller extends InstagramConversationCaller {
  canDeleteAnyNote: boolean;
}

/** The Instagram conversation note object (routes-final § 2.C.6). */
export interface InstagramConversationNoteOutput {
  /** `igcn_…`. */
  id: string;
  text: string;
  /** The member who wrote it — kept as history when the member leaves. */
  /** `null` once the author's user was purged. */
  author: { member_id: string; name: string | null } | null;
  /** ISO 8601. */
  created_at: string;
}

/** One page of route 167. */
export interface InstagramConversationNotePageOutput {
  items: InstagramConversationNoteOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}
