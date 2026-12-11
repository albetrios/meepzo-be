import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgPolicy,
  primaryKey,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema, maintenanceBypassArm } from '@/infrastructure/database/pg-schemas.js';
import { sqlLiteral, sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { users } from '@/domains/user/user.schema.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import {
  CONTACT_PROPERTY_KEY_MAX_LENGTH,
  CONTACT_PROPERTY_KEY_SQL_PATTERN,
  CONTACT_PROPERTY_LABEL_MAX_LENGTH,
  CONTACT_PROPERTY_OPTION_VALUE_MAX_LENGTH,
  CONTACT_PROPERTY_OPTIONS_MAX_COUNT,
  CONTACT_PROPERTY_TEXT_MAX_LENGTH,
  CONTACT_PROPERTY_TYPES,
  type ContactPropertyType,
} from './contact-property.constants.js';

/** One option of a `one_of` property as stored (CP5): its `value` and its `label`. */
export interface ContactPropertyStoredOption {
  value: string;
  label: string;
}

/**
 * `app.contact_properties` — one custom property a channel account defines for its contacts
 * (feat-audience routes-final § 1.B, CP1–CP5, AU-D19, AU-D22): its key, label, type and, for a
 * `one_of` list, its options.
 *
 * @remarks
 * - **Keys:** the account link is the composite `(organization_id, channel_account_id)` →
 *   `app.channel_accounts (organization_id, id)`, `ON DELETE CASCADE` (CP12). The unique
 *   `(organization_id, id, property_type)` index is the target of the values' type-pinning key, so a
 *   value can never hold another type than its property's.
 * - **Fixed fields:** `property_key` (API `key`) and `property_type` (API `type`) never change after
 *   create (CP2, CP4) — the strict `PATCH` body refuses both.
 * - **Uniqueness:** the key per account; the label per account in any case (`lower(label)`).
 * - **No soft delete (AU-D21):** a deleted property is gone with its values (the values' cascade).
 * - **RLS:** the organization policy, plus the retention sweep arm in `USING` only (AK2).
 */
