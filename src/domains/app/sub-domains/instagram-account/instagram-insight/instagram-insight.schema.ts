import { type BuildExtraConfigColumns, sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  primaryKey,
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
import { INSTAGRAM_INSIGHT_SNAPSHOT_SUBJECTS } from './instagram-insight.constants.js';

/** The columns of `app.instagram_insight_snapshots` (feat-instagram-insights routes-final § 2.3). */
const instagramInsightSnapshotColumns = {
  id: bigserial('id', { mode: 'number' }).notNull(),
  /** `igis_…` (INC1). */
  public_id: varchar('public_id', { length: 28 }).notNull(),
  organization_id: bigint('organization_id', { mode: 'number' })
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  /** The snapshotted account. */
  channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
  /** `account` · `media` (IN2). */
  subject: varchar('subject', { length: 10 }).notNull(),
  /** Meta's id of the post or reel — exactly for a `media` snapshot (the shared Instagram id rule). */
  instagram_media_id: varchar('instagram_media_id', { length: INSTAGRAM_ID_MAX_LENGTH }),
  /** The month split key — the organization's day the numbers are of (K4). */
  snapshot_date: date('snapshot_date', { mode: 'string' }).notNull(),
  /** Meta's metrics as answered: name → number (IN3, ⚠️ names unverified — owner test NO1). */
  metrics: jsonb('metrics').$type<Record<string, number>>().notNull().default({}),
  /** The audience breakdowns as answered — the account snapshot only, when Meta sends them (IN3). */
  demographics: jsonb('demographics').$type<Record<string, unknown>>(),
  /** When the daily snapshot read Meta. */
  taken_at: timestamp('taken_at', { withTimezone: true }).notNull().defaultNow(),
};

/** The table's columns as its extra config (keys, indexes, checks, policy) reads them. */
type InstagramInsightSnapshotTableColumns = BuildExtraConfigColumns<
  'instagram_insight_snapshots',
  typeof instagramInsightSnapshotColumns,
  'pg'
>;

/** The keys and indexes of § 2.3 — each local to its month part. */
function instagramInsightSnapshotKeysAndIndexes(table: InstagramInsightSnapshotTableColumns) {
  return [
    primaryKey({
      name: 'instagram_insight_snapshots_pkey',
      columns: [table.id, table.snapshot_date],
    }),
    foreignKey({
      name: 'instagram_insight_snapshots_channel_account_fk',
      columns: [table.organization_id, table.channel_account_id],
      foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
    }).onDelete('restrict'),
    // A split table's unique index carries the split key.
    uniqueIndex('idx_instagram_insight_snapshots_public_id').on(
      table.public_id,
      table.snapshot_date,
    ),
    // Once per day per subject (IN2): the account, or one post — the daily write's upsert target.
    uniqueIndex('idx_instagram_insight_snapshots_once').on(
      table.organization_id,
      table.channel_account_id,
      table.subject,
      sql`coalesce(${table.instagram_media_id}, '')`,
      table.snapshot_date,
    ),
    // Routes 185–186's reads: one subject's days of the account, newest first.
    index('idx_instagram_insight_snapshots_read').on(
      table.organization_id,
      table.channel_account_id,
      table.subject,
      table.snapshot_date.desc(),
    ),
  ];
}

/** The checks of § 2.3. */
function instagramInsightSnapshotChecks(table: InstagramInsightSnapshotTableColumns) {
  return [
    check(
      'chk_instagram_insight_snapshots_subject',
      sql`${table.subject} IN (${sqlLiteralList(INSTAGRAM_INSIGHT_SNAPSHOT_SUBJECTS)})`,
    ),
    // The post exactly for a media snapshot.
    check(
      'chk_instagram_insight_snapshots_media',
      sql`(${table.subject} = 'media') = (${table.instagram_media_id} IS NOT NULL)`,
    ),
    check(
      'chk_instagram_insight_snapshots_instagram_media_id',
      sql`${table.instagram_media_id} IS NULL OR ${table.instagram_media_id} ~ ${sqlLiteral(INSTAGRAM_ID_PATTERN)}`,
    ),
    check(
      'chk_instagram_insight_snapshots_metrics_object',
      sql`jsonb_typeof(${table.metrics}) = 'object'`,
    ),
    // Demographics only on the account snapshot, and always an object.
    check(
      'chk_instagram_insight_snapshots_demographics',
      sql`${table.demographics} IS NULL OR (${table.subject} = 'account' AND jsonb_typeof(${table.demographics}) = 'object')`,
    ),
  ];
}

/**
 * `app.instagram_insight_snapshots` — one day's Meta numbers of an Instagram account, or of one of its
 * posts and reels (feat-instagram-insights routes-final § 2.3, IN2, IN3, IN6): what Meta answered, as
 * it answered it.
 *
 * @remarks
 * - **Split by month** of `snapshot_date` (primary key `(id, snapshot_date)`), kept 13 months
 *   (`INSTAGRAM_INSIGHT_KEEP_DAYS`, K3): the shared partition upkeep makes and drops the parts.
 * - **Keys:** the account `(organization_id, channel_account_id)` RESTRICT (an account is revoked,
 *   never deleted); the post is Meta's media id, no key — a snapshot outlives the stored post.
 * - **One writer:** the daily snapshot (WC-1) — once per subject and day (the upsert on
 *   `idx_instagram_insight_snapshots_once`). Routes 185–187 only read it; they never call Meta (K1).
 * - **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
 */
export const instagram_insight_snapshots = appSchema
  .table('instagram_insight_snapshots', instagramInsightSnapshotColumns, (table) => [
    ...instagramInsightSnapshotKeysAndIndexes(table),
    ...instagramInsightSnapshotChecks(table),
    pgPolicy('instagram_insight_snapshots_tenant_isolation', {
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
