import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findAutomationIncludingDeleted: vi.fn(),
  findLiveAutomation: vi.fn(),
  findChannelAccountByPublicId: vi.fn(),
  findChannelAccountById: vi.fn(),
  readOrganizationDay: vi.fn(),
  sumByAutomation: vi.fn(),
  listProblems: vi.fn(),
  countLiveByHealth: vi.fn(),
  listOpenForAutomation: vi.fn(),
}));

// The service's unit of work runs its callback directly (no database in this suite).
vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/infrastructure/database/contexts/database-context.js')
  >()),
  withAppDatabaseContext: ({ callback }: { callback: (handle: unknown) => unknown }) =>
    callback({}),
}));

vi.mock('@/domains/app/sub-domains/automation/automation.repository.js', () => ({
  AutomationRepository: class {
    findByPublicIdIncludingDeleted = mocks.findAutomationIncludingDeleted;
    findLiveByPublicId = mocks.findLiveAutomation;
  },
}));

vi.mock('@/domains/app/sub-domains/channel-account/channel-account.repository.js', () => ({
  ChannelAccountRepository: class {
    findByPublicId = mocks.findChannelAccountByPublicId;
    findById = mocks.findChannelAccountById;
  },
}));

vi.mock('@/domains/app/sub-domains/instagram-analytics/instagram-analytics.repository.js', () => ({
  InstagramAnalyticsRepository: class {
    readOrganizationDay = mocks.readOrganizationDay;
  },
}));

vi.mock('@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js', () => ({
  AutomationOutcomeRepository: class {
    sumByAutomation = mocks.sumByAutomation;
  },
}));

vi.mock('@/domains/app/sub-domains/health-problem/health-problem.repository.js', () => ({
  HealthProblemRepository: class {
    list = mocks.listProblems;
    countLiveByHealth = mocks.countLiveByHealth;
    listOpenForAutomation = mocks.listOpenForAutomation;
  },
}));

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { HealthProblemViewRow } from '@/domains/app/sub-domains/health-problem/health-problem.repository.js';
import { HealthProblemService } from '@/domains/app/sub-domains/health-problem/health-problem.service.js';

const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' });
const TEAM = { id: 11, type: 'TEAM' };

/** One open account problem as the list read answers it. */
function problemRow(overrides: Partial<HealthProblemViewRow> = {}): HealthProblemViewRow {
  return {
    id: 1,
    public_id: 'hlpr_aaaaaaaaaaaaaaaaaaaaa',
    organization_id: TEAM.id,
    subject: 'instagram_account',
    kind: 'webhooks_silent',
    automation_id: null,
    channel_account_id: 5,
    channel_connection_id: null,
    detail: {},
    opened_at: new Date('2026-12-01T08:00:00.000Z'),
    last_seen_at: new Date('2026-12-01T09:00:00.000Z'),
    resolved_at: null,
    notified_at: null,
    notified_by_existing_notice: false,
    created_at: new Date('2026-12-01T08:00:00.000Z'),
    updated_at: new Date('2026-12-01T09:00:00.000Z'),
    automation_public_id: null,
    automation_name: null,
    channel_account_public_id: 'cha_aaaaaaaaaaaaaaaaaaaaa',
    channel_connection_public_id: null,
    cursor_created_at: '2026-12-01T08:00:00.000Z',
    ...overrides,
  } as HealthProblemViewRow;
}

function service(organization = TEAM) {
  return new HealthProblemService({
    organizationService: {
      requireOrganizationByPublicId: vi.fn().mockResolvedValue(organization),
    } as never,
    sendingStateService: { readSendingState: vi.fn() } as never,
  });
}

/**
 * The health problem service's reads (feat-automation-health routes 3–4, HP7–HP9) without a
 * database: the list resolves its public-id filters (an unknown id matches nothing) and adds the
 * live totals; an automation's health answers 404 for an unknown one, shows its health fields only
 * while it is live, and sums three funnel windows from the organization's day; a personal
 * organization is refused.
 */
