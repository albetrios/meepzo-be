import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ConflictError } from '@/shared/errors/index.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import {
  ContactPropertyRepository,
  contactPropertyUniqueConflict,
} from '@/domains/app/sub-domains/contact/contact-property/contact-property.repository.js';
import { contact_property_values } from '@/domains/app/sub-domains/contact/contact-property/contact-property.schema.js';
import { ContactPropertyService } from '@/domains/app/sub-domains/contact/contact-property/contact-property.service.js';
import {
  insertContactProperty,
  insertContactPropertyValue,
  readValuesOfContact,
  readValuesOfProperty,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import { insertChannelAccount } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
  nextInstagramUserId,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** The constraint a refused statement named, or `null` when it was not refused. */
async function constraintRefusing(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    return getPostgresConstraintName(error) ?? 'unknown';
  }
}

type TestOrganization = { id: number; public_id: string; type: string };

/**
 * `app.contact_properties` and `app.contact_property_values` against the database (feat-audience
 * routes-final § 1.B, CP1–CP9, `plans/db-changes.md`): the per-account cap under concurrent adds
 * (the shared quota lock), the key and label (any case) unique per account and a lost race read as
 * its rule, the key / type / options / label checks, one value per row in the column its type
 * names, the type-pinning key (a value never holds another type than its property's, and a
 * property's type cannot change under its values), and the cascades — a property's delete and a
 * contact's delete take her values.
 */
