import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateChangePlan,
  validateCreateSubscription,
} from '@/domains/billing/sub-domains/subscription/subscription.validator.js';

describe('subscription.validator', () => {
  it('validateCreateSubscription accepts plan and billing_cycle', () => {
    expect(validateCreateSubscription({ plan_id: 'plan-1', billing_cycle: 'monthly' })).toEqual({
      plan_id: 'plan-1',
      billing_cycle: 'monthly',
    });
  });

  it('validateChangePlan accepts plan_id', () => {
    expect(validateChangePlan({ plan_id: 'plan-pro' })).toEqual({ plan_id: 'plan-pro' });
  });

  it('validateCreateSubscription throws for invalid billing_cycle', () => {
    expect(() => validateCreateSubscription({ plan_id: 'p', billing_cycle: 'weekly' })).toThrow(
      ValidationError,
    );
  });

  describe('the old fields accepted and ignored for one release (change-flowdm-no-limits D13, AC-48)', () => {
    it('validateCreateSubscription accepts is_trial (true or false)', () => {
      for (const isTrial of [true, false]) {
        expect(
          validateCreateSubscription({ plan_id: 'p', billing_cycle: 'monthly', is_trial: isTrial }),
        ).toMatchObject({ plan_id: 'p', billing_cycle: 'monthly' });
      }
    });

    it('validateCreateSubscription still refuses any other unknown field', () => {
      expect(() =>
        validateCreateSubscription({ plan_id: 'p', billing_cycle: 'monthly', trial_days: 7 }),
      ).toThrow(ValidationError);
    });

    it('validateChangePlan still refuses any other unknown field', () => {
      expect(() => validateChangePlan({ plan_id: 'p', billing_cycle: 'yearly' })).toThrow(
        ValidationError,
      );
    });
  });
});
