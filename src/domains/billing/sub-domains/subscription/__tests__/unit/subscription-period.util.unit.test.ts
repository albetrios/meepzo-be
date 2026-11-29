import { describe, expect, it } from 'vitest';
import {
  addMonths,
  monthlyQuotaWindow,
  resolveQuotaPeriod,
} from '@/domains/billing/sub-domains/subscription/subscription-period.util.js';

/** Local-time Date (month is 0-indexed) so assertions match the util's local getters/setters. */
function localDate(year: number, monthIndex: number, day: number): Date {
  return new Date(year, monthIndex, day);
}

describe('addMonths', () => {
  it('clamps Jan 31 + 1 month to Feb 28 in a non-leap year (no month-end overflow)', () => {
    const result = addMonths({ base: localDate(2027, 0, 31), months: 1 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2027, 1, 28]);
  });

  it('clamps Jan 31 + 1 month to Feb 29 in a leap year', () => {
    const result = addMonths({ base: localDate(2028, 0, 31), months: 1 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2028, 1, 29]);
  });

  it('clamps Mar 31 + 1 month to Apr 30 (30-day target month)', () => {
    const result = addMonths({ base: localDate(2027, 2, 31), months: 1 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2027, 3, 30]);
  });

  it('preserves the day when the target month has enough days', () => {
    const result = addMonths({ base: localDate(2027, 0, 15), months: 1 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2027, 1, 15]);
  });

  it('rolls the year over for a December start', () => {
    const result = addMonths({ base: localDate(2027, 11, 31), months: 1 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2028, 0, 31]);
  });

  it('clamps Feb 29 + 12 months to Feb 28 of the following (non-leap) year', () => {
    const result = addMonths({ base: localDate(2028, 1, 29), months: 12 });
    expect([result.getFullYear(), result.getMonth(), result.getDate()]).toEqual([2029, 1, 28]);
  });

  it('does not mutate the input date', () => {
    const base = localDate(2027, 0, 31);
    addMonths({ base, months: 1 });
    expect([base.getFullYear(), base.getMonth(), base.getDate()]).toEqual([2027, 0, 31]);
  });
});

const utc = (iso: string): Date => new Date(iso);

describe('monthlyQuotaWindow (fix-dm-engine-hardening BP1, BP2)', () => {
  it('answers the window containing now, anchored on the anchor day', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-01-17T09:30:00Z'),
      now: utc('2026-11-27T12:00:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-17T09:30:00.000Z');
    expect(window.end.toISOString()).toBe('2026-12-17T09:30:00.000Z');
  });

  it('includes the start instant and excludes the end instant', () => {
    const anchor = utc('2026-01-17T00:00:00Z');
    expect(
      monthlyQuotaWindow({ anchor, now: utc('2026-11-17T00:00:00Z') }).start.toISOString(),
    ).toBe('2026-11-17T00:00:00.000Z');
    expect(
      monthlyQuotaWindow({ anchor, now: utc('2026-11-16T23:59:59.999Z') }).start.toISOString(),
    ).toBe('2026-10-17T00:00:00.000Z');
  });

  it('clamps a 31st anchor in shorter months, always from the anchor', () => {
    const anchor = utc('2026-01-31T00:00:00Z');
    const february = monthlyQuotaWindow({ anchor, now: utc('2026-03-10T00:00:00Z') });
    expect(february.start.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(february.end.toISOString()).toBe('2026-03-31T00:00:00.000Z');
    const april = monthlyQuotaWindow({ anchor, now: utc('2026-05-05T00:00:00Z') });
    expect(april.start.toISOString()).toBe('2026-04-30T00:00:00.000Z');
    expect(april.end.toISOString()).toBe('2026-05-31T00:00:00.000Z');
  });

  it('rolls forward past a stored period end without any webhook', () => {
    // A monthly subscription whose period ended on 17 Nov and whose renewal webhook is late.
    const window = monthlyQuotaWindow({
      anchor: utc('2026-10-17T00:00:00Z'),
      now: utc('2026-11-17T00:20:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-17T00:00:00.000Z');
  });

  it('gives a yearly subscription monthly windows from its period start', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-03-05T00:00:00Z'),
      now: utc('2026-11-27T00:00:00Z'),
    });
    expect(window.start.toISOString()).toBe('2026-11-05T00:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('answers the window before the anchor when now is earlier (clock skew)', () => {
    const window = monthlyQuotaWindow({
      anchor: utc('2026-11-27T12:00:00Z'),
      now: utc('2026-11-27T11:59:00Z'),
    });
    expect(window.end.toISOString()).toBe('2026-11-27T12:00:00.000Z');
  });
});

describe('resolveQuotaPeriod (fix-dm-engine-hardening BP1, D24)', () => {
  const organizationCreatedAt = utc('2025-06-09T08:00:00Z');
  const now = utc('2026-11-27T12:00:00Z');

  it('anchors on the subscription period start while it bills in cycles', () => {
    for (const status of ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID']) {
      const period = resolveQuotaPeriod({
        subscription: { status, current_period_start: utc('2026-11-20T00:00:00Z') },
        organizationCreatedAt,
        now,
        hadSubscription: false,
      });
      expect(period.source).toBe('subscription');
      // A window a subscription anchors always counts as having had one.
      expect(period.hadSubscription).toBe(true);
      expect(period.start.toISOString()).toBe('2026-11-20T00:00:00.000Z');
    }
  });

  it('anchors on the creation day without a billing subscription', () => {
    for (const subscription of [
      null,
      { status: 'CANCELED', current_period_start: utc('2026-11-20T00:00:00Z') },
      { status: 'INCOMPLETE', current_period_start: utc('2026-11-20T00:00:00Z') },
    ]) {
      for (const hadSubscription of [false, true]) {
        expect(
          resolveQuotaPeriod({ subscription, organizationCreatedAt, now, hadSubscription })
            .hadSubscription,
        ).toBe(hadSubscription);
      }
      const period = resolveQuotaPeriod({
        subscription,
        organizationCreatedAt,
        now,
        hadSubscription: false,
      });
      expect(period.source).toBe('signup');
      expect(period.start.toISOString()).toBe('2026-11-09T08:00:00.000Z');
      expect(period.end.toISOString()).toBe('2026-12-09T08:00:00.000Z');
    }
  });
});
