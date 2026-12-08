import type { AnalyticsDayCountValues } from '@/domains/app/app.channel-ports.js';
import type { InstagramAnalyticsGroupBy } from './instagram-analytics.constants.js';
import type { InstagramAnalyticsPeriodRow } from './instagram-analytics.repository.js';
import type {
  InstagramAnalyticsNumbersOutput,
  InstagramAnalyticsOutput,
} from './instagram-analytics.types.js';

/** The numbers of summed counters (§ 1.6): the counters, and the average response from the seconds. */
function numbersOf(values: AnalyticsDayCountValues): InstagramAnalyticsNumbersOutput {
  return {
    dms_sent: values.dms_sent,
    replies_received: values.replies_received,
    links_tapped: values.links_tapped,
    emails_collected: values.emails_collected,
    phones_collected: values.phones_collected,
    new_contacts: values.new_contacts,
    responses: values.responses,
    average_response_seconds:
      values.responses === 0 ? null : Math.round(values.response_seconds_total / values.responses),
  };
}

/** The counters of every period added up. */
function sumPeriods(periods: readonly InstagramAnalyticsPeriodRow[]): AnalyticsDayCountValues {
  const total: AnalyticsDayCountValues = {
    dms_sent: 0,
    replies_received: 0,
    links_tapped: 0,
    emails_collected: 0,
    phones_collected: 0,
    new_contacts: 0,
    responses: 0,
    response_seconds_total: 0,
  };
  for (const period of periods) {
    total.dms_sent += period.dms_sent;
    total.replies_received += period.replies_received;
    total.links_tapped += period.links_tapped;
    total.emails_collected += period.emails_collected;
    total.phones_collected += period.phones_collected;
    total.new_contacts += period.new_contacts;
    total.responses += period.responses;
    total.response_seconds_total += period.response_seconds_total;
  }
  return total;
}

/**
 * Maps one read's periods to the analytics object (feat-instagram-insights routes-final § 1.6): the
 * range with the organization's time zone, the totals over the range and one series entry per
 * period (zeros included, so a chart has no gaps — 1.10). Pure; never fails.
 */
export function serializeInstagramAnalytics({
  periods,
  from,
  to,
  time_zone,
  group_by,
}: {
  periods: readonly InstagramAnalyticsPeriodRow[];
  from: string;
  to: string;
  time_zone: string;
  group_by: InstagramAnalyticsGroupBy;
}): InstagramAnalyticsOutput {
  return {
    range: { from, to, time_zone, group_by },
    totals: numbersOf(sumPeriods(periods)),
    series: periods.map((period) => ({ period_start: period.periodStart, ...numbersOf(period) })),
  };
}
