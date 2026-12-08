import { resolveInstagramInsightRange } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight-range.util.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { instagramAnalyticsQueryDto } from './instagram-analytics.dto.js';
import type { InstagramAnalyticsQuery } from './instagram-analytics.types.js';

/**
 * Parses the query of routes 182–184 with the strict {@link instagramAnalyticsQueryDto}; throws
 * `ValidationError` (400, `errors[].field` = `from`, `to`, `group_by` or the unknown field's name).
 */
export function validateInstagramAnalyticsQuery(query: unknown): InstagramAnalyticsQuery {
  const parsed = parseWithSchema({ schema: instagramAnalyticsQueryDto, data: query ?? {} });
  return { from: parsed.from, to: parsed.to, groupBy: parsed.group_by };
}

/**
 * The range one read answers (routes-final § 1.5, § 1.9): `to` defaults to the organization's today,
 * `from` to 29 days before `to` (30 days in all); `400 invalid_field` when `from` is after `to`, `to` is
 * past today, or `from` is more than 13 months before today — the insights' one range rule
 * (`resolveInstagramInsightRange`), shared with routes 185–188.
 *
 * @remarks
 * Pure: `today` is the organization's (`YYYY-MM-DD`). ISO dates compare as strings.
 */
export function resolveInstagramAnalyticsRange({
  query,
  today,
}: {
  query: Pick<InstagramAnalyticsQuery, 'from' | 'to'>;
  today: string;
}): { from: string; to: string } {
  return resolveInstagramInsightRange({ from: query.from, to: query.to, today });
}
