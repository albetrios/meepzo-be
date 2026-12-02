import { beforeEach, describe, expect, it } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The account's routing fact (feat-never-silent RG3, the pre-merge review's fixes) through
 * `InstagramAccountRepository.recordRoutingOwnedElsewhere` in the organization's own context: the mark
 * only moves forward and never into the future; a refused send rewrites it at most once a minute; a
 * hand-off notice always writes, and only the newest notice's reason is kept.
 */
describe('InstagramAccountRepository.recordRoutingOwnedElsewhere (database)', () => {
  const repository = new InstagramAccountRepository();
  let organization: { id: number; public_id: string };
  let channelAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    channelAccountId = (await insertInstagramAccount({ organizationId: organization.id }))
      .channel_account_id;
  });

  function record(input: { at: Date; handoffReason?: 'human_requested' | 'purchase_intent' }) {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback: () =>
        repository.recordRoutingOwnedElsewhere({
          organizationId: organization.id,
          channelAccountId,
          ...input,
        }),
    });
  }

  async function stored() {
    const [row] = await operatorQuery<
      Array<{ routing_owned_elsewhere_at: Date | null; last_handoff_reason: string | null }>
    >`SELECT routing_owned_elsewhere_at, last_handoff_reason FROM app.instagram_accounts
      WHERE channel_account_id = ${channelAccountId}`;
    return row;
  }

  it('never stores a time in the future', async () => {
    await expect(record({ at: new Date(Date.now() + 60 * 60 * 1000) })).resolves.toBe(true);
    expect((await stored())?.routing_owned_elsewhere_at?.getTime()).toBeLessThanOrEqual(
      Date.now() + 1000,
    );
  });

  it('rewrites the row for a refused send at most once a minute; a hand-off notice always writes', async () => {
    const first = new Date(Date.now() - 10_000);
    await expect(record({ at: first })).resolves.toBe(true);
    await expect(record({ at: new Date() })).resolves.toBe(false);
    expect((await stored())?.routing_owned_elsewhere_at?.getTime()).toBe(first.getTime());
    await expect(record({ at: new Date(), handoffReason: 'human_requested' })).resolves.toBe(true);
    expect((await stored())?.last_handoff_reason).toBe('human_requested');
  });

  it('keeps the newest notice: an older, late one moves nothing back and keeps the stored reason', async () => {
    await record({ at: new Date(), handoffReason: 'human_requested' });
    const newest = (await stored())?.routing_owned_elsewhere_at;
    await record({ at: new Date(Date.now() - 60 * 60 * 1000), handoffReason: 'purchase_intent' });
    expect(await stored()).toEqual({
      routing_owned_elsewhere_at: newest,
      last_handoff_reason: 'human_requested',
    });
  });
});
