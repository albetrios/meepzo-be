import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { SavedReplySortField } from './saved-reply.constants.js';

/** The caller of a saved-reply route: the verified organization scope and the acting user. */
export interface SavedReplyCaller {
  scope: OrganizationPrincipalDatabaseScope;
  /** `usr_…` of the signed-in user; empty for an API key. */
  userPublicId: string;
}

/** Route 170's parsed query (3.8). */
export interface SavedReplyListQuery {
  q: string | undefined;
  sort: SavedReplySortField | undefined;
  order: 'asc' | 'desc' | undefined;
  limit: number;
  after: string | undefined;
}

/** Route 171's parsed body. */
export interface SavedReplyCreateInput {
  title: string;
  text: string;
}

/** Route 173's parsed body: at least one of `title` and `text`. */
export interface SavedReplyUpdateInput {
  title: string | undefined;
  text: string | undefined;
  /** ISO 8601 — older than the row → `409 record_changed`. */
  expectedUpdatedAt: string | undefined;
}

/** The Saved reply object (routes-final § 3.6). */
export interface SavedReplyOutput {
  /** `svr_…`. */
  id: string;
  title: string;
  text: string;
  use_count: number;
  /** ISO 8601, or `null` when never used. */
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

/** One page of route 170. */
export interface SavedReplyPageOutput {
  items: SavedReplyOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  /** The capped total on the first page; `null` on the next ones. */
  total: number | null;
}

/** What route 173 changed, for the controller's audit entry — field names only, never values. */
export interface SavedReplyUpdateResult {
  savedReply: SavedReplyOutput;
  changedFields: string[];
}
