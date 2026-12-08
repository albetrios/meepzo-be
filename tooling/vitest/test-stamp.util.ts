/**
 * Green-run stamps (rule T-4, `fix-gate-test-reuse`): a test check that passed on a working tree is
 * recorded, and a later run of the same check skips itself when nothing it covers changed since.
 *
 * A stamp is `<git-dir>/<project>-test-stamps/<tree>.json` — per clone and per worktree, never
 * committed, so a commit cannot forge one. `<tree>` is the working tree's hash (tracked and
 * untracked files, ignored ones aside), taken when the run **starts**, so an edit made while it ran
 * is never credited. Each stamp lists its green checks ({@link STAMP_CHECKS}) with their scope:
 * `full` (the whole check) or `selected` (the selection for the change since `base`).
 *
 * Reuse is decided by the same rule that chose the tests: the files changed between the stamped
 * tree and the current one go through `selectTests`; the check is still proven when that selection
 * picks nothing in the check's projects (for SonarQube: when no code file changed). A `selected`
 * stamp counts only for the same base. Anything uncertain — a missing tree object, a selector error,
 * an unreadable stamp — reruns (fails closed). Ignored files (the machine-local env file) are not in
 * the hash: after changing local configuration, run with `--fresh`.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PROJECT_SLUG } from '@/shared/constants/project-identity.constants.js';
import { tryGit } from '@tooling/setup/common/git-environment.js';
import { selectTests, type TestSelection } from '@tooling/vitest/test-selection.util.js';

/** The checks a stamp records, and the Vitest projects each covers (`null`: every code file). */
export const STAMP_CHECKS = {
  'tests:fast': ['unit', 'property', 'global'],
  'tests:db-bound': ['unit-db', 'e2e', 'integration', 'security', 'performance'],
  'rls-role': ['e2e', 'integration'],
  sonar: null,
} as const satisfies Record<string, readonly string[] | null>;

/** A check a stamp can record. */
export type StampCheck = keyof typeof STAMP_CHECKS;

/** One green check on a stamped tree. */
export interface StampedCheck {
  scope: 'full' | 'selected';
  /** The merge-base commit a `selected` run measured its change from; null for `full`. */
  base: string | null;
  command: string;
  /**
   * The test files a `selected` run ran (sorted). A later selected run is credited only when every
   * file it needs is here — a filtered or smaller run never stands in for a bigger one.
   */
  files?: string[];
  /**
   * When this check's own lane started (the tree is hashed once, before the first lane), so
   * `recordedAt − startedAt` is the lane's duration; absent on stamps written without it.
   */
  startedAt?: string;
  recordedAt: string;
}

/** The stamp file of one working tree. */
export interface TestStamp {
  tree: string;
  head: string | null;
  checks: Partial<Record<StampCheck, StampedCheck>>;
}

/** Whether a check may be skipped, and why — printed by every caller. */
export type StampReuse =
  | { reused: true; tree: string; why: string; green: StampedCheck }
  | { reused: false; why: string };

const CODE_FILE =
  /^(?:src|tooling)\/.*\.(?:ts|mts|mjs|js|cjs)$|^(?:package\.json|pnpm-lock\.yaml|sonar-project\.properties)$|^tsconfig[^/]*\.json$/;
const STAMP_DIRECTORY = `${PROJECT_SLUG}-test-stamps`;
/** How many of the newest stamps a reuse check reads. */
const STAMPS_READ = 25;

function runGit(options: { cwd: string; args: string[]; indexFile?: string }): string | null {
  const result = tryGit({ args: options.args, cwd: options.cwd, indexFile: options.indexFile });
  return result.ok ? result.output.trim() : null;
}

/** The directory holding the stamps (`git rev-parse --git-path`), or null outside a repository. */
export function stampDirectory(cwd: string): string | null {
  const path = runGit({ cwd, args: ['rev-parse', '--git-path', STAMP_DIRECTORY] });
  return path === null ? null : resolve(cwd, path);
}

/**
 * The working tree's hash: every tracked and untracked (not ignored) file as it is on disk, written
 * through a copy of the index (its stat cache keeps this fast) so the real index is never touched.
 * Null on error.
 */
export function workingTreeHash(cwd: string): string | null {
  const index = join(tmpdir(), `${PROJECT_SLUG}-stamp-index-${process.pid}-${Date.now()}`);
  const realIndex = runGit({ cwd, args: ['rev-parse', '--git-path', 'index'] });
  if (realIndex !== null && existsSync(resolve(cwd, realIndex))) {
    copyFileSync(resolve(cwd, realIndex), index);
  }
  try {
    if (runGit({ cwd, args: ['add', '--all', '--', '.'], indexFile: index }) === null) return null;
    return runGit({ cwd, args: ['write-tree'], indexFile: index });
  } finally {
    rmSync(index, { force: true });
  }
}

/** The merge base of HEAD and `ref`, as the `selected` scope records it. Null on error. */
export function mergeBase(options: { cwd: string; ref: string }): string | null {
  return runGit({ cwd: options.cwd, args: ['merge-base', 'HEAD', options.ref] });
}

function readStamp(path: string): TestStamp | null {
  try {
    const stamp = JSON.parse(readFileSync(path, 'utf8')) as TestStamp;
    return typeof stamp.tree === 'string' && typeof stamp.checks === 'object' ? stamp : null;
  } catch {
    return null;
  }
}

/**
 * Record that `check` passed on `tree` (hashed when the run started; `startedAt` is the lane's own
 * start). Never throws: a stamp that cannot be written only means the next run reruns.
 */
