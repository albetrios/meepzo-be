import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repository's handle — the suite reads past RLS. */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/**
 * An Instagram account's webhook facts (feat-automation-health routes-final § 3, AH3, AH4, AHC4):
 * intake's stamp is written at most once every 5 minutes, the missed-comment look sets the silence
 * mark (kept when already set) and the next stamp empties it.
 */
describe('Instagram account webhook facts (database)', () => {
  let key: { organizationId: number; channelAccountId: number };
  const repository = () => new InstagramAccountRepository(operatorHandle());

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    key = { organizationId: organization.id, channelAccountId: account.channel_account_id };
  });

  async function facts() {
    const [row] = await operatorQuery<
      { last_event_received_at: Date | null; webhooks_silent_since: Date | null }[]
    >`SELECT last_event_received_at, webhooks_silent_since FROM app.instagram_accounts
      WHERE channel_account_id = ${key.channelAccountId}`;
    return row;
  }

  it('stamps the last event at most once every 5 minutes', async () => {
    await expect(repository().recordEventReceived(key)).resolves.toBe(true);
    await expect(repository().recordEventReceived(key)).resolves.toBe(false);
    await operatorQuery`UPDATE app.instagram_accounts
      SET last_event_received_at = now() - interval '6 minutes'
      WHERE channel_account_id = ${key.channelAccountId}`;
    await expect(repository().recordEventReceived(key)).resolves.toBe(true);
    expect((await facts())?.last_event_received_at).not.toBeNull();
  });

  it('sets the silence mark once, keeps the first time, and the next stamp empties it', async () => {
    const first = new Date('2026-11-30T08:00:00.000Z');
    await expect(repository().recordWebhooksSilent({ ...key, since: first })).resolves.toBe(true);
    await expect(
      repository().recordWebhooksSilent({ ...key, since: new Date('2026-11-30T09:00:00.000Z') }),
    ).resolves.toBe(false);
    expect((await facts())?.webhooks_silent_since?.toISOString()).toBe(first.toISOString());

    await repository().recordEventReceived(key);
    await repository().recordEventReceived(key);
    expect((await facts())?.webhooks_silent_since).toBeNull();
  });
});
