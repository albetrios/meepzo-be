import { and, asc, count, eq, getTableColumns, inArray, ne, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { databaseUpdatedAtTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  getPostgresConstraintName,
  runInsertWithPublicIdentifierRetry,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  acquireResourceQuotaLock,
  RESOURCE_QUOTA_LOCK_NAMESPACE,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import type { ContactPropertyType } from './contact-property.constants.js';
import {
  type ContactPropertyStoredOption,
  contact_properties,
  contact_property_values,
} from './contact-property.schema.js';

/** `updated_at` for every change of a property — never before the row's `created_at`. */
const contactPropertyUpdatedAtTimestamp = databaseUpdatedAtTimestamp(contact_properties.created_at);

/** `updated_at` for every change of a value — never before the row's `created_at`. */
const contactPropertyValueUpdatedAtTimestamp = databaseUpdatedAtTimestamp(
  contact_property_values.created_at,
);

/** The unique index behind the key rule (CP2) — a lost race surfaces as its violation. */
const KEY_UNIQUE_INDEX = 'idx_contact_properties_account_property_key';

/** The unique index behind the label rule (CP3) — a lost race surfaces as its violation. */
const LABEL_UNIQUE_INDEX = 'idx_contact_properties_account_label_lower';

/** One `app.contact_properties` row as Drizzle reads it. */
export type ContactPropertyRow = typeof contact_properties.$inferSelect;

/** A property row with its account's public id (`cha_…`) — what the Contact property object reads. */
export type ContactPropertyReadRow = ContactPropertyRow & { channel_account_public_id: string };

/** One value to write: the property (its internal id and type) and the value as stored (CP6). */
export interface ContactPropertyValueWrite {
  contactPropertyId: number;
  propertyType: ContactPropertyType;
  /** A `text` trimmed, a `number`, a `yes_no` boolean, a `date` `YYYY-MM-DD`, a `one_of` value. */
  value: string | number | boolean;
}

/** One stored value with its property's key and type — the list's and the detail's read (CT15). */
export interface ContactPropertyValueReadRow {
  contact_id: number;
  contact_property_id: number;
  property_key: string;
  property_type: ContactPropertyType;
  value_text: string | null;
  /** `numeric(18,4)` as text. */
  value_number: string | null;
  is_yes: boolean | null;
  value_date: string | null;
  value_option: string | null;
}

/**
 * Which unique rule a failed write broke (CP2, CP3): `key` or `label`, from the violated index's
 * name; `null` for any other error.
 *
 * @remarks
 * Failure modes: none — `null` is the answer. Side effects: none. Notes: the service turns `key` into
 * `409 contact_property_key_taken` and `label` into `409 contact_property_label_taken`, so a lost
 * race answers what the pre-check answers.
 */
export function contactPropertyUniqueConflict(error: unknown): 'key' | 'label' | null {
  const constraint = getPostgresConstraintName(error);
  if (constraint === KEY_UNIQUE_INDEX) return 'key';
  if (constraint === LABEL_UNIQUE_INDEX) return 'label';
  return null;
}

/** The stored columns of one value: exactly the column its type names set, the others `null`. */
function valueColumns(write: ContactPropertyValueWrite): {
  value_text: string | null;
  value_number: string | null;
  is_yes: boolean | null;
  value_date: string | null;
  value_option: string | null;
} {
  const { propertyType, value } = write;
  return {
    value_text: propertyType === 'text' ? String(value) : null,
    value_number: propertyType === 'number' ? String(value) : null,
    is_yes: propertyType === 'yes_no' ? value === true : null,
    value_date: propertyType === 'date' ? String(value) : null,
    value_option: propertyType === 'one_of' ? String(value) : null,
  };
}

/** The property's account public id, read beside the row (a scalar sub-select — no join to lock). */
const channelAccountPublicIdSql = sql<string>`(
  SELECT ${channel_accounts.public_id} FROM ${channel_accounts}
  WHERE ${channel_accounts.organization_id} = ${contact_properties.organization_id}
    AND ${channel_accounts.id} = ${contact_properties.channel_account_id}
)`;

/**
 * Data access for `app.contact_properties` and `app.contact_property_values` (feat-audience
 * routes-final § 1.B, CPC4): an account's properties — list, one, add, change, delete — the add cap's
 * lock, and a contact's values.
 *
 * @remarks
 * - **Algorithm:** every statement names the organization (and FORCE RLS backs it); a label compares
 *   in lower case, the unique index's own form (CP3). A locked read selects from the property table
 *   alone — the account's public id comes from a scalar sub-select, so only the property row is
 *   locked.
 * - **Failure modes:** none of its own; database errors propagate to the caller's unit (a unique
 *   violation is read by {@link contactPropertyUniqueConflict}).
 * - **Side effects:** the two tables' rows.
 * - **Notes:** HTTP paths run inside the caller's `withAppDatabaseContext`; the contact `PATCH` calls
 *   the value writes inside its own unit (CT16).
 */
export class ContactPropertyRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * Serializes the account's property adds until this transaction ends (the cap's lock, CP1) — the
   * shared transaction-scoped quota lock, keyed on `<organization id>:<channel account id>`.
   */
  async lockAccountAdds({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<void> {
    await acquireResourceQuotaLock({
      namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.CONTACT_PROPERTY,
      key: `${organizationId}:${channelAccountId}`,
      databaseHandle: this.db(),
    });
  }

  /** How many properties the account defines. */
  async countForAccount({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<number> {
    const rows = await this.db()
      .select({ value: count() })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
        ),
      );
    return Number(rows[0]?.value ?? 0);
  }

  /** The organization's channel account with this public id (any status), or `null` (RC-1, RC-2). */
  async findChannelAccountId({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<number | null> {
    const rows = await this.db()
      .select({ id: channel_accounts.id })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.public_id, channelAccountPublicId),
        ),
      )
      .limit(1);
    return rows[0]?.id ?? null;
  }

  /** Whether the account already has a property with this key (CP2). */
  async isKeyTaken({
    organizationId,
    channelAccountId,
    key,
  }: {
    organizationId: number;
    channelAccountId: number;
    key: string;
  }): Promise<boolean> {
    const rows = await this.db()
      .select({ id: contact_properties.id })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
          eq(contact_properties.property_key, key),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Whether another of the account's properties has this label in any case (CP3). */
  async isLabelTaken({
    organizationId,
    channelAccountId,
    label,
    exceptContactPropertyId,
  }: {
    organizationId: number;
    channelAccountId: number;
    label: string;
    exceptContactPropertyId?: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .select({ id: contact_properties.id })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
          sql`lower(${contact_properties.label}) = lower(${label})`,
          exceptContactPropertyId === undefined
            ? undefined
            : ne(contact_properties.id, exceptContactPropertyId),
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** Every property of the account, by `created_at, id` (RC-1, CP10 — at most 20, no paging). */
  async listForAccount({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<ContactPropertyReadRow[]> {
    return this.db()
      .select({
        ...getTableColumns(contact_properties),
        channel_account_public_id: channelAccountPublicIdSql,
      })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
        ),
      )
      .orderBy(asc(contact_properties.created_at), asc(contact_properties.id));
  }

  /**
   * The organization's property with this public id (RC-3 … RC-5), or `null` when absent or another
   * organization's. `lock` takes `FOR UPDATE` (a change or a delete, which then reads its usage) —
   * the property row alone.
   */
  async findByPublicId({
    organizationId,
    contactPropertyPublicId,
    lock = false,
  }: {
    organizationId: number;
    contactPropertyPublicId: string;
    lock?: boolean;
  }): Promise<ContactPropertyReadRow | null> {
    const query = this.db()
      .select({
        ...getTableColumns(contact_properties),
        channel_account_public_id: channelAccountPublicIdSql,
      })
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.public_id, contactPropertyPublicId),
        ),
      )
      .limit(1);
    const rows = lock ? await query.for('update') : await query;
    return rows[0] ?? null;
  }

  /**
   * The account's properties among `keys` (the contact `PATCH`, CT16), locked `FOR SHARE` until the
   * unit ends — a concurrent delete or option change waits, so a value is never written for a
   * property that is going.
   */
  async lockByKeys({
    organizationId,
    channelAccountId,
    keys,
  }: {
    organizationId: number;
    channelAccountId: number;
    keys: readonly string[];
  }): Promise<ContactPropertyRow[]> {
    if (keys.length === 0) return [];
    return this.db()
      .select()
      .from(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.channel_account_id, channelAccountId),
          inArray(contact_properties.property_key, [...keys]),
        ),
      )
      .orderBy(asc(contact_properties.id))
      .for('share');
  }

  /** Adds a property (RC-2). */
  async insert({
    organizationId,
    channelAccountId,
    key,
    label,
    propertyType,
    options,
    createdByUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    key: string;
    label: string;
    propertyType: ContactPropertyType;
    options: readonly ContactPropertyStoredOption[] | null;
    createdByUserId: number | null;
  }): Promise<ContactPropertyRow> {
    const rows = await runInsertWithPublicIdentifierRetry({
      insert: () =>
        this.db()
          .insert(contact_properties)
          .values({
            public_id: generatePublicId('contactProperty'),
            organization_id: organizationId,
            channel_account_id: channelAccountId,
            property_key: key,
            label,
            property_type: propertyType,
            options: options === null ? null : [...options],
            created_by_user_id: createdByUserId,
            updated_by_user_id: createdByUserId,
          })
          .returning(),
    });
    const row = rows[0];
    if (row === undefined) throw new Error('contact property insert returned no row');
    return row;
  }

  /** Writes a property's label and options (RC-4); `null` when it is gone. */
  async update({
    organizationId,
    contactPropertyId,
    values,
    updatedByUserId,
  }: {
    organizationId: number;
    contactPropertyId: number;
    values: { label?: string; options?: ContactPropertyStoredOption[] };
    updatedByUserId: number | null;
  }): Promise<ContactPropertyRow | null> {
    const rows = await this.db()
      .update(contact_properties)
      .set({
        ...values,
        updated_by_user_id: updatedByUserId,
        updated_at: contactPropertyUpdatedAtTimestamp,
      })
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.id, contactPropertyId),
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /** Deletes a property for good with its values (RC-5, CP8 — the values' cascade); `false` when gone. */
  async delete({
    organizationId,
    contactPropertyId,
  }: {
    organizationId: number;
    contactPropertyId: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .delete(contact_properties)
      .where(
        and(
          eq(contact_properties.organization_id, organizationId),
          eq(contact_properties.id, contactPropertyId),
        ),
      )
      .returning({ id: contact_properties.id });
    return rows.length > 0;
  }

  /**
   * Sets one contact's values (CT16): an insert, or the stored row rewritten — the type's column
   * set, every other `null`, the writer and `updated_at`.
   */
  async upsertValues({
    organizationId,
    contactId,
    values,
    updatedByUserId,
  }: {
    organizationId: number;
    contactId: number;
    values: readonly ContactPropertyValueWrite[];
    updatedByUserId: number | null;
  }): Promise<void> {
    if (values.length === 0) return;
    await this.db()
      .insert(contact_property_values)
      .values(
        values.map((write) => ({
          organization_id: organizationId,
          contact_id: contactId,
          contact_property_id: write.contactPropertyId,
          property_type: write.propertyType,
          ...valueColumns(write),
          updated_by_user_id: updatedByUserId,
        })),
      )
      .onConflictDoUpdate({
        target: [
          contact_property_values.organization_id,
          contact_property_values.contact_id,
          contact_property_values.contact_property_id,
        ],
        set: {
          property_type: sql`excluded.property_type`,
          value_text: sql`excluded.value_text`,
          value_number: sql`excluded.value_number`,
          is_yes: sql`excluded.is_yes`,
          value_date: sql`excluded.value_date`,
          value_option: sql`excluded.value_option`,
          updated_by_user_id: sql`excluded.updated_by_user_id`,
          updated_at: contactPropertyValueUpdatedAtTimestamp,
        },
      });
  }

  /** Clears one contact's values of these properties (CT16 — `null` in the `PATCH`). */
  async deleteValues({
    organizationId,
    contactId,
    contactPropertyIds,
  }: {
    organizationId: number;
    contactId: number;
    contactPropertyIds: readonly number[];
  }): Promise<void> {
    if (contactPropertyIds.length === 0) return;
    await this.db()
      .delete(contact_property_values)
      .where(
        and(
          eq(contact_property_values.organization_id, organizationId),
          eq(contact_property_values.contact_id, contactId),
          inArray(contact_property_values.contact_property_id, [...contactPropertyIds]),
        ),
      );
  }

  /**
   * Deletes every value holding one of `optionValues` of a `one_of` property (CP9 — the options a
   * `PATCH` removed), in the caller's unit; answers how many went.
   */
  async deleteValuesOfOptions({
    organizationId,
    contactPropertyId,
    optionValues,
  }: {
    organizationId: number;
    contactPropertyId: number;
    optionValues: readonly string[];
  }): Promise<number> {
    if (optionValues.length === 0) return 0;
    const rows = await this.db()
      .delete(contact_property_values)
      .where(
        and(
          eq(contact_property_values.organization_id, organizationId),
          eq(contact_property_values.contact_property_id, contactPropertyId),
          eq(contact_property_values.property_type, 'one_of'),
          inArray(contact_property_values.value_option, [...optionValues]),
        ),
      )
      .returning({ contact_id: contact_property_values.contact_id });
    return rows.length;
  }

  /**
   * The stored values of these contacts with their properties' keys and types (CT15), in the
   * property list's order (`created_at, id`) — one statement per page.
   */
  async listValuesForContacts({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ContactPropertyValueReadRow[]> {
    if (contactIds.length === 0) return [];
    return this.db()
      .select({
        contact_id: contact_property_values.contact_id,
        contact_property_id: contact_property_values.contact_property_id,
        property_key: contact_properties.property_key,
        property_type: contact_properties.property_type,
        value_text: contact_property_values.value_text,
        value_number: contact_property_values.value_number,
        is_yes: contact_property_values.is_yes,
        value_date: contact_property_values.value_date,
        value_option: contact_property_values.value_option,
      })
      .from(contact_property_values)
      .innerJoin(
        contact_properties,
        and(
          eq(contact_properties.organization_id, contact_property_values.organization_id),
          eq(contact_properties.id, contact_property_values.contact_property_id),
        ),
      )
      .where(
        and(
          eq(contact_property_values.organization_id, organizationId),
          inArray(contact_property_values.contact_id, [...contactIds]),
        ),
      )
      .orderBy(
        asc(contact_property_values.contact_id),
        asc(contact_properties.created_at),
        asc(contact_properties.id),
      );
  }
}
