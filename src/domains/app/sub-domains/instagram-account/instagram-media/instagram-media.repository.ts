import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  databaseNowTimestamp,
  databaseUpdatedAtTimestamp,
} from '@/shared/utils/infrastructure/database-timestamp.util.js';
import type { ChannelAccountKey } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { instagram_accounts } from '@/domains/app/sub-domains/instagram-account/instagram-account.schema.js';
import type { InstagramMediaProductType, InstagramMediaType } from './instagram-media.constants.js';
import { instagram_media } from './instagram-media.schema.js';
import type { InstagramMediaCollaborator } from './instagram-media.types.js';

/** `updated_at` for every change of a stored post — never before the row's `created_at`. */
const mediaUpdatedAtTimestamp = databaseUpdatedAtTimestamp(instagram_media.created_at);

/** `updated_at` for every change of an Instagram account row — never before its `created_at`. */
const accountUpdatedAtTimestamp = databaseUpdatedAtTimestamp(instagram_accounts.created_at);

/** One `app.instagram_media` row as Drizzle reads it. */
export type InstagramMediaRow = typeof instagram_media.$inferSelect;

/**
 * What a stored post holds (routes-final § 1.C.3), already mapped from Instagram's answer: the
 * account it belongs to, Instagram's ids, the lowered types, the counts and the object as read.
 */
export interface InstagramMediaValues extends ChannelAccountKey {
  /** Instagram's media id — digits. */
  instagramMediaId: string;
  shortcode: string | null;
  mediaType: InstagramMediaType | null;
  mediaProductType: InstagramMediaProductType | null;
  caption: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  publishedAt: Date;
  commentsCount: number;
  likeCount: number;
  /** `undefined` when Instagram did not say: a new row takes the default (`true`), a stored row keeps its value. */
  isCommentEnabled: boolean | undefined;
  /** The Instagram object as read — a JSON object. */
  graphData: Record<string, unknown>;
  /**
   * The post's collaborators from the same read (feat-instagram-collabs-and-media IM9) — `[]`
   * when the read had none or did not ask for them; at most 5.
   */
  collaborators: InstagramMediaCollaborator[];
}

/**
 * The watch fields one {@link InstagramMediaRepository.updateCommentWatch} writes; `undefined` keeps
 * a field as it is.
 */
export interface InstagramMediaCommentWatchValues {
  /** When the watch read the post's comments now. */
  commentsCheckedAt?: Date | undefined;
  /** When it reads them next; `null` stops the watch. */
  commentsNextCheckAt?: Date | null | undefined;
  /** The newest comment it saw; never moves the stored time back. */
  lastCommentAt?: Date | undefined;
}

/**
 * One connected account that watches posts (WC-26): its public ids, its internal id (to spread the
 * jobs over the round), when its watched posts were last read, and whether one is due now.
 */
export interface InstagramMediaWatchedAccount {
  organizationPublicId: string;
  channelAccountPublicId: string;
  channelAccountId: number;
  /** The newest `comments_checked_at` of its watched posts; `null` when none was read yet. */
  lastCheckedAt: Date | null;
  /** A watched post's `comments_next_check_at` has passed. */
  isDue: boolean;
}

/**
 * One Instagram account whose missed-comment check is due (fix-dm-engine-hardening R14, IA1): the
 * due-date queue's row (its `app.instagram_accounts` id and due time) with what its look needs —
 * the public ids, its watched posts' state, and whether it is connected (a not-connected one is only
 * moved on, never looked at — fix-automation-leftovers L-D9).
 */
export interface InstagramCommentCheckDueRow {
  /** `app.instagram_accounts.id`. */
  id: number;
  /** `next_comment_check_at`. */
  dueAt: Date;
  organizationId: number;
  organizationPublicId: string;
  channelAccountId: number;
  channelAccountPublicId: string;
  /** The newest `comments_checked_at` of its watched posts; `null` when none was read yet. */
  lastCheckedAt: Date | null;
  /** A watched post's `comments_next_check_at` has passed. */
  isDue: boolean;
  /** Its channel account is `connected` — only a connected account gets a look (L-D9). */
  isConnected: boolean;
}

/** One account the webhook-gap pass brings forward (IA2): its row and organization. */
export interface InstagramCommentCheckGapRow {
  id: number;
  organizationId: number;
  organizationPublicId: string;
}

