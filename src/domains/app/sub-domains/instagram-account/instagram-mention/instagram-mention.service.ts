import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { CONTACT_USERNAME_MAX_LENGTH } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
  INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS,
  INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES,
  INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT,
} from './instagram-mention.constants.js';
import {
  createWorkerInstagramMentionRepository,
  type InstagramMentionRepository,
  type InstagramMentionRow,
  type InstagramMentionTextRereadRow,
  type InstagramMentionTextRereadTarget,
} from './instagram-mention.repository.js';
import {
  serializeInstagramMention,
  serializeInstagramTaggedMedia,
} from './instagram-mention.serializer.js';
import type {
  InstagramMentionIntake,
  InstagramMentionTextRead,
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

/** The text as stored: at most {@link INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS} whole characters. */
function cutMentionText(text: string | null): string | null {
  return text === null
    ? null
    : Array.from(text).slice(0, INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS).join('');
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
   * a row without its text gets its first repair read due 15 minutes after the mention
   * (change-instagram-ux-polish MN4, WC-4); then the once-only insert. Failure modes: a database
   * error propagates (the event's retry). Side effects: one `app.instagram_mentions` row. The text
   * never reaches a log (K2).
   */
  async recordMention({
    databaseHandle,
    mention,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    mention: InstagramMentionIntake;
  }): Promise<InstagramMentionRow | null> {
    const text = cutMentionText(mention.text);
    const [firstRereadMinutes] = INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES;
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
      next_text_read_at: mention.isTextRead
        ? null
        : new Date(mention.mentionedAt.getTime() + firstRereadMinutes * MILLISECONDS_PER_MINUTE),
      permalink: mention.permalink,
      media_type: fitsLength({
        value: mention.mediaType,
        maxLength: INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
      }),
      mentioned_at: mention.mentionedAt,
    });
  }

  /**
   * The mention the text repair's task was handed, still due at the try and the claim it was handed
   * (change-instagram-ux-polish MN4, WC-4) — `null` when gone, read, given up, erased (MN7), moved on
   * by another task or taken by a later claim. A row linked to an erased contact is returned with
   * `is_contact_erased` (U-D26) — the task gives it up.
   *
   * @remarks
   * Algorithm: one read by its public id in the task's organization unit. Failure modes: a database
   * error propagates. Side effects: none.
   */
  async findDueTextReread({
    databaseHandle,
    organizationId,
    mentionPublicId,
    textRereadCount,
    heldUntil,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    organizationId: number;
    mentionPublicId: string;
    textRereadCount: number;
    /** The handing claim's hold end — a later claim took the row when it differs. */
    heldUntil: Date;
  }): Promise<InstagramMentionTextRereadRow | null> {
    const row = await createWorkerInstagramMentionRepository(databaseHandle).findTextReread({
      organizationId,
      mentionPublicId,
    });
    if (row === null || row.is_text_read || row.next_text_read_at === null) return null;
    if (row.next_text_read_at.getTime() !== heldUntil.getTime()) return null;
    return row.text_reread_count === textRereadCount ? row : null;
  }

  /**
   * Stores what one repair read found (MN4, MN5): Meta answered → the text, permalink, type, writer
   * and her contact (when one exists by then), the read counted, none due; Meta did not answer → the
   * read counted and the next due at +2 hours, then +24 hours after the mention (at least the gap
   * between them from now), after the third given up. Answers whether the row was still as handed.
   *
   * @remarks
   * Algorithm: the intake's fitting (whole characters, an over-long username or type dropped), then
   * one guarded update. Failure modes: a database error propagates (the task's retry). Side effects:
   * one `app.instagram_mentions` update. Never creates a contact or starts a run (MN5). The text
   * never reaches a log (K2).
   */
  async recordTextReread({
    databaseHandle,
    target,
    read,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    target: InstagramMentionTextRereadTarget;
    /** `null` when Meta did not answer. */
    read: InstagramMentionTextRead | null;
  }): Promise<boolean> {
    const repository = createWorkerInstagramMentionRepository(databaseHandle);
    if (read === null) {
      const readNumber = target.textRereadCount + 1;
      const isLast = readNumber >= INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT;
      const afterIntakeMinutes = isLast
        ? null
        : (INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES[readNumber] ?? null);
      const previousMinutes =
        INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES[target.textRereadCount] ?? 0;
      return repository.countTextRereadMiss({
        target,
        afterIntakeMinutes,
        gapMinutes: Math.max((afterIntakeMinutes ?? 0) - previousMinutes, 0),
      });
    }
    return repository.saveTextReread({
      target,
      read: {
        text: cutMentionText(read.text),
        permalink: read.permalink,
        mediaType: fitsLength({
          value: read.mediaType,
          maxLength: INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
        }),
        mentionedByUsername: fitsLength({
          value: read.username,
          maxLength: CONTACT_USERNAME_MAX_LENGTH,
        }),
        mentionedByInstagramUserId: read.authorInstagramUserId,
        contactId: read.contactId,
      },
    });
  }

  /**
   * Moves a repair read on without counting it (MN4): `holdMinutes` from now (Meta's usage at the
   * background line), or given up with `null` (the account not connected, its token refused, the
   * writer or the linked contact erased) —
   * the 90-day keep the bound either way. Answers whether the row was still as handed.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: a database error propagates. Side effects: the
   * row's `next_text_read_at`.
   */
  async moveTextReread({
    databaseHandle,
    target,
    holdMinutes,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    target: InstagramMentionTextRereadTarget;
    holdMinutes: number | null;
  }): Promise<boolean> {
    return createWorkerInstagramMentionRepository(databaseHandle).moveTextReread({
      target,
      holdMinutes,
    });
  }

  /**
   * Gives a repair read up when the mention's account or organization is no longer live
   * (change-instagram-ux-polish U-D23): its next read cleared, so it is never listed again.
   *
   * @remarks
   * Algorithm: one guarded update by public id in the job's organization unit (the try and the
   * claim's hold end as handed).
   * Failure modes: a database error propagates (the task's retry). Side effects: at most one
   * `app.instagram_mentions` update. Answers whether it wrote.
   */
  async giveUpTextRereadOfGoneAccount({
    databaseHandle,
    organizationPublicId,
    mentionPublicId,
    textRereadCount,
    heldUntil,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    organizationPublicId: string;
    mentionPublicId: string;
    textRereadCount: number;
    heldUntil: Date;
  }): Promise<boolean> {
    return createWorkerInstagramMentionRepository(databaseHandle).giveUpTextRereadByPublicId({
      organizationPublicId,
      mentionPublicId,
      textRereadCount,
      heldUntil,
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
