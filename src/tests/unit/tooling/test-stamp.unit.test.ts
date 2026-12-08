import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createTestGitRepository,
  removeScratchFolders,
  runTestGit,
} from '@/tests/helpers/git-repository.helper.js';
import type { TestSelection } from '@tooling/vitest/test-selection.util.js';
import {
  findReusableCheck,
  recordGreenCheck,
  stampDirectory,
  stillProven,
  workingTreeHash,
} from '@tooling/vitest/test-stamp.util.js';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * `from '<path>'` for a fixture import line, built from the path so the from-alias sequence never
 * appears verbatim in the compiled dist (the `build:check` gate greps it) — as in
 * `test-selection.unit.test.ts`.
 */
const from = (path: string): string => `from '${path}'`;

const FILES = {
  'package.json': '{}',
  'docs/guide.md': '# Guide',
  'src/domains/plan/plan.service.ts': 'export const plan = 1;\n',
  'src/domains/plan/__tests__/unit/plan.service.unit.test.ts': `import { plan } ${from('@/domains/plan/plan.service.js')};\n`,
};

const selection =
  (projects: Record<string, string[]>, mode: TestSelection['mode'] = 'selected') =>
  () => ({ mode, reasons: ['test'], projects, why: {} });

afterEach(() => removeScratchFolders());

/**
 * Rule T-4 (`fix-gate-test-reuse`): a green check is stamped under `.git/` against the working tree
 * it started on; a later run reuses it only while the change since selects nothing it covers.
 */
describe('green-run stamps', () => {
  it('decides reuse by the selection for the change since (pure)', () => {
    expect(
      stillProven({ check: 'tests:fast', changedFiles: [], selection: selection({}) }),
    ).toEqual({
      proven: true,
      why: 'the same tree',
    });
    const docsOnly = stillProven({
      check: 'tests:db-bound',
      changedFiles: ['docs/a.md'],
      selection: selection({ unit: ['x.unit.test.ts'] }),
    });
    expect(docsOnly.proven).toBe(true);
    expect(
      stillProven({
        check: 'tests:fast',
        changedFiles: ['docs/a.md'],
        selection: selection({ unit: ['x.unit.test.ts'] }),
      }).proven,
    ).toBe(false);
    expect(
      stillProven({ check: 'tests:fast', changedFiles: ['x'], selection: selection({}, 'all') })
        .proven,
    ).toBe(false);
    expect(
      stillProven({ check: 'sonar', changedFiles: ['docs/a.md'], selection: selection({}) }).proven,
    ).toBe(true);
    expect(
      stillProven({ check: 'sonar', changedFiles: ['src/a.ts'], selection: selection({}) }).proven,
    ).toBe(false);
    for (const configuration of [
      'sonar-project.properties',
      'tsconfig.json',
      'tsconfig.build.json',
    ]) {
      expect(
        stillProven({ check: 'sonar', changedFiles: [configuration], selection: selection({}) })
          .proven,
      ).toBe(false);
    }
  });

  it('hashes the working tree with untracked files and leaves the real index alone', () => {
    const root = createTestGitRepository({ prefix: 'stamp-hash-', files: FILES });
    const before = workingTreeHash(root);
    expect(before).toMatch(/^[0-9a-f]{40}$/);
    expect(workingTreeHash(root)).toBe(before);
    writeFileSync(join(root, 'notes.md'), 'new');
    expect(workingTreeHash(root)).not.toBe(before);
    expect(runTestGit({ repositoryRoot: root, gitArguments: ['status', '--porcelain'] })).toBe(
      '?? notes.md',
    );
  });

  it('reuses a stamp on the same tree and after a docs-only change; reruns after a code change', () => {
    const root = createTestGitRepository({ prefix: 'stamp-reuse-', files: FILES });
    const tree = workingTreeHash(root);
    expect(findReusableCheck({ cwd: root, check: 'tests:fast' }).reused).toBe(false);
    recordGreenCheck({ cwd: root, tree, check: 'tests:fast', scope: 'full', command: 'pnpm test' });
    expect(readdirSync(stampDirectory(root) ?? '')).toEqual([`${tree}.json`]);
    expect(findReusableCheck({ cwd: root, check: 'tests:fast' })).toMatchObject({ reused: true });

    writeFileSync(join(root, 'docs/guide.md'), '# Guide, edited');
    const docs = findReusableCheck({ cwd: root, check: 'tests:fast' });
    expect(docs).toMatchObject({ reused: true });

    writeFileSync(join(root, 'src/domains/plan/plan.service.ts'), 'export const plan = 2;\n');
    expect(findReusableCheck({ cwd: root, check: 'tests:fast' }).reused).toBe(false);
    writeFileSync(join(root, 'src/domains/plan/plan.service.ts'), 'export const plan = 1;\n');
    writeFileSync(join(root, 'package.json'), '{"x":1}');
    expect(findReusableCheck({ cwd: root, check: 'tests:fast' }).reused).toBe(false);
  });

  it('credits a selected stamp to its base only, and never where a full one is needed', () => {
    const root = createTestGitRepository({ prefix: 'stamp-scope-', files: FILES });
    const tree = workingTreeHash(root);
    recordGreenCheck({
      cwd: root,
      tree,
      check: 'rls-role',
      scope: 'selected',
      base: 'base-a',
      files: ['b.test.ts', 'a.test.ts'],
      command: 'pnpm test:rls-role:changed',
    });
    const reuse = (options: { base: string; files?: string[]; needsFull?: boolean }) =>
      findReusableCheck({ cwd: root, check: 'rls-role', ...options }).reused;
    expect(reuse({ base: 'base-a', files: ['a.test.ts'] })).toBe(true);
    expect(reuse({ base: 'base-a', files: ['a.test.ts', 'b.test.ts'] })).toBe(true);
    // A run that needs a file the stamped run did not run is not covered (review finding): the
    // same tree with a bigger plan, or a filtered run standing in for a whole one.
    expect(reuse({ base: 'base-a', files: ['a.test.ts', 'c.test.ts'] })).toBe(false);
    expect(reuse({ base: 'base-a' })).toBe(false);
    expect(reuse({ base: 'base-b', files: ['a.test.ts'] })).toBe(false);
    expect(reuse({ base: 'base-a', files: ['a.test.ts'], needsFull: true })).toBe(false);
    expect(findReusableCheck({ cwd: root, check: 'sonar' }).reused).toBe(false);
  });

  it('never lets a selected run overwrite a full stamp of the same tree', () => {
    const root = createTestGitRepository({ prefix: 'stamp-keep-', files: FILES });
    const tree = workingTreeHash(root);
    recordGreenCheck({
      cwd: root,
      tree,
      check: 'tests:db-bound',
      scope: 'full',
      command: 'pnpm test',
    });
    recordGreenCheck({
      cwd: root,
      tree,
      check: 'tests:db-bound',
      scope: 'selected',
      base: 'b',
      command: 'pnpm test:select --run',
    });
    expect(findReusableCheck({ cwd: root, check: 'tests:db-bound', needsFull: true }).reused).toBe(
      true,
    );
  });
});