describe('HealthProblemService (unit)', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
  });

  describe('listProblems (route 3)', () => {
    it('resolves the filters by public id — an unknown one matches nothing — and adds the totals', async () => {
      mocks.findAutomationIncludingDeleted.mockResolvedValue(null);
      mocks.findChannelAccountByPublicId.mockResolvedValue({ id: 5 });
      mocks.listProblems.mockResolvedValue({
        items: [problemRow()],
        limit: 20,
        has_more: false,
        next_cursor: null,
      });
      mocks.countLiveByHealth.mockResolvedValue({ healthy: 2, degraded: 1, stopped: 0 });

      const page = await service().listProblems({
        scope,
        query: {
          state: 'open',
          subjects: undefined,
          kinds: undefined,
          automationPublicId: 'auto_unknownunknownunkno',
          channelAccountPublicId: 'cha_aaaaaaaaaaaaaaaaaaaaa',
          limit: 20,
          after: undefined,
        } as never,
      });

      expect(mocks.listProblems).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: TEAM.id,
          filter: expect.objectContaining({ state: 'open', automationId: 0, channelAccountId: 5 }),
        }),
      );
      expect(page.items.map((item) => item.id)).toEqual(['hlpr_aaaaaaaaaaaaaaaaaaaaa']);
      expect(page.items[0]).toMatchObject({
        is_open: true,
        channel_account_id: 'cha_aaaaaaaaaaaaaaaaaaaaa',
      });
      expect(page.totals).toEqual({ healthy: 2, degraded: 1, stopped: 0 });
    });

    it('refuses a personal organization', async () => {
      await expect(
        service({ id: 12, type: 'PERSONAL' }).listProblems({
          scope,
          query: { limit: 20 } as never,
        }),
      ).rejects.toMatchObject({ reason: 'team_organization_required' });
      expect(mocks.listProblems).not.toHaveBeenCalled();
    });
  });

  describe('getAutomationHealth (route 4)', () => {
    const live = {
      id: 7,
      channel_account_id: 5,
      status: 'live',
      health_status: 'degraded',
      health_reason: 'delivery_failing',
      health_since: new Date('2026-12-01T09:00:00.000Z'),
      last_delivered_at: new Date('2026-12-01T07:00:00.000Z'),
      last_failed_at: null,
    };

    it('answers automation_not_found for an unknown automation', async () => {
      mocks.findLiveAutomation.mockResolvedValue(null);
      await expect(
        service().getAutomationHealth({ scope, automationPublicId: 'auto_aaaaaaaaaaaaaaaaaaaaa' }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it('shows a live automation health, three funnel windows from the organization day, and its open problems', async () => {
      mocks.findLiveAutomation.mockResolvedValue(live);
      mocks.readOrganizationDay.mockResolvedValue({ today: '2026-12-02' });
      mocks.sumByAutomation.mockResolvedValue([
        { automationId: 7, outcome: 'failed', reason: 'window_closed', count: 3 },
        { automationId: 7, outcome: 'sent', reason: '', count: 9 },
      ]);
      mocks.findChannelAccountById.mockResolvedValue({ channel_connection_id: 9 });
      mocks.listOpenForAutomation.mockResolvedValue([
        problemRow({
          subject: 'automation',
          kind: 'delivery_failing',
          automation_id: 7,
          automation_public_id: 'auto_aaaaaaaaaaaaaaaaaaaaa',
          automation_name: 'Price reply',
        }),
      ]);

      const health = await service().getAutomationHealth({
        scope,
        automationPublicId: 'auto_aaaaaaaaaaaaaaaaaaaaa',
      });

      expect(health.status).toEqual({
        health_status: 'degraded',
        health_reason: 'delivery_failing',
        health_since: '2026-12-01T09:00:00.000Z',
        last_delivered_at: '2026-12-01T07:00:00.000Z',
        last_failed_at: null,
      });
      expect(mocks.sumByAutomation.mock.calls.map(([input]) => input.fromDay)).toEqual([
        '2026-12-02',
        '2026-11-26',
        '2026-11-03',
      ]);
      expect(health.funnel.today).toMatchObject({ sent: 9, failed: { total: 3 } });
      expect(mocks.listOpenForAutomation).toHaveBeenCalledWith({
        organizationId: TEAM.id,
        automationId: 7,
        channelAccountId: 5,
        channelConnectionId: 9,
      });
      expect(health.open_problems.map((problem) => problem.kind)).toEqual(['delivery_failing']);
    });

    it('shows no health fields for an automation that is not live', async () => {
      mocks.findLiveAutomation.mockResolvedValue({ ...live, status: 'paused' });
      mocks.readOrganizationDay.mockResolvedValue(null);
      mocks.sumByAutomation.mockResolvedValue([]);
      mocks.findChannelAccountById.mockResolvedValue(null);
      mocks.listOpenForAutomation.mockResolvedValue([]);

      const health = await service().getAutomationHealth({
        scope,
        automationPublicId: 'auto_aaaaaaaaaaaaaaaaaaaaa',
      });

      expect(health.status).toMatchObject({
        health_status: null,
        health_reason: null,
        health_since: null,
      });
      expect(mocks.listOpenForAutomation).toHaveBeenCalledWith(
        expect.objectContaining({ channelConnectionId: null }),
      );
    });
  });
});
