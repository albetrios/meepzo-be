import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { CircuitBreakerOpenError } from '@/infrastructure/resilience/circuit-breaker.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type InstagramMediaGraphItem,
  type MetaGraphUsageRecorder,
  assertInstagramConfigured,
  listInstagramCollaborativeMedia,
  listInstagramMedia,
  listInstagramMediaCollaborators,
  listInstagramStories,
  listInstagramTaggedMedia,
  type InstagramTaggedMediaGraphItem,
  readAnswerCount,
  readAnswerId,
  readAnswerText,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  MetaGraphApiError,
  buildMetaGraphMalformedAnswerError,
  describeMetaGraphError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import { readChannelConnectionListCacheGeneration } from '@/domains/app/sub-domains/channel-connection/channel-connection-list-cache-generation.cache.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramAccountReadAccess } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import {
  metaGraphCircuitOpenError,
  instagramReconnectRequiredError,
  instagramUnavailableError,
} from '@/domains/app/sub-domains/instagram-account/instagram-account-error.util.js';
import {
  INSTAGRAM_COLLABORATOR_MEDIA_PRODUCT_TYPES,
  INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS,
  INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES,
  INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH,
} from './instagram-media.constants.js';
import {
  type InstagramPickerList,
  getCachedInstagramPickerPage,
  setCachedInstagramPickerPage,
} from './instagram-media-picker.cache.js';
import type {
  InstagramMediaCommentWatchValues,
  InstagramMediaRepository,
  InstagramMediaRow,
  InstagramMediaValues,
} from './instagram-media.repository.js';
import {
  readInstagramMediaCollaborators,
  readInstagramMediaProductType,
  readInstagramMediaType,
  readInstagramTimestamp,
  serializeInstagramCollaborativeMediaItem,
  serializeInstagramMediaItem,
  serializeInstagramStory,
} from './instagram-media.serializer.js';
import type {
  InstagramCollaborativeMediaItemOutput,
  InstagramMediaCollaborator,
  InstagramMediaConnectionBreakPort,
  InstagramMediaItemOutput,
  InstagramMediaListInput,
  InstagramMediaPage,
  InstagramMediaPostListInput,
  InstagramMediaUpsertInput,
  InstagramMediaUsagePort,
  InstagramStoredMediaTarget,
  InstagramStoryOutput,
} from './instagram-media.types.js';

/**
 * What one live Meta read needs: the account's Instagram user id, its connection's encrypted token
 * and the connection's usage recorder (MD2; `undefined` when the connection is gone).
 */
interface InstagramLiveReadTarget {
  instagramUserId: string;
  encryptedAccessToken: string;
  recordUsage: MetaGraphUsageRecorder | undefined;
}

/**
 * A live read opened by the access check (IM7: before the cache): the account's read access and its
 * connection's token, known to be present.
 */
interface InstagramLiveReadSession {
  access: InstagramAccountReadAccess;
  encryptedAccessToken: string;
}

/** One post the post picker kept, and whether its page's collaborators expansion was refused (IM2). */
interface InstagramPickedPost {
  item: InstagramMediaItemOutput;
  isCollaboratorsFallbackNeeded: boolean;
}

/** Whether a post picker item matches the optional filters (IM4). */
function matchesPostFilters({
  item,
  input,
}: {
  item: InstagramMediaItemOutput;
  input: InstagramMediaPostListInput;
}): boolean {
  return (
    (input.kind === undefined || item.kind === input.kind) &&
    (input.mediaType === undefined || item.media_type === input.mediaType)
  );
}

