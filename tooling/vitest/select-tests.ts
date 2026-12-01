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
 *   pnpm test:select --run --fresh      # ignore the green-run stamps (rule T-4: a lane green on a
 *                                       # tree the change since cannot reach is skipped)
 *
 * It fails closed: git that cannot name the changes, like any selector error, selects everything.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { git, resolveBase } from '@tooling/setup/common/git-environment.js';
import { parseCommandLine } from '@tooling/setup/common/script.js';
import { type LaneRun, LANES, laneProjects, planLaneRuns } from '@tooling/vitest/lanes.js';
import {
  findReusableCheck,
  mergeBase,
  recordGreenCheck,
  type StampCheck,
  workingTreeHash,
} from '@tooling/vitest/test-stamp.util.js';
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
    fresh: { type: 'boolean' },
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
  const stamps = stampContext(selection);
  if (selection.mode === 'all' && onlyLane === undefined) {
    if (LANES.every((lane) => stamps.reused(lane.name))) return 0;
    const code =
      spawnSync('pnpm', ['test'], { cwd: REPOSITORY_ROOT, stdio: 'inherit' }).status ?? 1;
    if (code === 0) for (const lane of LANES) stamps.record(lane.name);
    return code;
  }
  const runs = planLaneRuns({ mode: selection.mode, projects: selection.projects, onlyLane });
  if (runs === null) {
    console.error(`No lane ${onlyLane} — one of ${LANES.map((lane) => lane.name).join(', ')}.`);
    return 1;
  }
  const byLane = new Map<string, LaneRun[]>();
  for (const laneRun of runs)
    byLane.set(laneRun.lane, [...(byLane.get(laneRun.lane) ?? []), laneRun]);
  for (const [lane, laneRuns] of byLane) {
    if (stamps.reused(lane)) continue;
    for (const laneRun of laneRuns) {
      const code = vitest([
        'run',
        ...laneRun.projects.flatMap((project) => ['--project', project]),
        ...laneRun.files,
      ]);
      if (code !== 0) return code;
    }
    stamps.record(lane);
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

/**
 * The green-run stamps for this run (rule T-4): the tree is hashed before any test starts; a
 * `selected` run is credited for its merge base only; `--files` runs and `--fresh` neither read
 * nor write stamps.
 */
function stampContext(selection: TestSelection): {
  reused: (lane: string) => boolean;
  record: (lane: string) => void;
} {
  const off = commandLine.fresh === true || commandLine.files !== undefined;
  const tree = off ? null : workingTreeHash(REPOSITORY_ROOT);
  const base = off
    ? null
    : mergeBase({
        cwd: REPOSITORY_ROOT,
        ref: resolveBase({ base: commandLine.base, cwd: REPOSITORY_ROOT }),
      });
  const scope = selection.mode === 'all' ? 'full' : 'selected';
  const check = (lane: string) => `tests:${lane}` as StampCheck;
  return {
    reused: (lane) => {
      if (off || tree === null) return false;
      const reuse = findReusableCheck({
        cwd: REPOSITORY_ROOT,
        check: check(lane),
        base,
        needsFull: scope === 'full',
        tree,
      });
      console.log(
        reuse.reused ? `\n○ ${lane} lane reused — ${reuse.why}` : `\n▶ ${lane} lane — ${reuse.why}`,
      );
      return reuse.reused;
    },
    record: (lane) => {
      if (off) return;
      recordGreenCheck({
        cwd: REPOSITORY_ROOT,
        tree,
        check: check(lane),
        scope,
        base,
        command: 'pnpm test:select --run',
      });
    },
  };
}

const selection = select();
if (commandLine.json) console.log(JSON.stringify(selection, null, 2));
else print(selection);
if (commandLine.run) process.exitCode = run(selection);