export function recordGreenCheck(options: {
  cwd: string;
  tree: string | null;
  check: StampCheck;
  scope: 'full' | 'selected';
  base?: string | null;
  command: string;
  /** The test files a `selected` run ran; required for it to be credited later. */
  files?: readonly string[];
  startedAt?: string;
}): void {
  try {
    const directory = stampDirectory(options.cwd);
    if (!(directory && options.tree)) return;
    mkdirSync(directory, { recursive: true });
    const path = join(directory, `${options.tree}.json`);
    const stamp: TestStamp = (existsSync(path) && readStamp(path)) || {
      tree: options.tree,
      head: runGit({ cwd: options.cwd, args: ['rev-parse', '--verify', '--quiet', 'HEAD'] }),
      checks: {},
    };
    const previous = stamp.checks[options.check];
    if (previous?.scope === 'full' && options.scope === 'selected') return;
    stamp.checks[options.check] = {
      scope: options.scope,
      base: options.scope === 'full' ? null : (options.base ?? null),
      command: options.command,
      ...(options.scope === 'selected' ? { files: [...(options.files ?? [])].sort() } : {}),
      ...(options.startedAt === undefined ? {} : { startedAt: options.startedAt }),
      recordedAt: new Date().toISOString(),
    };
    writeFileSync(path, `${JSON.stringify(stamp, null, 2)}\n`);
  } catch {
    // A stamp is an optimisation; failing to write one only costs a rerun.
  }
}

/**
 * Whether `changedFiles` (between a stamped tree and now) leave `check` proven — pure.
 *
 * @remarks
 * Tests: proven when the selection for the changed files picks nothing in the check's projects
 * (`none`, or `selected` outside them); `all` is never proven. SonarQube: proven when no code
 * file, `package.json`, lockfile, `tsconfig*.json` or `sonar-project.properties` changed.
 */
export function stillProven(options: {
  check: StampCheck;
  changedFiles: readonly string[];
  selection: () => TestSelection;
}): { proven: boolean; why: string } {
  if (options.changedFiles.length === 0) return { proven: true, why: 'the same tree' };
  const projects = STAMP_CHECKS[options.check];
  if (projects === null) {
    const code = options.changedFiles.find((file) => CODE_FILE.test(file));
    return code
      ? { proven: false, why: `${code} changed since` }
      : { proven: true, why: `${options.changedFiles.length} non-code file(s) changed since` };
  }
  const selection = options.selection();
  if (selection.mode === 'all') return { proven: false, why: selection.reasons.join('; ') };
  const picked = projects.flatMap((project) => selection.projects[project] ?? []);
  return picked.length === 0
    ? {
        proven: true,
        why: `the ${options.changedFiles.length} file(s) changed since select no ${options.check} test`,
      }
    : {
        proven: false,
        why: `the change since selects ${picked.length} ${options.check} test file(s)`,
      };
}

/** A `selected` stamp covers a run on the same base whose every test file it ran. */
function coversFiles(options: {
  green: StampedCheck;
  base: string | null | undefined;
  files: readonly string[] | undefined;
}): boolean {
  const { green, base, files } = options;
  if (green.base === null || green.base !== base || files === undefined || !green.files) {
    return false;
  }
  const ran = new Set(green.files);
  return files.every((file) => ran.has(file));
}

/**
 * Find a stamp that still proves `check` on the current working tree (newest first). A `selected`
 * stamp counts only when `base` matches and it ran every file in `files` (the tests this run would
 * run; omitted → only a `full` stamp counts); `needsFull` accepts only `full` stamps.
 */
export function findReusableCheck(options: {
  cwd: string;
  check: StampCheck;
  base?: string | null;
  needsFull?: boolean;
  files?: readonly string[];
  tree?: string | null;
}): StampReuse {
  try {
    const directory = stampDirectory(options.cwd);
    if (!(directory && existsSync(directory))) return { reused: false, why: 'no stamp yet' };
    const current = options.tree === undefined ? workingTreeHash(options.cwd) : options.tree;
    if (!current) return { reused: false, why: 'the working tree cannot be hashed' };
    const files = readdirSync(directory)
      .filter((file) => file.endsWith('.json'))
      .map((file) => ({ file, modified: statSync(join(directory, file)).mtimeMs }))
      .sort((left, right) => right.modified - left.modified)
      .slice(0, STAMPS_READ);
    for (const { file } of files) {
      const stamp = readStamp(join(directory, file));
      const green = stamp?.checks[options.check];
      if (!(stamp && green)) continue;
      if (options.needsFull && green.scope !== 'full') continue;
      if (
        green.scope === 'selected' &&
        !coversFiles({ green, base: options.base, files: options.files })
      ) {
        continue;
      }
      const diff = runGit({
        cwd: options.cwd,
        args: ['diff', '--name-only', '--no-renames', stamp.tree, current],
      });
      if (diff === null) continue;
      const changedFiles = diff.split('\n').filter((line) => line.trim() !== '');
      const verdict = stillProven({
        check: options.check,
        changedFiles,
        selection: () => selectTests({ changedFiles, repositoryRoot: options.cwd }),
      });
      if (verdict.proven) {
        return {
          reused: true,
          tree: stamp.tree,
          green,
          why: `${options.check} green (${green.scope}, ${green.command}) on tree ${stamp.tree.slice(0, 12)} — ${verdict.why}`,
        };
      }
    }
    return { reused: false, why: `no green ${options.check} stamp covers this tree` };
  } catch (error) {
    return { reused: false, why: `stamp check failed, so it reruns: ${(error as Error).message}` };
  }
}
