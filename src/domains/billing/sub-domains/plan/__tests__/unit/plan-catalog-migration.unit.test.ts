/**
 * Policy test: the reference seed's plan catalog holds what the billing migrations write (routes-final
 * § 2.10 of change-plan-gates, § 1 PL1 of change-flowdm-no-limits — a fresh database (seed) and an
 * existing one (migrations) agree).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLANS,
  FREE_PLAN_FEATURES,
} from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';

const thisDirectoryPath = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(thisDirectoryPath, '..', '..', '..', '..', '..', '..', '..');

function readMigration(fileName: string): string {
  return readFileSync(path.join(projectRoot, 'migrations', fileName), 'utf8');
}

/** The one capture of `pattern` in `source`, failing loudly when the migration changed shape. */
function captureOnce({ source, pattern }: { source: string; pattern: RegExp }): string {
  const match = pattern.exec(source);
  expect(match, `pattern ${pattern} not found`).not.toBeNull();
  return match?.[1] ?? '';
}

const flowdmPlansMigration = readMigration('20261124060244_billing_flowdm_plans.sql');

/** Free's features as `20261124060244_billing_flowdm_plans.sql` wrote them (the `ELSE` branch). */
const flowdmFreeFeatures = JSON.parse(
  captureOnce({ source: flowdmPlansMigration, pattern: /ELSE '(\{.*\})'::jsonb/ }),
) as PlanFeatures;

/**
 * What one Free-switches migration does: the switches it merges in, the switches its re-run guard
 * skips on (`NOT … @> …`), and the plan names it updates.
 */
function readFreeSwitchesMigration(fileName: string) {
  const source = readMigration(fileName);
  return {
    fileName,
    mergedSwitches: JSON.parse(
      captureOnce({ source, pattern: /\|\| '(\{.*\})'::jsonb/ }),
    ) as Partial<PlanFeatures['feature_switches']>,
    guardSwitches: JSON.parse(captureOnce({ source, pattern: /@> '(\{.*\})'::jsonb/ })) as Partial<
      PlanFeatures['feature_switches']
    >,
    updatedPlanNames: captureOnce({ source, pattern: /WHERE name IN \(([^)]*)\)/ })
      .split(',')
      .map((name) => name.trim().replace(/^'|'$/g, '')),
  };
}

/** `broadcasts` and `segments` on (change-plan-gates P13). */
const segmentsBroadcastsMigration = readFreeSwitchesMigration(
  '20261126150200_billing_free_plan_segments_broadcasts.sql',
);
/** `multiple_public_reply_lines`, `message_versions`, `past_comments`, `extra_delay` on (change-flowdm-no-limits PL1). */
const replyLinesVersionsCommentsDelayMigration = readFreeSwitchesMigration(
  '20261208175602_billing_free_plan_reply_lines_versions_comments_delay.sql',
);
/** The Free-switches migrations, in the order they run. */
const freeSwitchesMigrations = [
  segmentsBroadcastsMigration,
  replyLinesVersionsCommentsDelayMigration,
];

describe('plan catalog — seed pinned to the migrations (change-plan-gates P13, P27; change-flowdm-no-limits PL1)', () => {
  it("Free's seed features equal what the migrations leave in the Free row", () => {
    let migratedFree: PlanFeatures = flowdmFreeFeatures;
    for (const { mergedSwitches } of freeSwitchesMigrations) {
      migratedFree = {
        ...migratedFree,
        feature_switches: { ...migratedFree.feature_switches, ...mergedSwitches },
      };
    }
    expect(FREE_PLAN_FEATURES).toEqual(migratedFree);
  });

  it('turns exactly broadcasts and segments on (change-plan-gates P13)', () => {
    expect(segmentsBroadcastsMigration.mergedSwitches).toEqual({
      broadcasts: true,
      segments: true,
    });
    expect(FREE_PLAN_FEATURES.feature_switches.broadcasts).toBe(true);
    expect(FREE_PLAN_FEATURES.feature_switches.segments).toBe(true);
  });

  it('turns exactly multiple_public_reply_lines, message_versions, past_comments and extra_delay on (change-flowdm-no-limits PL1)', () => {
    const fourOn = {
      multiple_public_reply_lines: true,
      message_versions: true,
      past_comments: true,
      extra_delay: true,
    };
    expect(replyLinesVersionsCommentsDelayMigration.mergedSwitches).toEqual(fourOn);
    expect(FREE_PLAN_FEATURES.feature_switches).toMatchObject(fourOn);
  });

  it('skips a row that already holds exactly the switches it writes, so a re-run changes nothing (change-flowdm-no-limits PL1)', () => {
    for (const { fileName, mergedSwitches, guardSwitches } of freeSwitchesMigrations) {
      expect(guardSwitches, fileName).toEqual(mergedSwitches);
    }
  });

  it("updates Free and the switched-off rows that carry Free's features, never Creator or Studio", () => {
    for (const { fileName, updatedPlanNames } of freeSwitchesMigrations) {
      expect([...updatedPlanNames].sort(), fileName).toEqual(['Free', 'Growth', 'Pro', 'Starter']);
      for (const plan of DEFAULT_PLANS) {
        expect(plan.features === FREE_PLAN_FEATURES, `${fileName}: ${plan.name}`).toBe(
          updatedPlanNames.includes(plan.name),
        );
      }
    }
  });
});
