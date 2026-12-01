import { planLaneRuns } from '@tooling/vitest/lanes.js';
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
