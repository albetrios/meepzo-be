import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';

/**
 * Every `media_type` of a post, reel or story (routes-final § 1.C.3, 1.C.6) — Instagram's upper
 * case lowered (`CAROUSEL_ALBUM` → `carousel_album`). Mirrors `chk_instagram_media_media_type`.
 */
export const INSTAGRAM_MEDIA_TYPES = ['image', 'video', 'carousel_album'] as const;

/** One value of {@link INSTAGRAM_MEDIA_TYPES}. */
export type InstagramMediaType = (typeof INSTAGRAM_MEDIA_TYPES)[number];

/**
 * The media types a story or a carousel child can carry — a story is never a carousel (§ 1.C.6).
 */
export type InstagramSingleMediaType = Exclude<InstagramMediaType, 'carousel_album'>;

/**
 * Every `media_product_type` (routes-final § 2.C.3, 2.C.6) — where the media appears, lowered
 * (`REELS` → `reels`, IA16); `live` is a Live (D40 — Meta's exact value awaits the plan §43 test).
 * Mirrors `chk_instagram_media_media_product_type`.
 */
export const INSTAGRAM_MEDIA_PRODUCT_TYPES = ['feed', 'reels', 'story', 'ad', 'live'] as const;

/** One value of {@link INSTAGRAM_MEDIA_PRODUCT_TYPES}. */
export type InstagramMediaProductType = (typeof INSTAGRAM_MEDIA_PRODUCT_TYPES)[number];

/**
 * Every `kind` of an Instagram media item (routes-final § 2.C.6, IA15): `post` · `reel` · `ad_post`,
 * from Meta's `media_product_type` — `reels` → `reel`, `ad` → `ad_post`, anything else a `post`.
 */
export const INSTAGRAM_MEDIA_KINDS = ['post', 'reel', 'ad_post'] as const;

/** One value of {@link INSTAGRAM_MEDIA_KINDS}. */
export type InstagramMediaKind = (typeof INSTAGRAM_MEDIA_KINDS)[number];

/**
 * The post and story pickers' page size (routes 13–14, § 2.C.8): Instagram's own `limit`, 1–50,
 * default 25 — tighter than the platform's list maximum, since each page is one Instagram call.
 */
export const INSTAGRAM_MEDIA_PAGE_SIZE = { default: 25, maximum: 50 } as const;

/** The longest Instagram `after` cursor the pickers pass back (§ 1.C.8). */
export const INSTAGRAM_MEDIA_CURSOR_MAX_LENGTH = 1000;

/**
 * The longest post shortcode `app.instagram_media.shortcode` holds. Meta documents no length (a
 * permalink's short code is about 11 characters), so a longer one is stored as `null`, never
 * failing the post's save.
 */
export const INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH = 64;

/** How long a story stays live after it is published — its `expires_at` (IA16). */
export const INSTAGRAM_STORY_LIFETIME_MS = MILLISECONDS_PER_DAY;

/**
 * The most collaborators one post can carry — Meta's limit (`GET /{ig-media-id}/collaborators`,
 * docs read 2026-12-11; feat-instagram-collabs-and-media IM1). Mirrors
 * `chk_instagram_media_collaborators`.
 */
export const INSTAGRAM_MEDIA_COLLABORATORS_MAX_COUNT = 5;

/**
 * Every `invite_status` of a post's collaborator (IM1, C-D19) — Meta's `Accepted` / `Pending`,
 * lowered.
 */
export const INSTAGRAM_COLLABORATOR_INVITE_STATUSES = ['accepted', 'pending'] as const;

/** One value of {@link INSTAGRAM_COLLABORATOR_INVITE_STATUSES}. */
export type InstagramCollaboratorInviteStatus =
  (typeof INSTAGRAM_COLLABORATOR_INVITE_STATUSES)[number];

/**
 * The reason a collaborative post another creator owns cannot be an automation target (IM6) — a
 * reason code without copy (K5); the screen's text is the frontend's.
 */
export const INSTAGRAM_COLLABORATIVE_MEDIA_NOT_AUTOMATABLE_REASON = 'not_owner';

/**
 * The most Meta pages one filtered post-picker page reads (feat-instagram-collabs-and-media IM4,
 * C-D10): Meta's media edge has no filter, so the picker keeps the matches of up to this many pages
 * before it answers a short page with `has_more`.
 */
export const INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES = 3;

/**
 * The most per-post `/{ig_media_id}/collaborators` reads one post-picker page makes when Meta
 * refused the page's collaborators expansion (feat-instagram-collabs-and-media IM2, C-D20): a page
 * may hold up to 50 posts, the fallback reads at most this many; the rest answer `[]`.
 */
export const INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS = 25;

/**
 * The product types whose posts can carry collaborators (IM2) — feed images and carousels, and
 * reels; never a story, an ad or a Live (Meta's docs, read 2026-12-11). The picker's per-post
 * fallback reads only these.
 */
export const INSTAGRAM_COLLABORATOR_MEDIA_PRODUCT_TYPES: readonly InstagramMediaProductType[] = [
  'feed',
  'reels',
];
