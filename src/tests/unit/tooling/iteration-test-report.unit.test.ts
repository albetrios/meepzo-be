import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createScratchFolder,
  removeScratchFolders,
} from '@/tests/helpers/git-repository.helper.js';
import { testReportProblems } from '@tooling/iterations/iteration-freeze.util.js';
import {
  areaOfFile,
  checkNeeds,
  kindOfChange,
  LOG_HEADER,
  renderLogRow,
  renderTestReport,
  type TestReportInput,
  upsertLogRow,
} from '@tooling/iterations/iteration-test-report.util.js';
import { afterEach, describe, expect, it } from 'vitest';

const ITERATION = 'fix-sample-2026-12-02-abcd';
const PLAN_TEST = 'src/domains/billing/sub-domains/plan/__tests__/unit/plan.unit.test.ts';
const SECURITY_TEST = 'src/tests/security/tenant.security.test.ts';
const AUTH_TEST = 'src/domains/auth/__tests__/auth.test.ts';

const input = (overrides: Partial<TestReportInput> = {}): TestReportInput => ({
  iteration: ITERATION,
  date: '2026-12-02',
  base: 'origin/feat/x',
  changedFiles: ['src/domains/billing/sub-domains/plan/plan.service.ts', 'docs/guide.md'],
  allTests: [PLAN_TEST, SECURITY_TEST, AUTH_TEST],
  selection: {
    mode: 'selected',
    reasons: ['2 of 3 test files: unit 1, security 1'],
    projects: { unit: [PLAN_TEST], security: [SECURITY_TEST] },
    why: {
      [PLAN_TEST]: ['next to src/domains/billing/sub-domains/plan/plan.service.ts'],
      [SECURITY_TEST]: ['always run'],
    },
  },
  migrations: null,
  checks: [
    {
      check: 'tests:fast',
      reuse: {
        reused: true,
        tree: 'a'.repeat(40),
        why: 'the same tree',
        green: {
          scope: 'selected',
          base: 'b',
          command: 'pnpm test:select --run',
          startedAt: '2026-12-02T10:00:00.000Z',
          recordedAt: '2026-12-02T10:06:00.000Z',
        },
      },
    },
    { check: 'sonar', reuse: { reused: false, why: 'no stamp yet' } },
  ],
  ...overrides,
});

afterEach(() => removeScratchFolders());

/**
 * Rule T-8 (`fix-gate-test-reuse`): every iteration's Close writes a six-section test report and one
 * row in the running log, and a frozen iteration opened from 2026-12-01 needs both.
 */
