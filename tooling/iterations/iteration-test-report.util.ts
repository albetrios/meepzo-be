/**
 * The test report of an iteration (rule T-8, `fix-gate-test-reuse`): how its tests were chosen and
 * how they went, written at Close into `plans/test-report.md`, plus one row in the running log
 * `docs/reference/testing/test-selection-log.md` — so the selection rules can be checked and tuned
 * across iterations.
 *
 * Built from the selection for the iteration's change (`selectTests`, the migration mapping) and the
 * green-run stamps that cover the current working tree (`tooling/vitest/test-stamp.util.ts`).
 * Pure apart from what the caller hands in: the CLI (`tooling/iterations/test-report.ts`) gathers it.
 */
import { LANES, laneProjects } from '@tooling/vitest/lanes.js';
import type { MigrationMapping } from '@tooling/vitest/migration-selection.util.js';
import type { TestSelection } from '@tooling/vitest/test-selection.util.js';
import type { StampCheck, StampReuse } from '@tooling/vitest/test-stamp.util.js';

/**
 * What a stamp must cover for `check` to count as green for this change: everything selected → a
 * `full` stamp; otherwise the files the check would run (the lane's selected files, or the
 * application-role plan) — a `selected` stamp counts only when it ran them all (rule T-4).
 */
export function checkNeeds(options: {
  check: StampCheck;
  selection: TestSelection;
  applicationRoleFiles: () => string[];
}): { needsFull: boolean; files: string[] } {
  const { check, selection } = options;
  if (selection.mode === 'all' || check === 'sonar') return { needsFull: true, files: [] };
  if (check === 'rls-role') return { needsFull: false, files: options.applicationRoleFiles() };
  const lane = LANES.find((candidate) => `tests:${candidate.name}` === check);
  const files = lane
    ? laneProjects(lane).flatMap((project) => selection.projects[project] ?? [])
    : [];
  return { needsFull: false, files };
}

/** The running log, one row per iteration. */
export const TEST_SELECTION_LOG = 'docs/reference/testing/test-selection-log.md';

/** The report inside an iteration. */
export const TEST_REPORT_FILE = 'plans/test-report.md';

/** Iterations opened on or after this date need a test report and a log row to freeze. */
export const TEST_REPORT_REQUIRED_FROM = '2026-12-01';

/** Everything the report is built from. */
export interface TestReportInput {
  iteration: string;
  date: string;
  base: string;
  changedFiles: readonly string[];
  allTests: readonly string[];
  selection: TestSelection;
  migrations: MigrationMapping | null;
  checks: ReadonlyArray<{ check: StampCheck; reuse: StampReuse }>;
}

/** The rule a selection reason names (its leading words). */
const RULES: ReadonlyArray<[RegExp, string]> = [
  [/^the changed test itself/, 'the changed test'],
  [/^next to /, 'next to the changed code'],
  [/^imports /, 'imports the changed code'],
  [/^loads /, 'loads a container that wires it'],
  [/^boots the app/, 'boots the app in a touched area'],
  [/^mentions /, 'names the changed path'],
  [/^reads migrations/, 'reads the migrations'],
  [/^names table /, 'names a changed table'],
  [/^reads every /, 'reads every source / test file'],
  [/^always run/, 'always run'],
];

function ruleOf(reason: string): string {
  return RULES.find(([pattern]) => pattern.test(reason))?.[1] ?? 'other';
}

/** The area a file belongs to: `<domain>/<sub-domain>`, `<domain>`, `tests/<suite>`, or its root. */
export function areaOfFile(path: string): string {
  const parts = path.split('/');
  if (parts[0] === 'src' && parts[1] === 'domains') {
    return parts[3] === 'sub-domains' && parts[4] ? `${parts[2]}/${parts[4]}` : (parts[2] ?? 'src');
  }
  if (parts[0] === 'src' && parts[1] === 'tests') return `tests/${parts[2] ?? ''}`;
  if (parts[0] === 'src') return parts.length > 2 ? (parts[1] ?? 'src') : 'src';
  return parts[0] ?? path;
}

/** The kind of a changed file, for "What changed". */
export function kindOfChange(path: string): string {
  if (path.startsWith('migrations/')) return 'Migrations';
  if (path.startsWith('iterations/')) return 'Iteration records';
  if (
    /\.test\.(?:ts|mts|mjs)$/.test(path) ||
    path.includes('/__tests__/') ||
    path.startsWith('src/tests/')
  ) {
    return 'Tests';
  }
  if (path.endsWith('.md') || path.startsWith('docs/')) return 'Docs';
  if (path.startsWith('src/domains/')) return 'Domain code';
  if (/^src\/(?:shared|infrastructure|core)\//.test(path) || /^src\/[^/]+\.ts$/.test(path)) {
    return 'Shared code';
  }
  if (path.startsWith('tooling/') || path.startsWith('agent-os/') || path.startsWith('.husky/')) {
    return 'Tooling and agent-os';
  }
  return 'Other';
}

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

