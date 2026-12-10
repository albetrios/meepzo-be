/**
 * Contact property bulk seeder — gives every seeded live channel account five custom properties, one
 * of each type (`app.contact_properties`, feat-audience routes-final § 1.B, CPC1), and a value of
 * each on every third of its live contacts (`app.contact_property_values`), so the contact list's
 * `properties` and the `property` condition have data.
 *
 * Idempotency: each property's public id is derived from the account id and its index (zeros and
 * digits, never a generated id) and every insert is `ON CONFLICT DO NOTHING` (the public id, the
 * key per account, a value's primary key), so a re-run writes nothing. No reference data:
 * properties are tenant rows only.
 */
import { type SQL, and, eq, ne, sql } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { PUBLIC_ID_LENGTH, PUBLIC_ID_PREFIXES } from '@/shared/utils/identity/public-id.util.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import type { ContactPropertyType } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import {
  type ContactPropertyStoredOption,
  contact_properties,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.schema.js';

/** The seeded properties of one account, one of each type, and the value each seeded contact gets. */
const SEEDED_CONTACT_PROPERTIES: readonly {
  key: string;
  label: string;
  type: ContactPropertyType;
  options: ContactPropertyStoredOption[] | null;
  /** The value over `contacts.id` — every third contact gets one. */
  valueSql: SQL;
}[] = [
  {
    key: 'favorite_product',
    label: 'Favorite product',
    type: 'text',
    options: null,
    valueSql: sql`(ARRAY['Sneakers', 'Hoodie', 'Cap'])[contacts.id % 3 + 1]`,
  },
  {
    key: 'shoe_size',
    label: 'Shoe size',
    type: 'number',
    options: null,
    valueSql: sql`(36 + contacts.id % 10)::numeric`,
  },
  { key: 'vip', label: 'VIP', type: 'yes_no', options: null, valueSql: sql`contacts.id % 2 = 0` },
  {
    key: 'birthday',
    label: 'Birthday',
    type: 'date',
    options: null,
    valueSql: sql`date '1990-01-01' + (contacts.id % 3650)::int`,
  },
  {
    key: 'plan',
    label: 'Plan',
    type: 'one_of',
    options: [
      { value: 'gold', label: 'Gold' },
      { value: 'silver', label: 'Silver' },
      { value: 'bronze', label: 'Bronze' },
    ],
    valueSql: sql`(ARRAY['gold', 'silver', 'bronze'])[contacts.id % 3 + 1]`,
  },
];

/** The value column a type's value is stored in. */
const VALUE_COLUMN_BY_TYPE: Readonly<Record<ContactPropertyType, string>> = {
  text: 'value_text',
  number: 'value_number',
  yes_no: 'is_yes',
  date: 'value_date',
  one_of: 'value_option',
};

/** A seeded property's public id: digits from the account id and the index. */
function seededContactPropertyPublicId({
  channelAccountId,
  index,
}: {
  channelAccountId: number;
  index: number;
}): string {
  const core = `${String(channelAccountId)}${String(index).padStart(3, '0')}`;
  return `${PUBLIC_ID_PREFIXES.contactProperty}_${core.padStart(PUBLIC_ID_LENGTH, '0')}`;
}

/** Seeds one account's properties and its contacts' values; returns how many properties were written. */
async function seedAccountContactProperties({
  organizationId,
  channelAccountId,
}: {
  organizationId: number;
  channelAccountId: number;
}): Promise<number> {
  const database = getRequestDatabase();
  const inserted = await database
    .insert(contact_properties)
    .values(
      SEEDED_CONTACT_PROPERTIES.map((property, index) => ({
        public_id: seededContactPropertyPublicId({ channelAccountId, index }),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        property_key: property.key,
        label: property.label,
        property_type: property.type,
        options: property.options,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: contact_properties.id });
  for (const property of SEEDED_CONTACT_PROPERTIES) {
    await database.execute(sql`
      INSERT INTO app.contact_property_values
        (organization_id, contact_id, contact_property_id, property_type, ${sql.raw(VALUE_COLUMN_BY_TYPE[property.type])})
      SELECT contacts.organization_id, contacts.id, contact_properties.id, contact_properties.property_type,
             ${property.valueSql}
      FROM app.contacts
      JOIN app.contact_properties
        ON contact_properties.organization_id = contacts.organization_id
       AND contact_properties.channel_account_id = contacts.channel_account_id
       AND contact_properties.property_key = ${property.key}
      WHERE contacts.organization_id = ${organizationId}
        AND contacts.channel_account_id = ${channelAccountId}
        AND contacts.deleted_at IS NULL
        AND contacts.id % 3 = 0
      ON CONFLICT DO NOTHING`);
  }
  return inserted.length;
}

/** Seeds the properties of one organization's live accounts; returns how many were written. */
async function seedContactPropertiesForOrganization(organization: SeededOrg): Promise<number> {
  const accounts = await getRequestDatabase()
    .select({ id: channel_accounts.id })
    .from(channel_accounts)
    .where(
      and(
        eq(channel_accounts.organization_id, organization.id),
        ne(channel_accounts.connection_status, 'revoked'),
      ),
    );
  let created = 0;
  for (const account of accounts) {
    created += await seedAccountContactProperties({
      organizationId: organization.id,
      channelAccountId: account.id,
    });
  }
  return created;
}

/**
 * Seeds the custom properties and values of every registry organization's live channel accounts.
 *
 * @remarks
 * Parents read: `context.registry.organizations`, each one's live `app.channel_accounts` rows (none →
 * skipped: properties are team-only) and their live `app.contacts`, which the contact seeder wrote
 * just before (the contact contribution composes this one after its own). Algorithm: per account,
 * the five properties with `ON CONFLICT DO NOTHING`, then one `INSERT … SELECT` per property giving
 * every third live contact a value. Side effects: inserts into `app.contact_properties` and
 * `app.contact_property_values`. Failure modes: warns and returns early when the registry has no
 * organizations; otherwise propagates database errors.
 */
export async function seedContactPropertiesBulk(context: SeedContext): Promise<void> {
  const organizations = context.registry.organizations;
  if (organizations.length === 0) {
    context.logger.warn(
      'seed.bulk.contact_property: empty organization pool; run the tenancy seeder first',
    );
    return;
  }
  let created = 0;
  for (const organization of organizations) {
    created += await seedContactPropertiesForOrganization(organization);
  }
  context.logger.info(
    { organizations: organizations.length, created },
    'seed.bulk.contact_property: contact properties seeded',
  );
}