/** Maps a post as Instagram sent it onto the stored row's values (IA17). */
function toInstagramMediaValues({
  channelAccount,
  mediaItem,
}: {
  channelAccount: ChannelAccountKey;
  mediaItem: InstagramMediaGraphItem;
}): InstagramMediaValues {
  const instagramMediaId = readAnswerId(mediaItem.id);
  if (instagramMediaId === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the media read', missing: 'id' });
  }
  const publishedAt = readInstagramTimestamp(mediaItem.timestamp);
  if (publishedAt === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the media read', missing: 'timestamp' });
  }
  const graphData = mediaItem as unknown as Record<string, unknown>;
  const isCommentEnabled = graphData.is_comment_enabled;
  const shortcode = readAnswerText(graphData.shortcode);
  return {
    ...channelAccount,
    instagramMediaId,
    // Meta documents no shortcode length: one longer than the column is dropped, not a failed save.
    shortcode:
      shortcode !== null && shortcode.length <= INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH
        ? shortcode
        : null,
    mediaType: readInstagramMediaType(mediaItem.media_type),
    mediaProductType: readInstagramMediaProductType(mediaItem.media_product_type),
    caption: readAnswerText(mediaItem.caption),
    mediaUrl: readAnswerText(mediaItem.media_url),
    thumbnailUrl: readAnswerText(mediaItem.thumbnail_url),
    permalink: readAnswerText(mediaItem.permalink),
    publishedAt,
    commentsCount: readAnswerCount(mediaItem.comments_count) ?? 0,
    likeCount: readAnswerCount(mediaItem.like_count) ?? 0,
    isCommentEnabled: typeof isCommentEnabled === 'boolean' ? isCommentEnabled : undefined,
    graphData: { ...graphData },
    collaborators: readInstagramMediaCollaborators(mediaItem.collaborators?.data),
  };
}

/**
 * The Instagram media service (routes-final § 2.C): the post and story pickers of one named
 * account, read live from Meta through sub-domain 1's client with the connection's token (routes
 * 13–14, IA15), and the stored posts (`app.instagram_media`, IA17) with their missed-comment watch
 * and a Live's end (D40), which sub-domains 4–6 write through it.
 *
 * @remarks
 * Algorithm:
 * - The pickers work in three steps (2.10): the named account, its connection's status and token in
 *   one unit of work ({@link InstagramAccountService.findAccountReadAccess} — the team check, the
 *   account), then — that unit closed — one Meta call, then on Meta's code 190 the connection's break
 *   (MC11, through {@link InstagramMediaConnectionBreakPort}) in a new unit of work. Never a Meta
 *   call inside a database context.
 * - Before each page's call, the account's Meta pace from the connection's usage (the account's
 *   Instagram user id and its business — the senders' one read, change-instagram-ux-polish MD3):
 *   `wait` (≥ 95 %) answers without a call; `slow` still reads, so DMs keep their pace rules. Each
 *   call passes the connection's usage recorder (MD2) — routes 13, 14 and 181 (through the mention
 *   service) all read here.
 * - Paging is Meta's own cursor: `limit` passed on, `after` passed back, `next` only when Meta has a
 *   next page; no total.
 * - The post picker (feat-instagram-collabs-and-media IM1–IM5) asks for each post's collaborators
 *   when the connection holds `pages_read_engagement`, falls back to one paced, fail-open read per
 *   post when Meta refuses that expansion, and fills a filtered page from up to 3 Meta pages.
 * - Routes 13, 14 and the collaborative-media list (IM6) are cached 60 s (IM7): the access check
 *   first, then the cache keyed with the connection's list-cache generation (CC4), then the pace
 *   and Meta, then the cache write. A generation Redis cannot read means no cache (fail-open).
 *
 * Failure modes:
 * - `404 team_organization_required` (a personal organization), `404 channel_account_not_found`
 *   (another organization's, a revoked or a non-Instagram account), `404 instagram_reconnect_required`
 *   (the account or its connection is `error` — no call — or Meta refused the token or a
 *   permission), `503 instagram_unavailable` with `Retry-After` (Meta down, failing, throttling, its
 *   circuit open, or the account's Meta pace saying wait — MD3), `503 instagram_not_configured` (the
 *   app settings unset) — 2.C.9. A usage read that fails is logged and the read goes on (fail open).
 *
 * Side effects:
 * - The pickers read Meta and store nothing (2.C.10, AC-4.3) — the connection's usage from Meta's
 *   answer is recorded (MD2); a refused token breaks the connection and its accounts. {@link InstagramMediaService.upsertFromInstagram},
 *   {@link InstagramMediaService.updateCommentWatch}, {@link InstagramMediaService.recordLiveEnded}
 *   and {@link InstagramMediaService.deleteForAccount} write `app.instagram_media`.
 *
 * Notes:
 * - The token stays ciphertext here: the Meta client decrypts it right before its call.
 * - The 60 s picker cache (IM7, C-D11) supersedes IA16's "no read cache"; the tagged-media read
 *   (route 181) stays live. Errors and `503`s are never cached.
 */
