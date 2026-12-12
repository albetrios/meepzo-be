import { describe, expect, it } from 'vitest';
import { buildPlanRefusal } from '@/domains/billing/sub-domains/entitlement/entitlement-refusal.util.js';
import { ForbiddenError } from '@/shared/errors/index.js';

/** The body parts the error handler serializes from a refusal (status, key, params, reason, fields). */
function body(error: ForbiddenError) {
  return {
    statusCode: error.statusCode,
    messageKey: error.messageKey,
    messageParams: error.messageParams,
    reason: error.reason,
    fields: error.fields,
  };
}

/**
 * The one plan refusal builder (change-plan-gates EN5, ENC4, P7): each reason answers exactly the
 * body the code answers today, no plan id (P7). The month refusal left with the DM month limit, the
 * account refusal `plan_account_limit` with the account cap and `seat_limit_reached` with the seat
 * limit (change-flowdm-no-limits EN6): two reasons remain, both 403.
 */
describe('buildPlanRefusal (EN5)', () => {
  it('organization_read_only: 403 with grace_ends_at and upgrade_required', () => {
    const error = buildPlanRefusal({
      reason: 'organization_read_only',
      graceEndsAt: new Date('2026-12-10T00:00:00.000Z'),
    });
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(body(error)).toEqual({
      statusCode: 403,
      messageKey: 'errors:organizationReadOnly',
      messageParams: undefined,
      reason: 'organization_read_only',
      fields: { grace_ends_at: '2026-12-10T00:00:00.000Z', upgrade_required: true },
    });
    expect(
      buildPlanRefusal({ reason: 'organization_read_only', graceEndsAt: null }).fields,
    ).toEqual({ grace_ends_at: null, upgrade_required: true });
  });

  it('plan_lacks_feature: 403 with the switch as feature and upgrade_required', () => {
    const error = buildPlanRefusal({ reason: 'plan_lacks_feature', feature: 'broadcasts' });
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(body(error)).toEqual({
      statusCode: 403,
      messageKey: 'errors:planLacksFeature',
      messageParams: undefined,
      reason: 'plan_lacks_feature',
      fields: { feature: 'broadcasts', upgrade_required: true },
    });
  });

  it('never names a plan id (P7)', () => {
    const refusals = [
      buildPlanRefusal({ reason: 'organization_read_only', graceEndsAt: null }),
      buildPlanRefusal({ reason: 'plan_lacks_feature', feature: 'segments' }),
    ];
    for (const refusal of refusals) {
      expect(JSON.stringify(refusal.fields)).not.toMatch(/pln_|plan_id/);
    }
  });
});
