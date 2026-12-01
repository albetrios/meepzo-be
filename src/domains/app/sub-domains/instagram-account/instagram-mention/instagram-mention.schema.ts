import { type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  foreignKey,
  index,
  pgPolicy,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral, sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import {
  INSTAGRAM_ID_MAX_LENGTH,
  INSTAGRAM_ID_PATTERN,
} from '@/shared/constants/instagram.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { CONTACT_USERNAME_MAX_LENGTH } from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH,
  INSTAGRAM_MENTION_SOURCES,
  INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS,
  INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT,
} from './instagram-mention.constants.js';

/** The columns of `app.instagram_mentions` (routes-final § 2.3), as the table is built from them. */
const instagramMentionColumns = {
  id: bigserial('id', { mode: 'number' }).notNull(),
  /** `igmn_…` (IM1). */
  public_id: varchar('public_id', { length: 28 }).notNull(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** The mentioned account. */
  channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
  /** `caption` · `comment` (IM2). */
  source: varchar('source', { length: 10 }).notNull(),
  /** Meta's id of the other account's media the mention is on (K5: the shared Instagram id rule). */
  instagram_media_id: varchar('instagram_media_id', { length: INSTAGRAM_ID_MAX_LENGTH }).notNull(),
  /** Meta's id of the comment — exactly when `source` is `comment`. */
  instagram_comment_id: varchar('instagram_comment_id', { length: INSTAGRAM_ID_MAX_LENGTH }),
  /**
   * The person's contact: one that already exists, or the one her mention made when Meta named her
   * (change-instagram-ux-polish MN2). A contact is erased in place (CT7).
   */
  contact_id: bigint('contact_id', { mode: 'number' }),
  /** Personal data — emptied by the contact erase (IM5). */
  mentioned_by_username: varchar('mentioned_by_username', { length: CONTACT_USERNAME_MAX_LENGTH }),
  /** The writer's Instagram user id when Meta named it (MN1). Personal data — emptied by the contact erase (IM5). */
  mentioned_by_instagram_user_id: varchar('mentioned_by_instagram_user_id', {
    length: INSTAGRAM_ID_MAX_LENGTH,
  }),
  /** The caption or comment text — at most {@link INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS}; empty when the read failed. */
  text: text('text'),
  /** Whether Meta answered the text read (IM2); `false` keeps the row with no text. */
  is_text_read: boolean('is_text_read').notNull().default(false),
  /**
   * The text repair's reads done, 0–{@link INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT}
   * (change-instagram-ux-polish MN4, WC-4) — the intake's own read is not counted.
   */
  text_reread_count: smallint('text_reread_count').notNull().default(0),
  /**
   * When the repair's next text read is due; `NULL` = none due (the text read, the reads given up,
   * the person erased — MN7). Never set while `is_text_read`.
   */
  next_text_read_at: timestamp('next_text_read_at', { withTimezone: true }),
  permalink: text('permalink'),
  media_type: varchar('media_type', { length: INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH }),
  /**
   * The month split key — the webhook event's time (never Meta's post time: an @mention added to an
   * old post's caption would land in the DEFAULT part, which the upkeep never drops).
   */
  mentioned_at: timestamp('mentioned_at', { withTimezone: true }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

/** The table's columns as its extra config (keys, indexes, checks, policy) reads them. */
type InstagramMentionTableColumns = BuildExtraConfigColumns<
  'instagram_mentions',
  typeof instagramMentionColumns,
  'pg'
>;

/** The keys and indexes of § 2.3 — each local to its month part. */
function instagramMentionKeysAndIndexes(table: InstagramMentionTableColumns) {
  return [
    primaryKey({ name: 'instagram_mentions_pkey', columns: [table.id, table.mentioned_at] }),
    foreignKey({
      name: 'instagram_mentions_channel_account_fk',
      columns: [table.organization_id, table.channel_account_id],
      foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
    }).onDelete('restrict'),
    // RESTRICT: contacts are erased in place, never removed (CT7) — as the comments' and the runs'.
    foreignKey({
      name: 'instagram_mentions_contact_fk',
      columns: [table.organization_id, table.contact_id],
      foreignColumns: [contacts.organization_id, contacts.id],
    }).onDelete('restrict'),
    // A split table's unique index carries the split key.
    uniqueIndex('idx_instagram_mentions_public_id').on(table.public_id, table.mentioned_at),
    // The once look-up's index (the media, the comment or none); the split key rides along.
    uniqueIndex('idx_instagram_mentions_once').on(
      table.organization_id,
      table.channel_account_id,
      table.instagram_media_id,
      sql`coalesce(${table.instagram_comment_id}, '')`,
      table.mentioned_at,
    ),
    // The list's keyset (route 180): newest first, then id.
    index('idx_instagram_mentions_list').on(
      table.organization_id,
      table.channel_account_id,
      table.mentioned_at.desc(),
      table.id.desc(),
    ),
    // The contact key and the contact erase.
    index('idx_instagram_mentions_contact')
      .on(table.organization_id, table.contact_id)
      .where(sql`${table.contact_id} IS NOT NULL`),
    // The text repair's oldest-due-first listing across organizations, keyed as its (due, id) keyset (MN4, WC-4).
    index('idx_instagram_mentions_text_reread_due')
      .on(table.next_text_read_at, table.id)
      .where(sql`${table.next_text_read_at} IS NOT NULL`),
  ];
}

/** The checks of § 2.3. */
function instagramMentionChecks(table: InstagramMentionTableColumns) {
  return [
    check(
      'chk_instagram_mentions_source',
      sql`${table.source} IN (${sqlLiteralList(INSTAGRAM_MENTION_SOURCES)})`,
    ),
    // The comment id exactly for a comment mention.
    check(
      'chk_instagram_mentions_comment',
      sql`(${table.source} = 'comment') = (${table.instagram_comment_id} IS NOT NULL)`,
    ),
    check(
      'chk_instagram_mentions_instagram_media_id',
      sql`${table.instagram_media_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
    ),
    check(
      'chk_instagram_mentions_instagram_comment_id',
      sql`${table.instagram_comment_id} IS NULL OR ${table.instagram_comment_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
    ),
    check(
      'chk_instagram_mentions_mentioned_by_instagram_user_id',
      sql`${table.mentioned_by_instagram_user_id} IS NULL OR ${table.mentioned_by_instagram_user_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
    ),
    check(
      'chk_instagram_mentions_text',
      sql`${table.text} IS NULL OR char_length(${table.text}) <= ${sqlLiteral(INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS)}`,
    ),
    // No text without a read.
    check('chk_instagram_mentions_text_read', sql`${table.is_text_read} OR ${table.text} IS NULL`),
    // The text repair reads at most 3 times, and never a read text (MN4).
    check(
      'chk_instagram_mentions_text_reread_count',
      sql`${table.text_reread_count} BETWEEN 0 AND ${sqlLiteral(INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT)}`,
    ),
    check(
      'chk_instagram_mentions_text_reread_due',
      sql`${table.next_text_read_at} IS NULL OR NOT ${table.is_text_read}`,
    ),
  ];
}

/**
 * `app.instagram_mentions` — every @mention of a connected account in another account's caption or
 * comment (feat-instagram-engage routes-final § 2.3, IM1–IM5): where it is, who wrote it, its text when
 * Meta answered the read, and when.
 *
 * @remarks
 * - **Split by month** of `mentioned_at` (primary key `(id, mentioned_at)`), kept 90 days
 *   (`INSTAGRAM_MENTION_KEEP_DAYS`, E-D3): the shared partition upkeep makes and drops the parts.
 * - **Keys:** the account `(organization_id, channel_account_id)` RESTRICT (an account is revoked,
 *   never deleted); the contact `(organization_id, contact_id)` RESTRICT (CT7: erased in place).
 * - **Writers:** the webhook mention processing (WC-3, K1) — once per media and comment (a look-up
 *   before the insert, whatever the time) — and the text repair (change-instagram-ux-polish MN4,
 *   WC-4: `next_text_read_at` due → one more read, at most 3, then given up; the listing reads through
 *   the retention arm, the claim and the write in the organization's own context). Text never
 *   reaches a log (K2).
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only (K3).
 */
export const instagram_mentions = appSchema
  .table('instagram_mentions', instagramMentionColumns, (table) => [
    ...instagramMentionKeysAndIndexes(table),
    ...instagramMentionChecks(table),
    pgPolicy('instagram_mentions_tenant_isolation', {
      as: 'permissive',
      for: 'all',
      to: 'public',
      using: sql`${table.organization_id} = (
          SELECT id FROM tenancy.organizations
          WHERE public_id = current_setting('app.current_organization_public_id', true)
        )
        OR ${maintenanceBypassArm('app.global_retention_cleanup')}`,
      withCheck: sql`${table.organization_id} = (
          SELECT id FROM tenancy.organizations
          WHERE public_id = current_setting('app.current_organization_public_id', true)
        )`,
    }),
  ])
  .enableRLS();