export class InstagramMediaService {
  constructor(
    private readonly mediaRepository: InstagramMediaRepository,
    private readonly accountService: Pick<InstagramAccountService, 'findAccountReadAccess'>,
    private readonly connectionBreakPort: InstagramMediaConnectionBreakPort,
    private readonly usagePort: InstagramMediaUsagePort,
  ) {}

  /**
   * One page of the named account's posts and reels, live from Meta (route 13, IA15) — with each
   * post's collaborators and the optional `kind` / `media_type` filters
   * (feat-instagram-collabs-and-media IM1–IM5), behind the 60 s picker cache (IM7).
   *
   * @remarks
   * Algorithm: the access check, then the cache; on a miss
   * {@link InstagramMediaService.readPostPage} (one Meta call without a filter; up to 3 with one),
   * each item shaped as the Instagram media item (`kind`, the picture fallback, `collaborators`),
   * then the cache write. Failure modes: as the class lists; a refused collaborators read is `[]`
   * (K3). Side effects: one to three Meta calls on a miss, plus one per post when Meta refused the
   * collaborators expansion; a refused token breaks the connection.
   */
  async listMedia(
    input: InstagramMediaPostListInput,
  ): Promise<InstagramMediaPage<InstagramMediaItemOutput>> {
    const session = await this.openLiveRead(input);
    return this.readThroughPickerCache({
      input,
      session,
      list: 'media',
      kind: input.kind,
      mediaType: input.mediaType,
      read: () => this.readPostPage({ input, session }),
    });
  }

