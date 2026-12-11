/**
 * Policy test: the reference seed's plan catalog holds what the billing migrations write (routes-final
 * § 2.10 of change-plan-gates, § 1 PL1 of change-flowdm-no-limits, § 1 of change-billing-and-team —
 * a fresh database (seed) and an existing one (migrations) agree), prices included.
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

const planPricesMigration = readMigration('20261209111158_billing_plan_prices.sql');

/** A price as `name currency CYCLE amount`, so seed and migration rows compare as plain strings. */
function priceKey({
  name,
  currency,
  billingCycle,
  amount,
}: {
  name: string;
  currency: string;
  billingCycle: string;
  amount: string;
}): string {
  return `${name} ${currency} ${billingCycle} ${Number(amount).toFixed(2)}`;
}

/** The seed's prices in one currency, as {@link priceKey}s. */
function seedPriceKeys(currency: string): string[] {
  return DEFAULT_PLANS.flatMap((plan) =>
    plan.prices
      .filter((price) => price.currency === currency)
      .map((price) =>
        priceKey({
          name: plan.name,
          currency,
          billingCycle: price.billing_cycle,
          amount: price.amount,
        }),
      ),
  ).sort();
}

describe('plan prices — seed pinned to the prices migration (change-billing-and-team D1, D2)', () => {
  it("the seed's INR prices are exactly the INR rows the migration inserts", () => {
    const valuesBlock = captureOnce({
      source: planPricesMigration,
      pattern: /VALUES\s*((?:\s*\('[A-Za-z]+', '(?:MONTHLY|YEARLY)', [0-9.]+\),?)+)/,
    });
    const migratedInr = [
      ...valuesBlock.matchAll(/\('([A-Za-z]+)', '(MONTHLY|YEARLY)', ([0-9.]+)\)/g),
    ]
      .map(([, name, billingCycle, amount]) =>
        priceKey({ name: name!, currency: 'INR', billingCycle: billingCycle!, amount: amount! }),
      )
      .sort();
    expect(migratedInr).toEqual([
      'Creator INR MONTHLY 2499.00',
      'Creator INR YEARLY 23988.00',
      'Studio INR MONTHLY 6799.00',
      'Studio INR YEARLY 64788.00',
    ]);
    expect(seedPriceKeys('INR')).toEqual(migratedInr);
  });

  it("the seed's USD prices of Free, Creator and Studio are the plans columns the migration copies", () => {
    const insertedPlans = [
      ...flowdmPlansMigration.matchAll(
        /generate_series\(1, 21\)\), '([A-Za-z]+)', ([0-9.]+), ([0-9.]+), 'USD'/g,
      ),
    ];
    expect(insertedPlans.map(([, name]) => name)).toEqual(['Free', 'Creator', 'Studio']);
    // The migration copies only a price above zero (Free gets none).
    const copiedUsd = insertedPlans
      .flatMap(([, name, monthly, yearly]) => [
        { name: name!, billingCycle: 'MONTHLY', amount: monthly! },
        { name: name!, billingCycle: 'YEARLY', amount: yearly! },
      ])
      .filter((price) => Number(price.amount) > 0)
      .map((price) => priceKey({ ...price, currency: 'USD' }))
      .sort();
    const seedUsd = seedPriceKeys('USD').filter((key) => /^(Free|Creator|Studio) /.test(key));
    expect(seedUsd).toEqual(copiedUsd);
    expect(DEFAULT_PLANS.find((plan) => plan.name === 'Free')?.prices).toEqual([]);
  });

  it('copies a USD price only above zero, with its Stripe price, and inserts INR without one', () => {
    expect(planPricesMigration).toMatch(/WHERE price_monthly > 0/);
    expect(planPricesMigration).toMatch(/WHERE price_yearly > 0/);
    expect(planPricesMigration).toMatch(/stripe_price_monthly_id AS stripe_price_id/);
    expect(planPricesMigration).toMatch(/SELECT id, 'INR', inr_billing_cycle, inr_amount, NULL/);
  });
});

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
