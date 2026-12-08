import { type LaneOutcome, planLaneRuns, runLanesInOrder } from '@tooling/vitest/lanes.js';
import { describe, expect, it } from 'vitest';

const databaseProjects = ['unit-db', 'e2e', 'integration', 'security', 'performance'];

/**
 * Pins `pnpm test:select --run [--lane]`'s plan (`planLaneRuns`): `--lane` is honoured even when
 * everything is selected (rule T-5, `fix-gate-test-reuse`), serial lanes run one project per process.
 */
describe('planLaneRuns', () => {
  it('runs only the db-bound projects, whole, when everything is selected and the lane is named', () => {
    const runs = planLaneRuns({ mode: 'all', projects: {}, onlyLane: 'db-bound' });
    expect(runs?.map((run) => run.projects)).toEqual(databaseProjects.map((project) => [project]));
    expect(runs?.every((run) => run.lane === 'db-bound' && run.files.length === 0)).toBe(true);
  });

  it('runs only the fast projects, in one process, for --lane fast', () => {
    const runs = planLaneRuns({ mode: 'all', projects: {}, onlyLane: 'fast' });
    expect(runs).toEqual([{ lane: 'fast', projects: ['unit', 'property', 'global'], files: [] }]);
  });

  it('runs each lane’s selected files and skips projects with none', () => {
    const runs = planLaneRuns({
      mode: 'selected',
      projects: { unit: ['a.unit.test.ts'], e2e: ['b.test.ts'], chaos: ['c.chaos.test.ts'] },
    });
    expect(runs).toEqual([
      { lane: 'fast', projects: ['unit'], files: ['a.unit.test.ts'] },
      { lane: 'db-bound', projects: ['e2e'], files: ['b.test.ts'] },
    ]);
  });

  it('runs nothing for an empty selection and refuses an unknown lane', () => {
    expect(planLaneRuns({ mode: 'none', projects: {} })).toEqual([]);
    expect(planLaneRuns({ mode: 'all', projects: {}, onlyLane: 'nope' })).toBeNull();
  });
});

/**
 * Pins the lane loop both `pnpm test` and `pnpm test:select --run` use: each green lane is stamped
 * with its own start, not the run's (`fix-gate-follow-ups`), a reused lane is not stamped, and the
 * first failure stops the run.
 */
describe('runLanesInOrder', () => {
  const clock = () => {
    let minute = 0;
    return () => new Date(Date.UTC(2026, 11, 2, 10, minute++));
  };

  it('stamps each green lane with the moment that lane started', async () => {
    const recorded: Array<[string, string]> = [];
    const failed = await runLanesInOrder({
      lanes: ['fast', 'db-bound'],
      runLane: () => 'green',
      recordGreen: (lane, startedAt) => recorded.push([lane, startedAt]),
      now: clock(),
    });
    expect(failed).toBeNull();
    expect(recorded).toEqual([
      ['fast', '2026-12-02T10:00:00.000Z'],
      ['db-bound', '2026-12-02T10:01:00.000Z'],
    ]);
  });

  it('records no reused lane and stops at the first failed one', async () => {
    const outcomes: Record<string, LaneOutcome> = {
      fast: 'reused',
      'db-bound': 'failed',
      later: 'green',
    };
    const ran: string[] = [];
    const recorded: string[] = [];
    const failed = await runLanesInOrder({
      lanes: ['fast', 'db-bound', 'later'],
      runLane: async (lane) => {
        ran.push(lane);
        return outcomes[lane] ?? 'failed';
      },
      recordGreen: (lane) => recorded.push(lane),
      now: clock(),
    });
    expect(failed).toBe('db-bound');
    expect(ran).toEqual(['fast', 'db-bound']);
    expect(recorded).toEqual([]);
  });
});
