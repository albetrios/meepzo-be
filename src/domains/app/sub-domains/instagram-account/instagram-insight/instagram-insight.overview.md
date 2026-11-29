`src/domains/app/sub-domains/instagram-account/instagram-insight/`

# Instagram insight

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

Meta's numbers of a connected Instagram account (feat-instagram-insights routes-final § 2, IN1–IN7):
`app.instagram_insight_snapshots` — one row per day for the account and for each chosen post or reel, as Meta answered
— and the routes that read them. ROUTE row R2 built the table; R5 routes 185–187, the `insights` capability (route
153) and the optional `instagram_manage_insights` permission; R8 the daily snapshot that writes it. The ended stories'
numbers are the nested [`instagram-story-insight/`](instagram-story-insight/instagram-story-insight.overview.md).

## Layout

- `instagram-insight.schema.ts` — the table, split by month of `snapshot_date` (primary key `(id, snapshot_date)`):
  the account key, `subject` (`account` · `media`, Meta's media id exactly for `media`), Meta's `metrics` and the
  account's `demographics`, once per subject and day, the read index, RLS with the retention arm
- `instagram-insight.constants.ts` — subjects, Meta's metric names (⚠️ owner test NO1), the snapshot's post set, the
  13-month keep time, route 186's sorts and page
- `instagram-insight-range.util.ts` — the reads' range (organization's days, default 30, at most 13 months back)
- `instagram-insight-ranking.util.ts` — route 186's ranking and its keyset page
- `instagram-insight.repository.ts` — the organization's day, the series, the newest snapshot per post, the stored
  posts, the daily write's insert-or-refresh
- `instagram-insight.service.ts` — routes 185–187 and the daily write; "DMs started from this post" read through the
  `InstagramInsightDmsStartedReader` port (sub-domain 1's day counts)
- `instagram-insight.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 185–187, `meta.insights_status` beside the data
- `workers/` — the hourly sweep and one account's daily snapshot task on `instagram-tasks` (WC-1)
- `__tests__/unit/` — the table's database suite, the range, the ranking, the validator, the serializer, the service
  and the snapshot task
- `__tests__/integration/` — routes 185–187 over HTTP

## Key invariants

- **Reads never call Meta** (K1): numbers are as of the last snapshot, taken after the organization's day ends.
- **Once per subject and day:** the daily task writes every post's row and then the account's — the day's completion
  marker; a day already taken is never read from Meta again, a day Meta refused is tried again the next hour, a day
  still missing is a gap (IN2).
- **Without `instagram_manage_insights`** the task makes no call and the routes answer empty data with
  `meta.insights_status: permission_not_granted` and `meta.fix: reconnect` (§ 2.5).
- **Only Meta's code 190 breaks the account**; a post Meta refuses is left out; the audience fails open. The audience
  is Meta's over the last 30 days (`follower_demographics`' required `timeframe`, `last_30_days` — the snapshot's own
  post window; fix-instagram-automation-test-run R21, D26).
- **A post is Meta's media id** (`app.instagram_media` has no public id — as route 175, E-D13).
- **Retention:** monthly parts dropped by the shared partition upkeep after 13 months (K3).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only.
