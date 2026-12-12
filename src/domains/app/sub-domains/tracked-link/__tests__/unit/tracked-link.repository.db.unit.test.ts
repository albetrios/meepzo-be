import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertTrackedLink,
  insertTrackedLinkClick,
} from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';
import { TrackedLinkRepository } from '@/domains/app/sub-domains/tracked-link/tracked-link.repository.js';

/**
 * The contacts' opened-link count against the database (feat-notifications-links-tags-and-inbox
 * routes-final § 5, BT3, L-D10; acceptance A-3): one statement for a page of contacts, one per sent
 * button with a first counted click — repeat taps, crawler hits and unopened links never count —
 * only the named organization's links, a contact with none absent.
 */
describe('TrackedLinkRepository.countClickedLinksByContact (database)', () => {
  const repository = new TrackedLinkRepository(
    drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
  );
  let organizationId: number;
  let channelAccountId: number;
  let instagramAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
  });

  it('counts the opened links of each contact once per sent button, in one map for the page', async () => {
    const avery = await insertContact({ organizationId, instagramAccountId });
    const blake = await insertContact({ organizationId, instagramAccountId });
    const casey = await insertContact({ organizationId, instagramAccountId });
    const averyFirst = await insertTrackedLink({
      organizationId,
      channelAccountId,
      contactId: avery.id,
      firstClickedAt: new Date(),
    });
    // A repeat tap and a crawler hit are stored, never counted (L-D10).
    await insertTrackedLinkClick({ organizationId, trackedLinkId: averyFirst.id });
    await insertTrackedLinkClick({
      organizationId,
      trackedLinkId: averyFirst.id,
      client: 'crawler',
    });
    await insertTrackedLink({
      organizationId,
      channelAccountId,
      contactId: avery.id,
      slot: 'button_2',
      firstClickedAt: new Date(),
    });
    // Blake's link was never opened.
    await insertTrackedLink({ organizationId, channelAccountId, contactId: blake.id });
    // Casey opened a broadcast's link.
    await insertTrackedLink({
      organizationId,
      channelAccountId,
      contactId: casey.id,
      source: { broadcastId: 1 },
      firstClickedAt: new Date(),
    });
    const counts = await repository.countClickedLinksByContact({
      organizationId,
      contactIds: [avery.id, blake.id, casey.id],
    });
    expect(counts).toEqual(
      new Map([
        [avery.id, 2],
        [casey.id, 1],
      ]),
    );
  });

  it('reads only the named contacts of the named organization, and nothing for none', async () => {
    const avery = await insertContact({ organizationId, instagramAccountId });
    const other = await insertContact({ organizationId, instagramAccountId });
    await insertTrackedLink({
      organizationId,
      channelAccountId,
      contactId: other.id,
      firstClickedAt: new Date(),
    });
    const otherOrganization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
    });
    const otherAccount = await insertInstagramAccount({ organizationId: otherOrganization.id });
    const stranger = await insertContact({
      organizationId: otherOrganization.id,
      instagramAccountId: otherAccount.id,
    });
    await insertTrackedLink({
      organizationId: otherOrganization.id,
      channelAccountId: otherAccount.channel_account_id,
      contactId: stranger.id,
      firstClickedAt: new Date(),
    });
    expect(
      await repository.countClickedLinksByContact({
        organizationId,
        contactIds: [avery.id, stranger.id],
      }),
    ).toEqual(new Map());
    expect(await repository.countClickedLinksByContact({ organizationId, contactIds: [] })).toEqual(
      new Map(),
    );
  });
});
