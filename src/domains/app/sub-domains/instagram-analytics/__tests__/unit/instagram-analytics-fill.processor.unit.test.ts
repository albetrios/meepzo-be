import { describe, expect, it, vi } from 'vitest';

const infoMock = vi.fn();
vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: (...args: unknown[]) => infoMock(...args), warn: vi.fn(), error: vi.fn() },
}));

const { createInstagramAnalyticsFillTaskHandler } = await import(
  '@/domains/app/sub-domains/instagram-analytics/workers/instagram-analytics-fill.processor.js'
);

describe('createInstagramAnalyticsFillTaskHandler (WC-5)', () => {
  it('fills the job organization in its job scope through its own one-at-a-time limiter (never the shared database slots), logging counts only', async () => {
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
    // Two units at once run one after the other.
    const order: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const first = call.runInUnit(
      () =>
        new Promise<number>((resolve) => {
          order.push('first:start');
          releaseFirst = () => {
            order.push('first:end');
            resolve(1);
          };
        }),
    );
    const second = call.runInUnit(async () => {
      order.push('second:start');
      return 2;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['first:start']);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(order).toEqual(['first:start', 'first:end', 'second:start']);
    expect(runInDatabaseSlot).not.toHaveBeenCalled();
    expect(infoMock).toHaveBeenCalledWith(
      { organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa', accountCount: 2, rowCount: 9 },
      'app.instagram_analytics.fill_done',
    );
  });
});
