import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  CONTACT_PROPERTIES_PATH,
  type ContactPropertyFixtureRow,
  contactPropertyPath,
  insertContactProperty,
  insertContactPropertyValue,
  readContactPropertyRow,
  readValuesOfProperty,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';

/** The Contact property object as the routes answer it (routes-final § 1.B.6). */
interface ContactPropertyAnswer {
  id: string;
  channel_account_id: string;
  key: string;
  label: string;
  type: string;
  options: Array<{ value: string; label: string }> | null;
  created_at: string;
  updated_at: string;
}

/**
 * RC-1 … RC-5 of the contact properties (feat-audience routes-final § 1.B, ROUTE row R7) over HTTP:
 * add, list (one account, by `created_at, id`), open, change, delete; the key and label (any case)
 * taken in the account, the per-account cap, the reserved keys and no key that reads as a secret —
 * an exact name the idempotency cache refuses or one holding a secret fragment (AU-D36), options
 * exactly for `one_of`, the fixed key and type, a stale `expected_updated_at`; an
 * option removal deleting its values, and a delete taking every value; both refused while a saved segment or a broadcast that is not done or
 * cancelled names the property (or the option); the Viewer's reads and refused writes, idempotency,
 * team-only, and another organization's property or account (404, unchanged). The database, auth,
 * permissions and the condition service's usage read are real.
 */