describe('contact properties (database)', () => {
  let organization: TestOrganization;
  let account: { id: number; public_id: string; channel_account_id: number };
  let contactId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    contactId = (
      await insertContact({ organizationId: organization.id, instagramAccountId: account.id })
    ).id;
  });

  function propertyOf(
    overrides: Omit<
      Parameters<typeof insertContactProperty>[0],
      'organizationId' | 'channelAccountId'
    > = {},
  ) {
    return insertContactProperty({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      ...overrides,
    });
  }

  /** One raw value row of `contactPropertyId` for the contact, any column overridden. */
  function insertValueRow(values: Partial<typeof contact_property_values.$inferInsert>) {
    return getOperatorDatabase()
      .insert(contact_property_values)
      .values({
        organization_id: organization.id,
        contact_id: contactId,
        contact_property_id: 0,
        property_type: 'text',
        ...values,
      });
  }

  it('stores a property with a cprop_ id; one key and one label in any case per account (CP2, CP3)', async () => {
    const property = await propertyOf({ key: 'shoe_size', label: 'Shoe size' });
    expect(property.public_id).toMatch(/^cprop_[a-z0-9]{21}$/);
    expect(await constraintRefusing(() => propertyOf({ key: 'shoe_size', label: 'Other' }))).toBe(
      'idx_contact_properties_account_property_key',
    );
    expect(await constraintRefusing(() => propertyOf({ key: 'other', label: 'SHOE SIZE' }))).toBe(
      'idx_contact_properties_account_label_lower',
    );
    // Another account of the organization may use both.
    const otherAccount = await insertInstagramAccount({ organizationId: organization.id });
    expect(
      await constraintRefusing(() =>
        insertContactProperty({
          organizationId: organization.id,
          channelAccountId: otherAccount.channel_account_id,
          key: 'shoe_size',
          label: 'Shoe size',
        }),
      ),
    ).toBeNull();
  });

  it('refuses a key outside its pattern, an unknown type, a blank label and options that do not fit the type', async () => {
    expect(await constraintRefusing(() => propertyOf({ key: 'Shoe' }))).toBe(
      'chk_contact_properties_property_key',
    );
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`
          INSERT INTO app.contact_properties
            (public_id, organization_id, channel_account_id, property_key, label, property_type)
          VALUES ('cprop_000000000000000000001', ${organization.id}, ${account.channel_account_id},
            'size', 'Size', 'list')`,
      ),
    ).toBe('chk_contact_properties_property_type');
    expect(await constraintRefusing(() => propertyOf({ label: '   ' }))).toBe(
      'chk_contact_properties_label',
    );
    expect(
      await constraintRefusing(() => propertyOf({ propertyType: 'one_of', options: null })),
    ).toBe('chk_contact_properties_options');
    expect(
      await constraintRefusing(() => propertyOf({ propertyType: 'one_of', options: [] })),
    ).toBe('chk_contact_properties_options');
    expect(
      await constraintRefusing(() =>
        propertyOf({ propertyType: 'text', options: [{ value: 'a', label: 'A' }] }),
      ),
    ).toBe('chk_contact_properties_options');
  });

  it('keeps exactly one value per row, in the column its type names', async () => {
    const text = await propertyOf({ propertyType: 'text' });
    expect(
      await constraintRefusing(() =>
        insertValueRow({ contact_property_id: text.id, value_text: 'Red', value_number: '1' }),
      ),
    ).toBe('chk_contact_property_values_one_value');
    expect(await constraintRefusing(() => insertValueRow({ contact_property_id: text.id }))).toBe(
      'chk_contact_property_values_one_value',
    );
    expect(
      await constraintRefusing(() =>
        insertValueRow({ contact_property_id: text.id, value_number: '1' }),
      ),
    ).toBe('chk_contact_property_values_value_matches_type');
    expect(
      await constraintRefusing(() =>
        insertValueRow({ contact_property_id: text.id, value_text: '   ' }),
      ),
    ).toBe('chk_contact_property_values_value_matches_type');
    expect(
      await constraintRefusing(() =>
        insertValueRow({ contact_property_id: text.id, value_text: 'Red' }),
      ),
    ).toBeNull();
  });

  it("pins a value's type to its property's, and a property's type cannot change under its values (CP4)", async () => {
    const text = await propertyOf({ propertyType: 'text' });
    expect(
      await constraintRefusing(() =>
        insertValueRow({
          contact_property_id: text.id,
          property_type: 'number',
          value_number: '42',
        }),
      ),
    ).toBe('contact_property_values_contact_property_fk');
    await insertContactPropertyValue({
      organizationId: organization.id,
      contactId,
      property: text,
      value: 'Red',
    });
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.contact_properties SET property_type = 'number' WHERE id = ${text.id}`,
      ),
    ).toBe('contact_property_values_contact_property_fk');
  });

  it("takes a property's values with it, and a contact's values with her row (the cascades)", async () => {
    const size = await propertyOf({ propertyType: 'number' });
    const vip = await propertyOf({ propertyType: 'yes_no' });
    await insertContactPropertyValue({
      organizationId: organization.id,
      contactId,
      property: size,
      value: 42,
    });
    await insertContactPropertyValue({
      organizationId: organization.id,
      contactId,
      property: vip,
      value: true,
    });
    await operatorQuery`DELETE FROM app.contact_properties WHERE id = ${size.id}`;
    expect(await readValuesOfProperty(size.id)).toEqual([]);
    expect(await readValuesOfProperty(vip.id)).toHaveLength(1);
    await operatorQuery`DELETE FROM app.contact_activities WHERE contact_id = ${contactId}`;
    await operatorQuery`DELETE FROM app.contacts WHERE id = ${contactId}`;
    expect(await readValuesOfContact({ organizationId: organization.id, contactId })).toEqual([]);
  });

  it("goes with its channel account (CP12 — the account key's cascade)", async () => {
    // An account without contacts: its contacts' key restricts, so an account that has any is
    // never removed while they stay.
    const bare = await insertChannelAccount({
      organizationId: organization.id,
      providerAccountId: nextInstagramUserId(),
    });
    const property = await insertContactProperty({
      organizationId: organization.id,
      channelAccountId: bare.id,
    });
    await operatorQuery`DELETE FROM app.channel_accounts WHERE id = ${bare.id}`;
    const [row] = await operatorQuery<Array<{ held: number }>>`
      SELECT count(*)::int AS held FROM app.contact_properties WHERE id = ${property.id}`;
    expect(row?.held).toBe(0);
  });

  it('reads a lost race on the key or label index as that rule (CP2, CP3)', async () => {
    const repository = new ContactPropertyRepository();
    const insert = (key: string, label: string) =>
      withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
        callback: () =>
          repository.insert({
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            key,
            label,
            propertyType: 'text',
            options: null,
            createdByUserId: null,
          }),
      });
    await insert('color', 'Color');
    const keyError = await insert('color', 'Colour').catch((error: unknown) => error);
    expect(contactPropertyUniqueConflict(keyError)).toBe('key');
    const labelError = await insert('colour', 'COLOR').catch((error: unknown) => error);
    expect(contactPropertyUniqueConflict(labelError)).toBe('label');
    expect(contactPropertyUniqueConflict(new Error('other'))).toBeNull();
  });

  it('deletes only the values holding a removed option (CP9)', async () => {
    const plan = await propertyOf({ propertyType: 'one_of' });
    const secondContact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    await insertContactPropertyValue({
      organizationId: organization.id,
      contactId,
      property: plan,
      value: 'gold',
    });
    await insertContactPropertyValue({
      organizationId: organization.id,
      contactId: secondContact.id,
      property: plan,
      value: 'silver',
    });
    const deleted = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback: () =>
        new ContactPropertyRepository().deleteValuesOfOptions({
          organizationId: organization.id,
          contactPropertyId: plan.id,
          optionValues: ['gold', 'bronze'],
        }),
    });
    expect(deleted).toBe(1);
    expect((await readValuesOfProperty(plan.id)).map((row) => row.value_option)).toEqual([
      'silver',
    ]);
  });

  it('never passes the per-account cap under concurrent adds (CP1 — the shared quota lock)', async () => {
    const held = CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT - 2;
    await operatorQuery`
      INSERT INTO app.contact_properties
        (public_id, organization_id, channel_account_id, property_key, label, property_type)
      SELECT 'cprop_' || lpad(gs::text, 21, '0'), ${organization.id}, ${account.channel_account_id},
        'field_' || gs, 'Field ' || gs, 'text'
      FROM generate_series(1, ${held}) AS gs`;
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
      resolveUserInternalIdByPublicId: async () => null,
    } as unknown as OrganizationService;
    const service = new ContactPropertyService(
      new ContactPropertyRepository(),
      organizationService,
    );
    const attempts = Array.from({ length: 6 }, (_value, index) =>
      service.createContactProperty({
        caller: {
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
          userPublicId: '',
        },
        input: {
          channelAccountPublicId: account.public_id,
          key: `extra_${index}`,
          label: `Extra ${index}`,
          type: 'text',
          options: null,
        },
      }),
    );
    const results = await Promise.allSettled(attempts);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(2);
    const refusals = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    expect(refusals).toHaveLength(4);
    for (const refusal of refusals) {
      expect(refusal).toBeInstanceOf(ConflictError);
      expect((refusal as ConflictError).reason).toBe('resource_limit_reached');
    }
    const [row] = await operatorQuery<Array<{ held: number }>>`
      SELECT count(*)::int AS held FROM app.contact_properties
      WHERE channel_account_id = ${account.channel_account_id}`;
    expect(row?.held).toBe(CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT);
  });
});