function minutes(green: { startedAt?: string; recordedAt: string }): string {
  if (!green.startedAt) return '—';
  const span = (Date.parse(green.recordedAt) - Date.parse(green.startedAt)) / 60_000;
  return Number.isFinite(span) && span >= 0 ? `${span.toFixed(1)} min` : '—';
}

/** Counts of selected tests by area, and of every test by area. */
function areaCounts(
  input: TestReportInput,
): Array<{ area: string; selected: number; total: number }> {
  const selected = new Set(Object.values(input.selection.projects).flat());
  const everything = input.selection.mode === 'all';
  const byArea = new Map<string, { selected: number; total: number }>();
  for (const test of input.allTests) {
    const area = areaOfFile(test);
    const counts = byArea.get(area) ?? { selected: 0, total: 0 };
    counts.total += 1;
    if (everything || selected.has(test)) counts.selected += 1;
    byArea.set(area, counts);
  }
  return [...byArea]
    .map(([area, counts]) => ({ area, ...counts }))
    .sort((a, b) => a.area.localeCompare(b.area));
}

/** The selected / total line: `412 of 1,509 (27 %)`, or `all 1,509`. */
export function selectedOfTotal(input: TestReportInput): string {
  const total = input.allTests.length;
  if (input.selection.mode === 'all') return `all ${total.toLocaleString('en-US')}`;
  const count = Object.values(input.selection.projects).flat().length;
  const share = total === 0 ? 0 : Math.round((count / total) * 100);
  return `${count.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} (${share} %)`;
}

/** `plans/test-report.md` — six sections (iterations/CLAUDE.md › Close). */
export function renderTestReport(input: TestReportInput): string {
  const lines: string[] = [];
  const push = (...more: string[]) => lines.push(...more);
  push(
    `# Test report — ${input.iteration}`,
    '',
    `Generated by \`pnpm iteration:test-report ${input.iteration}\` on ${input.date} · change measured from \`${input.base}\` (the working tree since its merge base) · rules T-1–T-9 (\`docs/reference/testing/testing-conventions.md\` › Selecting the affected tests).`,
    '',
    '## 1. What changed',
    '',
    `${input.changedFiles.length} file(s).`,
    '',
    '| Kind | Files |',
    '| --- | --- |',
  );
  const kinds = new Map<string, string[]>();
  for (const file of input.changedFiles)
    kinds.set(kindOfChange(file), [...(kinds.get(kindOfChange(file)) ?? []), file]);
  for (const [kind, files] of [...kinds].sort(([a], [b]) => a.localeCompare(b))) {
    const shown = files
      .slice(0, 12)
      .map((file) => `\`${file}\``)
      .join(', ');
    push(`| ${kind} | ${files.length}: ${shown}${files.length > 12 ? ', …' : ''} |`);
  }
  if (input.migrations) {
    push(
      '',
      input.migrations.kind === 'mapped'
        ? `Migrations by domain: ${input.migrations.tables.map((table) => `\`${table}\``).join(', ')} → ${input.migrations.schemaFiles.map((file) => `\`${file}\``).join(', ')}.`
        : `Migrations: everything runs — ${input.migrations.reason}.`,
    );
  }

  push('', '## 2. How the tests were chosen', '');
  push(
    `Selection: **${input.selection.mode}** — ${selectedOfTotal(input)} test files. ${input.selection.reasons.map(cell).join('; ')}.`,
  );
  if (input.selection.mode === 'selected') {
    push('');
    const byRule = new Map<string, number>();
    for (const reasons of Object.values(input.selection.why)) {
      for (const rule of new Set(reasons.map(ruleOf)))
        byRule.set(rule, (byRule.get(rule) ?? 0) + 1);
    }
    push('| Rule | Test files it selected |', '| --- | --- |');
    for (const [rule, count] of [...byRule].sort((a, b) => b[1] - a[1]))
      push(`| ${rule} | ${count} |`);
    push('', '| Project | Files |', '| --- | --- |');
    for (const [project, tests] of Object.entries(input.selection.projects))
      push(`| ${project} | ${tests.length} |`);
  }

  const areas = areaCounts(input);
  const changedAreas = new Set(input.changedFiles.map(areaOfFile));
  push('', '## 3. Notable picks', '');
  if (input.selection.mode !== 'selected') {
    push(`None to single out — the selection is ${input.selection.mode}.`);
  } else {
    const notable = areas.filter((row) => row.selected > 0 && !changedAreas.has(row.area));
    if (notable.length === 0) push('None — every selected area has a changed file.');
    else {
      push(
        'Areas with no changed file that still ran, and the rule that picked them:',
        '',
        '| Area | Selected / total | Why |',
        '| --- | --- | --- |',
      );
      for (const row of notable) {
        const rules = new Map<string, number>();
        for (const [test, reasons] of Object.entries(input.selection.why)) {
          if (areaOfFile(test) !== row.area) continue;
          for (const rule of new Set(reasons.map(ruleOf)))
            rules.set(rule, (rules.get(rule) ?? 0) + 1);
        }
        const top = [...rules].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';
        push(`| ${row.area} | ${row.selected} / ${row.total} | ${top} |`);
      }
    }
  }

  push('', '## 4. Skipped, and why', '');
  const skipped = areas.filter((row) => row.selected === 0);
  if (input.selection.mode === 'all') push('Nothing — everything was selected.');
  else if (skipped.length === 0) push('No whole area was skipped.');
  else {
    push(
      `${skipped.reduce((sum, row) => sum + row.total, 0)} test files in ${skipped.length} areas: nothing changed there, and no changed file is imported, booted or named by their tests.`,
      '',
      '| Area | Test files |',
      '| --- | --- |',
    );
    for (const row of skipped) push(`| ${row.area} | ${row.total} |`);
  }

  push(
    '',
    '## 5. Results',
    '',
    'The green-run stamps that cover this working tree (rule T-4):',
    '',
    '| Check | Result | Scope | Command | Duration | Tree |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const { check, reuse } of input.checks) {
    if (reuse.reused) {
      push(
        `| ${check} | green | ${reuse.green.scope} | \`${reuse.green.command}\` | ${minutes(reuse.green)} | \`${reuse.tree.slice(0, 12)}\` — ${cell(reuse.why)} |`,
      );
    } else {
      push(`| ${check} | **no green stamp** | — | — | — | ${cell(reuse.why)} |`);
    }
  }

  push('', '## 6. Where the selection could be tuned', '');
  const tuning: string[] = [];
  if (input.selection.mode === 'all') {
    tuning.push(
      `Everything ran: ${input.selection.reasons.join('; ')}. If that file's change could not reach most tests, say so in this iteration's log row — a narrower rule needs that evidence.`,
    );
  } else if (input.selection.mode === 'selected') {
    const alwaysOnly = Object.values(input.selection.why).filter((reasons) =>
      reasons.every((reason) => ruleOf(reason) === 'always run'),
    ).length;
    const total = Object.values(input.selection.projects).flat().length;
    tuning.push(
      `${alwaysOnly} of ${total} selected files ran only as always-run (security, cross-domain e2e, global policies, scanners).`,
    );
  }
  const missing = input.checks.filter(({ reuse }) => !reuse.reused).map(({ check }) => check);
  if (missing.length > 0)
    tuning.push(
      `No green stamp for ${missing.join(', ')} on this tree — run them before the freeze, or say in the log why not.`,
    );
  tuning.push(
    "Misses: CI's `pnpm test:selector-misses` lists any failing test the selection would have skipped; each becomes a fixture in `tooling/vitest/selector-fixtures.json` and a line in the log.",
  );
  for (const line of tuning) push(`- ${line}`);
  push('');
  return lines.join('\n');
}

