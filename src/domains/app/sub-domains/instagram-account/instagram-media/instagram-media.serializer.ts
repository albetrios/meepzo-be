import {
  type InstagramCollaborativeMediaGraphItem,
  type InstagramMediaChildGraphItem,
  type InstagramMediaCollaboratorGraphItem,
  type InstagramMediaGraphItem,
  type InstagramStoryGraphItem,
  readAnswerCount,
  readAnswerId,
  readAnswerText,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  INSTAGRAM_COLLABORATIVE_MEDIA_NOT_AUTOMATABLE_REASON,
  INSTAGRAM_COLLABORATOR_INVITE_STATUSES,
  INSTAGRAM_MEDIA_COLLABORATORS_MAX_COUNT,
  INSTAGRAM_MEDIA_PRODUCT_TYPES,
  INSTAGRAM_MEDIA_TYPES,
  INSTAGRAM_STORY_LIFETIME_MS,
  type InstagramMediaKind,
  type InstagramMediaProductType,
  type InstagramMediaType,
  type InstagramSingleMediaType,
} from './instagram-media.constants.js';
import type {
  InstagramCollaborativeMediaItemOutput,
  InstagramMediaChildOutput,
  InstagramMediaCollaborator,
  InstagramMediaItemOutput,
  InstagramStoryOutput,
} from './instagram-media.types.js';

/** `value` lowered when it is one of `allowed`, else `null`. */
function readLoweredValue<TValue extends string>({
  value,
  allowed,
}: {
  value: unknown;
  allowed: readonly TValue[];
}): TValue | null {
  if (typeof value !== 'string') return null;
  const lowered = value.toLowerCase();
  return (allowed as readonly string[]).includes(lowered) ? (lowered as TValue) : null;
}

/**
 * Instagram's `media_type` lowered (`IMAGE` → `image`, `CAROUSEL_ALBUM` → `carousel_album`, IA16);
 * `null` when it is missing or a type this API does not know yet.
 */
export function readInstagramMediaType(value: unknown): InstagramMediaType | null {
  return readLoweredValue({ value, allowed: INSTAGRAM_MEDIA_TYPES });
}

/**
 * Instagram's `media_product_type` lowered (`REELS` → `reels`, IA16); `null` when it is missing or
 * unknown.
 */
export function readInstagramMediaProductType(value: unknown): InstagramMediaProductType | null {
  return readLoweredValue({ value, allowed: INSTAGRAM_MEDIA_PRODUCT_TYPES });
}

/**
 * The media item's `kind` (routes-final § 2.C.6, IA15) from its lowered product type: `reels` →
 * `reel`, `ad` → `ad_post`, anything else (a feed post, an unknown or missing type) → `post`.
 */
export function readInstagramMediaKind(
  value: InstagramMediaProductType | null,
): InstagramMediaKind {
  if (value === 'reels') return 'reel';
  if (value === 'ad') return 'ad_post';
  return 'post';
}

/** A story's or a carousel child's media type — `image` or `video`, never a carousel. */
function readInstagramSingleMediaType(value: unknown): InstagramSingleMediaType | null {
  const mediaType = readInstagramMediaType(value);
  return mediaType === 'carousel_album' ? null : mediaType;
}

/**
 * Instagram's `timestamp` (`2026-11-20T10:00:00+0000`) as a `Date`; `null` when it is missing or
 * unreadable.
 */
export function readInstagramTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

/** A carousel's items (`children.data`), each with an id; `null` when there are none. */
function serializeInstagramMediaChildren(
  children: InstagramMediaGraphItem['children'],
): InstagramMediaChildOutput[] | null {
  const data: unknown = children?.data;
  if (!Array.isArray(data)) return null;
  const serialized = data.flatMap((child: InstagramMediaChildGraphItem) => {
    const instagramMediaId = readAnswerId(child?.id);
    if (instagramMediaId === null) return [];
    return [
      {
        instagram_media_id: instagramMediaId,
        media_type: readInstagramSingleMediaType(child.media_type),
        media_url: readAnswerText(child.media_url),
        thumbnail_url: readAnswerText(child.thumbnail_url),
      },
    ];
  });
  return serialized.length > 0 ? serialized : null;
}

/**
 * A carousel's picture when Meta sends no top-level `thumbnail_url` (feat-instagram-collabs-and-media
 * IM5): its first child's `thumbnail_url` (a video child's cover), else that child's `media_url` (an
 * image child); `null` when the carousel has no child.
 */
function readCarouselPicture(children: readonly InstagramMediaChildOutput[] | null): string | null {
  const firstChild = children?.[0];
  if (firstChild === undefined) return null;
  return firstChild.thumbnail_url ?? firstChild.media_url;
}

/**
 * A post's collaborators as Meta lists them (`collaborators.data`, or the fallback's list — IM1,
 * IM2), shaped as {@link InstagramMediaCollaborator}: `invite_status` lowered (C-D19), at most
 * {@link INSTAGRAM_MEDIA_COLLABORATORS_MAX_COUNT}.
 *
 * @remarks
 * - **Algorithm:** keeps each entry with an id, a username and an `Accepted` / `Pending` status, in
 *   Meta's order, then cuts the list to the maximum (Meta's own limit — the stored column's check).
 * - **Failure modes:** none — anything that is not a list reads as `[]`; a malformed entry is
 *   dropped, never failing the picker or the post's save (K3).
 * - **Side effects:** none.
 * - **Notes:** the same list the picker answers and `app.instagram_media.collaborators` stores (IM9).
 */
