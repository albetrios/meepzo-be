import { describe, expect, it, vi } from 'vitest';

const infoMock = vi.fn();
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: (...args: unknown[]) => infoMock(...args), warn: vi.fn(), error: vi.fn() },
}));

const { createInstagramAnalyticsFillTaskHandler } = await import(
  '@/domains/app/sub-domains/instagram-analytics/workers/instagram-analytics-fill.processor.js'
);

describe('createInstagramAnalyticsFillTaskHandler (WC-5)', () => {
  it('fills the job organization in its job scope through the database slot, logging counts only', async () => {
    const fillOrganizationPastDays = vi.fn().mockResolvedValue({ accountCount: 2, rowCount: 9 });
    const handler = createInstagramAnalyticsFillTaskHandler({
      analyticsService: { fillOrganizationPastDays },
    });
    const runInDatabaseSlot = vi.fn(<T>(callback: () => Promise<T>) => callback());
    expect(handler.callsMeta).toBe(false);
    expect(handler.inputSchema.safeParse({}).success).toBe(true);
    expect(handler.inputSchema.safeParse({ extra: 1 }).success).toBe(false);

    await handler.run({
      organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
      taskInput: {},
      context: { runInDatabaseSlot } as never,
    });

    const [call] = fillOrganizationPastDays.mock.calls[0] ?? [];
    expect(call.scope.organizationPublicId).toBe('org_aaaaaaaaaaaaaaaaaaaaa');
    await call.runInUnit(async () => 1);
    expect(runInDatabaseSlot).toHaveBeenCalledTimes(1);
    expect(infoMock).toHaveBeenCalledWith(
      { organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa', accountCount: 2, rowCount: 9 },
      'app.instagram_analytics.fill_done',
    );
  });
});
