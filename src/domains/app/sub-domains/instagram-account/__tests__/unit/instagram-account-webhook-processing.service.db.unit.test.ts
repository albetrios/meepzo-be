import { beforeEach, describe, expect, it } from 'vitest';
import { InstagramAccountExtensionService } from '@/domains/app/sub-domains/instagram-account/instagram-account-extension.service.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { InstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import { ChannelConnectionRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection.repository.js';
import { ChannelConnectionTokenRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-token.repository.js';
import { ChannelConnectionTokenService } from '@/domains/app/sub-domains/channel-connection/channel-connection-token.service.js';
import { InstagramAccountSettingsRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.repository.js';
import { InstagramAccountSettingsService } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import type { InstagramAccountSettingsChannelAccountPort } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.types.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

/**
 * `InstagramAccountService.findWebhookProcessingAccount` against the database (routes-final § 4.A
 * WH12, WH13): the account event processing works for — any status, revoked included, so its
 * waiting events can still be marked; the automation switch; the encrypted token only while
 * `connected`. Every read runs in the job's own organization scope, so the suite also holds under
 * `pnpm test:rls-role`.
 */

type TestOrganization = { id: number; public_id: string };

describe('InstagramAccountService.findWebhookProcessingAccount (database)', () => {
  let organization: TestOrganization;
  let otherOrganization: TestOrganization;
  let service: InstagramAccountService;

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    otherOrganization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
    });
    const known = new Map([organization, otherOrganization].map((row) => [row.public_id, row]));
    const organizationService = {
      findOrganizationByPublicId: async (publicId: string) => known.get(publicId) ?? null,
    } as unknown as OrganizationService;
    const accountRepository = new InstagramAccountRepository();
    service = new InstagramAccountService(
      accountRepository,
      new InstagramAccountExtensionService(accountRepository),
      new ChannelAccountRepository(),
      new ChannelConnectionTokenService(
        new ChannelConnectionTokenRepository(),
        new ChannelConnectionRepository(),
      ),
      new InstagramAccountSettingsService(
        new InstagramAccountSettingsRepository(),
        {} as InstagramAccountSettingsChannelAccountPort,
        organizationService,
      ),
      organizationService,
    );
  });

  /** Sets the account's connection token (the token is the connection's, P111). */
  async function insertToken(account: { id: number }, ciphertext = 'v1:fake-ciphertext') {
    await operatorQuery`
      UPDATE app.channel_connection_tokens SET encrypted_access_token = ${ciphertext}
      WHERE channel_connection_id = (
        SELECT c.channel_connection_id FROM app.instagram_accounts AS i
        INNER JOIN app.channel_accounts AS c
          ON c.organization_id = i.organization_id AND c.id = i.channel_account_id
        WHERE i.id = ${account.id})`;
  }

  /** Sets the account's automation switch — the channel account's since ROUTE row R7 (P42). */
  async function setAutomationSwitch(account: { id: number }, isAutomationEnabled: boolean) {
    await operatorQuery`
      UPDATE app.channel_accounts SET is_automation_enabled = ${isAutomationEnabled}
      WHERE id = (SELECT channel_account_id FROM app.instagram_accounts WHERE id = ${account.id})`;
  }

  function find(instagramAccountPublicId: string, scopeOrganization = organization) {
    return service.findWebhookProcessingAccount({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: scopeOrganization.public_id }),
      instagramAccountPublicId,
    });
  }

  it('returns a connected account with its key, switch and encrypted token', async () => {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    await insertToken(account);
    await setAutomationSwitch(account, false);

    await expect(find(account.public_id)).resolves.toEqual({
      instagramAccount: { organizationId: organization.id, instagramAccountId: account.id },
      channelAccountId: expect.any(Number),
      instagramAccountPublicId: account.public_id,
      connectionStatus: 'connected',
      isAutomationEnabled: false,
      encryptedAccessToken: 'v1:fake-ciphertext',
      instagramUserId: expect.any(String),
      username: expect.any(String),
    });
  });

  it('reads the channel account switch, on by default', async () => {
    const account = await insertInstagramAccount({ organizationId: organization.id });

    await expect(find(account.public_id)).resolves.toMatchObject({
      isAutomationEnabled: true,
      encryptedAccessToken: expect.any(String),
    });
  });

  it('returns a revoked account too — its waiting events still need their key — without a token', async () => {
    const account = await insertInstagramAccount({
      organizationId: organization.id,
      connectionStatus: 'revoked',
    });
    await insertToken(account);

    await expect(find(account.public_id)).resolves.toMatchObject({
      instagramAccount: { organizationId: organization.id, instagramAccountId: account.id },
      connectionStatus: 'revoked',
      encryptedAccessToken: null,
    });
  });

  it("answers null for an unknown public id and for another organization's account", async () => {
    const account = await insertInstagramAccount({ organizationId: organization.id });

    await expect(find('iga_unknown00000000000001')).resolves.toBeNull();
    await expect(find(account.public_id, otherOrganization)).resolves.toBeNull();
  });
});