/** An Instagram channel account of a live organization, connected or not — the due listing's join (L-D9). */
const LIVE_INSTAGRAM_ACCOUNT = and(
  eq(channel_accounts.channel, 'instagram'),
  isNull(organizations.deleted_at),
);

/** A connected Instagram channel account of a live organization — the sweep's join (IA1, IA2). */
const CONNECTED_INSTAGRAM_ACCOUNT = and(
  LIVE_INSTAGRAM_ACCOUNT,
  eq(channel_accounts.connection_status, 'connected'),
);

/** The one stored post of an account, by its Instagram media id — every statement names the organization. */
function storedMediaWhere({
  organizationId,
  channelAccountId,
  instagramMediaId,
}: ChannelAccountKey & { instagramMediaId: string }) {
  return and(
    eq(instagram_media.organization_id, organizationId),
    eq(instagram_media.channel_account_id, channelAccountId),
    eq(instagram_media.instagram_media_id, instagramMediaId),
  );
}

/**
 * Drizzle access to `app.instagram_media` (routes-final § 2.C.3, IAC10): the insert-or-refresh of a
 * stored post (IA17), the read of one stored post (event processing, WH13), the missed-comment watch
 * and a Live's end (D40), the post's "gone" mark and its clear (feat-instagram-collabs-and-media
 * IM8), and the erase of an account's posts (IA20).
 *
 * @remarks
 * - **Algorithm:** every statement names `organization_id`, so tenant isolation does not rest on
 *   RLS alone. The upsert keys on the unique `(organization_id, instagram_media_id)` index and
 *   refreshes a stored row only when it belongs to the same account — a post stored under another
 *   of the organization's accounts is left as it is, so two accounts' posts never mix (IA17).
 * - **Failure modes:** a value the table's CHECKs refuse (a non-digit media id, an unknown type)
 *   throws Postgres 23514; an account of another organization fails the composite key (23503).
 * - **Side effects:** writes `app.instagram_media` only.
 * - **Notes:** written only through `InstagramMediaService` (1.C.10), never by another
 *   sub-domain's repository. HTTP paths run inside the caller's `withAppDatabaseContext`; workers
 *   bind a handle through {@link createWorkerInstagramMediaRepository}.
 */
