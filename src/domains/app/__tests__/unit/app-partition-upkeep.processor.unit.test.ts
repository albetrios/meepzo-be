import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The shared partition upkeep's processor (feat-instagram-dm-sending WC-55, WHC13; P92, S17): the
 * sixteen tables in order under the upkeep's maintenance scope, the gauges, and the alerts; with
 * `SCALED_SWEEPS_ENABLED` (fix-dm-engine-hardening AW1, AW2, AW4, WC-16, WC-18) 60 days ahead and
 * one part per call, repeated while parts remain; without it the previous single call.
 */

type Call = {
  scope: unknown;
  table: string;
  makeAheadDays: number;
  keepDays: number;
  drop: boolean;
  partChangeLimit: number | null;
};

const state = vi.hoisted(() => ({
  calls: [] as Call[],
  reports: new Map<string, Record<string, unknown>>(),
  /** Per table, the reports its successive calls answer (the last one repeats). */
  callReports: new Map<string, Record<string, unknown>[]>(),
  failingTable: undefined as string | undefined,
  env: { SCALED_SWEEPS_ENABLED: true },
}));

const captureMessageMock = vi.hoisted(() => vi.fn());
const setGaugesMock = vi.hoisted(() => vi.fn());

function baseReport(table: string): Record<string, unknown> {
  return {
    table: table.replace('app.', ''),
    created_parts: 0,
    moved_rows: 0,
    blocked_parts: [],
    dropped_parts: 0,
    held_parts: [],
    failed_drops: [],
    lock_timeouts: 0,
    ready_days: 15,
    default_rows: 0,
    oldest_overdue_seconds: 0,
    remaining_parts: 0,
  };
}

vi.mock('@/infrastructure/database/contexts/database-context.js', () => ({
  MAINTENANCE_SCOPE: { APP_PARTITION_UPKEEP: { kind: 'APP_PARTITION_UPKEEP' } },
  withMaintenanceDatabaseContext: async ({
    scope,
    callback,
  }: {
    scope: unknown;
    callback: (handle: unknown) => Promise<unknown>;
  }) =>
    callback({
      execute: async (query: { queryChunks: unknown[] }) => {
        const values = query.queryChunks.filter(
          (chunk) => typeof chunk !== 'object' || chunk === null,
        ) as unknown[];
        const [table, makeAheadDays, keepDays, drop, partChangeLimit] = values as [
          string,
          number,
          number,
          boolean,
          number | null,
        ];
        state.calls.push({ scope, table, makeAheadDays, keepDays, drop, partChangeLimit });
        if (table === state.failingTable) throw new Error('lock not available');
        const queued = state.callReports.get(table);
        if (queued !== undefined && queued.length > 0) {
          const next = queued.length > 1 ? queued.shift() : queued[0];
          return [{ report: next }];
        }
        return [{ report: state.reports.get(table) ?? baseReport(table) }];
      },
    }),
}));

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  captureMessage: (...args: unknown[]) => captureMessageMock(...args),
}));

vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', () => ({
  setAppPartitionUpkeepGauges: (...args: unknown[]) => setGaugesMock(...args),
}));

vi.mock('@/shared/config/env.config.js', () => ({ env: state.env }));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { runAppPartitionUpkeepJob } = await import(
  '@/domains/app/workers/app-partition-upkeep.processor.js'
);
const { APP_PARTITION_UPKEEP_SPECS } = await import(
  '@/domains/app/workers/app-partition-upkeep.constants.js'
);

