`src/domains/app/sub-domains/instagram-analytics/`

# Instagram analytics

Parent: [App](../../app.overview.md)

## Purpose

Our own numbers of each Instagram account (feat-instagram-insights routes-final § 1, AN1–AN6):
`app.instagram_analytics_day_counts` — DMs sent, replies received, taps, emails and phones collected, new contacts,
team responses and their seconds, per day of the organization's time zone, per automation, broadcast and the post a
run started from — and the three reads over it: routes 182 (an account), 183 (an automation) and 184 (a broadcast).
ROUTE row R1 built the table, R4 the routes, R6 the adds in the source commits, R7 the one-time fill.

## Layout

- `instagram-analytics.schema.ts` — the table, split by month of `day_date`, kept 13 months; one row per account ×
  day × automation × broadcast × post × slot (`idx_instagram_analytics_day_counts_once`, NULLS NOT DISTINCT)
- `instagram-analytics.constants.ts` — the 8 slots, the keep time, the 13-month range, `group_by`, the counters
- `instagram-analytics.repository.ts` — the add (`addToToday`), the period reads, the organization's day, the fill
- `instagram-analytics.service.ts` — routes 182–184's read; `addAnalyticsDayCounts`, the `AnalyticsDayCountPort`
  the container wires; the organization's fill
- `instagram-analytics.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 182–184
- `queues/instagram-analytics-fill.job.schema.ts`, `workers/instagram-analytics-fill.processor.ts` — the one-time
  fill on `instagram-database-tasks` (WC-5); `pnpm ops:instagram-analytics-fill` adds one task per organization
- `__tests__/unit/` — the service, validator, serializer, the fill task and the table's database suite
- `__tests__/integration/` — routes 182–184 over HTTP

## Key invariants

- **Counted in the source commit (AN1, N-D3):** the contacts (a new contact), the run engine (a hello or follow tap,
  an email, a phone) and the conversation messages (her message, our sent DM, a team reply answering her) add through
  the channel-neutral `AnalyticsDayCountPort` (`app.channel-ports.ts`) in the commit that writes their own row — a
  rolled-back commit counts nothing, and each add rides that row's once-only write.
- **The organization's day (AN3, K4):** an add's day is `now()` in `tenancy.organizations.timezone`, read in the same
  statement; a read's range is the organization's days, `to` included, at most 13 months back, never past today.
- **Reads never call Meta and never scan a source (K1, K2):** they sum the day counts over a `generate_series` of
  periods — a period with nothing reads zeros; a week starts Monday.
- **The fill (AN4, N-D4)** rebuilds the days before today only, one account and one month at a time (the month's
  rows deleted, then rebuilt from the stored conversation messages (a year, no reactions), run events (90 days) and
  contacts — a rerun never counts twice, except a commit landing in the seconds right after an organization's midnight
  between a month's delete and insert), never before the table's first monthly part, each month in a unit of its own
  through the fill's own one-at-a-time limiter (never the shared Instagram database slots). Run it away from an
  organization's midnight.
- **A revoked account and a deleted automation still read** (1.10); a deleted broadcast is `404`.
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
