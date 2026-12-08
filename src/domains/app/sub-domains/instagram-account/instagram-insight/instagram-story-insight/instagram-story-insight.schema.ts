import { type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral } from '@/infrastructure/database/utils/sql-literal.util.js';
import {
  INSTAGRAM_ID_MAX_LENGTH,
  INSTAGRAM_ID_PATTERN,
} from '@/shared/constants/instagram.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { INSTAGRAM_STORY_INSIGHT_MEDIA_TYPE_MAX_LENGTH } from './instagram-story-insight.constants.js';

/** The columns of `app.instagram_story_insights` (feat-instagram-insights routes-final § 2.3). */
const instagramStoryInsightColumns = {
  id: bigserial('id', { mode: 'number' }).notNull(),
  /** `igsi_…` (INC1). */
  public_id: varchar('public_id', { length: 28 }).notNull(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** The account whose story it was. */
  channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
  /** Meta's id of the story (the shared Instagram id rule). */
  instagram_story_id: varchar('instagram_story_id', { length: INSTAGRAM_ID_MAX_LENGTH }).notNull(),
  /** From the stored story when we have it (no Meta read — N-D7). */
  permalink: text('permalink'),
  media_type: varchar('media_type', { length: INSTAGRAM_STORY_INSIGHT_MEDIA_TYPE_MAX_LENGTH }),
  /** The story's final numbers as the webhook sent them: name → number (IN4, ⚠️ owner test NO1). */
  metrics: jsonb('metrics').$type<Record<string, number>>().notNull().default({}),
  /** When the story was posted — from the stored story when we have it. */
  story_posted_at: timestamp('story_posted_at', { withTimezone: true }),
  /** The month split key — the webhook event's time (never the story's own time). */
  received_at: timestamp('received_at', { withTimezone: true }).notNull(),
  /** A repeat delivery's update (IN4: a repeat updates the row). */
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** The table's columns as its extra config (keys, indexes, checks, policy) reads them. */
type InstagramStoryInsightTableColumns = BuildExtraConfigColumns<
  'instagram_story_insights',
  typeof instagramStoryInsightColumns,
  'pg'
>;

/** The keys and indexes of § 2.3 — each local to its month part. */
function instagramStoryInsightKeysAndIndexes(table: InstagramStoryInsightTableColumns) {
  return [
    primaryKey({ name: 'instagram_story_insights_pkey', columns: [table.id, table.received_at] }),
    foreignKey({
      name: 'instagram_story_insights_channel_account_fk',
      columns: [table.organization_id, table.channel_account_id],
      foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
    }).onDelete('restrict'),
    // A split table's unique index carries the split key.
    uniqueIndex('idx_instagram_story_insights_public_id').on(table.public_id, table.received_at),
    // Once per story (IN4) — and the once look-up by account and story, whatever the time.
    uniqueIndex('idx_instagram_story_insights_once').on(
      table.organization_id,
      table.channel_account_id,
      table.instagram_story_id,
      table.received_at,
    ),
    // Route 188's keyset: newest first, then id.
    index('idx_instagram_story_insights_list').on(
      table.organization_id,
      table.channel_account_id,
      table.received_at.desc(),
      table.id.desc(),
    ),
  ];
}

/** The checks of § 2.3. */
function instagramStoryInsightChecks(table: InstagramStoryInsightTableColumns) {
  return [
    check(
      'chk_instagram_story_insights_instagram_story_id',
      sql`${table.instagram_story_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
    ),
    check(
      'chk_instagram_story_insights_metrics_object',
      sql`jsonb_typeof(${table.metrics}) = 'object'`,
    ),
  ];
}

/**
 * `app.instagram_story_insights` — one ended story's final Meta numbers (feat-instagram-insights
 * routes-final § 2.3, IN4, IN6), kept after the story is gone.
 *
 * @remarks
 * - **Split by month** of `received_at` (primary key `(id, received_at)`), kept 13 months
 *   (`INSTAGRAM_STORY_INSIGHT_KEEP_DAYS`, K3): the shared partition upkeep makes and drops the parts.
 * - **Keys:** the account `(organization_id, channel_account_id)` RESTRICT; the story is Meta's id.
 * - **One writer:** the `story_insights` webhook processing (WC-3) — one row per story, a repeat
 *   updates its numbers (a look-up by account and story before the insert, whatever the time).
 *   Route 188 only reads it (K1).
 * - **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
 */
export const instagram_story_insights = appSchema
  .table('instagram_story_insights', instagramStoryInsightColumns, (table) => [
    ...instagramStoryInsightKeysAndIndexes(table),
    ...instagramStoryInsightChecks(table),
    pgPolicy('instagram_story_insights_tenant_isolation', {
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
