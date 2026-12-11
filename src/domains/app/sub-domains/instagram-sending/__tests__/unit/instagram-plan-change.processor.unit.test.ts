import { describe, expect, it } from 'vitest';
import { isWeakerPlanStop } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-plan-change.processor.js';

/**
 * The plan-change task's lane wake (WC-37): which plan-stop moves leave an account's lanes freer.
 * Moved here with change-flowdm-no-limits R3, when its earlier home — the channel-account plan-stop
 * util test — went with the util (CAC3).
 */
describe('isWeakerPlanStop (WC-37)', () => {
  it('wakes only when a stop ended — a stop holds, none does not (change-flowdm-no-limits IS7)', () => {
    expect(isWeakerPlanStop({ from: 'plan_ended', to: null })).toBe(true);
    expect(isWeakerPlanStop({ from: 'plan_downgrade', to: null })).toBe(true);
    // A held `plan_limit` drained by the month wake (release 1, IS6).
    expect(isWeakerPlanStop({ from: 'plan_limit', to: null })).toBe(true);
    expect(isWeakerPlanStop({ from: null, to: 'plan_ended' })).toBe(false);
    expect(isWeakerPlanStop({ from: null, to: null })).toBe(false);
    // One stop for another holds the lanes alike: no stop ranks below another any more.
    expect(isWeakerPlanStop({ from: 'plan_ended', to: 'plan_limit' })).toBe(false);
    expect(isWeakerPlanStop({ from: 'plan_limit', to: 'plan_ended' })).toBe(false);
    expect(isWeakerPlanStop({ from: 'plan_ended', to: 'plan_downgrade' })).toBe(false);
  });
});