describe('Contact property routes (list, add, open, change, delete)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error?: { reason?: string } }).error?.reason;
  }

  function fieldsOf(response: InjectHttpResult): string[] {
    return (
      (response.json() as { error?: { errors?: { field: string }[] } }).error?.errors ?? []
    ).map((item) => item.field);
  }

  /** A property of the team's account, through the operator. */
  function propertyOfTeam(
    overrides: Omit<
      Parameters<typeof insertContactProperty>[0],
      'organizationId' | 'channelAccountId'
    > = {},
  ): Promise<ContactPropertyFixtureRow> {
    return insertContactProperty({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      ...overrides,
    });
  }

  /** RC-2 with an idempotency key (or none, with `null`). */
  function create({
    payload,
    token = team.editorToken,
    idempotencyKey = randomUUID(),
  }: {
    payload: Record<string, unknown>;
    token?: string;
    idempotencyKey?: string | null;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'POST',
      url: CONTACT_PROPERTIES_PATH,
      token,
      payload: { channel_account_id: account.public_id, ...payload },
      headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
    });
  }

  /** RC-1 of the team's account unless `accountPublicId` names another. */
  function list({
    token = team.viewerToken,
    accountPublicId = account.public_id,
  }: {
    token?: string;
    accountPublicId?: string;
  } = {}): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACT_PROPERTIES_PATH}?channel_account_id=${accountPublicId}`,
      token,
    });
  }

  function update({
    contactPropertyPublicId,
    payload,
    token = team.editorToken,
  }: {
    contactPropertyPublicId: string;
    payload: Record<string, unknown>;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: contactPropertyPath(contactPropertyPublicId),
      token,
      payload,
    });
  }

  function remove({
    contactPropertyPublicId,
    token = team.editorToken,
  }: {
    contactPropertyPublicId: string;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'DELETE',
      url: contactPropertyPath(contactPropertyPublicId),
      token,
    });
  }

  /** A saved segment of the team's account whose tree names `property` (deleted when asked). */
  async function insertSegmentNaming({
    property,
    condition = { operator: 'is_set' },
    isDeleted = false,
  }: {
    property: ContactPropertyFixtureRow;
    condition?: Record<string, unknown>;
    isDeleted?: boolean;
  }): Promise<void> {
    const conditions = {
      op: 'and',
      items: [{ field: 'property', property_id: property.public_id, ...condition }],
    };
    await operatorQuery`
      INSERT INTO app.segments (public_id, organization_id, channel_account_id, name, conditions, deleted_at)
      VALUES (${generatePublicId('segment')}, ${team.organization.id}, ${account.channel_account_id},
        'Named', ${JSON.stringify(conditions)}::jsonb, ${isDeleted ? new Date() : null})`;
  }

  /** A broadcast of the team's account in `status` whose tree names `property`. */
  async function insertBroadcastNaming({
    property,
    status,
  }: {
    property: ContactPropertyFixtureRow;
    status: 'draft' | 'sending' | 'done' | 'cancelled';
  }): Promise<void> {
    const conditions = {
      op: 'and',
      items: [{ field: 'property', property_id: property.public_id, operator: 'is_set' }],
    };
    const messages = [{ kind: 'text', wait_minutes: 0, text: 'Hi' }];
    const cancelledAt = status === 'cancelled' ? new Date() : null;
    await operatorQuery`
      INSERT INTO app.broadcasts
        (public_id, organization_id, channel_account_id, name, status, conditions, messages,
         cancelled_at, cancel_reason)
      VALUES (${generatePublicId('broadcast')}, ${team.organization.id}, ${account.channel_account_id},
        'Drop', ${status}, ${JSON.stringify(conditions)}::jsonb, ${JSON.stringify(messages)}::jsonb,
        ${cancelledAt}, ${cancelledAt === null ? null : 'owner'})`;
  }

  it('adds a property, opens it and lists it — Viewers read (RC-2, RC-3, RC-1)', async () => {
    const added = await create({
      payload: { key: 'shoe_size', label: '  Shoe size  ', type: 'number' },
    });
    expect(added.statusCode).toBe(200);
    const property = dataOf<ContactPropertyAnswer>(added);
    expect(property).toMatchObject({
      channel_account_id: account.public_id,
      key: 'shoe_size',
      label: 'Shoe size',
      type: 'number',
      options: null,
    });
    expect(property.id).toMatch(/^cprop_[a-z0-9]{21}$/);
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPropertyPath(property.id),
      token: team.viewerToken,
    });
    expect(opened.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer>(opened)).toEqual(property);
    const listed = await list();
    expect(listed.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer[]>(listed)).toEqual([property]);
  });

  it("lists one account's properties oldest first, without another account's (RC-1, CP10)", async () => {
    const newer = await propertyOfTeam({ createdAt: new Date(Date.now() - 1_000) });
    const older = await propertyOfTeam({ createdAt: new Date(Date.now() - 60_000) });
    const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
    await insertContactProperty({
      organizationId: team.organization.id,
      channelAccountId: otherAccount.channel_account_id,
    });
    const listed = await list();
    expect(dataOf<ContactPropertyAnswer[]>(listed).map((row) => row.id)).toEqual([
      older.public_id,
      newer.public_id,
    ]);
  });

  it('adds a one_of with its options, and refuses options on any other type and none on one_of (CP5)', async () => {
    const options = [
      { value: 'gold', label: 'Gold' },
      { value: 'silver', label: 'Silver' },
    ];
    const added = await create({
      payload: { key: 'plan', label: 'Plan', type: 'one_of', options },
    });
    expect(added.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer>(added).options).toEqual(options);
    const withOptions = await create({
      payload: { key: 'vip', label: 'VIP', type: 'yes_no', options },
    });
    expect(withOptions.statusCode).toBe(400);
    expect(fieldsOf(withOptions).join(' ')).toContain('options');
    const withoutOptions = await create({
      payload: { key: 'tier', label: 'Tier', type: 'one_of' },
    });
    expect(withoutOptions.statusCode).toBe(400);
  });

  it('refuses a reserved key, a key outside its pattern and a missing idempotency key (CP2)', async () => {
    const reserved = await create({ payload: { key: 'email', label: 'Email 2', type: 'text' } });
    expect(reserved.statusCode).toBe(400);
    expect(fieldsOf(reserved).join(' ')).toContain('key');
    expect(
      (await create({ payload: { key: 'Shoe-Size', label: 'Shoe', type: 'text' } })).statusCode,
    ).toBe(400);
    expect(
      (
        await create({
          payload: { key: 'shoe', label: 'Shoe', type: 'text' },
          idempotencyKey: null,
        })
      ).statusCode,
    ).toBe(422);
  });

  // A key is a JSON key of the contact PATCH answer, which the idempotency cache will not keep when
  // a key reads as a secret — an exact name it refuses (file_url, download_url) or one holding a
  // secret fragment (AU-D36).
  it('refuses a key that reads as a secret at key, with its own message, and adds nothing (CP2)', async () => {
    for (const key of [
      'api_key',
      'session_id',
      'coupon_secret',
      'discount_token',
      'file_url',
      'download_url',
    ]) {
      const refused = await create({ payload: { key, label: key, type: 'text' } });
      expect(refused.statusCode, refused.body).toBe(400);
      expect(
        (refused.json() as { error?: { errors?: { field: string; message: string }[] } }).error
          ?.errors,
      ).toContainEqual(
        expect.objectContaining({
          field: 'body.key',
          message: enErrors.validation.contactPropertyKeySecret,
        }),
      );
    }
    expect(dataOf<ContactPropertyAnswer[]>(await list())).toEqual([]);
  });

  it('refuses a key or a label (any case) the account has with 409 (CP2, CP3)', async () => {
    await propertyOfTeam({ key: 'shoe_size', label: 'Shoe size' });
    const keyTaken = await create({
      payload: { key: 'shoe_size', label: 'Another', type: 'text' },
    });
    expect(keyTaken.statusCode).toBe(409);
    expect(reasonOf(keyTaken)).toBe('contact_property_key_taken');
    const labelTaken = await create({
      payload: { key: 'size', label: 'SHOE SIZE', type: 'text' },
    });
    expect(labelTaken.statusCode).toBe(409);
    expect(reasonOf(labelTaken)).toBe('contact_property_label_taken');
  });

  it('refuses an add past the per-account cap with 409 resource_limit_reached (CP1)', async () => {
    await operatorQuery`
      INSERT INTO app.contact_properties
        (public_id, organization_id, channel_account_id, property_key, label, property_type)
      SELECT 'cprop_' || lpad(gs::text, 21, '0'), ${team.organization.id}, ${account.channel_account_id},
        'field_' || gs, 'Field ' || gs, 'text'
      FROM generate_series(1, ${CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT}) AS gs`;
    const refused = await create({ payload: { key: 'one_more', label: 'One more', type: 'text' } });
    expect(refused.statusCode).toBe(409);
    expect(reasonOf(refused)).toBe('resource_limit_reached');
  });

  it("answers 404 channel_account_not_found for another organization's account (RC-1, RC-2)", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const listed = await list({ accountPublicId: otherAccount.public_id });
    expect(listed.statusCode).toBe(404);
    expect(reasonOf(listed)).toBe('channel_account_not_found');
    const added = await create({
      payload: {
        channel_account_id: otherAccount.public_id,
        key: 'size',
        label: 'Size',
        type: 'text',
      },
    });
    expect(added.statusCode).toBe(404);
    expect(reasonOf(added)).toBe('channel_account_not_found');
  });

  it('replays an add with the same idempotency key without a second row', async () => {
    const idempotencyKey = randomUUID();
    const payload = { key: 'vip', label: 'VIP', type: 'yes_no' };
    const first = await create({ payload, idempotencyKey });
    const second = await create({ payload, idempotencyKey });
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer>(second).id).toBe(dataOf<ContactPropertyAnswer>(first).id);
    expect(dataOf<ContactPropertyAnswer[]>(await list())).toHaveLength(1);
  });

  it('relabels, answers 409 record_changed when stale, and refuses key and type (RC-4, CP2, CP4, CP11)', async () => {
    const property = await propertyOfTeam({ key: 'shoe_size', label: 'Shoe size' });
    const changed = await update({
      contactPropertyPublicId: property.public_id,
      payload: { label: 'Size', expected_updated_at: property.updated_at.toISOString() },
    });
    expect(changed.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer>(changed)).toMatchObject({
      key: 'shoe_size',
      label: 'Size',
    });
    const stale = await update({
      contactPropertyPublicId: property.public_id,
      payload: { label: 'Again', expected_updated_at: '2020-01-01T00:00:00.000Z' },
    });
    expect(stale.statusCode).toBe(409);
    expect(reasonOf(stale)).toBe('record_changed');
    for (const payload of [{ label: 'Size', key: 'size' }, { label: 'Size', type: 'number' }, {}]) {
      expect(
        (await update({ contactPropertyPublicId: property.public_id, payload })).statusCode,
      ).toBe(400);
    }
    expect((await readContactPropertyRow(property.public_id))?.label).toBe('Size');
  });

  it('refuses a label another property has in any case, and options on a property that is not one_of', async () => {
    await propertyOfTeam({ label: 'Favorite color' });
    const property = await propertyOfTeam({ label: 'Shoe size' });
    const taken = await update({
      contactPropertyPublicId: property.public_id,
      payload: { label: 'FAVORITE COLOR' },
    });
    expect(taken.statusCode).toBe(409);
    expect(reasonOf(taken)).toBe('contact_property_label_taken');
    const options = await update({
      contactPropertyPublicId: property.public_id,
      payload: { options: [{ value: 'a', label: 'A' }] },
    });
    expect(options.statusCode).toBe(400);
    expect(fieldsOf(options).join(' ')).toContain('options');
  });

  it('removes an option with its values, and refuses while a saved tree names that option (CP9, AU-A17)', async () => {
    const plan = await propertyOfTeam({ propertyType: 'one_of', key: 'plan', label: 'Plan' });
    const gold = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
    });
    const bronze = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
    });
    await insertContactPropertyValue({
      organizationId: team.organization.id,
      contactId: gold.id,
      property: plan,
      value: 'gold',
    });
    await insertContactPropertyValue({
      organizationId: team.organization.id,
      contactId: bronze.id,
      property: plan,
      value: 'bronze',
    });
    await insertSegmentNaming({
      property: plan,
      condition: { operator: 'is_any_of', values: ['gold'] },
    });
    const refused = await update({
      contactPropertyPublicId: plan.public_id,
      payload: { options: [{ value: 'silver', label: 'Silver' }] },
    });
    expect(refused.statusCode).toBe(409);
    expect(reasonOf(refused)).toBe('contact_property_in_use');
    expect(await readValuesOfProperty(plan.id)).toHaveLength(2);
    const changed = await update({
      contactPropertyPublicId: plan.public_id,
      payload: {
        options: [
          { value: 'gold', label: 'Gold tier' },
          { value: 'silver', label: 'Silver' },
          { value: 'platinum', label: 'Platinum' },
        ],
      },
    });
    expect(changed.statusCode).toBe(200);
    expect(dataOf<ContactPropertyAnswer>(changed).options).toEqual([
      { value: 'gold', label: 'Gold tier' },
      { value: 'silver', label: 'Silver' },
      { value: 'platinum', label: 'Platinum' },
    ]);
    const values = await readValuesOfProperty(plan.id);
    expect(values.map((row) => row.contact_id)).toEqual([gold.id]);
  });

  it('deletes a property with every value (204), and answers 404 on a repeat (RC-5, CP8)', async () => {
    const vip = await propertyOfTeam({ propertyType: 'yes_no' });
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
    });
    await insertContactPropertyValue({
      organizationId: team.organization.id,
      contactId: contact.id,
      property: vip,
      value: true,
    });
    const deleted = await remove({ contactPropertyPublicId: vip.public_id });
    expect(deleted.statusCode).toBe(204);
    expect(await readContactPropertyRow(vip.public_id)).toBeUndefined();
    expect(await readValuesOfProperty(vip.id)).toEqual([]);
    const repeat = await remove({ contactPropertyPublicId: vip.public_id });
    expect(repeat.statusCode).toBe(404);
    expect(reasonOf(repeat)).toBe('contact_property_not_found');
  });

  it('refuses a delete while a saved segment or a live broadcast names it (409 contact_property_in_use, AU-A16)', async () => {
    const namedBySegment = await propertyOfTeam();
    await insertSegmentNaming({ property: namedBySegment });
    const segmentRefusal = await remove({ contactPropertyPublicId: namedBySegment.public_id });
    expect(segmentRefusal.statusCode).toBe(409);
    expect(reasonOf(segmentRefusal)).toBe('contact_property_in_use');
    for (const status of ['draft', 'sending'] as const) {
      const namedByBroadcast = await propertyOfTeam();
      await insertBroadcastNaming({ property: namedByBroadcast, status });
      const refused = await remove({ contactPropertyPublicId: namedByBroadcast.public_id });
      expect(refused.statusCode).toBe(409);
      expect(reasonOf(refused)).toBe('contact_property_in_use');
    }
    expect(await readContactPropertyRow(namedBySegment.public_id)).toBeDefined();
  });

  it('lets a deleted segment and a done or cancelled broadcast go without holding the property', async () => {
    const property = await propertyOfTeam();
    await insertSegmentNaming({ property, isDeleted: true });
    await insertBroadcastNaming({ property, status: 'done' });
    await insertBroadcastNaming({ property, status: 'cancelled' });
    const deleted = await remove({ contactPropertyPublicId: property.public_id });
    expect(deleted.statusCode).toBe(204);
  });

  it('refuses every write to a Viewer (403) and writes nothing', async () => {
    const property = await propertyOfTeam({ label: 'Shoe size' });
    expect(
      (
        await create({
          payload: { key: 'viewer', label: 'Viewer', type: 'text' },
          token: team.viewerToken,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await update({
          contactPropertyPublicId: property.public_id,
          payload: { label: 'Viewer change' },
          token: team.viewerToken,
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await remove({ contactPropertyPublicId: property.public_id, token: team.viewerToken }))
        .statusCode,
    ).toBe(403);
    expect((await readContactPropertyRow(property.public_id))?.label).toBe('Shoe size');
    expect(dataOf<ContactPropertyAnswer[]>(await list())).toHaveLength(1);
  });

  it("answers 404 contact_property_not_found for another organization's property and leaves it unchanged", async () => {
    const other = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({ organizationId: other.organization.id });
    const foreign = await insertContactProperty({
      organizationId: other.organization.id,
      channelAccountId: otherAccount.channel_account_id,
      label: 'Theirs',
    });
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPropertyPath(foreign.public_id),
      token: team.ownerToken,
    });
    expect(opened.statusCode).toBe(404);
    expect(reasonOf(opened)).toBe('contact_property_not_found');
    const changed = await update({
      contactPropertyPublicId: foreign.public_id,
      payload: { label: 'Mine now' },
      token: team.ownerToken,
    });
    expect(changed.statusCode).toBe(404);
    const deleted = await remove({
      contactPropertyPublicId: foreign.public_id,
      token: team.ownerToken,
    });
    expect(deleted.statusCode).toBe(404);
    expect((await readContactPropertyRow(foreign.public_id))?.label).toBe('Theirs');
  });

  it('answers 404 team_organization_required on a read and 422 on a write for a personal organization', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ, APP_PERMISSIONS.CONTACT_UPDATE],
    });
    const read = await list({ token: personal.token });
    expect(read.statusCode).toBe(404);
    expect(reasonOf(read)).toBe('team_organization_required');
    const write = await create({
      payload: { key: 'size', label: 'Size', type: 'text' },
      token: personal.token,
    });
    expect(write.statusCode).toBe(422);
  });
});
