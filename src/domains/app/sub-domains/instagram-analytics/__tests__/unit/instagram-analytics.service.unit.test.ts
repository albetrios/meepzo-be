import { describe, expect, it, vi } from 'vitest';

// The unit of work runs its callback in memory — no database.
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/infrastructure/database/contexts/database-context.js')>();
  return {
    ...actual,
    withAppDatabaseContext: ({ callback }: { callback: () => Promise<unknown> }) => callback(),
  };
});

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { NotFoundError, ValidationError } from '@/shared/errors/index.js';
import type { InstagramAnalyticsRepository } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.repository.js';
import {
  InstagramAnalyticsService,
  type InstagramAnalyticsServiceRepositories,
} from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';

const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const TEAM = { id: 41, public_id: 'org_aaaaaaaaaaaaaaaaaaaaa', type: 'team' };

/** One week with numbers, as the repository answers. */
const PERIOD = {
  periodStart: '2026-11-23',
  dms_sent: 4,
  replies_received: 2,
  links_tapped: 1,
  emails_collected: 1,
  phones_collected: 0,
  new_contacts: 3,
  responses: 2,
  response_seconds_total: 601,
};

function buildService(overrides: Partial<InstagramAnalyticsServiceRepositories> = {}) {
  const analytics = {
    readOrganizationDay: vi
      .fn()
      .mockResolvedValue({ timeZone: 'Asia/Kolkata', today: '2026-11-29' }),
    readPeriods: vi.fn().mockResolvedValue([PERIOD]),
    listFillMonths: vi.fn().mockResolvedValue([
      { fromDay: '2026-10-29', toDay: '2026-11-01' },
      { fromDay: '2026-11-01', toDay: '2026-11-29' },
    ]),
    rebuildAccountDays: vi.fn().mockResolvedValue(5),
  };
  const repositories: InstagramAnalyticsServiceRepositories = {
    analytics: analytics as unknown as InstagramAnalyticsRepository,
    channelAccounts: {
      findByPublicId: vi.fn().mockResolvedValue({ id: 7, channel: 'instagram' }),
      listLive: vi.fn().mockResolvedValue([{ id: 7 }, { id: 8 }]),
    } as unknown as InstagramAnalyticsServiceRepositories['channelAccounts'],
    automations: {
      findByPublicIdIncludingDeleted: vi.fn().mockResolvedValue({ id: 11, deleted_at: new Date() }),
    } as unknown as InstagramAnalyticsServiceRepositories['automations'],
    broadcasts: {
      findLiveByPublicId: vi.fn().mockResolvedValue({ id: 13 }),
    } as unknown as InstagramAnalyticsServiceRepositories['broadcasts'],
    // The unit lane has no Postgres: without this the fill builds a real AutomationOutcomeRepository.
    outcomes: { rebuildAccountDays: vi.fn().mockResolvedValue(0) },
    ...overrides,
  };
  const organizationService = { requireOrganizationByPublicId: vi.fn().mockResolvedValue(TEAM) };
  return {
    service: new InstagramAnalyticsService(repositories, organizationService as never),
    analytics,
    repositories,
  };
}