describe('runAppPartitionUpkeepJob', () => {
  beforeEach(() => {
    state.calls = [];
    state.reports = new Map();
    state.callReports = new Map();
    state.failingTable = undefined;
    state.env.SCALED_SWEEPS_ENABLED = true;
    captureMessageMock.mockReset();
    setGaugesMock.mockReset();
  });

  it('visits the time-split tables in order — messages and run events before runs — with their keep times, 60 days ahead and one part per call (AW1, AW2, AW4)', async () => {
    const reports = await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(reports).toHaveLength(APP_PARTITION_UPKEEP_SPECS.length);
    expect(
      state.calls.map(({ table, makeAheadDays, keepDays, drop, partChangeLimit }) => [
        table,
        makeAheadDays,
        keepDays,
        drop,
        partChangeLimit,
      ]),
    ).toEqual([
      ['app.instagram_webhook_events', 60, 8, true, 1],
      ['app.instagram_webhook_event_keys', 60, 8, true, 1],
      ['app.instagram_send_attempts', 60, 8, true, 1],
      ['app.instagram_outgoing_messages', 60, 30, true, 1],
      ['app.broadcast_recipients', 60, 98, true, 1],
      ['app.automation_comment_logs', 60, 90, true, 1],
      ['app.instagram_comments', 60, 90, true, 1],
      ['app.instagram_conversation_messages', 60, 365, true, 1],
      ['app.instagram_mentions', 60, 90, true, 1],
      ['app.instagram_analytics_day_counts', 60, 396, true, 1],
      ['app.instagram_insight_snapshots', 60, 396, true, 1],
      ['app.instagram_story_insights', 60, 396, true, 1],
      ['app.automation_outcome_day_counts', 60, 396, true, 1],
      ['app.automation_run_events', 60, 98, true, 1],
      ['app.automation_runs', 60, 98, true, 1],
      ['app.tracked_link_clicks', 60, 396, true, 1],
    ]);
    expect(new Set(state.calls.map((call) => call.scope))).toEqual(
      new Set([{ kind: 'APP_PARTITION_UPKEEP' }]),
    );
    expect(captureMessageMock).not.toHaveBeenCalled();
  });

  it('with SCALED_SWEEPS_ENABLED off: 14 days ahead, one call per table with every part in it, and the recipients’ parts never dropped', async () => {
    state.env.SCALED_SWEEPS_ENABLED = false;

    await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(state.calls).toHaveLength(APP_PARTITION_UPKEEP_SPECS.length);
    expect(state.calls.every((call) => call.makeAheadDays === 14)).toBe(true);
    expect(state.calls.every((call) => call.partChangeLimit === null)).toBe(true);
    expect(state.calls.filter((call) => !call.drop).map((call) => call.table)).toEqual([
      'app.broadcast_recipients',
    ]);
  });

  it('calls again — each call its own unit of work — while a call changed a part and left more, and merges the calls into one report (AW2)', async () => {
    state.callReports.set('app.instagram_send_attempts', [
      { ...baseReport('app.instagram_send_attempts'), created_parts: 1, remaining_parts: 2 },
      {
        ...baseReport('app.instagram_send_attempts'),
        dropped_parts: 1,
        remaining_parts: 1,
        failed_drops: ['instagram_send_attempts_p20260101'],
      },
      {
        ...baseReport('app.instagram_send_attempts'),
        dropped_parts: 1,
        remaining_parts: 0,
        failed_drops: ['instagram_send_attempts_p20260101'],
        ready_days: 61,
      },
    ]);

    const reports = await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(state.calls.filter((call) => call.table === 'app.instagram_send_attempts')).toHaveLength(
      3,
    );
    expect(reports.find((report) => report.table === 'instagram_send_attempts')).toMatchObject({
      created_parts: 1,
      dropped_parts: 2,
      remaining_parts: 0,
      ready_days: 61,
      failed_drops: ['instagram_send_attempts_p20260101'],
    });
  });

  it('leaves the rest for the next round after a lock timeout, or when a call changed nothing (AW2)', async () => {
    state.callReports.set('app.instagram_outgoing_messages', [
      {
        ...baseReport('app.instagram_outgoing_messages'),
        dropped_parts: 1,
        lock_timeouts: 1,
        remaining_parts: 3,
        failed_drops: ['instagram_outgoing_messages_p2026w01'],
      },
      { ...baseReport('app.instagram_outgoing_messages'), dropped_parts: 1 },
    ]);
    state.callReports.set('app.automation_runs', [
      { ...baseReport('app.automation_runs'), remaining_parts: 4 },
      { ...baseReport('app.automation_runs'), dropped_parts: 1 },
    ]);

    await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(
      state.calls.filter((call) => call.table === 'app.instagram_outgoing_messages'),
    ).toHaveLength(1);
    expect(state.calls.filter((call) => call.table === 'app.automation_runs')).toHaveLength(1);
  });

  it('only makes parts in make mode', async () => {
    await runAppPartitionUpkeepJob({ mode: 'make' });

    expect(state.calls.every((call) => call.drop === false)).toBe(true);
  });

  it('sets the three gauges per table', async () => {
    state.reports.set('app.instagram_outgoing_messages', {
      ...baseReport('app.instagram_outgoing_messages'),
      ready_days: 26,
      default_rows: 2,
      oldest_overdue_seconds: 40,
    });

    await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(setGaugesMock).toHaveBeenCalledTimes(APP_PARTITION_UPKEEP_SPECS.length);
    expect(setGaugesMock).toHaveBeenCalledWith({
      table: 'app.instagram_outgoing_messages',
      readyDays: 26,
      defaultRows: 2,
      oldestOverdueSeconds: 40,
    });
  });

  it('alerts on fewer than 7 ready days, DEFAULT rows, moved rows, an open-run hold and a part over a day late', async () => {
    state.reports.set('app.instagram_webhook_events', {
      ...baseReport('app.instagram_webhook_events'),
      ready_days: 6,
    });
    state.reports.set('app.instagram_webhook_event_keys', {
      ...baseReport('app.instagram_webhook_event_keys'),
      default_rows: 1,
    });
    state.reports.set('app.instagram_send_attempts', {
      ...baseReport('app.instagram_send_attempts'),
      moved_rows: 3,
    });
    state.reports.set('app.automation_runs', {
      ...baseReport('app.automation_runs'),
      held_parts: ['automation_runs_p202608'],
      oldest_overdue_seconds: 2 * 24 * 60 * 60,
    });

    await runAppPartitionUpkeepJob({ mode: 'drop' });

    const alerts = captureMessageMock.mock.calls.map(
      ([argument]) => (argument as { message: string }).message,
    );
    expect(alerts).toEqual([
      'app.partition_upkeep.parts_not_ready',
      'app.partition_upkeep.default_part_rows',
      'app.partition_upkeep.default_rows_moved',
      'app.partition_upkeep.part_held_open_run',
      'app.partition_upkeep.part_overdue',
    ]);
  });

  it('does not alert on a part less than a day late', async () => {
    state.reports.set('app.automation_runs', {
      ...baseReport('app.automation_runs'),
      oldest_overdue_seconds: 60 * 60,
      failed_drops: ['automation_runs_p202608'],
    });

    await runAppPartitionUpkeepJob({ mode: 'drop' });

    expect(captureMessageMock).not.toHaveBeenCalled();
  });

  it('runs the other tables when one fails, then throws naming it', async () => {
    state.failingTable = 'app.instagram_outgoing_messages';

    await expect(runAppPartitionUpkeepJob({ mode: 'drop' })).rejects.toThrow(
      'app partition upkeep failed for app.instagram_outgoing_messages',
    );
    expect(state.calls).toHaveLength(APP_PARTITION_UPKEEP_SPECS.length);
  });
});
