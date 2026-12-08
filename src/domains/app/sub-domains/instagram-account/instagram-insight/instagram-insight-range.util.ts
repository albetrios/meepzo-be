import { fieldValidationError } from '@/shared/errors/validation.error.js';
import {
  INSTAGRAM_INSIGHTS_DEFAULT_RANGE_DAYS,
  INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS,
} from '@/shared/constants/instagram.constants.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';

/** A day range of the organization's calendar: `from` and `to` as `YYYY-MM-DD`, `to` included. */
export interface InstagramInsightDayRange {
  from: string;
  to: string;
}

/** A `YYYY-MM-DD` day as the UTC midnight of that calendar day (pure date arithmetic, no time zone). */
function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The calendar day of a UTC midnight as `YYYY-MM-DD`. */
function dayText(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/** `day` moved by `days` calendar days. */
export function addCalendarDays({ day, days }: { day: string; days: number }): string {
  return dayText(new Date(dayStart(day).getTime() + days * MILLISECONDS_PER_DAY));
}

/** The first day a read may reach: today less {@link INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS} months. */
export function earliestInsightDay(today: string): string {
  const start = dayStart(today);
  start.setUTCMonth(start.getUTCMonth() - INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS);
  return dayText(start);
}

/**
 * The insights reads' range (feat-instagram-insights routes-final § 1.5, § 2.8): the given `from` /
 * `to` (dates of the organization's time zone, `to` included), by default the last
 * {@link INSTAGRAM_INSIGHTS_DEFAULT_RANGE_DAYS} days ending today.
 *
 * @remarks
 * - **Algorithm:** a missing `to` is today; a missing `from` is `to` less 29 days. Then three checks,
 *   in order: `from` after `to`, a day after today, a day before {@link earliestInsightDay}.
 * - **Failure modes:** `400 invalid_field` (`ValidationError`) on `from` or `to` — the three checks.
 * - **Side effects:** none; pure. `today` is the organization's, read by the caller.
 */
export function resolveInstagramInsightRange({
  from,
  to,
  today,
}: {
  from: string | undefined;
  to: string | undefined;
  /** Today in the organization's time zone, `YYYY-MM-DD`. */
  today: string;
}): InstagramInsightDayRange {
  const resolvedTo = to ?? today;
  const resolvedFrom =
    from ?? addCalendarDays({ day: resolvedTo, days: 1 - INSTAGRAM_INSIGHTS_DEFAULT_RANGE_DAYS });
  if (resolvedFrom > resolvedTo) {
    throw fieldValidationError({
      field: 'from',
      messageKey: 'errors:validation.insightRangeOrder',
    });
  }
  if (resolvedTo > today) {
    throw fieldValidationError({ field: 'to', messageKey: 'errors:validation.insightRangeFuture' });
  }
  if (resolvedFrom < earliestInsightDay(today)) {
    throw fieldValidationError({
      field: 'from',
      messageKey: 'errors:validation.insightRangeTooOld',
      messageParams: { months: INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS },
    });
  }
  return { from: resolvedFrom, to: resolvedTo };
}
