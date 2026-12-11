import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { ContactTagRepository } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.repository.js';

/**
 * The tag rows against the database (feat-notifications-links-tags-and-inbox routes-final § 2, CG2,
 * L-D42): rows made on demand keep the tag's case and are never doubled; every read and lock names
 * one organization (and one account where it takes one); rename, recolour and delete change only
 * the named row.
 */
describe('ContactTagRepository (database)', () => {
  const repository = new ContactTagRepository(
    drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
  );
  let organizationId: number;
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    channelAccountId = (await insertInstagramAccount({ organizationId })).channel_account_id;
  });

  it('makes the missing rows once, gray and in the case given, and lists them by name', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP', 'lead'] });
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP', 'new'] });
    const rows = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['VIP', 'lead', 'new', 'vip', 'absent'],
    });
    expect(rows.map((row) => row.name).sort()).toEqual(['VIP', 'lead', 'new']);
    for (const row of rows) {
      expect(row.color).toBe('gray');
      expect(row.public_id).toMatch(/^ctag_[a-z0-9]{21}$/);
      expect(row.channel_account_public_id).toMatch(/^cha_/);
    }
    expect(await repository.listByNames({ organizationId, channelAccountId, names: [] })).toEqual(
      [],
    );
  });

  it('locks by public id and by name only inside the named organization and account', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['vip'] });
    const [vip] = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['vip'],
    });
    const otherOrganization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
    });
    const otherAccountId = (await insertInstagramAccount({ organizationId: otherOrganization.id }))
      .channel_account_id;

    expect(
      (await repository.lockByPublicIds({ organizationId, publicIds: [vip?.public_id ?? ''] })).map(
        (row) => row.name,
      ),
    ).toEqual(['vip']);
    expect(
      await repository.lockByPublicIds({
        organizationId: otherOrganization.id,
        publicIds: [vip?.public_id ?? ''],
      }),
    ).toEqual([]);
    expect(await repository.lockByPublicIds({ organizationId, publicIds: [] })).toEqual([]);
    expect(
      (await repository.lockByName({ organizationId, channelAccountId, name: 'vip' }))?.id,
    ).toBe(vip?.id);
    expect(
      await repository.lockByName({
        organizationId,
        channelAccountId: otherAccountId,
        name: 'vip',
      }),
    ).toBeNull();
  });

  it('renames, recolours and deletes only the named row', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['vip', 'lead'] });
    const [lead, vip] = await repository
      .listByNames({
        organizationId,
        channelAccountId,
        names: ['vip', 'lead'],
      })
      .then((rows) => [...rows].sort((left, right) => left.name.localeCompare(right.name)));
    if (lead === undefined || vip === undefined) throw new Error('rows missing');

    await repository.update({
      organizationId,
      contactTagId: vip.id,
      values: { name: 'VIP buyers', color: 'teal' },
    });
    const [renamed] = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['VIP buyers'],
    });
    expect(renamed).toMatchObject({ id: vip.id, public_id: vip.public_id, color: 'teal' });
    expect(renamed?.updated_at.getTime()).toBeGreaterThanOrEqual(vip.updated_at.getTime());

    await repository.delete({ organizationId, contactTagId: vip.id });
    await repository.deleteByName({ organizationId, channelAccountId, name: 'absent' });
    expect(
      (
        await repository.listByNames({
          organizationId,
          channelAccountId,
          names: ['VIP buyers', 'lead'],
        })
      ).map((row) => row.name),
    ).toEqual(['lead']);

    await repository.deleteByName({ organizationId, channelAccountId, name: 'lead' });
    expect(
      await repository.listByNames({ organizationId, channelAccountId, names: ['lead'] }),
    ).toEqual([]);
  });
});