export const contact_properties = appSchema
  .table(
    'contact_properties',
    {
      id: bigserial('id', { mode: 'number' }).primaryKey(),
      /** `cprop_…` (`generatePublicId('contactProperty')`). */
      public_id: varchar('public_id', { length: 28 }).notNull(),
      organization_id: bigint('organization_id', { mode: 'number' }).notNull(),
      /** The account whose contacts carry the property — set at create, never changed. */
      channel_account_id: bigint('channel_account_id', { mode: 'number' }).notNull(),
      /** API field `key` (CP2): fixed once created. */
      property_key: varchar('property_key', { length: CONTACT_PROPERTY_KEY_MAX_LENGTH }).notNull(),
      label: varchar('label', { length: CONTACT_PROPERTY_LABEL_MAX_LENGTH }).notNull(),
      /** API field `type` (CP4): fixed once created. */
      property_type: varchar('property_type', { length: 10 })
        .$type<ContactPropertyType>()
        .notNull(),
      /** `[{ value, label }]` — set exactly for `one_of`, 1–50 items (CP5). */
      options: jsonb('options').$type<ContactPropertyStoredOption[]>(),
      created_by_user_id: bigint('created_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
      updated_by_user_id: bigint('updated_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      foreignKey({
        name: 'contact_properties_organization_fk',
        columns: [table.organization_id],
        foreignColumns: [organizations.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'contact_properties_channel_account_fk',
        columns: [table.organization_id, table.channel_account_id],
        foreignColumns: [channel_accounts.organization_id, channel_accounts.id],
      }).onDelete('cascade'),
      uniqueIndex('idx_contact_properties_public_id').on(table.public_id),
      uniqueIndex('idx_contact_properties_organization_id_id').on(table.organization_id, table.id),
      // The values' type-pinning key (organization_id, contact_property_id, property_type).
      uniqueIndex('idx_contact_properties_organization_id_id_property_type').on(
        table.organization_id,
        table.id,
        table.property_type,
      ),
      // One key per account (CP2) — also the account key's cascade and the list's read.
      uniqueIndex('idx_contact_properties_account_property_key').on(
        table.organization_id,
        table.channel_account_id,
        table.property_key,
      ),
      // One label per account, any case (CP3).
      uniqueIndex('idx_contact_properties_account_label_lower').on(
        table.organization_id,
        table.channel_account_id,
        sql`lower(${table.label})`,
      ),
      index('idx_contact_properties_created_by_user_id')
        .on(table.created_by_user_id)
        .where(sql`${table.created_by_user_id} IS NOT NULL`),
      index('idx_contact_properties_updated_by_user_id')
        .on(table.updated_by_user_id)
        .where(sql`${table.updated_by_user_id} IS NOT NULL`),
      check(
        'chk_contact_properties_property_key',
        sql`${table.property_key} ~ ${sqlLiteral(CONTACT_PROPERTY_KEY_SQL_PATTERN)}`,
      ),
      check(
        'chk_contact_properties_property_type',
        sql`${table.property_type} IN (${sqlLiteralList(CONTACT_PROPERTY_TYPES)})`,
      ),
      check(
        'chk_contact_properties_options',
        sql`(${table.options} IS NOT NULL) = (${table.property_type} = 'one_of') AND (${table.options} IS NULL OR CASE WHEN jsonb_typeof(${table.options}) = 'array' THEN jsonb_array_length(${table.options}) BETWEEN 1 AND ${sqlLiteral(CONTACT_PROPERTY_OPTIONS_MAX_COUNT)} ELSE false END)`,
      ),
      check(
        'chk_contact_properties_label',
        sql`char_length(btrim(${table.label})) BETWEEN 1 AND ${sqlLiteral(CONTACT_PROPERTY_LABEL_MAX_LENGTH)}`,
      ),
      pgPolicy('contact_properties_tenant_isolation', {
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

/**
 * `app.contact_property_values` — one contact's value of one property (feat-audience routes-final
 * § 1.B.3, CP6, CP12): exactly one typed column set, the one its type names. No public id and no
 * routes — written only through `ContactPropertyService.setContactValues` (the contact `PATCH`).
 *
 * @remarks
 * - **Keys:** the primary key `(organization_id, contact_id, contact_property_id)` serves the
 *   contact key, the per-contact read and every `property` condition's probe. The contact link
 *   `(organization_id, contact_id)` → `app.contacts` cascades; the property link
 *   `(organization_id, contact_property_id, property_type)` →
 *   `app.contact_properties (organization_id, id, property_type)` cascades and pins the type.
 * - **Typed columns:** a number or date range needs no per-row cast and the hot contact row is
 *   never rewritten by a value change; `chk_contact_property_values_one_value` and
 *   `chk_contact_property_values_value_matches_type` keep exactly the type's column set (AU-A24).
 * - **Erase:** the contact row outlives her erase, so `ContactRepository.erase` deletes her values
 *   itself (CT12).
 * - **RLS:** the organization policy, plus the retention sweep arm in `USING` only (AK2).
 */
export const contact_property_values = appSchema
  .table(
    'contact_property_values',
    {
      organization_id: bigint('organization_id', { mode: 'number' }).notNull(),
      contact_id: bigint('contact_id', { mode: 'number' }).notNull(),
      contact_property_id: bigint('contact_property_id', { mode: 'number' }).notNull(),
      /** The property's type, pinned by the composite key. */
      property_type: varchar('property_type', { length: 10 })
        .$type<ContactPropertyType>()
        .notNull(),
      /** Set ⇔ `text`: 1–500 characters after trim. */
      value_text: varchar('value_text', { length: CONTACT_PROPERTY_TEXT_MAX_LENGTH }),
      /** Set ⇔ `number`: at most 4 decimals, an absolute value below 10^14 — read as a string. */
      value_number: numeric('value_number', { precision: 18, scale: 4 }),
      /** Set ⇔ `yes_no`; null only when the row is another type (AU-A24). */
      is_yes: boolean('is_yes'),
      /** Set ⇔ `date`: a calendar date, no time zone (`YYYY-MM-DD`). */
      value_date: date('value_date', { mode: 'string' }),
      /** Set ⇔ `one_of`: one of the property's option values. */
      value_option: varchar('value_option', { length: CONTACT_PROPERTY_OPTION_VALUE_MAX_LENGTH }),
      updated_by_user_id: bigint('updated_by_user_id', { mode: 'number' }).references(
        () => users.id,
        { onDelete: 'set null' },
      ),
      created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
      updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
      primaryKey({
        name: 'contact_property_values_pkey',
        columns: [table.organization_id, table.contact_id, table.contact_property_id],
      }),
      foreignKey({
        name: 'contact_property_values_contact_fk',
        columns: [table.organization_id, table.contact_id],
        foreignColumns: [contacts.organization_id, contacts.id],
      }).onDelete('cascade'),
      foreignKey({
        name: 'contact_property_values_contact_property_fk',
        columns: [table.organization_id, table.contact_property_id, table.property_type],
        foreignColumns: [
          contact_properties.organization_id,
          contact_properties.id,
          contact_properties.property_type,
        ],
      }).onDelete('cascade'),
      // The property key's cascade, the option clean-up and the usage count — the key's three
      // columns, so its ON DELETE action has an index whose leading columns are exactly the key's.
      index('idx_contact_property_values_contact_property').on(
        table.organization_id,
        table.contact_property_id,
        table.property_type,
      ),
      index('idx_contact_property_values_updated_by_user_id')
        .on(table.updated_by_user_id)
        .where(sql`${table.updated_by_user_id} IS NOT NULL`),
      check(
        'chk_contact_property_values_one_value',
        sql`num_nonnulls(${table.value_text}, ${table.value_number}, ${table.is_yes}, ${table.value_date}, ${table.value_option}) = 1`,
      ),
      check(
        'chk_contact_property_values_value_matches_type',
        sql`CASE ${table.property_type} WHEN 'text' THEN ${table.value_text} IS NOT NULL AND char_length(btrim(${table.value_text})) >= 1 WHEN 'number' THEN ${table.value_number} IS NOT NULL WHEN 'yes_no' THEN ${table.is_yes} IS NOT NULL WHEN 'date' THEN ${table.value_date} IS NOT NULL WHEN 'one_of' THEN ${table.value_option} IS NOT NULL ELSE false END`,
      ),
      pgPolicy('contact_property_values_tenant_isolation', {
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
