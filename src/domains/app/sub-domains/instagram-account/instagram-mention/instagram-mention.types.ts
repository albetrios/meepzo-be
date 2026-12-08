import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramMentionSource } from './instagram-mention.constants.js';

/** Route 180's `source` filter: one source, or `any` (routes-final § 2.8). */
export type InstagramMentionSourceFilter = InstagramMentionSource | 'any';

/** The parsed query of route 180. */
export interface InstagramMentionListQuery {
  source: InstagramMentionSourceFilter;
  limit: number;
  after: string | undefined;
}

/** What route 180's service reads with. */
export interface InstagramMentionListInput {
  scope: OrganizationPrincipalDatabaseScope;
  /** `cha_…` — the route's `{channel_account_id}`. */
  channelAccountPublicId: string;
  query: InstagramMentionListQuery;
}

/** What route 181's service reads with: Meta's own paging. */
export interface InstagramTaggedMediaListInput {
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
  limit: number;
  after: string | undefined;
  /** The request's id, carried into Meta's call and any reconnect notice. */
  requestId: string;
}

/**
 * The Instagram mention (routes-final § 2.6) — one stored @mention of route 180.
 *
 * @remarks
 * Snake_case wire keys; `media.instagram_media_id` is Meta's id of the other account's post;
 * `mentioned_by.contact_id` is the person's `con_…` when she is already a contact; `automation_run`
 * is the run the mention started, if any.
 */
export interface InstagramMentionOutput {
  id: string;
  channel_account_id: string;
  source: InstagramMentionSource;
  media: { instagram_media_id: string; permalink: string | null; media_type: string | null };
  comment_id: string | null;
  mentioned_by: { username: string | null; contact_id: string | null };
  text: string | null;
  is_text_read: boolean;
  /** ISO 8601. */
  mentioned_at: string;
  automation_run: { id: string; status: string } | null;
}

/**
 * The tagged media (routes-final § 2.6) — one post the account is tagged in, read live (route 181).
 *
 * @remarks
 * Meta's fields as read (`timestamp` kept as `timestamp`); a field Meta leaves out is `null`.
 */
export interface InstagramTaggedMediaOutput {
  instagram_media_id: string;
  owner_username: string | null;
  caption: string | null;
  media_type: string | null;
  media_url: string | null;
  thumbnail_url: string | null;
  permalink: string | null;
  timestamp: string | null;
}

/** One page of a mention or tagged-media list. */
export interface InstagramMentionPage<TItem> {
  items: TItem[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** A mention as the webhook intake stores it (WC-3, IM1, IM2) — the text already read once. */
export interface InstagramMentionIntake {
  organizationId: number;
  channelAccountId: number;
  source: InstagramMentionSource;
  instagramMediaId: string;
  /** Exactly for a `comment` mention. */
  instagramCommentId: string | null;
  /**
   * Her contact: the one her mention made or touched when Meta named her (change-instagram-ux-polish
   * MN2), else the one that already exists by username; `null` without either.
   */
  contactId: number | null;
  mentionedByUsername: string | null;
  /** The writer's Instagram user id when Meta named it (MN1). */
  mentionedByInstagramUserId: string | null;
  /** `null` when Meta's read failed or sent none. */
  text: string | null;
  /** Whether Meta answered the text read. */
  isTextRead: boolean;
  permalink: string | null;
  mediaType: string | null;
  mentionedAt: Date;
}

/**
 * What one text repair read found (change-instagram-ux-polish MN4, MN5): Meta's answer and her live
 * contact by then, when one exists.
 */
export interface InstagramMentionTextRead {
  text: string | null;
  username: string | null;
  authorInstagramUserId: string | null;
  permalink: string | null;
  mediaType: string | null;
  /** Her live contact by then (by her id, else her username) — linked, never created (MN5). */
  contactId: number | null;
}