export class InstagramMediaRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Inserts the post, or refreshes the stored row of the same Instagram media id when it belongs to
   * the same account (`synced_at` and `updated_at` move to now). Returns the written row, or `null`
   * when the media id is stored under another of the organization's accounts — that row is not
   * touched.
   */
  async upsertForAccount(values: InstagramMediaValues): Promise<InstagramMediaRow | null> {
    const columns = {
      shortcode: values.shortcode,
      media_type: values.mediaType,
      media_product_type: values.mediaProductType,
      caption: values.caption,
      media_url: values.mediaUrl,
      thumbnail_url: values.thumbnailUrl,
      permalink: values.permalink,
      published_at: values.publishedAt,
      comments_count: values.commentsCount,
      like_count: values.likeCount,
      graph_data: values.graphData,
      collaborators: values.collaborators,
      // IM8: a good read means the post exists — any "gone" mark is cleared.
      unavailable_at: null,
      ...(values.isCommentEnabled === undefined
        ? {}
        : { is_comment_enabled: values.isCommentEnabled }),
    };
    const rows = await this.db()
      .insert(instagram_media)
      .values({
        organization_id: values.organizationId,
        channel_account_id: values.channelAccountId,
        instagram_media_id: values.instagramMediaId,
        ...columns,
      })
      .onConflictDoUpdate({
        target: [instagram_media.organization_id, instagram_media.instagram_media_id],
        set: { ...columns, synced_at: databaseNowTimestamp, updated_at: mediaUpdatedAtTimestamp },
        setWhere: eq(instagram_media.channel_account_id, values.channelAccountId),
      })
      .returning();
    return rows[0] ?? null;
  }

  /**
   * The account's stored post with this Instagram media id, or `null` — event processing reads it
   * from Instagram only when it is not stored yet (WH13).
   */
  async findByInstagramMediaId({
    organizationId,
    channelAccountId,
    instagramMediaId,
  }: ChannelAccountKey & { instagramMediaId: string }): Promise<InstagramMediaRow | null> {
    const rows = await this.db()
      .select()
      .from(instagram_media)
      .where(storedMediaWhere({ organizationId, channelAccountId, instagramMediaId }))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * The account's newest stored post's Instagram media id, or `null` — a `post` message of
   * `newest` sends it (plan §18.5 "the newest post at send time", sub-domain 6's lanes).
   */
  async findNewestInstagramMediaId({
    organizationId,
    channelAccountId,
  }: ChannelAccountKey): Promise<string | null> {
    const rows = await this.db()
      .select({ instagramMediaId: instagram_media.instagram_media_id })
      .from(instagram_media)
      .where(
        and(
          eq(instagram_media.organization_id, organizationId),
          eq(instagram_media.channel_account_id, channelAccountId),
        ),
      )
      .orderBy(desc(instagram_media.published_at))
      .limit(1);
    return rows[0]?.instagramMediaId ?? null;
  }

  /**
   * The missed-comment sweep's read across organizations (WC-26, WH17): the **connected** Instagram
   * channel accounts of live organizations that watch at least one post (`comments_next_check_at`
   * set), each with when its watched posts were last read and whether one is due now. Runs only on
   * a retention handle ({@link createRetentionInstagramMediaRepository}): the sweep arm is in the
   * policies' `USING`, so it reads every organization's rows and can change none.
   *
   * @remarks
   * Served by `idx_instagram_media_comments_next_check` (only watched posts are in it). Public ids
   * for the jobs; the channel account's internal id only to spread the jobs over the round.
   */
  async listAccountsWithCommentWatches({
    limit,
  }: {
    limit: number;
  }): Promise<InstagramMediaWatchedAccount[]> {
    const rows = await this.db()
      .select({
        organizationPublicId: organizations.public_id,
        channelAccountPublicId: channel_accounts.public_id,
        channelAccountId: channel_accounts.id,
        lastCheckedAt: sql<string | null>`max(${instagram_media.comments_checked_at})`,
        isDue: sql<boolean>`bool_or(${instagram_media.comments_next_check_at} <= now())`,
      })
      .from(instagram_media)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_media.organization_id),
          eq(channel_accounts.id, instagram_media.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_media.organization_id))
      .where(
        and(
          isNotNull(instagram_media.comments_next_check_at),
          eq(channel_accounts.channel, 'instagram'),
          eq(channel_accounts.connection_status, 'connected'),
          isNull(organizations.deleted_at),
        ),
      )
      .groupBy(organizations.public_id, channel_accounts.public_id, channel_accounts.id)
      .orderBy(channel_accounts.id)
      .limit(limit);
    return rows.map((row) => ({
      ...row,
      lastCheckedAt: row.lastCheckedAt === null ? null : new Date(row.lastCheckedAt),
      isDue: row.isDue === true,
    }));
  }

  /**
   * Up to `limit` Instagram accounts of live organizations whose missed-comment check is due by the
   * database's clock (`next_comment_check_at <= now()`), oldest due first, after `after` in
   * `(next_comment_check_at, id)` order — the sweep's due-date read (fix-dm-engine-hardening R14,
   * IA1, IAC2; `idx_instagram_accounts_next_comment_check`), each with its watched posts' state for
   * the look's mode and whether it is connected. A not-connected account is listed too, so the sweep
   * moves its date on instead of reading past it every run (fix-automation-leftovers L-D9). Runs
   * only on a retention handle ({@link createRetentionInstagramMediaRepository}).
   */
  async listCommentChecksDue({
    after,
    limit,
  }: {
    after: { dueAt: Date; id: number } | null;
    limit: number;
  }): Promise<InstagramCommentCheckDueRow[]> {
    const watched = sql`app.instagram_media AS watched
       WHERE watched.organization_id = ${instagram_accounts.organization_id}
         AND watched.channel_account_id = ${instagram_accounts.channel_account_id}
         AND watched.comments_next_check_at IS NOT NULL`;
    const rows = await this.db()
      .select({
        id: instagram_accounts.id,
        dueAt: instagram_accounts.next_comment_check_at,
        organizationId: instagram_accounts.organization_id,
        organizationPublicId: organizations.public_id,
        channelAccountId: instagram_accounts.channel_account_id,
        channelAccountPublicId: channel_accounts.public_id,
        // The watched posts' state only for a connected account — a not-connected one gets no look.
        lastCheckedAt: sql<
          string | null
        >`CASE WHEN ${channel_accounts.connection_status} = 'connected'
          THEN (SELECT max(watched.comments_checked_at) FROM ${watched}) END`,
        isDue: sql<boolean>`CASE WHEN ${channel_accounts.connection_status} = 'connected'
          THEN EXISTS (SELECT 1 FROM ${watched} AND watched.comments_next_check_at <= now()) ELSE false END`,
        isConnected: sql<boolean>`${channel_accounts.connection_status} = 'connected'`,
      })
      .from(instagram_accounts)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_accounts.organization_id),
          eq(channel_accounts.id, instagram_accounts.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_accounts.organization_id))
      .where(
        and(
          lte(instagram_accounts.next_comment_check_at, sql`now()`),
          LIVE_INSTAGRAM_ACCOUNT,
          after === null
            ? undefined
            : sql`(${instagram_accounts.next_comment_check_at}, ${instagram_accounts.id}) > (${after.dueAt.toISOString()}::timestamptz, ${after.id})`,
        ),
      )
      .orderBy(asc(instagram_accounts.next_comment_check_at), asc(instagram_accounts.id))
      .limit(limit);
    return rows.map((row) => ({
      ...row,
      lastCheckedAt: row.lastCheckedAt === null ? null : new Date(row.lastCheckedAt),
      isDue: row.isDue === true,
      isConnected: row.isConnected === true,
    }));
  }

  /**
   * Claims the organization's listed accounts still due (IA1): each taken `FOR UPDATE SKIP LOCKED`
   * (one another sweep holds is left), its next check set `cadenceMinutes` on by the database's
   * clock. Returns the ids it claimed. The locking pick is a `WITH … AS MATERIALIZED` CTE joined in
   * the `UPDATE` — never a locking `IN (…)` subquery, which an RLS-subject plan can rescan per
   * target row, locking more rows each time (the RLS guard's locking-subquery rule).
   */
  async claimCommentChecks({
    organizationId,
    accountIds,
    cadenceMinutes,
  }: {
    organizationId: number;
    accountIds: readonly number[];
    cadenceMinutes: number;
  }): Promise<number[]> {
    if (accountIds.length === 0) return [];
    const accountIdList = sql.join(
      accountIds.map((accountId) => sql`${accountId}`),
      sql`, `,
    );
    const result = await this.db().execute(sql`
      WITH due AS MATERIALIZED (
        SELECT ${instagram_accounts.id} AS id
        FROM ${instagram_accounts}
        WHERE ${instagram_accounts.organization_id} = ${organizationId}
          AND ${instagram_accounts.id} IN (${accountIdList})
          AND ${instagram_accounts.next_comment_check_at} <= now()
        FOR UPDATE SKIP LOCKED
      )
      UPDATE ${instagram_accounts}
      SET next_comment_check_at = now() + make_interval(mins => ${cadenceMinutes}),
          updated_at = ${accountUpdatedAtTimestamp}
      FROM due
      WHERE ${instagram_accounts.organization_id} = ${organizationId}
        AND ${instagram_accounts.id} = due.id
      RETURNING ${instagram_accounts.id} AS id`);
    const rows = Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? []);
    return (rows as { id: number | string }[]).map((row) => Number(row.id));
  }

  /**
   * The connected accounts a webhook gap looks missed on (fix-dm-engine-hardening R14, IA2): normally
   * busy — a watched post saw a comment in the last `busyWindowMinutes` — yet no comment webhook in
   * the last `gapMinutes`, and their last check older than the gap (their next one more than
   * `cadenceMinutes - gapMinutes` away is a check made inside the gap). At most `limit`, soonest due
   * first. Runs only on a retention handle.
   */
  async listCommentCheckGaps({
    gapMinutes,
    busyWindowMinutes,
    cadenceMinutes,
    limit,
  }: {
    gapMinutes: number;
    busyWindowMinutes: number;
    cadenceMinutes: number;
    limit: number;
  }): Promise<InstagramCommentCheckGapRow[]> {
    return this.db()
      .select({
        id: instagram_accounts.id,
        organizationId: instagram_accounts.organization_id,
        organizationPublicId: organizations.public_id,
      })
      .from(instagram_accounts)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, instagram_accounts.organization_id),
          eq(channel_accounts.id, instagram_accounts.channel_account_id),
        ),
      )
      .innerJoin(organizations, eq(organizations.id, instagram_accounts.organization_id))
      .where(
        and(
          gt(instagram_accounts.next_comment_check_at, sql`now()`),
          lte(
            instagram_accounts.next_comment_check_at,
            sql`now() + make_interval(mins => ${cadenceMinutes - gapMinutes})`,
          ),
          CONNECTED_INSTAGRAM_ACCOUNT,
          sql`EXISTS (
            SELECT 1 FROM app.instagram_media AS watched
             WHERE watched.organization_id = ${instagram_accounts.organization_id}
               AND watched.channel_account_id = ${instagram_accounts.channel_account_id}
               AND watched.comments_next_check_at IS NOT NULL
               AND watched.last_comment_at >= now() - make_interval(mins => ${busyWindowMinutes}))`,
          sql`NOT EXISTS (
            SELECT 1 FROM app.instagram_webhook_events AS event
             WHERE event.organization_id = ${instagram_accounts.organization_id}
               AND event.channel_account_id = ${instagram_accounts.channel_account_id}
               AND event.intake_group = 'comments'
               AND event.created_at >= now() - make_interval(mins => ${gapMinutes}))`,
        ),
      )
      .orderBy(asc(instagram_accounts.next_comment_check_at), asc(instagram_accounts.id))
      .limit(limit);
  }

  /**
   * Brings the organization's accounts' missed-comment check forward to now (IA2) — the account and
   * its watched posts, so the look reads them all; an account already due is left. Returns how many
   * accounts it moved.
   */
  async bringCommentChecksForward({
    organizationId,
    accountIds,
  }: {
    organizationId: number;
    accountIds: readonly number[];
  }): Promise<number> {
    if (accountIds.length === 0) return 0;
    const moved = await this.db()
      .update(instagram_accounts)
      .set({ next_comment_check_at: sql`now()`, updated_at: accountUpdatedAtTimestamp })
      .where(
        and(
          eq(instagram_accounts.organization_id, organizationId),
          inArray(instagram_accounts.id, [...accountIds]),
          gt(instagram_accounts.next_comment_check_at, sql`now()`),
        ),
      )
      .returning({ channelAccountId: instagram_accounts.channel_account_id });
    if (moved.length === 0) return 0;
    await this.db()
      .update(instagram_media)
      .set({ comments_next_check_at: sql`now()`, updated_at: mediaUpdatedAtTimestamp })
      .where(
        and(
          eq(instagram_media.organization_id, organizationId),
          inArray(
            instagram_media.channel_account_id,
            moved.map((row) => row.channelAccountId),
          ),
          gt(instagram_media.comments_next_check_at, sql`now()`),
        ),
      );
    return moved.length;
  }

  /**
   * The account's watched posts the missed-comment look reads (WC-26, WH17): `comments_next_check_at`
   * set (and passed, when `isDueOnly`), a Live left out (its comments are not read back), the ones
   * read longest ago first (never read first), at most `limit` (25, P93).
   */
  async listWatchedPosts({
    organizationId,
    channelAccountId,
    isDueOnly,
    limit,
  }: ChannelAccountKey & {
    /** `true` for the normal round (only the due posts); `false` for the full pass after an outage. */
    isDueOnly: boolean;
    limit: number;
  }): Promise<InstagramMediaRow[]> {
    return this.db()
      .select()
      .from(instagram_media)
      .where(
        and(
          eq(instagram_media.organization_id, organizationId),
          eq(instagram_media.channel_account_id, channelAccountId),
          isNotNull(instagram_media.comments_next_check_at),
          isDueOnly ? lte(instagram_media.comments_next_check_at, sql`now()`) : undefined,
          or(
            isNull(instagram_media.media_product_type),
            sql`${instagram_media.media_product_type} <> 'live'`,
          ),
        ),
      )
      .orderBy(sql`${instagram_media.comments_checked_at} ASC NULLS FIRST`, asc(instagram_media.id))
      .limit(limit);
  }

  /**
   * The missed-comment watch's write (D40): any of `comments_checked_at`, `comments_next_check_at`
   * (`null` stops the watch) and `last_comment_at` on the account's stored post — a field left
   * `undefined` keeps its value; `last_comment_at` never moves back. Returns the row, or `null`
   * when the post is not stored for this account.
   */
  async updateCommentWatch({
    organizationId,
    channelAccountId,
    instagramMediaId,
    watch,
  }: ChannelAccountKey & {
    instagramMediaId: string;
    watch: InstagramMediaCommentWatchValues;
  }): Promise<InstagramMediaRow | null> {
    const rows = await this.db()
      .update(instagram_media)
      .set({
        ...(watch.commentsCheckedAt === undefined
          ? {}
          : { comments_checked_at: watch.commentsCheckedAt }),
        ...(watch.commentsNextCheckAt === undefined
          ? {}
          : { comments_next_check_at: watch.commentsNextCheckAt }),
        ...(watch.lastCommentAt === undefined
          ? {}
          : {
              last_comment_at: sql`GREATEST(${instagram_media.last_comment_at}, ${watch.lastCommentAt.toISOString()}::timestamptz)`,
            }),
        updated_at: mediaUpdatedAtTimestamp,
      })
      .where(storedMediaWhere({ organizationId, channelAccountId, instagramMediaId }))
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Records a Live's end once (D40): `live_ended_at` set when it is empty — a later call keeps the
   * first time. Returns the row as it now stands, or `null` when the post is not stored for this
   * account.
   */
  async recordLiveEnded({
    organizationId,
    channelAccountId,
    instagramMediaId,
    endedAt,
  }: ChannelAccountKey & {
    instagramMediaId: string;
    endedAt: Date;
  }): Promise<InstagramMediaRow | null> {
    const rows = await this.db()
      .update(instagram_media)
      .set({
        live_ended_at: sql`COALESCE(${instagram_media.live_ended_at}, ${endedAt.toISOString()}::timestamptz)`,
        updated_at: mediaUpdatedAtTimestamp,
      })
      .where(storedMediaWhere({ organizationId, channelAccountId, instagramMediaId }))
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Marks the account's stored post as gone (feat-instagram-collabs-and-media IM8): sets
   * `unavailable_at` only when it is not set yet, so the first "not found" time stays for the whole
   * episode. Returns the row, or `null` when the post is not stored for this account.
   */
  async markUnavailable({
    organizationId,
    channelAccountId,
    instagramMediaId,
    now,
  }: ChannelAccountKey & {
    instagramMediaId: string;
    /** When Meta answered that the post does not exist. */
    now: Date;
  }): Promise<InstagramMediaRow | null> {
    const rows = await this.db()
      .update(instagram_media)
      .set({
        unavailable_at: sql`COALESCE(${instagram_media.unavailable_at}, ${now.toISOString()}::timestamptz)`,
        updated_at: mediaUpdatedAtTimestamp,
      })
      .where(storedMediaWhere({ organizationId, channelAccountId, instagramMediaId }))
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Clears the account's stored post's "gone" mark after a good read (IM8). Writes only a row that
   * carries the mark, so a good read of a post that was never gone changes nothing. Returns the
   * cleared row, or `null` when nothing was cleared.
   */
  async clearUnavailable({
    organizationId,
    channelAccountId,
    instagramMediaId,
  }: ChannelAccountKey & { instagramMediaId: string }): Promise<InstagramMediaRow | null> {
    const rows = await this.db()
      .update(instagram_media)
      .set({ unavailable_at: null, updated_at: mediaUpdatedAtTimestamp })
      .where(
        and(
          storedMediaWhere({ organizationId, channelAccountId, instagramMediaId }),
          isNotNull(instagram_media.unavailable_at),
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /** Deletes every stored post of the account (Meta's data deletion, IA20); returns how many. */
  async deleteForAccount({ organizationId, channelAccountId }: ChannelAccountKey): Promise<number> {
    const rows = await this.db()
      .delete(instagram_media)
      .where(
        and(
          eq(instagram_media.organization_id, organizationId),
          eq(instagram_media.channel_account_id, channelAccountId),
        ),
      )
      .returning({ id: instagram_media.id });
    return rows.length;
  }
}

/**
 * {@link InstagramMediaRepository} bound to a job's organization handle (a job-minted organization
 * scope, or `runOrganizationScopedWorkerJob`) — event processing stores the post a comment arrived
 * on, and "next post" linking the post it linked (IA17).
 */
export function createWorkerInstagramMediaRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramMediaRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramMediaRepository(databaseHandle);
}

/**
 * {@link InstagramMediaRepository} bound to a retention maintenance handle
 * (`runGlobalRetentionWorkerJob`) — the missed-comment sweep's read across organizations through
 * the sweep arm the policy carries in `USING` only (WC-26).
 */
export function createRetentionInstagramMediaRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramMediaRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramMediaRepository(databaseHandle);
}