/** The log row of an iteration. */
export function renderLogRow(input: TestReportInput): string {
  const green = input.checks
    .map(({ check, reuse }) =>
      reuse.reused ? `${check} ${reuse.green.scope} ${minutes(reuse.green)}` : `${check} —`,
    )
    .join(' · ');
  const why = cell(input.selection.reasons[0] ?? '');
  return `| ${input.date} | \`${input.iteration}\` | ${input.changedFiles.length} | ${selectedOfTotal(input)} | ${input.selection.mode} — ${why} | ${green} | none known |`;
}

/** The log's header, for a log that does not exist yet. */
export const LOG_HEADER = `# Test selection log

One row per frozen iteration, written by \`pnpm iteration:test-report <iteration>\` at Close (rule T-8). Read it to
tune the selection: a **miss** (a failure a later run caught that this selection skipped) becomes a new rule or an
escalation entry, and a fixture in \`tooling/vitest/selector-fixtures.json\`; a **waste** (a full run a change could not
need) becomes a narrower rule. Record each rule change here with its evidence. The rules:
[testing-conventions.md › Selecting the affected tests](testing-conventions.md#selecting-the-affected-tests).

| Date | Iteration | Changed files | Selected / total | Mode — why | Checks (scope, duration) | Misses |
| --- | --- | --- | --- | --- | --- | --- |
`;

/** The log with `row` in place of the iteration's earlier row, or appended. */
export function upsertLogRow(options: {
  log: string | null;
  iteration: string;
  row: string;
}): string {
  const log = options.log ?? LOG_HEADER;
  const lines = log.replace(/\n+$/, '').split('\n');
  const index = lines.findIndex(
    (line) => line.startsWith('| ') && line.includes(`\`${options.iteration}\``),
  );
  if (index === -1) {
    const lastRow = lines.reduce(
      (last, line, position) => (line.startsWith('| ') ? position : last),
      -1,
    );
    lines.splice(lastRow + 1, 0, options.row);
  } else {
    lines[index] = options.row;
  }
  return `${lines.join('\n')}\n`;
}
