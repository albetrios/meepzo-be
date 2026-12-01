#!/usr/bin/env tsx
/**
 * `pnpm iteration:test-report <iteration> [--base <ref>]` — write the iteration's test report
 * (`plans/test-report.md`) and its row in `docs/reference/testing/test-selection-log.md` (rule T-8,
 * `fix-gate-test-reuse`). Run at Close, after the Close gates; the freeze check requires both.
 *
 * The change is the working tree since its merge base with `<ref>` (default the upstream, else
 * `origin/<trunk>`) — under push-after-freeze, the iteration. A frozen iteration is refused.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { localDate } from '@tooling/setup/common/date.js';
import { changedInWorkingTree, resolveBase } from '@tooling/setup/common/git-environment.js';
import { isMain, parseCommandLine } from '@tooling/setup/common/script.js';
import { applicationRoleTests } from '@tooling/vitest/changed-as-application-role.js';
import { mapMigrations } from '@tooling/vitest/migration-selection.util.js';
import { buildImportGraph, selectTests } from '@tooling/vitest/test-selection.util.js';
import {
  findReusableCheck,
  mergeBase,
  STAMP_CHECKS,
  type StampCheck,
  workingTreeHash,
} from '@tooling/vitest/test-stamp.util.js';
import {
  checkNeeds,
  renderLogRow,
  renderTestReport,
  TEST_REPORT_FILE,
  TEST_SELECTION_LOG,
  upsertLogRow,
} from './iteration-test-report.util.js';
import { ITERATIONS_DIRECTORY, parseIterationReadme } from './iteration.util.js';

const REPOSITORY_ROOT = resolve(import.meta.dirname, '../..');

function main(): number {
  const { values, positionals } = parseCommandLine({
    args: process.argv.slice(2),
    options: { base: { type: 'string' } },
    maxPositionals: 1,
  });
  const [iteration] = positionals;
  const folder = iteration ? join(REPOSITORY_ROOT, ITERATIONS_DIRECTORY, iteration) : '';
  if (!(iteration && existsSync(join(folder, 'README.md')))) {
    console.error(
      'Usage: pnpm iteration:test-report <iteration> [--base <ref>] — an iteration under iterations/',
    );
    return 1;
  }
  const status = parseIterationReadme(readFileSync(join(folder, 'README.md'), 'utf8')).get(
    'Status',
  );
  if (status === 'frozen') {
    console.error(`${iteration} is frozen — its report is part of the frozen record.`);
    return 1;
  }
  const ref = resolveBase({ base: values.base, cwd: REPOSITORY_ROOT });
  const changedFiles = changedInWorkingTree({ base: ref, cwd: REPOSITORY_ROOT });
  const graph = buildImportGraph(REPOSITORY_ROOT);
  const selection = selectTests({ changedFiles, repositoryRoot: REPOSITORY_ROOT, graph });
  const migrationFiles = changedFiles.filter((file) => file.startsWith('migrations/'));
  const base = mergeBase({ cwd: REPOSITORY_ROOT, ref });
  const tree = workingTreeHash(REPOSITORY_ROOT);
  // Each check is credited by a stamp that ran every file this change needs (or a full one).
  const checks = (Object.keys(STAMP_CHECKS) as StampCheck[]).map((check) => ({
    check,
    reuse: findReusableCheck({
      cwd: REPOSITORY_ROOT,
      check,
      base,
      tree,
      ...checkNeeds({
        check,
        selection,
        applicationRoleFiles: () =>
          applicationRoleTests({
            changedFiles,
            testFiles: graph.tests,
            select: (files) =>
              selectTests({ changedFiles: files, repositoryRoot: REPOSITORY_ROOT, graph }),
          }).files,
      }),
    }),
  }));
  const input = {
    iteration,
    date: localDate(),
    base: ref,
    changedFiles,
    allTests: graph.tests,
    selection,
    migrations:
      migrationFiles.length === 0
        ? null
        : mapMigrations({ migrations: migrationFiles, repositoryRoot: REPOSITORY_ROOT }),
    checks,
  };
  const reportPath = join(folder, TEST_REPORT_FILE);
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, renderTestReport(input));
  const logPath = join(REPOSITORY_ROOT, TEST_SELECTION_LOG);
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : null;
  writeFileSync(logPath, upsertLogRow({ log, iteration, row: renderLogRow(input) }));
  console.log(
    `Written: ${ITERATIONS_DIRECTORY}/${iteration}/${TEST_REPORT_FILE} and ${TEST_SELECTION_LOG}`,
  );
  for (const { check, reuse } of checks) {
    console.log(`  ${check}: ${reuse.reused ? 'green' : 'no green stamp'} — ${reuse.why}`);
  }
  return 0;
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}