  /**
   * One page of the named account's live stories, from Meta (route 14, IA15); each story ends 24
   * hours after it was published.
   *
   * @remarks
   * Algorithm: the access check, then the 60 s picker cache (IM7); on a miss one Meta call
   * (`listInstagramStories`), each item shaped as the Instagram story, then the cache write.
   * Failure modes: as the class lists. Side effects: one Meta call on a miss; a refused token
   * breaks the connection.
   */
  async listStories(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramStoryOutput>> {
    const session = await this.openLiveRead(input);
    return this.readThroughPickerCache({
      input,
      session,
      list: 'stories',
      kind: undefined,
      mediaType: undefined,
      read: async () => {
        const page = await this.callLive({
          input,
          session,
          read: (target) =>
            listInstagramStories({
              ...target,
              limit: input.limit,
              after: input.after,
              requestId: input.requestId,
            }),
        });
        return { items: page.items.map(serializeInstagramStory), nextCursor: page.nextCursor };
      },
    });
  }

  /**
   * One page of the collab posts other creators own that the named account was invited to, live
   * from Meta (feat-instagram-collabs-and-media route 3, IM6) — read-only, behind the 60 s picker
   * cache (IM7).
   *
   * @remarks
   * Algorithm: the access check, then the cache; on a miss one Meta call
   * (`listInstagramCollaborativeMedia`), each item shaped as the collaborative media item
   * (`owner_username`, `is_automatable: false`, `not_automatable_reason: 'not_owner'`), then the
   * cache write. Failure modes: as the class lists. Side effects: one Meta call on a miss; a refused
   * token breaks the connection; nothing is stored.
   */
  async listCollaborativeMedia(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramCollaborativeMediaItemOutput>> {
    const session = await this.openLiveRead(input);
    return this.readThroughPickerCache({
      input,
      session,
      list: 'collaborative_media',
      kind: undefined,
      mediaType: undefined,
      read: async () => {
        const page = await this.callLive({
          input,
          session,
          read: (target) =>
            listInstagramCollaborativeMedia({
              ...target,
              limit: input.limit,
              after: input.after,
              requestId: input.requestId,
            }),
        });
        return {
          items: page.items.map(serializeInstagramCollaborativeMediaItem),
          nextCursor: page.nextCursor,
        };
      },
    });
  }

  /**
   * One page of the posts the named account is tagged in, live from Meta (feat-instagram-engage
   * route 181, IM6) — Meta's items as read; the mention sub-domain shapes them.
   *
   * @remarks
   * Algorithm: {@link InstagramMediaService.openLiveRead}, then
   * {@link InstagramMediaService.callLive} over `listInstagramTaggedMedia` — never cached. Failure
   * modes: as the class lists. Side effects: one Meta call; a refused token breaks the connection;
   * nothing is stored.
   */
  async listTaggedMedia(
    input: InstagramMediaListInput,
  ): Promise<InstagramMediaPage<InstagramTaggedMediaGraphItem>> {
    const session = await this.openLiveRead(input);
    const page = await this.callLive({
      input,
      session,
      read: (target) =>
        listInstagramTaggedMedia({
          ...target,
          limit: input.limit,
          after: input.after,
          requestId: input.requestId,
        }),
    });
    return { items: page.items, limit: input.limit, nextCursor: page.nextCursor };
  }

  /**
   * Marks the account's stored post as gone (feat-instagram-collabs-and-media IM8) — Meta answered
   * that it does not exist (`isMetaMediaNotFound`) to the missed-comment check's read (WK1).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit of work when one is open): `unavailable_at` set to `now` only
   * when it is not set yet. Failure modes: none of its own — `null` when the post is not stored for
   * this account. Side effects: writes one `app.instagram_media` row; the health evaluation reads it
   * (`post_unavailable`). Never Meta.
   */
  async markMediaUnavailable({
    scope,
    channelAccount,
    instagramMediaId,
    now,
  }: InstagramStoredMediaTarget & {
    /** When Meta answered that the post does not exist. */
    now: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.markUnavailable({ ...channelAccount, instagramMediaId, now }),
    });
  }

  /**
   * Clears the account's stored post's "gone" mark after a good read of it (IM8, WK1).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit when one is open), only on a row that carries the mark.
   * Failure modes: none of its own — `null` when nothing was cleared. Side effects: writes at most
   * one `app.instagram_media` row; the health evaluation then resolves the open `post_unavailable`.
   * Notes: `now` (the good read's time) is accepted so both calls take one input; nothing stores it.
   * An upsert of the post clears the mark too ({@link InstagramMediaService.upsertFromInstagram}).
   */
  async clearMediaUnavailable({
    scope,
    channelAccount,
    instagramMediaId,
  }: InstagramStoredMediaTarget & {
    /** When the good read happened — not stored. */
    now: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.clearUnavailable({ ...channelAccount, instagramMediaId }),
    });
  }

  /**
   * Stores a post as Instagram sent it, or refreshes the stored one (IA17) — the one write of
   * `app.instagram_media`, for event processing (a comment on a post not stored yet, sub-domain 4)
   * and "next post" linking (sub-domain 3).
   *
   * @remarks
   * Algorithm: map the Instagram object (types lowered, `timestamp` → `published_at`, missing
   * counts → 0, the object kept as `graph_data`, its collaborators — `[]` when the read had none,
   * feat-instagram-collabs-and-media IM9), then one insert-or-refresh by
   * `(organization_id, instagram_media_id)` in the account's organization scope — joining the
   * caller's unit of work when one is open. A media id already stored under another of the
   * organization's accounts is left untouched and answers `null`, so two accounts' posts never mix
   * (AC-3.8). A good read clears the post's "gone" mark (`unavailable_at`, IM8). Failure modes: an
   * object without an id or a readable `timestamp` throws an `outage`
   * `MetaGraphApiError` (Instagram misbehaving) before any write; a scope of another organization
   * than the account's fails the composite key or the policy's `WITH CHECK`. Side effects: writes
   * one `app.instagram_media` row. No Instagram call — the caller read the post first
   * (`readInstagramMediaItem`), outside any database context.
   */
  async upsertFromInstagram({
    scope,
    channelAccount,
    mediaItem,
  }: InstagramMediaUpsertInput): Promise<InstagramMediaRow | null> {
    const values = toInstagramMediaValues({ channelAccount, mediaItem });
    return withAppDatabaseContext({
      scope,
      callback: () => this.mediaRepository.upsertForAccount(values),
    });
  }