export function readInstagramMediaCollaborators(
  collaborators: unknown,
): InstagramMediaCollaborator[] {
  if (!Array.isArray(collaborators)) return [];
  const read = collaborators.flatMap((entry: InstagramMediaCollaboratorGraphItem | null) => {
    const instagramUserId = readAnswerId(entry?.id);
    const username = readAnswerText(entry?.username);
    const inviteStatus = readLoweredValue({
      value: entry?.invite_status,
      allowed: INSTAGRAM_COLLABORATOR_INVITE_STATUSES,
    });
    if (instagramUserId === null || username === null || inviteStatus === null) return [];
    return [{ instagram_user_id: instagramUserId, username, invite_status: inviteStatus }];
  });
  return read.slice(0, INSTAGRAM_MEDIA_COLLABORATORS_MAX_COUNT);
}

/**
 * Shapes one post or reel of Meta's `/{instagram_user_id}/media` answer as the Instagram media item
 * (routes-final § 2.C.6, IA15): types lowered, `kind` from the product type, `timestamp` →
 * `published_at` (ISO 8601), `children.data` → `children` (IA16). A carousel without a top-level
 * `thumbnail_url` takes its first child's picture (feat-instagram-collabs-and-media IM5). A missing
 * `media_url` falls back to `thumbnail_url`, then `permalink` (plan:L811); `collaborators` is Meta's
 * expansion read by {@link readInstagramMediaCollaborators} (IM1) — `[]` when the read did not ask
 * for it; any other field Meta leaves out is `null`.
 */
export function serializeInstagramMediaItem(
  item: InstagramMediaGraphItem,
): InstagramMediaItemOutput {
  const mediaProductType = readInstagramMediaProductType(item.media_product_type);
  const mediaType = readInstagramMediaType(item.media_type);
  const children = serializeInstagramMediaChildren(item.children);
  const thumbnailUrl =
    readAnswerText(item.thumbnail_url) ??
    (mediaType === 'carousel_album' ? readCarouselPicture(children) : null);
  const permalink = readAnswerText(item.permalink);
  return {
    instagram_media_id: readAnswerId(item.id) ?? String(item.id),
    kind: readInstagramMediaKind(mediaProductType),
    caption: readAnswerText(item.caption),
    media_type: mediaType,
    media_product_type: mediaProductType,
    media_url: readAnswerText(item.media_url) ?? thumbnailUrl ?? permalink,
    thumbnail_url: thumbnailUrl,
    permalink,
    published_at: readInstagramTimestamp(item.timestamp)?.toISOString() ?? null,
    comments_count: readAnswerCount(item.comments_count),
    like_count: readAnswerCount(item.like_count),
    children,
    collaborators: readInstagramMediaCollaborators(item.collaborators?.data),
  };
}

/**
 * Shapes one collaborative post another creator owns (Meta's `/{instagram_user_id}/collaborative_media`)
 * as the collaborative media item (feat-instagram-collabs-and-media route 3, IM6): the post item's
 * fields Meta gives, `owner_username` from its `username`, and always `is_automatable: false` with
 * `not_automatable_reason: 'not_owner'` — only the post's owner can automate its comments.
 */
export function serializeInstagramCollaborativeMediaItem(
  item: InstagramCollaborativeMediaGraphItem,
): InstagramCollaborativeMediaItemOutput {
  const mediaProductType = readInstagramMediaProductType(item.media_product_type);
  const thumbnailUrl = readAnswerText(item.thumbnail_url);
  const permalink = readAnswerText(item.permalink);
  return {
    instagram_media_id: readAnswerId(item.id) ?? String(item.id),
    owner_username: readAnswerText(item.username),
    kind: readInstagramMediaKind(mediaProductType),
    caption: readAnswerText(item.caption),
    media_type: readInstagramMediaType(item.media_type),
    media_product_type: mediaProductType,
    media_url: readAnswerText(item.media_url) ?? thumbnailUrl ?? permalink,
    thumbnail_url: thumbnailUrl,
    permalink,
    published_at: readInstagramTimestamp(item.timestamp)?.toISOString() ?? null,
    comments_count: readAnswerCount(item.comments_count),
    like_count: readAnswerCount(item.like_count),
    is_automatable: false,
    not_automatable_reason: INSTAGRAM_COLLABORATIVE_MEDIA_NOT_AUTOMATABLE_REASON,
  };
}

/**
 * Shapes one story of Meta's `/{instagram_user_id}/stories` answer as the Instagram story
 * (routes-final § 2.C.6, unchanged in shape): `expires_at` is `published_at` + 24 h — Instagram sends none (IA16).
 */
export function serializeInstagramStory(item: InstagramStoryGraphItem): InstagramStoryOutput {
  const publishedAt = readInstagramTimestamp(item.timestamp);
  return {
    instagram_story_id: readAnswerId(item.id) ?? String(item.id),
    media_type: readInstagramSingleMediaType(item.media_type),
    media_url: readAnswerText(item.media_url),
    thumbnail_url: readAnswerText(item.thumbnail_url),
    permalink: readAnswerText(item.permalink),
    published_at: publishedAt?.toISOString() ?? null,
    expires_at:
      publishedAt === null
        ? null
        : new Date(publishedAt.getTime() + INSTAGRAM_STORY_LIFETIME_MS).toISOString(),
  };
}
