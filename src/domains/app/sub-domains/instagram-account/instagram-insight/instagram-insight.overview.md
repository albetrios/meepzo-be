`src/domains/app/sub-domains/instagram-account/instagram-insight/`

# Instagram insight

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

Meta's numbers of a connected Instagram account (feat-instagram-insights routes-final § 2, IN1–IN7):
`app.instagram_insight_snapshots` — one row per day for the account and for each chosen post or reel, as Meta answered
— and the routes that read them. ROUTE row R2 built the table; R5 routes 185–187, the `insights` capability (route
153) and the optional `instagram_manage_insights` permission; R8 the daily snapshot that writes it.
change-instagram-ux-polish R2 added the refusal recorded on the account, the sweep's permission filter and the
catch-up of the account's missed days (routes-final § 2, IS1–IS6). The ended stories'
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
  posts, the daily write's insert-or-refresh, the catch-up's reads (the window's days with their bounds, the stored
  days, the oldest account day)
- `instagram-insight.service.ts` — routes 185–187, the daily write and the catch-up's missed days; "DMs started from
  this post" read through the `InstagramInsightDmsStartedReader` port (sub-domain 1's day counts)
- `instagram-insight.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 185–187, `meta.insights_status` beside the data
- `workers/` — the hourly sweep and one account's daily snapshot task on `instagram-tasks` (WC-1), its catch-up
  window `INSTAGRAM_INSIGHT_CATCH_UP_DAYS` and usage stop; a catch-up failing part-way is logged
  (`app.instagram_insight.catch_up_failed`) and the task still answers `taken` with the days filled so far
- `__tests__/unit/` — the table's database suite, the range, the ranking, the validator, the serializer, the service
  and the snapshot task
- `__tests__/integration/` — routes 185–187 over HTTP; the snapshot's refusal, reconnect, sweep and catch-up against
  the database

## Key invariants

- **Reads never call Meta** (K1): numbers are as of the last snapshot, taken after the organization's day ends.
- **Once per subject and day:** the daily task writes every post's row and then the account's — the day's completion
  marker; a day already taken is never read from Meta again, a day Meta was down for is tried again the next hour.
- **The account's missed days are filled** (ux-polish IS5, U-D8): after the day's rows, the same task reads the
  account's numbers of each missing day among the 7 ended days before today, later than its first snapshot, oldest
  first, each stored in its own unit — stopping at 80 % Meta usage, Meta down or a refusal; Meta answering no numbers
  stores nothing (the day stays "no data"). It rides the day's one successful task, so a day is tried at most once a
  day. A post's missed day stays "no data" — Meta gives post numbers as lifetime totals only (IS6).
- **Without `instagram_manage_insights`** the task makes no call and the routes answer empty data with
  `meta.insights_status: permission_not_granted` and `meta.fix: reconnect` (§ 2.5).
- **Meta refusing the permission is recorded** (ux-polish IS1): an `auth` refusal that is not code 190 removes
  `instagram_manage_insights` from the account's own list (`app.channel_accounts.scopes`, through
  `ChannelAccountService.recordFeaturePermissionRefused`), so route 153 says reconnect and the hourly sweep lists the
  account no more (IS4) until a reconnect clears the list (IS3).
- **Only Meta's code 190 breaks the account**; a post Meta refuses is left out; the audience fails open. The audience
  is Meta's over the last 30 days (`follower_demographics`' required `timeframe`, `last_30_days` — the snapshot's own
  post window; fix-instagram-automation-test-run R21, D26).
- **A post is Meta's media id** (`app.instagram_media` has no public id — as route 175, E-D13).
- **Retention:** monthly parts dropped by the shared partition upkeep after 13 months (K3).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only.
