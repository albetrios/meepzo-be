import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  earliestInsightDay,
  resolveInstagramInsightRange,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight-range.util.js';

const today = '2026-11-29';

describe('resolveInstagramInsightRange (routes-final § 1.5)', () => {
  it('defaults to the last 30 days ending today', () => {
    expect(resolveInstagramInsightRange({ from: undefined, to: undefined, today })).toEqual({
      from: '2026-10-31',
      to: today,
    });
  });

  it('keeps a valid range, to included', () => {
    expect(resolveInstagramInsightRange({ from: '2026-11-01', to: '2026-11-15', today })).toEqual({
      from: '2026-11-01',
      to: '2026-11-15',
    });
  });

  it('refuses from after to, a day past today and more than 13 months back (400 invalid_field)', () => {
    for (const range of [
      { from: '2026-11-20', to: '2026-11-10' },
      { from: undefined, to: '2026-11-30' },
      { from: '2025-10-28', to: undefined },
    ]) {
      expect(() => resolveInstagramInsightRange({ ...range, today })).toThrow(ValidationError);
    }
  });

  it('reaches back exactly 13 months', () => {
    expect(earliestInsightDay(today)).toBe('2025-10-29');
    expect(resolveInstagramInsightRange({ from: '2025-10-29', to: undefined, today }).from).toBe(
      '2025-10-29',
    );
  });
});
