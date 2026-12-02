import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_OUTCOME_REASONS,
  AUTOMATION_OUTCOMES,
} from '@/domains/app/sub-domains/automation-outcome/automation-outcome.constants.js';

/** The newest migration that states `chk_automation_outcome_day_counts_reason`. */
function newestReasonCheck(): string {
  const directory = join(process.cwd(), 'migrations');
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(join(directory, name), 'utf8'))
    .filter((text) => text.includes('chk_automation_outcome_day_counts_reason CHECK'));
  const text = files.at(-1) ?? '';
  const start = text.indexOf('chk_automation_outcome_day_counts_reason CHECK');
  return text.slice(
    start,
    text.indexOf('CONSTRAINT chk_automation_outcome_day_counts_slot', start),
  );
}

/** The quoted values of one `IN (…)` list. */
function quoted(list: string): string[] {
  return [...list.matchAll(/'([a-z_]*)'/g)].map((match) => match[1] ?? '');
}

/**
 * The outcome reasons (feat-automation-health AO2, AOC2): the migration's per-outcome reason CHECK
 * takes exactly {@link AUTOMATION_OUTCOME_REASONS} — so a reason added to a source list without a
 * migration fails here, not in a send's commit.
 */
describe('Policy: the outcome reason CHECK matches AUTOMATION_OUTCOME_REASONS', () => {
  it('states one arm per reason list, with the outcomes that share it', () => {
    const check = newestReasonCheck();
    expect(check).not.toBe('');
    const arms = [
      ...check.matchAll(/\(outcome IN \(([^)]*)\) AND reason (= ''|IN \(([^)]*)\))\)/g),
    ];
    const allowed = new Map<string, string[]>();
    for (const [, outcomes = '', , reasons] of arms) {
      for (const outcome of quoted(outcomes)) {
        allowed.set(outcome, reasons === undefined ? [] : quoted(reasons));
      }
    }
    expect([...allowed.keys()].sort()).toEqual([...AUTOMATION_OUTCOMES].sort());
    for (const outcome of AUTOMATION_OUTCOMES) {
      expect(allowed.get(outcome), outcome).toEqual([...AUTOMATION_OUTCOME_REASONS[outcome]]);
    }
  });

  it('keeps every reason within the column (varchar 48) and lowercase snake_case', () => {
    for (const reasons of Object.values(AUTOMATION_OUTCOME_REASONS)) {
      for (const reason of reasons) {
        expect(reason.length).toBeLessThanOrEqual(48);
        expect(reason).toMatch(/^[a-z_]+$/);
      }
    }
  });
});
