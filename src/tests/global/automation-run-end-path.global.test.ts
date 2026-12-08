/**
 * Policy: a run ends one way (fix-dm-engine-hardening AU1, AUC1, F31) — `AutomationRunService.endRun`
 * is the only writer of a run's ended status (`completed`, `failed`, `cancelled`), so every end
 * deletes its open-run key, writes its event and log and fires the end hook in one commit.
 *
 * - Only the run repository updates `app.automation_runs` (Drizzle or raw SQL), outside tests and
 *   seeds.
 * - The repository's end writers (`writeEnd` and the three bulk cancels) are called only inside the
 *   run service's `endRun` / `endOneRun`.
 * - The repository's plain `update` refuses an ended status at runtime (its DB test,
 *   `automation-run-wait-expiry-duty.db.unit.test.ts`).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PROJECT_ROOT = process.cwd();
const RUN_FOLDER = 'src/domains/app/sub-domains/automation/automation-run';
const RUN_REPOSITORY = `${RUN_FOLDER}/automation-run.repository.ts`;
const RUN_SERVICE = `${RUN_FOLDER}/automation-run.service.ts`;

/** The repository methods that write a run's ended status. */
const END_WRITERS = [
  'writeEnd',
  'cancelOpenRunsOfAutomation',
  'cancelOpenRunsOfContact',
  'cancelExpiredWaitingRuns',
] as const;

/** The service methods allowed to call {@link END_WRITERS}. */
const END_PATH_METHODS = ['endRun', 'endOneRun'] as const;

/** Every runtime `.ts` file under `src/` (tests and seeds left out). */
function runtimeFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === 'seed' ? [] : runtimeFiles(path);
    }
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

/** The text of a class method declared at two-space indentation, up to the next member. */
function methodBody({ source, name }: { source: string; name: string }): string {
  const start = source.search(new RegExp(`\\n  (?:private )?async ${name}\\(`));
  if (start < 0) throw new Error(`method ${name} not found`);
  const rest = source.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}(?:\/\*\*|(?:private |public )?(?:async )?[a-zA-Z]+\()/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('Policy: a run ends only through endRun (AU1)', () => {
  const files = runtimeFiles(join(PROJECT_ROOT, 'src')).map((path) => ({
    path: relative(PROJECT_ROOT, path),
    source: readFileSync(path, 'utf8'),
  }));

  it('only the run repository updates app.automation_runs', () => {
    const writers = files
      .filter(
        ({ source }) =>
          /\.update\(automation_runs\)/.test(source) ||
          /UPDATE\s+app\.automation_runs\b/i.test(source),
      )
      .map(({ path }) => path);
    expect(writers).toEqual([RUN_REPOSITORY]);
  });

  it('calls the end writers only from the run service’s end path', () => {
    const service = files.find(({ path }) => path === RUN_SERVICE)?.source ?? '';
    const allowed = END_PATH_METHODS.map((name) => methodBody({ source: service, name })).join(
      '\n',
    );
    const callPattern = new RegExp(`\\.runs\\.(${END_WRITERS.join('|')})\\(`, 'g');
    const offenders = files.flatMap(({ path, source }) => {
      if (path === RUN_REPOSITORY) return [];
      const calls = [...source.matchAll(callPattern)].map(([call]) => call);
      if (path !== RUN_SERVICE) return calls.map((call) => `${path}: ${call}`);
      const allowedCalls = [...allowed.matchAll(callPattern)].length;
      return calls.length === allowedCalls ? [] : [`${path}: an end writer outside endRun`];
    });
    expect(offenders).toEqual([]);
    // The end path really uses every writer (the list stays honest).
    for (const writer of END_WRITERS) {
      expect(allowed).toContain(`.runs.${writer}(`);
    }
  });
});
