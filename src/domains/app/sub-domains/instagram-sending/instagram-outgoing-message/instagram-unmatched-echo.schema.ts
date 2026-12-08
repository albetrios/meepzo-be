import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
  foreignKey,
  index,
  pgPolicy,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral } from '@/infrastructure/database/utils/sql-literal.util.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { INSTAGRAM_OPAQUE_ID_MAX_LENGTH } from '@/shared/constants/instagram.constants.js';

/**
 * `app.instagram_unmatched_echoes` — an echo of one of our sends that matched no message yet, held
 * for a later save to claim (fix-dm-engine-hardening R7, routes-final § 6.A.3, SNM4, SNM5, F15).
 *
 * @remarks
 * - **Why:** an echo can arrive before the save that writes Meta's id; dropping it lost the only
 *   proof a send went out. Two echoes with one fingerprint are the duplicate net 2; a held echo
 *   with an attempt's fingerprint stops a resend (net 3). A single time-window match is never proof.
 * - **Lifecycle:** written by the webhook intake; deleted when a save claims it or by the clean-up
 *   15 minutes after `received_at` (D23, WC-23). No public id: never returned.
 * - **Keys:** Meta's id unique per account; the match index leads with the organization and the
 *   account (also the account foreign key's cascade); the contact `CASCADE` erases a person's held
 *   echoes with them.
 * - **RLS:** the organization arm, plus the retention arm in `USING` only (the clean-up).
 */
export const instagram_unmatched_echoes = appSchema
  .table(
    'instagram_unmatched_echoes',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      organization_id: bigint('organization_id', { mode: 'number' })
        .notNull()
        .references(() => organizations.id, { onDelete: 'cascade' }),
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      contact_id: bigint('contact_id', { mode: 'number' }).notNull(),
      /** Meta's `mid` of the echo. */
      provider_message_id: varchar('provider_message_id', {
        length: INSTAGRAM_OPAQUE_ID_MAX_LENGTH,
      }).notNull(),
      /** SHA-256 hex of the recipient, text and attachment id (A3). */
      payload_fingerprint: varchar('payload_fingerprint', { length: 64 }).notNull(),
      received_at: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      unique('idx_instagram_unmatched_echoes_provider_message').on(
        table.channel_account_id,
        table.provider_message_id,
      ),
      // Nets 2 and 3; leads with the organization for the account foreign key's cascade.
      index('idx_instagram_unmatched_echoes_match').on(
        table.organization_id,
        table.channel_account_id,
        table.contact_id,
        table.payload_fingerprint,
      ),
      // The contact foreign key's cascade (a person's erasure).
      index('idx_instagram_unmatched_echoes_contact').on(table.organization_id, table.contact_id),
      // The 15-minute clean-up.
      index('idx_instagram_unmatched_echoes_received').on(table.received_at),
      foreignKey({
        name: 'instagram_unmatched_echoes_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'instagram_unmatched_echoes_contact_fk',
        columns: [table.organization_id, table.contact_id],
        foreignColumns: [contacts.organization_id, contacts.id],
      }).onDelete('cascade'),
      check(
        'chk_instagram_unmatched_echoes_payload_fingerprint',
        sql`${table.payload_fingerprint} ~ '^[0-9a-f]{64}$'`,
      ),
      check(
        'chk_instagram_unmatched_echoes_provider_message',
        sql`char_length(${table.provider_message_id}) BETWEEN 1 AND ${sqlLiteral(INSTAGRAM_OPAQUE_ID_MAX_LENGTH)}`,
      ),
      pgPolicy('instagram_unmatched_echoes_tenant_isolation', {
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
