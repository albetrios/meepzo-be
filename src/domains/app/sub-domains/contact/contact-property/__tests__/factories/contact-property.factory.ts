import { and, asc, eq } from 'drizzle-orm';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { ContactPropertyType } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import {
  type ContactPropertyStoredOption,
  contact_properties,
  contact_property_values,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.schema.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';

/** `GET`, `POST /app/contact-properties` (feat-audience RC-1, RC-2). */
export const CONTACT_PROPERTIES_PATH = testApiPath('/app/contact-properties');

/** `GET`, `PATCH`, `DELETE /app/contact-properties/{contact_property_id}` (RC-3 … RC-5). */
export function contactPropertyPath(contactPropertyPublicId: string): string {
  return `${CONTACT_PROPERTIES_PATH}/${contactPropertyPublicId}`;
}

/** One `app.contact_properties` row as a test reads it back. */
export type ContactPropertyFixtureRow = typeof contact_properties.$inferSelect;

/** One `app.contact_property_values` row as a test reads it back. */
export type ContactPropertyValueFixtureRow = typeof contact_property_values.$inferSelect;

/** The options a `one_of` fixture gets unless the test names its own. */
export const DEFAULT_ONE_OF_OPTIONS: readonly ContactPropertyStoredOption[] = [
  { value: 'gold', label: 'Gold' },
  { value: 'silver', label: 'Silver' },
  { value: 'bronze', label: 'Bronze' },
];

let propertySequence = 0;

/**
 * Inserts one property of `channelAccountId` through the operator connection (RLS-bypassing): the
 * key and label default to fresh ones, the type to `text`; a `one_of` gets
 * {@link DEFAULT_ONE_OF_OPTIONS} unless `options` names others.
 */
export async function insertContactProperty({
  organizationId,
  channelAccountId,
  propertyType = 'text',
  key,
  label,
  options,
  createdAt,
}: {
  organizationId: number;
  channelAccountId: number;
  propertyType?: ContactPropertyType;
  key?: string;
  label?: string;
  options?: readonly ContactPropertyStoredOption[] | null;
  createdAt?: Date;
}): Promise<ContactPropertyFixtureRow> {
  propertySequence += 1;
  const [row] = await getOperatorDatabase()
    .insert(contact_properties)
    .values({
      public_id: generatePublicId('contactProperty'),
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      property_key: key ?? `field_${propertySequence}`,
      label: label ?? `Field ${propertySequence}`,
      property_type: propertyType,
      options:
        options === undefined
          ? propertyType === 'one_of'
            ? [...DEFAULT_ONE_OF_OPTIONS]
            : null
          : options === null
            ? null
            : [...options],
      ...(createdAt === undefined ? {} : { created_at: createdAt, updated_at: createdAt }),
    })
    .returning();
  if (row === undefined) throw new Error('contact property fixture insert returned no row');
  return row;
}

/**
 * Inserts one contact's value of `property` through the operator, in the column its type names (a
 * `number` as text, a `date` as `YYYY-MM-DD`).
 */
export async function insertContactPropertyValue({
  organizationId,
  contactId,
  property,
  value,
}: {
  organizationId: number;
  contactId: number;
  property: Pick<ContactPropertyFixtureRow, 'id' | 'property_type'>;
  value: string | number | boolean;
}): Promise<void> {
  const type = property.property_type;
  await getOperatorDatabase()
    .insert(contact_property_values)
    .values({
      organization_id: organizationId,
      contact_id: contactId,
      contact_property_id: property.id,
      property_type: type,
      value_text: type === 'text' ? String(value) : null,
      value_number: type === 'number' ? String(value) : null,
      is_yes: type === 'yes_no' ? value === true : null,
      value_date: type === 'date' ? String(value) : null,
      value_option: type === 'one_of' ? String(value) : null,
    });
}

/** The stored row of a property by public id, or `undefined` once it is gone. */
export async function readContactPropertyRow(
  contactPropertyPublicId: string,
): Promise<ContactPropertyFixtureRow | undefined> {
  const rows = await getOperatorDatabase()
    .select()
    .from(contact_properties)
    .where(eq(contact_properties.public_id, contactPropertyPublicId));
  return rows[0];
}

/** Every stored value of one property, by contact (operator read — RLS-bypassing). */
export function readValuesOfProperty(
  contactPropertyId: number,
): Promise<ContactPropertyValueFixtureRow[]> {
  return getOperatorDatabase()
    .select()
    .from(contact_property_values)
    .where(eq(contact_property_values.contact_property_id, contactPropertyId))
    .orderBy(asc(contact_property_values.contact_id));
}

/** Every stored value of one contact, by property (operator read — RLS-bypassing). */
export function readValuesOfContact({
  organizationId,
  contactId,
}: {
  organizationId: number;
  contactId: number;
}): Promise<ContactPropertyValueFixtureRow[]> {
  return getOperatorDatabase()
    .select()
    .from(contact_property_values)
    .where(
      and(
        eq(contact_property_values.organization_id, organizationId),
        eq(contact_property_values.contact_id, contactId),
      ),
    )
    .orderBy(asc(contact_property_values.contact_property_id));
}
