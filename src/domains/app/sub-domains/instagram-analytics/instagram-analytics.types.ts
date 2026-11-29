import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramAnalyticsGroupBy } from './instagram-analytics.constants.js';

/** The validated query of routes 182–184: the range as asked (absent → the default) and its grouping. */
export interface InstagramAnalyticsQuery {
  /** `YYYY-MM-DD`, or absent for the default range. */
  from: string | undefined;
  /** `YYYY-MM-DD`, included, or absent for today. */
  to: string | undefined;
  groupBy: InstagramAnalyticsGroupBy;
}

/** Whose numbers one read asks for (routes 182–184): an account, an automation or a broadcast, by public id. */
export type InstagramAnalyticsTarget =
  | { kind: 'channel_account'; channelAccountPublicId: string }
  | { kind: 'automation'; automationPublicId: string }
  | { kind: 'broadcast'; broadcastPublicId: string };

/** One read's input: the caller's organization scope, whose numbers and the query. */
export interface InstagramAnalyticsReadInput {
  scope: OrganizationPrincipalDatabaseScope;
  target: InstagramAnalyticsTarget;
  query: InstagramAnalyticsQuery;
}

/** The numbers of a period or the whole range (§ 1.6). */
export interface InstagramAnalyticsNumbersOutput {
  dms_sent: number;
  replies_received: number;
  links_tapped: number;
  emails_collected: number;
  phones_collected: number;
  new_contacts: number;
  responses: number;
  /** Total response seconds ÷ responses, rounded; `null` with no response. */
  average_response_seconds: number | null;
}

/** One period of the series: its first day and its numbers. */
export interface InstagramAnalyticsPeriodOutput extends InstagramAnalyticsNumbersOutput {
  /** `YYYY-MM-DD` — the day, the week's Monday or the month's 1st. */
  period_start: string;
}

/** The analytics object (§ 1.6): the range, the totals and the series. */
export interface InstagramAnalyticsOutput {
  range: {
    from: string;
    to: string;
    time_zone: string;
    group_by: InstagramAnalyticsGroupBy;
  };
  totals: InstagramAnalyticsNumbersOutput;
  series: InstagramAnalyticsPeriodOutput[];
}
