#!/usr/bin/env tsx
/**
 * `pnpm test:select` — the tests a change can affect, and why (the rules:
 * `tooling/vitest/test-selection.util.ts`).
 *
 * Usage:
 *   pnpm test:select                    # changes since the merge base with the upstream (else origin/<trunk>) + the working tree
 *   pnpm test:select --base <ref>       # another base
 *   pnpm test:select --files a.ts,b.md  # these files instead of git
 *   pnpm test:select --why              # every selected test and why it was selected
 *   pnpm test:select --json             # the whole selection as JSON
 *   pnpm test:select --run              # run it: the `fast` lane in one Vitest process, then
 *                                       # the database projects one at a time (`pnpm test`
 *                                       # when everything is selected)
 *   pnpm test:select --changed-only     # only the tests picked for the change: no always-run
 *                                       # tests, and nothing when everything is selected (the
 *                                       # full suite is the signal) — PR CI's early signal
 *   pnpm test:select --lane db-bound    # with --run: only that lane of tooling/vitest/lanes.ts —
 *                                       # its projects whole when everything is selected
 *   pnpm test:select --exclude <glob>   # leave out the tests that match (repeatable)
 *
 * It fails closed: git that cannot name the changes, like any selector error, selects everything.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git, resolveBase } from '@tooling/setup/common/git-environment.js';
import { parseCommandLine } from '@tooling/setup/common/script.js';
import { LANES, laneProjects, planLaneRuns } from '@tooling/vitest/lanes.js';
import {
  changedOnly,
  selectTests,
  type TestSelection,
  withoutTests,
} from '@tooling/vitest/test-selection.util.js';

const REPOSITORY_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const { values: commandLine } = parseCommandLine({
  args: process.argv.slice(2),
  options: {
    base: { type: 'string' },
    files: { type: 'string' },
    why: { type: 'boolean' },
    json: { type: 'boolean' },
    run: { type: 'boolean' },
    'changed-only': { type: 'boolean' },
    lane: { type: 'string' },
    exclude: { type: 'string', multiple: true },
  },
});

/** The changed files: `--files`, else everything since the merge base plus untracked files. */
function changedFiles(): string[] {
  const files = commandLine.files;
  if (files !== undefined) return files.split(',').map((file) => file.trim());
  const cwd = REPOSITORY_ROOT;
  const ref = resolveBase({ base: commandLine.base, cwd });
  const base = git({ args: ['merge-base', 'HEAD', ref], cwd });
  const tracked = git({ args: ['diff', '--name-only', '--no-renames', base], cwd });
  const untracked = git({ args: ['ls-files', '--others', '--exclude-standard'], cwd });
  return `${tracked}\n${untracked}`.split('\n').filter((file) => file.trim() !== '');
}

function select(): TestSelection {
  let selection: TestSelection;
  try {
    selection = selectTests({ changedFiles: changedFiles(), repositoryRoot: REPOSITORY_ROOT });
  } catch (error) {
    const reason = `cannot list the changed files, so everything runs: ${(error as Error).message}`;
    selection = { mode: 'all', reasons: [reason], projects: {}, why: {} };
  }
  if (commandLine['changed-only']) selection = changedOnly(selection);
  return withoutTests({ selection, globs: commandLine.exclude ?? [] });
}

function print(selection: TestSelection): void {
  console.log(`Test selection: ${selection.mode} — ${selection.reasons.join('; ')}`);
  if (!commandLine.why) return;
  for (const [project, tests] of Object.entries(selection.projects)) {
    console.log(`\n${project} (${tests.length})`);
    for (const test of tests) console.log(`  ${test} — ${(selection.why[test] ?? []).join('; ')}`);
  }
}

function vitest(args: string[]): number {
  console.log(
    `\n▶ vitest ${args.filter((arg) => !arg.includes('/')).join(' ')} (${args.filter((arg) => arg.includes('/')).length} files)`,
  );
  return (
    spawnSync('pnpm', ['exec', 'vitest', ...args], { cwd: REPOSITORY_ROOT, stdio: 'inherit' })
      .status ?? 1
  );
}

/**
 * Run the selection lane by lane, as `pnpm test` does; stop at the first failure. Everything
 * selected and no `--lane` → `pnpm test` (its coverage and lane reporting); with `--lane`, only
 * that lane's projects, whole ({@link planLaneRuns}).
 */
function run(selection: TestSelection): number {
  const onlyLane = commandLine.lane;
  if (selection.mode === 'all' && onlyLane === undefined) {
    return spawnSync('pnpm', ['test'], { cwd: REPOSITORY_ROOT, stdio: 'inherit' }).status ?? 1;
  }
  const runs = planLaneRuns({ mode: selection.mode, projects: selection.projects, onlyLane });
  if (runs === null) {
    console.error(`No lane ${onlyLane} — one of ${LANES.map((lane) => lane.name).join(', ')}.`);
    return 1;
  }
  for (const laneRun of runs) {
    const code = vitest([
      'run',
      ...laneRun.projects.flatMap((project) => ['--project', project]),
      ...laneRun.files,
    ]);
    if (code !== 0) return code;
  }
  const ranProjects = new Set(
    LANES.filter((lane) => onlyLane === undefined || lane.name === onlyLane).flatMap(laneProjects),
  );
  for (const [project, tests] of Object.entries(selection.projects)) {
    if (!ranProjects.has(project)) {
      console.log(
        `Not run here: ${project} (${tests.length} files) — ${onlyLane === undefined ? `its own pnpm test:${project}` : `outside the ${onlyLane} lane`}`,
      );
    }
  }
  return 0;
}

const selection = select();
if (commandLine.json) console.log(JSON.stringify(selection, null, 2));
else print(selection);
if (commandLine.run) process.exitCode = run(selection);
