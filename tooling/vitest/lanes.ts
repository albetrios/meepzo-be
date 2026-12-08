/**
 * Lane definitions for the parallel test driver (`run-parallel.ts`).
 *
 * Split out of the driver so tests can read the lanes without importing that
 * module — `run-parallel.ts` invokes `main()` at import time, so importing it
 * from a test would spawn the whole test matrix recursively.
 */

/** One vitest invocation: a named set of CLI args, optionally run project-by-project. */
type Lane = {
  name: string;
  args: string[];
  /** Run the lane one project per Vitest process, in order, so one local Postgres serves one process at a time. */
  serial?: boolean;
};

export type { Lane };

export const LANES: Lane[] = [
  /**
   * Parallel-safe: pure-unit, property, global — files run concurrently inside Vitest.
   * No shared Postgres cleanup.
   */
  {
    name: 'fast',
    args: ['run', '--project', 'unit', '--project', 'property', '--project', 'global'],
  },
  /**
   * DB-bound: unit-db, e2e, integration, security, performance — one process at a time, after
   * `fast`, so a single local Postgres is never driven by two processes at once. Every worker runs
   * on its own database; e2e and integration run their files in parallel
   * (`tooling/vitest/worker-databases.ts`).
   */
  {
    name: 'db-bound',
    args: [
      'run',
      '--project',
      'unit-db',
      '--project',
      'e2e',
      '--project',
      'integration',
      '--project',
      'security',
      '--project',
      'performance',
    ],
    serial: true,
  },
];

/** The projects a lane runs, in its `--project` order. */
export function laneProjects(lane: Lane): string[] {
  return lane.args.filter((_, index) => lane.args[index - 1] === '--project');
}

/** One Vitest invocation of a lane run: its projects and the test files (none = the whole projects). */
export interface LaneRun {
  lane: string;
  projects: string[];
  files: string[];
}

/**
 * The Vitest invocations behind `pnpm test:select --run [--lane <lane>]`, lane by lane in order.
 *
 * @remarks
 * A `selected` selection runs each lane's selected files; an `all` selection runs each lane's
 * projects whole, so `--lane db-bound` after a green fast lane runs only the database projects
 * instead of `pnpm test` (rule T-5, `fix-gate-test-reuse`). A serial lane runs one project per
 * invocation. `null` means no lane has that name.
 */
export function planLaneRuns({
  mode,
  projects,
  onlyLane,
  lanes = LANES,
}: {
  mode: 'all' | 'selected' | 'none';
  projects: Record<string, string[]>;
  onlyLane?: string | undefined;
  lanes?: readonly Lane[];
}): LaneRun[] | null {
  const chosen = onlyLane === undefined ? lanes : lanes.filter((lane) => lane.name === onlyLane);
  if (chosen.length === 0) return null;
  if (mode === 'none') return [];
  const runs: LaneRun[] = [];
  for (const lane of chosen) {
    const inLane = laneProjects(lane).filter(
      (project) => mode === 'all' || (projects[project]?.length ?? 0) > 0,
    );
    const groups = lane.serial ? inLane.map((project) => [project]) : [inLane];
    for (const group of groups) {
      if (group.length === 0) continue;
      const files = mode === 'all' ? [] : group.flatMap((project) => projects[project] ?? []);
      runs.push({ lane: lane.name, projects: group, files });
    }
  }
  return runs;
}

/** How one lane of a run ended: run and green, reused from a stamp (nothing ran), or failed. */
export type LaneOutcome = 'green' | 'reused' | 'failed';

/**
 * Runs lanes in order, stops at the first failure, and records each lane that ran green with the
 * moment that lane started — not the run's start (`fix-gate-follow-ups`).
 *
 * @remarks
 * The tree a stamp names is hashed once by the caller, before the first lane; only the lane's
 * `startedAt` is taken here, so a stamp's `recordedAt − startedAt` is that lane's own duration in
 * the iteration test report. A reused lane is not recorded again. Returns the lane that failed, or
 * `null` when none did. `now` is injectable for tests.
 */
export async function runLanesInOrder<LaneItem>({
  lanes,
  runLane,
  recordGreen,
  now = () => new Date(),
}: {
  lanes: Iterable<LaneItem>;
  runLane: (lane: LaneItem) => LaneOutcome | Promise<LaneOutcome>;
  recordGreen: (lane: LaneItem, startedAt: string) => void;
  now?: () => Date;
}): Promise<LaneItem | null> {
  for (const lane of lanes) {
    const startedAt = now().toISOString();
    const outcome = await runLane(lane);
    if (outcome === 'failed') return lane;
    if (outcome === 'green') recordGreen(lane, startedAt);
  }
  return null;
}
