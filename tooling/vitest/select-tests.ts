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
import { changedInWorkingTree, resolveBase } from '@tooling/setup/common/git-environment.js';
import { parseCommandLine } from '@tooling/setup/common/script.js';
import {
  type LaneRun,
  LANES,
  laneProjects,
  planLaneRuns,
  runLanesInOrder,
} from '@tooling/vitest/lanes.js';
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
  return changedInWorkingTree({ base: resolveBase({ base: commandLine.base, cwd }), cwd });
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
 * selected and no `--lane` → `pnpm test` (its coverage and lane reporting, and its own stamp per
 * lane — not recorded again here); with `--lane`, only that lane's projects, whole
 * ({@link planLaneRuns}). Each lane run here is stamped with its own start ({@link runLanesInOrder}).
 */
async function run(
  selection: TestSelection,
  stamps: ReturnType<typeof stampContext>,
): Promise<number> {
  const onlyLane = commandLine.lane;
  const scope = selection.mode === 'all' ? 'full' : 'selected';
  if (selection.mode === 'all' && onlyLane === undefined) {
    if (LANES.every((lane) => stamps.reused({ lane: lane.name, scope, files: [] }))) return 0;
    // `pnpm test` stamps each lane itself, with the lane's own start (fix-gate-follow-ups F-D5).
    return spawnSync('pnpm', ['test'], { cwd: REPOSITORY_ROOT, stdio: 'inherit' }).status ?? 1;
  }
  const runs = planLaneRuns({ mode: selection.mode, projects: selection.projects, onlyLane });
  if (runs === null) {
    console.error(`No lane ${onlyLane} — one of ${LANES.map((lane) => lane.name).join(', ')}.`);
    return 1;
  }
  const byLane = new Map<string, LaneRun[]>();
  for (const laneRun of runs)
    byLane.set(laneRun.lane, [...(byLane.get(laneRun.lane) ?? []), laneRun]);
  let failedCode = 0;
  const failed = await runLanesInOrder({
    lanes: byLane,
    runLane: ([lane, laneRuns]) => {
      const files = laneRuns.flatMap((laneRun) => laneRun.files);
      if (stamps.reused({ lane, scope, files })) return 'reused';
      for (const laneRun of laneRuns) {
        failedCode = vitest([
          'run',
          ...laneRun.projects.flatMap((project) => ['--project', project]),
          ...laneRun.files,
        ]);
        if (failedCode !== 0) return 'failed';
      }
      return 'green';
    },
    recordGreen: ([lane, laneRuns], startedAt) =>
      stamps.record({
        lane,
        scope,
        files: laneRuns.flatMap((laneRun) => laneRun.files),
        startedAt,
      }),
  });
  if (failed) return failedCode;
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

/** One lane's stamp question: its scope and the test files it runs (none: the whole lane). */
interface LaneStamp {
  lane: string;
  scope: 'full' | 'selected';
  files: readonly string[];
}

/** A lane to record green: its stamp question and when that lane started. */
interface LaneGreen extends LaneStamp {
  startedAt: string;
}

/**
 * The green-run stamps for this run (rule T-4): the tree is hashed before the selection is built,
 * so nothing changed in between is credited; a `selected` lane is credited for its merge base and
 * the files it ran only. `--files`, `--fresh`, `--changed-only` and `--exclude` runs neither read
 * nor write stamps — a filtered run never stands in for a whole one.
 */
function stampContext(): {
  reused: (stamp: LaneStamp) => boolean;
  record: (stamp: LaneGreen) => void;
} {
  const off =
    commandLine.fresh === true ||
    commandLine.files !== undefined ||
    commandLine['changed-only'] === true ||
    (commandLine.exclude?.length ?? 0) > 0;
  const tree = off ? null : workingTreeHash(REPOSITORY_ROOT);
  const base = off
    ? null
    : mergeBase({
        cwd: REPOSITORY_ROOT,
        ref: resolveBase({ base: commandLine.base, cwd: REPOSITORY_ROOT }),
      });
  const check = (lane: string) => `tests:${lane}` as StampCheck;
  return {
    reused: ({ lane, scope, files }) => {
      if (off || tree === null) return false;
      const reuse = findReusableCheck({
        cwd: REPOSITORY_ROOT,
        check: check(lane),
        base,
        needsFull: scope === 'full',
        files,
        tree,
      });
      console.log(
        reuse.reused ? `\n○ ${lane} lane reused — ${reuse.why}` : `\n▶ ${lane} lane — ${reuse.why}`,
      );
      return reuse.reused;
    },
    record: ({ lane, scope, files, startedAt }) => {
      if (off) return;
      recordGreenCheck({
        cwd: REPOSITORY_ROOT,
        tree,
        check: check(lane),
        scope,
        base,
        files,
        command: 'pnpm test:select --run',
        startedAt,
      });
    },
  };
}

// Stamps first: the tree is hashed before the selection reads it (rule T-4).
const stamps = commandLine.run ? stampContext() : null;
const selection = select();
if (commandLine.json) console.log(JSON.stringify(selection, null, 2));
else print(selection);
if (stamps) process.exitCode = await run(selection, stamps);
