import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { CONTACT_USERNAME_MAX_LENGTH } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
  INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS,
} from './instagram-mention.constants.js';
import {
  createWorkerInstagramMentionRepository,
  type InstagramMentionRepository,
  type InstagramMentionRow,
} from './instagram-mention.repository.js';
import {
  serializeInstagramMention,
  serializeInstagramTaggedMedia,
} from './instagram-mention.serializer.js';
import type {
  InstagramMentionIntake,
  InstagramMentionListInput,
  InstagramMentionOutput,
  InstagramMentionPage,
  InstagramTaggedMediaListInput,
  InstagramTaggedMediaOutput,
} from './instagram-mention.types.js';

/** The value when it fits its column, else `null` — never a cut username or type. */
function fitsLength({
  value,
  maxLength,
}: {
  value: string | null;
  maxLength: number;
}): string | null {
  return value !== null && value.length <= maxLength ? value : null;
}

/**
 * The Instagram mention service (feat-instagram-engage routes-final § 2): the stored mentions of one
 * account (route 180) and the posts it is tagged in, read live from Meta (route 181).
 *
 * @remarks
 * Algorithm:
 * - Route 180: the account read ({@link InstagramAccountService.findAccountReadAccess} — the team
 *   check, the account not revoked), then one unit of work for the keyset page. The list never calls
 *   Meta (2.10).
 * - Route 181: the media service's live read over Meta's `/{ig-user-id}/tags` — the same three steps as
 *   the post picker (the account, the Meta call outside any database context, the error mapping).
 *
 * Failure modes:
 * - `404 team_organization_required`, `404 channel_account_not_found` (another organization's, a revoked
 *   or a non-Instagram account) on both; route 181 also `404 instagram_reconnect_required` (the account
 *   or its connection needs a reconnect, or Meta refused its token) and `503 instagram_unavailable`
 *   with `Retry-After` (Meta down, throttling, the circuit open).
 *
 * Side effects:
 * - Route 180 none; route 181 one Meta call, and a refused token breaks the connection.
 * - {@link InstagramMentionService.recordMention} — the webhook intake's one write (WC-3, K1).
 */
export class InstagramMentionService {
  constructor(
    private readonly mentionRepository: InstagramMentionRepository,
    private readonly accountService: Pick<InstagramAccountService, 'findAccountReadAccess'>,
    private readonly mediaService: Pick<InstagramMediaService, 'listTaggedMedia'>,
  ) {}

  /**
   * One page of the account's stored mentions, newest first (route 180).
   *
   * @remarks
   * Algorithm: the account read, then the keyset page with the `source` filter in one unit. Failure
   * modes: as the class lists. Side effects: none.
   */
  async listMentions(
    input: InstagramMentionListInput,
  ): Promise<InstagramMentionPage<InstagramMentionOutput>> {
    const access = await this.accountService.findAccountReadAccess({
      scope: input.scope,
      channelAccountPublicId: input.channelAccountPublicId,
    });
    const page = await withAppDatabaseContext({
      scope: input.scope,
      callback: () =>
        this.mentionRepository.list({
          organizationId: access.channelAccount.organizationId,
          channelAccountId: access.channelAccount.channelAccountId,
          source: input.query.source,
          limit: input.query.limit,
          after: input.query.after,
        }),
    });
    return { ...page, items: page.items.map(serializeInstagramMention) };
  }

  /**
   * Stores one mention once, in the webhook event's unit (WC-3, IM1, IM2): `null` when the same
   * media, comment and time is already stored (a repeat delivery).
   *
   * @remarks
   * Algorithm: a new `igmn_` id; the text cut to {@link INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS}
   * characters (whole characters, never half a pair), an over-long media type or username dropped;
   * then the once-only insert. Failure modes: a database error propagates (the event's retry).
   * Side effects: one `app.instagram_mentions` row. The text never reaches a log (K2).
   */
  async recordMention({
    databaseHandle,
    mention,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    mention: InstagramMentionIntake;
  }): Promise<InstagramMentionRow | null> {
    const text =
      mention.text === null
        ? null
        : Array.from(mention.text).slice(0, INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS).join('');
    return createWorkerInstagramMentionRepository(databaseHandle).insertOnce({
      public_id: generatePublicId('instagramMention'),
      organization_id: mention.organizationId,
      channel_account_id: mention.channelAccountId,
      source: mention.source,
      instagram_media_id: mention.instagramMediaId,
      instagram_comment_id: mention.instagramCommentId,
      contact_id: mention.contactId,
      mentioned_by_username: fitsLength({
        value: mention.mentionedByUsername,
        maxLength: CONTACT_USERNAME_MAX_LENGTH,
      }),
      mentioned_by_instagram_user_id: mention.mentionedByInstagramUserId,
      text: mention.isTextRead ? text : null,
      is_text_read: mention.isTextRead,
      permalink: mention.permalink,
      media_type: fitsLength({
        value: mention.mediaType,
        maxLength: INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
      }),
      mentioned_at: mention.mentionedAt,
    });
  }

  /**
   * One page of the posts the account is tagged in, live from Meta (route 181, IM6).
   *
   * @remarks
   * Algorithm: the media service's live read, each item shaped as the tagged media. Failure modes: as
   * the class lists. Side effects: one Meta call; nothing is stored.
   */
  async listTaggedMedia(
    input: InstagramTaggedMediaListInput,
  ): Promise<InstagramMentionPage<InstagramTaggedMediaOutput>> {
    const page = await this.mediaService.listTaggedMedia({
      scope: input.scope,
      channelAccountPublicId: input.channelAccountPublicId,
      limit: input.limit,
      after: input.after,
      requestId: input.requestId,
    });
    return {
      items: page.items.map(serializeInstagramTaggedMedia),
      limit: page.limit,
      has_more: page.nextCursor !== null,
      next_cursor: page.nextCursor,
    };
  }
}
