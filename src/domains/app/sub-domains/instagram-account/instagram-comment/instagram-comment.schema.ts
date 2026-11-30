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
import { users } from '@/domains/user/user.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import {
  INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT,
  INSTAGRAM_COMMENT_REPLY_STATES,
  INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS,
} from './instagram-comment.constants.js';

/** The columns of `app.instagram_comments` (feat-instagram-engage routes-final § 1.3), as the table is built from them. */
const instagramCommentColumns = {
  id: bigserial('id', { mode: 'number' }).notNull(),
  /** `igco_…` (IC1). */
  public_id: varchar('public_id', { length: 28 }).notNull(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
  /** Meta's id of the post or reel the comment is on (K5) — the media routes' id. */
  instagram_media_id: varchar('instagram_media_id', { length: INSTAGRAM_ID_MAX_LENGTH }).notNull(),
  /** Meta's comment id (K5) — once per account (IC1). */
  instagram_comment_id: varchar('instagram_comment_id', {
    length: INSTAGRAM_ID_MAX_LENGTH,
  }).notNull(),
  /** Meta's id of the comment this one answers (IC1), when it is a reply. */
  parent_instagram_comment_id: varchar('parent_instagram_comment_id', {
    length: INSTAGRAM_ID_MAX_LENGTH,
  }),
  /** The commenter's contact, when she is one. */
  contact_id: bigint('contact_id', { mode: 'number' }),
  /** Personal data — cleared by the contact erase (IC5). */
  commenter_username: varchar('commenter_username', { length: 64 }),
  /** Personal data — cleared by the contact erase (IC5). */
  commenter_instagram_user_id: varchar('commenter_instagram_user_id', {
    length: INSTAGRAM_ID_MAX_LENGTH,
  }),
  /** Personal data — cleared by the contact erase (IC5); at most {@link INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS}. */
  text: text('text'),
  /** The comment's own time — the month split key. */
  commented_at: timestamp('commented_at', { withTimezone: true }).notNull(),
  is_hidden: boolean('is_hidden').notNull().default(false),
  hidden_at: timestamp('hidden_at', { withTimezone: true }),
  /** `none` · `team` (IC2) — an automation's answer is the comment log's. */
  reply_state: varchar('reply_state', { length: 10 }).notNull().default('none'),
  replied_at: timestamp('replied_at', { withTimezone: true }),
  /** The user who replied (route 176); emptied when the user is purged. */
  replied_by_user_id: bigint('replied_by_user_id', { mode: 'number' }),
  /**
   * The team reply Meta may hold — sent, no answer (change-instagram-ux-polish CM1); at most
   * {@link INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS}. Team text that may quote her: never logged (K6),
   * cleared on settle and by the contact erase (CM6).
   */
  unconfirmed_reply_text: text('unconfirmed_reply_text'),
  /** When route 176 sent the unconfirmed reply — set ⇔ the comment shows `unconfirmed` (CM2). */
  unconfirmed_reply_at: timestamp('unconfirmed_reply_at', { withTimezone: true }),
  /** The user who sent the unconfirmed reply; emptied when the user is purged (CM1). */
  unconfirmed_reply_by_user_id: bigint('unconfirmed_reply_by_user_id', { mode: 'number' }),
  /** The settle's answered reads so far (CM3) — 0 to {@link INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT}. */
  reply_check_count: smallint('reply_check_count').notNull().default(0),
  /** When the next settle read is due (CM3); `NULL` = none. */
  reply_check_at: timestamp('reply_check_at', { withTimezone: true }),
  /** Soft delete after Meta confirmed it (IC4). */
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** The table's columns as its extra config (keys, indexes, checks, policy) reads them. */
type InstagramCommentTableColumns = BuildExtraConfigColumns<
  'instagram_comments',
  typeof instagramCommentColumns,
  'pg'
>;

/** The keys and indexes of routes-final § 1.3 — each local to its month part. */
function instagramCommentKeysAndIndexes(table: InstagramCommentTableColumns) {
  return [
    primaryKey({ name: 'instagram_comments_pkey', columns: [table.id, table.commented_at] }),
    foreignKey({
      name: 'instagram_comments_channel_account_fk',
      columns: [table.organization_id, table.channel_account_id],
      foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'instagram_comments_contact_fk',
      columns: [table.organization_id, table.contact_id],
      foreignColumns: [contacts.organization_id, contacts.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'instagram_comments_replied_by_user_fk',
      columns: [table.replied_by_user_id],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'instagram_comments_unconfirmed_reply_by_user_fk',
      columns: [table.unconfirmed_reply_by_user_id],
      foreignColumns: [users.id],
    }).onDelete('set null'),
    // A split table's unique index carries the split key.
    uniqueIndex('idx_instagram_comments_public_id').on(table.public_id, table.commented_at),
    // Once per Meta comment id per account (IC1) — the intake's upsert.
    uniqueIndex('idx_instagram_comments_comment').on(
      table.organization_id,
      table.channel_account_id,
      table.instagram_comment_id,
      table.commented_at,
    ),
    // Route 175's keyset: the account's live comments, newest first.
    index('idx_instagram_comments_list')
      .on(
        table.organization_id,
        table.channel_account_id,
        table.commented_at.desc(),
        table.id.desc(),
      )
      .where(sql`${table.deleted_at} IS NULL`),
    // Route 175's post filter: the account's live comments on one post, in the list's keyset order.
    index('idx_instagram_comments_media')
      .on(
        table.organization_id,
        table.channel_account_id,
        table.instagram_media_id,
        table.commented_at.desc(),
        table.id.desc(),
      )
      .where(sql`${table.deleted_at} IS NULL`),
    // The contact reference and the erase step.
    index('idx_instagram_comments_contact')
      .on(table.organization_id, table.contact_id)
      .where(sql`${table.contact_id} IS NOT NULL`),
    // The user reference (the user purge's SET NULL).
    index('idx_instagram_comments_replied_by_user')
      .on(table.replied_by_user_id)
      .where(sql`${table.replied_by_user_id} IS NOT NULL`),
    // The unconfirmed reply's user (the user purge's SET NULL, change-instagram-ux-polish CM1).
    index('idx_instagram_comments_unconfirmed_reply_by_user')
      .on(table.unconfirmed_reply_by_user_id)
      .where(sql`${table.unconfirmed_reply_by_user_id} IS NOT NULL`),
    // The reply settle duty's oldest-due-first listing, keyed as its (due, id) keyset (CM3, WC-5).
    index('idx_instagram_comments_reply_check_due')
      .on(table.reply_check_at, table.id)
      .where(sql`${table.reply_check_at} IS NOT NULL`),
  ];
}

/** The checks of routes-final § 1.3. */
function instagramCommentChecks(table: InstagramCommentTableColumns) {
  return [
    check(
      'chk_instagram_comments_reply_state',
      sql`${table.reply_state} IN (${sqlLiteralList(INSTAGRAM_COMMENT_REPLY_STATES)})`,
    ),
    check(
      'chk_instagram_comments_ids',
      sql`${table.instagram_media_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}
    AND ${table.instagram_comment_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}
    AND (${table.parent_instagram_comment_id} IS NULL OR ${table.parent_instagram_comment_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)})`,
    ),
    check(
      'chk_instagram_comments_text',
      sql`${table.text} IS NULL OR char_length(${table.text}) <= ${sqlLiteral(INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS)}`,
    ),
    check(
      'chk_instagram_comments_hidden',
      sql`${table.is_hidden} = (${table.hidden_at} IS NOT NULL)`,
    ),
    check(
      'chk_instagram_comments_replied',
      sql`(${table.reply_state} = 'team') = (${table.replied_at} IS NOT NULL)`,
    ),
    check('chk_instagram_comments_updated', sql`${table.updated_at} >= ${table.created_at}`),
    // The unconfirmed reply (change-instagram-ux-polish CM1–CM3): its text, time and next read
    // together or none.
    check(
      'chk_instagram_comments_unconfirmed',
      sql`num_nonnulls(${table.unconfirmed_reply_text}, ${table.unconfirmed_reply_at}, ${table.reply_check_at}) IN (0, 3)`,
    ),
    check(
      'chk_instagram_comments_unconfirmed_text',
      sql`${table.unconfirmed_reply_text} IS NULL OR char_length(${table.unconfirmed_reply_text}) <= ${sqlLiteral(INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS)}`,
    ),
    check(
      'chk_instagram_comments_reply_check_count',
      sql`${table.reply_check_count} BETWEEN 0 AND ${sqlLiteral(INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT)}`,
    ),
  ];
}

/**
 * `app.instagram_comments` — every comment on the account's posts and reels, matched by an
 * automation or not (feat-instagram-engage routes-final § 1, IC1–IC5): its text and commenter, the
 * team's reply, hide and delete state.
 *
 * @remarks
 * - **Split by month** of `commented_at` (primary key `(id, commented_at)`), kept 90 days
 *   (`INSTAGRAM_COMMENT_KEEP_DAYS`, E-D3): the shared partition upkeep makes and drops the parts.
 * - **Writers (K1):** the webhook comment processing creates the row once per Meta comment id (the
 *   unique `(organization_id, channel_account_id, instagram_comment_id, commented_at)`); routes
 *   176–179 change its reply, hide and delete state; a reply Meta did not answer is kept as the
 *   `unconfirmed_reply_*` columns and settled by the reply settle task (change-instagram-ux-polish
 *   CM1–CM3, `reply_check_count` / `reply_check_at`). The automation's own reply stays in
 *   `app.automation_comment_logs` and is read beside it.
 * - **Keys:** the account `(organization_id, channel_account_id)` and the contact
 *   `(organization_id, contact_id)` RESTRICT (neither row is ever deleted — the contact erase empties
 *   `text` and the commenter); the replying user `ON DELETE SET NULL` (the user purge is never
 *   blocked) — the unconfirmed reply's user too. The media id is Meta's — the post may not be
 *   stored yet.
 * - **Text never reaches a log (K2).**
 * - **RLS:** the organization policy plus the retention sweep arm in `USING` only (K3).
 */
export const instagram_comments = appSchema
  .table('instagram_comments', instagramCommentColumns, (table) => [
    ...instagramCommentKeysAndIndexes(table),
    ...instagramCommentChecks(table),
    pgPolicy('instagram_comments_tenant_isolation', {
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
