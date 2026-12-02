import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findChannelAccount: vi.fn(),
  findInstagramAccounts: vi.fn(),
  findConnections: vi.fn(),
  listUsage: vi.fn(),
  listLiveTriggerTypes: vi.fn(),
  listOpenForAccount: vi.fn(),
}));

// The service's unit of work runs its callback directly (no database in this suite).
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/infrastructure/database/contexts/database-context.js')
  >()),
  withAppDatabaseContext: ({ callback }: { callback: (handle: unknown) => unknown }) =>
    callback({}),
}));

vi.mock('@/domains/app/sub-domains/channel-account/channel-account.repository.js', () => ({
  ChannelAccountRepository: class {
    findByPublicId = mocks.findChannelAccount;
  },
}));

vi.mock('@/domains/app/sub-domains/instagram-account/instagram-account.repository.js', () => ({
  InstagramAccountRepository: class {
    findByChannelAccountIds = mocks.findInstagramAccounts;
  },
}));

vi.mock('@/domains/app/sub-domains/channel-connection/channel-connection.repository.js', () => ({
  ChannelConnectionRepository: class {
    findByIds = mocks.findConnections;
  },
}));

vi.mock(
  '@/domains/app/sub-domains/channel-connection/channel-connection-usage.repository.js',
  () => ({
    ChannelConnectionUsageRepository: class {
      listEntries = mocks.listUsage;
    },
  }),
);

vi.mock('@/domains/app/sub-domains/health-problem/health-problem.repository.js', () => ({
  HealthProblemRepository: class {
    listLiveTriggerTypes = mocks.listLiveTriggerTypes;
    listOpenForAccount = mocks.listOpenForAccount;
  },
}));

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { InstagramAccountHealthService } from '@/domains/app/sub-domains/instagram-account/instagram-account-health/instagram-account-health.service.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const ACCOUNT = {
  id: 5,
  public_id: 'cha_aaaaaaaaaaaaaaaaaaaaa',
  channel: 'instagram',
  channel_connection_id: 9,
  scopes: ['instagram_manage_messages', 'instagram_basic'],
};

function serviceWith({
  organization = { id: 11, type: 'TEAM' },
  getSendingStatus = vi.fn().mockResolvedValue({ state: 'running' }),
  allStopReason = null as string | null,
  findAccessToken = vi.fn().mockResolvedValue({ expiresAt: new Date('2026-12-12T10:00:00.000Z') }),
} = {}) {
  return {
    findAccessToken,
    service: new InstagramAccountHealthService({
      organizationService: {
        requireOrganizationByPublicId: vi.fn().mockResolvedValue(organization),
      } as never,
      sendingService: { getSendingStatus } as never,
      sendingStateService: {
        readSendingState: vi.fn().mockResolvedValue({
          all_stop_reason: allStopReason,
          all_stop_until: allStopReason === null ? null : new Date('2026-12-02T11:00:00.000Z'),
        }),
      } as never,
      tokenService: { findAccessToken } as never,
    }),
  };
}

/**
 * Route 7, the Instagram account's health (feat-automation-health § 3.7, AH1–AH6), without a
 * database: one answer composed from the account, its connection, Meta's usage, the token's end
 * (through the token service only) and the open problems; the permissions a live automation's
 * triggers need; a disconnected account's empty sending status; another channel's account is 404.
 */
describe('InstagramAccountHealthService (unit)', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.findChannelAccount.mockResolvedValue(ACCOUNT);
    mocks.findInstagramAccounts.mockResolvedValue([
      {
        message_access: 'allowed',
        webhooks_silent_since: new Date('2026-12-02T08:00:00.000Z'),
        last_event_received_at: null,
      },
    ]);
    mocks.findConnections.mockResolvedValue([
      {
        public_id: 'chc_aaaaaaaaaaaaaaaaaaaaa',
        status: 'connected',
        scopes: [],
        last_check_error: 'token_expires_soon (expires_at 2026-12-12)',
      },
    ]);
    mocks.listUsage.mockResolvedValue([
      { usagePercent: 40, waitUntil: null },
      { usagePercent: 85, waitUntil: new Date('2026-12-02T10:30:00.000Z') },
    ]);
    mocks.listLiveTriggerTypes.mockResolvedValue(['comment']);
    mocks.listOpenForAccount.mockResolvedValue([]);
  });

  it('composes one answer — the check error as a code, the usage band, the token days, missing permissions', async () => {
    const { service, findAccessToken } = serviceWith();
    const health = await service.getAccountHealth({
      scope,
      channelAccountPublicId: ACCOUNT.public_id,
      now: NOW,
    });

    expect(findAccessToken).toHaveBeenCalledWith({
      scope,
      channelConnection: { organizationId: 11, channelConnectionId: 9 },
    });
    expect(health.connection).toMatchObject({
      status: 'connected',
      last_check_error: 'token_expires_soon',
      token_expires_in_days: 10,
    });
    expect(health.permissions).toEqual({
      granted: ['instagram_basic', 'instagram_manage_messages'],
      needed: ['instagram_basic', 'instagram_manage_comments', 'instagram_manage_messages'],
      missing: ['instagram_manage_comments'],
      fix: 'reconnect',
    });
    expect(health.meta_usage).toEqual({
      percent: 85,
      band: 'slow',
      wait_until: '2026-12-02T10:30:00.000Z',
    });
    expect(health.webhooks.silent_since).toBe('2026-12-02T08:00:00.000Z');
    expect(health.message_access.state).toBe('allowed');
    expect(health.meta_state).toBeNull();
    expect(health.sending).toEqual({ state: 'running' });
  });

  it("needs no comment permission when no live automation listens to comments, and shows Meta's stop", async () => {
    mocks.listLiveTriggerTypes.mockResolvedValue(['dm_keyword']);
    const { service } = serviceWith({ allStopReason: 'meta_outage' });
    const health = await service.getAccountHealth({
      scope,
      channelAccountPublicId: ACCOUNT.public_id,
      now: NOW,
    });
    expect(health.permissions).toMatchObject({ missing: [], fix: null });
    expect(health.meta_state).toEqual({
      stop_reason: 'meta_outage',
      until: '2026-12-02T11:00:00.000Z',
    });
  });

  it('answers an empty sending status for a disconnected account, and reads no token without a connection', async () => {
    mocks.findChannelAccount.mockResolvedValue({ ...ACCOUNT, channel_connection_id: null });
    const { service, findAccessToken } = serviceWith({
      getSendingStatus: vi.fn().mockRejectedValue(new NotFoundError('Channel account')),
    });
    const health = await service.getAccountHealth({
      scope,
      channelAccountPublicId: ACCOUNT.public_id,
      now: NOW,
    });
    expect(health.sending).toBeNull();
    expect(findAccessToken).not.toHaveBeenCalled();
    expect(mocks.findConnections).not.toHaveBeenCalled();
    expect(health.connection).toMatchObject({ status: null, token_expires_at: null });
  });

  it("answers channel_account_not_found for another channel's account", async () => {
    mocks.findChannelAccount.mockResolvedValue({ ...ACCOUNT, channel: 'whatsapp' });
    const { service } = serviceWith();
    await expect(
      service.getAccountHealth({ scope, channelAccountPublicId: ACCOUNT.public_id, now: NOW }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
