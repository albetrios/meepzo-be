import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import {
  CONTACT_BULK_ACTION_KINDS,
  CONTACT_BULK_ACTION_MATCH_MAX_COUNT,
  type ContactBulkActionKind,
  CONTACT_TAG_MAX_LENGTH,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  CONTACT_BULK_ACTION_STATUSES,
  type ContactBulkActionSelection,
  type ContactBulkActionStatus,
} from './contact-bulk-action.types.js';

/**
 * `app.contact_bulk_actions` — one bulk contact change of route 21, or one bulk delete of
 * `POST /app/contacts/bulk-deletions` (feat-audience CB3, CB7), the row its pieces resume from
 * (fix-dm-engine-hardening R11, routes-final § 4 CT1–CT2, D16, D21, D23).
 *
 * @remarks
 * - **Writers:** with `RESUME_SWEEPS_ENABLED`, route 21 inserts it in its commit (`running`); the
 *   bulk-deletions route always does, with `selected_contact_ids` — the ids its pieces erase,
 *   snapshotted at the click (feat-audience AU-D34); each
 *   piece moves `cursor`, `done_count` and `last_piece_at` in the commit of its contacts, the last
 *   piece sets `done` with `finished_at`; the resume duty re-enqueues a `running` row whose last
 *   piece is older than 2 minutes, and marks the row `failed` when its organization is suspended
 *   or being erased (K12), or when it is a delete that never started (no cursor, nothing done)
 *   within `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS` (15 minutes). Ending a row `done` or
 *   `failed` clears its snapshot (`selected_contact_ids` `NULL`) in the same statement.
 * - **Keys:** `token` (the random handle its jobs carry — no bigserial in a job) is unique; the
 *   account is `(organization_id, channel_account_id)` `CASCADE`, as is the organization. No
 *   public id: never returned (D29 kept the route's answer).
 * - **Lifecycle:** kept 90 days after `finished_at` (D23) — the hourly clean-up's index
 *   `idx_contact_bulk_actions_finished` (WC-23).
 * - **RLS:** the organization arm, plus the retention arm in `USING` only — the resume duty and
 *   the clean-up read across organizations, every write stays inside its organization.
 */
export const contact_bulk_actions = appSchema
  .table(
    'contact_bulk_actions',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      /** The random handle the action's jobs carry (`contact-bulk-<token>-…` job ids). */
      token: varchar('token', { length: 32 }).notNull(),
      /** One of {@link CONTACT_BULK_ACTION_KINDS} — route 21's actions, `delete`, or `rename_tag`. */
      action: varchar('action', { length: 20 }).$type<ContactBulkActionKind>().notNull(),
      /** The tag of `add_tag` / `remove_tag`, the old name of `rename_tag`; `null` for the pause actions and `delete`. */
      tag: varchar('tag', { length: CONTACT_TAG_MAX_LENGTH }),
      /** The new name of `rename_tag` (A4 CG6); `null` for every other action. */
      target_tag: varchar('target_tag', { length: CONTACT_TAG_MAX_LENGTH }),
      /** The ids or the filter, as the job carries them; a delete's also its click time. */
      selection: jsonb('selection').$type<ContactBulkActionSelection>().notNull(),
      /**
       * A delete's snapshot (feat-audience AU-D34): the internal ids of the live contacts the
       * selection matched at the click, ascending, at most {@link CONTACT_BULK_ACTION_MATCH_MAX_COUNT}
       * — the only contacts its pieces erase. `null` for the tag and pause actions, for a delete
       * written before migration `20261209170000` (its pieces then fail it, erasing nobody), and once
       * a delete ends `done` or `failed` (cleared by the statement that ends it).
       */
      selected_contact_ids: bigint('selected_contact_ids', { mode: 'number' }).array(),
      /** The acting user (the pause names her); `null` when none. */
      actor_user_public_id: varchar('actor_user_public_id', { length: 28 }),
      status: varchar('status', { length: 10 })
        .$type<ContactBulkActionStatus>()
        .notNull()
        .default('running'),
      /** The contact the last committed piece ended on (`con_…`); `null` before the first. */
      cursor: varchar('cursor', { length: 28 }),
      /** How many contacts the committed pieces changed. */
      done_count: integer('done_count').notNull().default(0),
      started_at: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
      /** When the last piece committed (the insert for none yet) — the resume duty's clock. */
      last_piece_at: timestamp('last_piece_at', { withTimezone: true }).notNull().defaultNow(),
      finished_at: timestamp('finished_at', { withTimezone: true }),
    },
    (table) => [
      unique('idx_contact_bulk_actions_token').on(table.token),
      // The resume duty: running actions by their last piece's time (CT2).
      index('idx_contact_bulk_actions_running')
        .on(table.last_piece_at, table.id)
        .where(sql`${table.status} = 'running'`),
      // The 90-day clean-up after an action finishes (D23, WC-23).
      index('idx_contact_bulk_actions_finished')
        .on(table.finished_at)
        .where(sql`${table.finished_at} IS NOT NULL`),
      // The channel account foreign key's cascade.
      index('idx_contact_bulk_actions_channel_account').on(
        table.organization_id,
        table.channel_account_id,
      ),
      foreignKey({
        name: 'contact_bulk_actions_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      check('chk_contact_bulk_actions_token', sql`${table.token} ~ '^[a-z0-9]{8,32}$'`),
      check(
        'chk_contact_bulk_actions_action',
        sql`${table.action} IN (${sqlLiteralList(CONTACT_BULK_ACTION_KINDS)})`,
      ),
      check(
        'chk_contact_bulk_actions_tag',
        sql`(${table.tag} IS NULL) = (${table.action} IN ('pause_automations', 'resume_automations', 'delete'))
          AND (${table.tag} IS NULL OR char_length(${table.tag}) BETWEEN 1 AND 50)`,
      ),
      check(
        'chk_contact_bulk_actions_target_tag',
        sql`(${table.target_tag} IS NULL) = (${table.action} <> 'rename_tag')
          AND (${table.target_tag} IS NULL OR char_length(${table.target_tag}) BETWEEN 1 AND 50)`,
      ),
      check('chk_contact_bulk_actions_selection', sql`jsonb_typeof(${table.selection}) = 'object'`),
      // Only a delete keeps a snapshot, of at most the bulk cap's ids (feat-audience AU-D34).
      check(
        'chk_contact_bulk_actions_selected_contact_ids',
        sql`${table.selected_contact_ids} IS NULL
          OR (${table.action} = 'delete'
            AND cardinality(${table.selected_contact_ids}) <= ${sql.raw(String(CONTACT_BULK_ACTION_MATCH_MAX_COUNT))})`,
      ),
      check(
        'chk_contact_bulk_actions_status',
        sql`${table.status} IN (${sqlLiteralList(CONTACT_BULK_ACTION_STATUSES)})`,
      ),
      check(
        'chk_contact_bulk_actions_finished',
        sql`(${table.status} = 'running') = (${table.finished_at} IS NULL)`,
      ),
      check('chk_contact_bulk_actions_done_count', sql`${table.done_count} >= 0`),
      pgPolicy('contact_bulk_actions_tenant_isolation', {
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
    ],
  )
  .enableRLS();