  /**
   * The account's stored post with this Instagram media id, or `null` when it is not stored yet —
   * event processing reads a commented post from Instagram the first time only (WH13).
   *
   * @remarks
   * Algorithm: one read keyed by the account and the media id, in the account's organization scope
   * (joining the caller's unit of work when one is open). Failure modes: none of its own. Side
   * effects: none — never Instagram.
   */
  async findStoredMedia({
    scope,
    channelAccount,
    instagramMediaId,
  }: InstagramStoredMediaTarget): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.findByInstagramMediaId({ ...channelAccount, instagramMediaId }),
    });
  }

  /**
   * The missed-comment watch's write on a stored post (D40, IA17): when it read the comments, when it
   * reads next (`null` stops the watch) and the newest comment it saw — for the missed-comment look
   * (WC-26, sub-domain 5) and whoever starts or stops watching a post (sub-domain 4).
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope (joining the caller's unit when one is open); a field left `undefined` keeps its value and
   * `last_comment_at` never moves back. Failure modes: none of its own — `null` when the post is not
   * stored for this account. Side effects: writes one `app.instagram_media` row. Never Meta.
   */
  async updateCommentWatch({
    scope,
    channelAccount,
    instagramMediaId,
    watch,
  }: InstagramStoredMediaTarget & {
    watch: InstagramMediaCommentWatchValues;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.updateCommentWatch({ ...channelAccount, instagramMediaId, watch }),
    });
  }

  /**
   * The account's watched posts the missed-comment look reads next (WC-26, sub-domain 5): the due
   * ones (or, for the full pass after an outage, every watched one), a Live left out, read longest
   * ago first, at most `limit`.
   *
   * @remarks
   * Algorithm: one read in the account's organization scope. Failure modes: none of its own. Side
   * effects: none. Never Meta.
   */
  async listWatchedPosts({
    scope,
    channelAccount,
    isDueOnly,
    limit,
  }: Omit<InstagramStoredMediaTarget, 'instagramMediaId'> & {
    isDueOnly: boolean;
    limit: number;
  }): Promise<InstagramMediaRow[]> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.listWatchedPosts({ ...channelAccount, isDueOnly, limit }),
    });
  }

  /**
   * Records that a Live ended (D40, IA17) — the Live check (WC-16, sub-domain 6) — so its waiting
   * private replies expire without a call.
   *
   * @remarks
   * Algorithm: one update keyed by the account and the media id, in the account's organization
   * scope; the first end time stays. Failure modes: none of its own — `null` when the Live is not
   * stored for this account. Side effects: writes one `app.instagram_media` row. Never Meta.
   */
  async recordLiveEnded({
    scope,
    channelAccount,
    instagramMediaId,
    endedAt,
  }: InstagramStoredMediaTarget & {
    /** When the Live ended — Meta's "Live ended" answer, or the check that no longer sees it. */
    endedAt: Date;
  }): Promise<InstagramMediaRow | null> {
    return withAppDatabaseContext({
      scope,
      callback: () =>
        this.mediaRepository.recordLiveEnded({ ...channelAccount, instagramMediaId, endedAt }),
    });
  }

  /**
   * Deletes every stored post of the account — Meta's data deletion (IA20, IQ4), revoked accounts
   * included. Returns how many were deleted.
   *
   * @remarks
   * Algorithm: one delete keyed by the account, in its organization scope — joining the caller's
   * transaction (route 8's erase) when one is open. Failure modes: none of its own. Side effects:
   * deletes `app.instagram_media` rows; automations, runs and comment logs keep naming the post by
   * its Instagram media id (IA17).
   */
  async deleteForAccount({
    scope,
    channelAccount,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccount: ChannelAccountKey;
  }): Promise<number> {
    return withAppDatabaseContext({
      scope,
      callback: () => this.mediaRepository.deleteForAccount(channelAccount),
    });
  }

  /**
   * IA15's first step for one picker read, before the cache (IM7): the named account, its
   * connection and token (database, one unit) — an `error` account or connection, or no token,
   * answers `404 instagram_reconnect_required` without a call — then the app settings and the
   * connection's usage recorder (MD2).
   */
  private async openLiveRead(input: InstagramMediaListInput): Promise<InstagramLiveReadSession> {
    const access = await this.accountService.findAccountReadAccess({
      scope: input.scope,
      channelAccountPublicId: input.channelAccountPublicId,
    });
    if (
      access.account.connection_status !== 'connected' ||
      access.connectionStatus !== 'connected' ||
      access.encryptedAccessToken === null
    ) {
      throw instagramReconnectRequiredError();
    }
    assertInstagramConfigured();
    return { access, encryptedAccessToken: access.encryptedAccessToken };
  }

  /**
   * The Meta target of one call, after its pace check: the account's Instagram user id, the token
   * and the connection's usage recorder (MD2; `undefined` when the connection is gone).
   */
  private buildLiveReadTarget({
    input,
    session,
  }: {
    input: InstagramMediaListInput;
    session: InstagramLiveReadSession;
  }): InstagramLiveReadTarget {
    const { access } = session;
    return {
      instagramUserId: access.account.instagram_user_id,
      encryptedAccessToken: session.encryptedAccessToken,
      recordUsage:
        access.channelConnectionPublicId === null
          ? undefined
          : this.usagePort.buildUsageRecorder({
              scope: input.scope,
              channelConnectionPublicId: access.channelConnectionPublicId,
            }),
    };
  }

  /**
   * One live Meta call of an opened read (no database context open, change-instagram-ux-polish
   * MD2, MD3): the pace check, the call with the usage recorder, the error mapping of 2.C.9.
   */
  private async callLive<TResult>({
    input,
    session,
    read,
  }: {
    input: InstagramMediaListInput;
    session: InstagramLiveReadSession;
    read: (target: InstagramLiveReadTarget) => Promise<TResult>;
  }): Promise<TResult> {
    await this.assertPaceAllowsRead({ scope: input.scope, access: session.access });
    const target = this.buildLiveReadTarget({ input, session });
    try {
      return await read(target);
    } catch (error) {
      throw await this.toLiveReadRouteError({
        scope: input.scope,
        access: session.access,
        requestId: input.requestId,
        error,
      });
    }
  }

  /**
   * The 60 s picker cache around one page (feat-instagram-collabs-and-media IM7): the connection's
   * list-cache generation (CC4), then the cached page — a hit answers without Meta; on a miss
   * `read`, then the page cached under the generation read before it. No connection public id, or
   * a generation Redis cannot read, means no cache for this read (fail-open). An error thrown by
   * `read` is never cached.
   */
  private async readThroughPickerCache<TItem>({
    input,
    session,
    list,
    kind,
    mediaType,
    read,
  }: {
    input: InstagramMediaListInput;
    session: InstagramLiveReadSession;
    list: InstagramPickerList;
    kind: string | undefined;
    mediaType: string | undefined;
    read: () => Promise<{ items: TItem[]; nextCursor: string | null; isCacheable?: boolean }>;
  }): Promise<InstagramMediaPage<TItem>> {
    const { access } = session;
    const generation =
      access.channelConnectionPublicId === null
        ? null
        : await readChannelConnectionListCacheGeneration({
            organizationPublicId: input.scope.organizationPublicId,
            channelConnectionPublicId: access.channelConnectionPublicId,
          });
    const cacheKey =
      generation === null || access.channelConnectionPublicId === null
        ? null
        : {
            organizationPublicId: input.scope.organizationPublicId,
            channelAccountPublicId: access.account.public_id,
            channelConnectionPublicId: access.channelConnectionPublicId,
            generation,
            list,
            limit: input.limit,
            after: input.after,
            kind,
            mediaType,
            isCollaboratorsAccessGranted: access.isCollaboratorsAccessGranted,
          };
    const cached = cacheKey === null ? null : await getCachedInstagramPickerPage<TItem>(cacheKey);
    if (cached !== null) {
      return { items: cached.items, limit: input.limit, nextCursor: cached.nextCursor };
    }
    const page = await read();
    if (cacheKey !== null && page.isCacheable !== false) {
      await setCachedInstagramPickerPage({
        key: cacheKey,
        page: { items: page.items, nextCursor: page.nextCursor },
      });
    }
    return { items: page.items, limit: input.limit, nextCursor: page.nextCursor };
  }

  /**
   * The post picker's Meta reads for one page (IM1, IM2, IM4): without a filter, exactly one Meta
   * page of `limit`; with one, the matches of up to {@link INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES}
   * pages, each next page asking Meta only for the number still missing — so no match is dropped
   * between pages and the answer is at most `limit`. `nextCursor` is Meta's cursor after the last
   * page read. Then, for each kept feed / reel post whose page's collaborators expansion Meta
   * refused, the per-post fallback — at most
   * {@link INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS} reads (C-D20); after the first failed
   * read the remaining posts answer `[]` without a call, and the page is marked not cacheable (an
   * error is never cached, IM7).
   */
  private async readPostPage({
    input,
    session,
  }: {
    input: InstagramMediaPostListInput;
    session: InstagramLiveReadSession;
  }): Promise<{
    items: InstagramMediaItemOutput[];
    nextCursor: string | null;
    isCacheable: boolean;
  }> {
    const isFiltered = input.kind !== undefined || input.mediaType !== undefined;
    const picked: InstagramPickedPost[] = [];
    let after = input.after;
    let nextCursor: string | null = null;
    let metaPagesRead = 0;
    do {
      const missingCount = input.limit - picked.length;
      const page = await this.callLive({
        input,
        session,
        read: (target) =>
          listInstagramMedia({
            ...target,
            limit: missingCount,
            after,
            isCollaboratorsIncluded: session.access.isCollaboratorsAccessGranted,
            requestId: input.requestId,
          }),
      });
      metaPagesRead += 1;
      for (const graphItem of page.items) {
        const item = serializeInstagramMediaItem(graphItem);
        if (!matchesPostFilters({ item, input })) continue;
        picked.push({ item, isCollaboratorsFallbackNeeded: page.isCollaboratorsExpansionRefused });
      }
      nextCursor = page.nextCursor;
      after = nextCursor ?? undefined;
    } while (
      isFiltered &&
      picked.length < input.limit &&
      nextCursor !== null &&
      metaPagesRead < INSTAGRAM_MEDIA_FILTER_MAX_META_PAGES
    );
    const items: InstagramMediaItemOutput[] = [];
    let fallbackReadCount = 0;
    let isFallbackStopped = false;
    for (const { item, isCollaboratorsFallbackNeeded } of picked.slice(0, input.limit)) {
      const isFallbackRead =
        isCollaboratorsFallbackNeeded &&
        !isFallbackStopped &&
        fallbackReadCount < INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS &&
        item.media_product_type !== null &&
        INSTAGRAM_COLLABORATOR_MEDIA_PRODUCT_TYPES.includes(item.media_product_type);
      if (!isFallbackRead) {
        items.push(item);
        continue;
      }
      fallbackReadCount += 1;
      const collaborators = await this.readCollaboratorsFallback({
        input,
        session,
        instagramMediaId: item.instagram_media_id,
      });
      if (collaborators === null) isFallbackStopped = true;
      items.push({ ...item, collaborators: collaborators ?? [] });
    }
    return { items, nextCursor, isCacheable: !isFallbackStopped };
  }

  /**
   * One post's collaborators when Meta refused the page's expansion (IM2): the pace check, then
   * `GET /{ig_media_id}/collaborators` — every failure (the pace saying wait, a refusal, an outage,
   * even a refused token: the next page read handles that) is logged and answers `null`, which the
   * caller shows as `[]` (K3) and takes as the signal to stop the page's fallback.
   */
  private async readCollaboratorsFallback({
    input,
    session,
    instagramMediaId,
  }: {
    input: InstagramMediaListInput;
    session: InstagramLiveReadSession;
    instagramMediaId: string;
  }): Promise<InstagramMediaCollaborator[] | null> {
    try {
      await this.assertPaceAllowsRead({ scope: input.scope, access: session.access });
      const target = this.buildLiveReadTarget({ input, session });
      const collaborators = await listInstagramMediaCollaborators({
        encryptedAccessToken: target.encryptedAccessToken,
        instagramMediaId,
        requestId: input.requestId,
        recordUsage: target.recordUsage,
      });
      return readInstagramMediaCollaborators(collaborators);
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: input.scope.organizationPublicId,
          instagramMediaId,
          meta_error: describeMetaGraphError(error),
        },
        'app.instagram_media.collaborators_read_failed',
      );
      return null;
    }
  }

  /**
   * The pace check before a live read (change-instagram-ux-polish MD3): the account's and its
   * business's usage entries — the senders' one read — and on `wait` (≥ 95 %) `503
   * instagram_unavailable` with `Retry-After` the seconds to Meta's time (else the outage window),
   * no Meta call. A usage read that fails is logged and the read goes on (fail open, never a `500`).
   */
  private async assertPaceAllowsRead({
    scope,
    access,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramAccountReadAccess;
  }): Promise<void> {
    if (access.channelConnectionPublicId === null) return;
    let usage: Awaited<ReturnType<InstagramMediaUsagePort['readConnectionUsage']>>;
    try {
      usage = await this.usagePort.readConnectionUsage({
        scope,
        channelConnectionPublicId: access.channelConnectionPublicId,
        assetIds: [access.account.instagram_user_id, access.clientBusinessId].filter(
          (assetId): assetId is string => assetId !== null,
        ),
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: scope.organizationPublicId,
          channelConnectionPublicId: access.channelConnectionPublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_media.live_read_usage_failed',
      );
      return;
    }
    if (usage.pace !== 'wait') return;
    throw instagramUnavailableError(
      usage.waitUntil === null
        ? undefined
        : Math.max(1, Math.ceil((usage.waitUntil.getTime() - Date.now()) / 1000)),
    );
  }

  /**
   * A picker's Meta failure as its route error (2.C.9): the circuit open →
   * `503 instagram_unavailable`; Meta refusing the token (code 190) → the connection's break (MC11),
   * then `404 instagram_reconnect_required`; a refused permission → `404 instagram_reconnect_required`
   * without a break; any other Meta failure (down, throttling, a refused request) →
   * `503 instagram_unavailable` with `Retry-After`. Anything else passes unchanged.
   */
  private async toLiveReadRouteError({
    scope,
    access,
    requestId,
    error,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramAccountReadAccess;
    /** The picker request's id, carried into the reconnect notice jobs for log correlation. */
    requestId: string;
    error: unknown;
  }): Promise<unknown> {
    if (error instanceof CircuitBreakerOpenError) return metaGraphCircuitOpenError(error);
    if (!(error instanceof MetaGraphApiError)) return error;
    if (error.errorClass !== 'auth') return instagramUnavailableError(error.retryAfterSeconds);
    if (isMetaTokenRefused(error)) {
      await this.connectionBreakPort.markConnectionBroken({
        scope,
        channelConnection: access.channelConnection,
        lastCheckError: describeMetaGraphError(error),
        requestId,
      });
    }
    return instagramReconnectRequiredError();
  }
}
