import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  resolveInstagramAnalyticsRange,
  validateInstagramAnalyticsQuery,
} from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.validator.js';

/** The field a refused value names, or `null` when it passed. */
function refusedField(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return (error as ValidationError).errors?.[0]?.field ?? 'unknown';
  }
}

describe('validateInstagramAnalyticsQuery (routes 182–184)', () => {
  it('defaults group_by to day and keeps an absent range absent', () => {
    expect(validateInstagramAnalyticsQuery({})).toEqual({
      from: undefined,
      to: undefined,
      groupBy: 'day',
    });
    expect(
      validateInstagramAnalyticsQuery({ from: '2026-11-01', to: '2026-11-29', group_by: 'month' }),
    ).toEqual({ from: '2026-11-01', to: '2026-11-29', groupBy: 'month' });
  });

  it('refuses a bad date, an unknown group_by and an unknown field', () => {
    expect(refusedField(() => validateInstagramAnalyticsQuery({ from: '2026-13-01' }))).toBe(
      'from',
    );
    expect(refusedField(() => validateInstagramAnalyticsQuery({ group_by: 'year' }))).toBe(
      'group_by',
    );
    expect(refusedField(() => validateInstagramAnalyticsQuery({ cursor: 'x' }))).not.toBeNull();
  });
});

describe('resolveInstagramAnalyticsRange (1.5, 1.9)', () => {
  const today = '2026-11-29';

  it('defaults to the last 30 days, today included', () => {
    expect(
      resolveInstagramAnalyticsRange({ query: { from: undefined, to: undefined }, today }),
    ).toEqual({
      from: '2026-10-31',
      to: '2026-11-29',
    });
    expect(
      resolveInstagramAnalyticsRange({ query: { from: undefined, to: '2026-11-10' }, today }),
    ).toEqual({ from: '2026-10-12', to: '2026-11-10' });
  });

  it('takes 13 months back exactly, never one day more', () => {
    expect(
      resolveInstagramAnalyticsRange({ query: { from: '2025-10-29', to: today }, today }).from,
    ).toBe('2025-10-29');
    expect(
      refusedField(() =>
        resolveInstagramAnalyticsRange({ query: { from: '2025-10-28', to: today }, today }),
      ),
    ).toBe('from');
  });

  it('refuses from after to, and a to past today', () => {
    expect(
      refusedField(() =>
        resolveInstagramAnalyticsRange({ query: { from: '2026-11-20', to: '2026-11-19' }, today }),
      ),
    ).toBe('from');
    expect(
      refusedField(() =>
        resolveInstagramAnalyticsRange({ query: { from: undefined, to: '2026-11-30' }, today }),
      ),
    ).toBe('to');
  });
});