describe('InstagramAnalyticsService.readAnalytics', () => {
  it("reads an account's periods for the default 30 days and sums them with the average", async () => {
    const { service, analytics } = buildService();
    const output = await service.readAnalytics({
      scope,
      target: { kind: 'channel_account', channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa' },
      query: { from: undefined, to: undefined, groupBy: 'week' },
    });
    expect(analytics.readPeriods).toHaveBeenCalledWith({
      organizationId: 41,
      subject: { kind: 'channel_account', channelAccountId: 7 },
      from: '2026-10-31',
      to: '2026-11-29',
      groupBy: 'week',
    });
    expect(output.range).toEqual({
      from: '2026-10-31',
      to: '2026-11-29',
      time_zone: 'Asia/Kolkata',
      group_by: 'week',
    });
    expect(output.totals).toMatchObject({
      dms_sent: 4,
      responses: 2,
      average_response_seconds: 301,
    });
    expect(output.series).toEqual([
      expect.objectContaining({ period_start: '2026-11-23', new_contacts: 3 }),
    ]);
  });

  it('reads a deleted automation and a broadcast by their internal ids', async () => {
    const { service, analytics } = buildService();
    await service.readAnalytics({
      scope,
      target: { kind: 'automation', automationPublicId: 'aut_aaaaaaaaaaaaaaaaaaaaa' },
      query: { from: '2026-11-01', to: '2026-11-02', groupBy: 'day' },
    });
    await service.readAnalytics({
      scope,
      target: { kind: 'broadcast', broadcastPublicId: 'brc_aaaaaaaaaaaaaaaaaaaaa' },
      query: { from: '2026-11-01', to: '2026-11-02', groupBy: 'day' },
    });
    expect(analytics.readPeriods.mock.calls.map(([call]) => call.subject)).toEqual([
      { kind: 'automation', automationId: 11 },
      { kind: 'broadcast', broadcastId: 13 },
    ]);
  });

  it("answers 404 for another organization's or a non-Instagram account, automation or broadcast", async () => {
    const { service } = buildService({
      channelAccounts: {
        findByPublicId: vi.fn().mockResolvedValue({ id: 7, channel: 'whatsapp' }),
        listLive: vi.fn(),
      } as unknown as InstagramAnalyticsServiceRepositories['channelAccounts'],
      automations: {
        findByPublicIdIncludingDeleted: vi.fn().mockResolvedValue(null),
      } as unknown as InstagramAnalyticsServiceRepositories['automations'],
      broadcasts: {
        findLiveByPublicId: vi.fn().mockResolvedValue(null),
      } as unknown as InstagramAnalyticsServiceRepositories['broadcasts'],
    });
    const query = { from: undefined, to: undefined, groupBy: 'day' as const };
    for (const target of [
      { kind: 'channel_account' as const, channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa' },
      { kind: 'automation' as const, automationPublicId: 'aut_aaaaaaaaaaaaaaaaaaaaa' },
      { kind: 'broadcast' as const, broadcastPublicId: 'brc_aaaaaaaaaaaaaaaaaaaaa' },
    ]) {
      await expect(service.readAnalytics({ scope, target, query })).rejects.toBeInstanceOf(
        NotFoundError,
      );
    }
  });

  it('refuses a range into the future with 400 and reads nothing', async () => {
    const { service, analytics } = buildService();
    await expect(
      service.readAnalytics({
        scope,
        target: { kind: 'channel_account', channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa' },
        query: { from: undefined, to: '2026-11-30', groupBy: 'day' },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(analytics.readPeriods).not.toHaveBeenCalled();
  });
});

describe('InstagramAnalyticsService.fillOrganizationPastDays', () => {
  it('rebuilds every live Instagram account one month at a time, each in a unit of its own, and adds up the rows', async () => {
    const { service, analytics, repositories } = buildService();
    let unitCount = 0;
    const runInUnit = <T>(callback: () => Promise<T>): Promise<T> => {
      unitCount += 1;
      return callback();
    };
    const result = await service.fillOrganizationPastDays({ scope, runInUnit });
    expect(result).toEqual({ accountCount: 2, rowCount: 20 });
    expect(unitCount).toBe(5);
    expect(analytics.rebuildAccountDays.mock.calls.map(([call]) => call)).toEqual([
      { organizationId: 41, channelAccountId: 7, fromDay: '2026-10-29', toDay: '2026-11-01' },
      { organizationId: 41, channelAccountId: 7, fromDay: '2026-11-01', toDay: '2026-11-29' },
      { organizationId: 41, channelAccountId: 8, fromDay: '2026-10-29', toDay: '2026-11-01' },
      { organizationId: 41, channelAccountId: 8, fromDay: '2026-11-01', toDay: '2026-11-29' },
    ]);
    // The automation outcomes ride the same month units (feat-automation-health AO8).
    expect(
      vi.mocked(repositories.outcomes?.rebuildAccountDays)?.mock.calls.map(([call]) => call),
    ).toEqual(analytics.rebuildAccountDays.mock.calls.map(([call]) => call));
  });
});