describe('iteration test report', () => {
  it('asks each check for the files this change needs, so a selected stamp is credited', () => {
    const selected = input().selection;
    const role = () => ['src/domains/billing/__tests__/integration/plan.integration.test.ts'];
    expect(
      checkNeeds({ check: 'tests:fast', selection: selected, applicationRoleFiles: role }),
    ).toEqual({
      needsFull: false,
      files: [PLAN_TEST],
    });
    expect(
      checkNeeds({ check: 'tests:db-bound', selection: selected, applicationRoleFiles: role }),
    ).toEqual({
      needsFull: false,
      files: [SECURITY_TEST],
    });
    expect(
      checkNeeds({ check: 'rls-role', selection: selected, applicationRoleFiles: role }).files,
    ).toEqual(role());
    expect(
      checkNeeds({ check: 'sonar', selection: selected, applicationRoleFiles: role }).needsFull,
    ).toBe(true);
    const all = { mode: 'all' as const, reasons: [], projects: {}, why: {} };
    expect(checkNeeds({ check: 'tests:fast', selection: all, applicationRoleFiles: role })).toEqual(
      {
        needsFull: true,
        files: [],
      },
    );
  });

  it('places files in areas and kinds', () => {
    expect(areaOfFile(PLAN_TEST)).toBe('billing/plan');
    expect(areaOfFile(AUTH_TEST)).toBe('auth');
    expect(areaOfFile(SECURITY_TEST)).toBe('tests/security');
    expect(areaOfFile('tooling/vitest/lanes.ts')).toBe('tooling');
    expect(kindOfChange('migrations/1_x.sql')).toBe('Migrations');
    expect(kindOfChange('src/infrastructure/cache/x.ts')).toBe('Shared code');
    expect(kindOfChange(PLAN_TEST)).toBe('Tests');
    expect(kindOfChange('iterations/x/AS-BUILT.md')).toBe('Iteration records');
  });

  it('writes the six sections: changes, rules, notable picks, skipped areas, results, tuning', () => {
    const report = renderTestReport(input());
    for (const heading of [
      '## 1. What changed',
      '## 2. How the tests were chosen',
      '## 3. Notable picks',
      '## 4. Skipped, and why',
      '## 5. Results',
      '## 6. Where the selection could be tuned',
    ]) {
      expect(report).toContain(heading);
    }
    expect(report).toContain('Selection: **selected** — 2 of 3 (67 %) test files');
    expect(report).toContain('| next to the changed code | 1 |');
    expect(report).toContain('| tests/security | 1 / 1 | always run |');
    expect(report).toContain('| auth | 1 |');
    expect(report).toContain(
      '| tests:fast | green | selected | `pnpm test:select --run` | 6.0 min |',
    );
    expect(report).toContain('| sonar | **no green stamp** |');
    expect(report).toContain('No green stamp for sonar');
    expect(report).not.toMatch(/\n\n\n/);
  });

  it('says why everything ran, and skips nothing, when the selection is all', () => {
    const report = renderTestReport(
      input({
        selection: {
          mode: 'all',
          reasons: ['package.json is on the escalation list'],
          projects: {},
          why: {},
        },
      }),
    );
    expect(report).toContain('Selection: **all** — all 3 test files');
    expect(report).toContain('Nothing — everything was selected.');
    expect(report).toContain('Everything ran: package.json is on the escalation list');
  });

  it('appends a log row once and replaces it on a rerun', () => {
    const first = upsertLogRow({ log: null, iteration: ITERATION, row: renderLogRow(input()) });
    expect(first.startsWith(LOG_HEADER)).toBe(true);
    expect(first).toContain(
      `| 2026-12-02 | \`${ITERATION}\` | 2 | 2 of 3 (67 %) | selected — 2 of 3 test files: unit 1, security 1 | tests:fast selected 6.0 min · sonar — | none known |`,
    );
    const again = upsertLogRow({
      log: first,
      iteration: ITERATION,
      row: renderLogRow(input({ date: '2026-12-03' })),
    });
    expect(again.match(new RegExp(ITERATION, 'g'))).toHaveLength(1);
    expect(again).toContain('| 2026-12-03 |');
    const other = upsertLogRow({
      log: again,
      iteration: 'fix-other-2026-12-04-wxyz',
      row: '| 2026-12-04 | `fix-other-2026-12-04-wxyz` |',
    });
    expect(other.trimEnd().split('\n').at(-1)).toBe('| 2026-12-04 | `fix-other-2026-12-04-wxyz` |');
  });

  it('refuses to freeze an iteration opened from 2026-12-01 without its report and log row', () => {
    const root = createScratchFolder('test-report-freeze-');
    const fields = (opened: string) => new Map([['Opened', opened]]);
    expect(
      testReportProblems({
        repositoryRoot: root,
        iteration: ITERATION,
        fields: fields('2026-11-30'),
      }),
    ).toEqual([]);
    const missing = testReportProblems({
      repositoryRoot: root,
      iteration: ITERATION,
      fields: fields('2026-12-02'),
    });
    expect(missing).toHaveLength(2);
    expect(missing[0]).toContain(`pnpm iteration:test-report ${ITERATION}`);
    mkdirSync(join(root, 'iterations', ITERATION, 'plans'), { recursive: true });
    writeFileSync(join(root, 'iterations', ITERATION, 'plans', 'test-report.md'), '# report');
    mkdirSync(join(root, 'docs/reference/testing'), { recursive: true });
    writeFileSync(
      join(root, 'docs/reference/testing/test-selection-log.md'),
      upsertLogRow({ log: null, iteration: ITERATION, row: renderLogRow(input()) }),
    );
    expect(
      testReportProblems({
        repositoryRoot: root,
        iteration: ITERATION,
        fields: fields('2026-12-02'),
      }),
    ).toEqual([]);
  });
});
