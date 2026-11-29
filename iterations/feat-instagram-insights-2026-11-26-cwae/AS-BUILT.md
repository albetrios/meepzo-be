# feat-instagram-insights-2026-11-26-cwae — as built

Baseline: none · KICKOFF.md approved 2026-11-27 (N-D11) · kicked off 2026-11-29 under the user's /goal, after
`feat-instagram-engage-2026-11-26-suzw` froze

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `app.instagram_analytics_day_counts` (§ 1.3, ANC1): monthly parts by `day_date`, 13 months, upkeep entry, FORCE RLS + retention arm; unique on `coalesce(...)` keys; read indexes | `instagram-analytics.schema.ts` + migration `20261129100000_app_instagram_analytics_day_counts.sql`: no `id`; split by month on `day_date`; unique `idx_instagram_analytics_day_counts_once (organization_id, channel_account_id, day_date, automation_id, broadcast_id, instagram_media_id, slot) NULLS NOT DISTINCT` (the upsert target and route 182's read); partial indexes automation / broadcast / media; CHECKs slot 0–7, the Meta id pattern, counts ≥ 0; organization CASCADE, account `(organization_id, channel_account_id)` RESTRICT; FORCE RLS + the retention arm in USING only; parts 13 months back (the fill's reach) and 3 ahead, DEFAULT part. `app.fn_create_monthly_partitions` re-created to take a **date** split key (as the daily maker already does — lane B's body, moved here at the merge so this migration's parts can be made); `fn_manage_time_partitions` gains the `month` entry; `APP_PARTITION_UPKEEP_SPECS` entry with the insights' shared `INSTAGRAM_INSIGHTS_KEEP_DAYS` (396 after the month ends, 13 months). Registries: FORCE-RLS list, scope map, the WITH CHECK retention list, the composite-key gate, the id-less RLS list (isolation in `instagram-sending-rls.security.test.ts`); "ten" → "thirteen" time-split tables | (a) the unique is `NULLS NOT DISTINCT` on the plain columns, not `coalesce(automation_id, 0)`…; (b) no separate `(organization_id, channel_account_id, day_date)` index — the unique's prefix serves it; (c) the keep time is the insights' one constant (396 days), not a year | (a) a partitioned table's unique index cannot rest on expressions, and `ON CONFLICT` needs plain columns — same semantics; (b) no duplicate prefix index (be-sql-design-guard); (c) one keep time for every insights table (reuse, principle #3) | agent-os · AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R2 | `app.instagram_insight_snapshots` (§ 2.3): monthly by `snapshot_date`, 13 months, upkeep entry, FORCE RLS, `igis` | `instagram-insight/instagram-insight.schema.ts` + migration `20261129200000_app_instagram_insights.sql`: PK `(id, snapshot_date)`, unique public id, once index `(org, account, subject, coalesce(instagram_media_id,''), snapshot_date)`, read index `(org, account, subject, snapshot_date DESC)`; CHECKs subject, media ↔ subject, the Meta id pattern, metrics an object, demographics only on `account`; account key RESTRICT; FORCE RLS + the retention arm in USING only; ±3 month parts + DEFAULT. `fn_manage_time_partitions` re-created on top of `20261129100000` with all three new month entries. Upkeep spec (`INSTAGRAM_INSIGHTS_KEEP_DAYS`). `igis` prefix; FORCE-RLS list, scope map, RLS matrix pair, retention security list, composite-key gate | `instagram_media_id` is **Meta's media id** (VARCHAR, digits, no key) — planned: our media row | `app.instagram_media` has no public id (as E-D13), the day counts key posts by Meta's id, and a snapshot outlives a stored post | [N-D12](plans/decisions.md) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R3 | `app.instagram_story_insights` (§ 2.3): monthly by `received_at`, 13 months, `igsi` | `instagram-story-insight.schema.ts` + the same migration: PK `(id, received_at)`, unique public id, once index `(org, account, instagram_story_id, received_at)` (its prefix serves the once look-up), keyset `(org, account, received_at DESC, id DESC)`; CHECKs story id pattern, metrics an object; FORCE RLS + the retention arm; parts + DEFAULT; upkeep spec | (a) route 188's keyset is `received_at`, not `story_posted_at`; (b) `permalink`, `media_type`, `story_posted_at` are nullable, filled at insert from the stored story (`app.instagram_media`) when we have one; (c) no separate look-up index | (a) `story_posted_at` is nullable (the webhook carries no time — N-D7 forbids a Meta read); a keyset on a nullable column breaks; (b) N-D7; (c) the once index's prefix covers it (index hygiene) | AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R4 | Routes 182–184 (§ 1.7–1.9): `instagram-account:read`, team only, `from`/`to`/`group_by`, totals + series with zero days, 404s, 400 `invalid_field` | `instagram-analytics/` controller, service, routes (literal paths, tag `Instagram analytics` — new, en + es + tag order), dto (strict; `calendarDateSchema`; `group_by` default `day`), validator (`resolveInstagramAnalyticsRange` → the insights' one range rule `resolveInstagramInsightRange`: default the last 30 days, `from` ≤ `to`, `to` ≤ today, ≥ today − 13 months, field-named 400 with the `validation.insightRange*` messages), serializer (`average_response_seconds` rounded, `null` with no response), types; one unit (organization → `assertTeamOrganizationForRead` → subject → the organization's day and time zone → range → periods); the read is a `generate_series` of periods LEFT JOINed to the summed rows (zeros, week from Monday). Revoked account reads; deleted automation reads (`findByPublicIdIncludingDeleted`); deleted broadcast 404. `automationNotFoundError` / `broadcastNotFoundError` exported from their services (reuse). Catalog JSONs, response map + schema, query-schema map, wiring list, rate-limit allowlist (plain reads), authz-runtime list; `docs/routes.txt` | none in shape. (c) `range.time_zone` is the organization's IANA zone; (d) a week's series entry counts only the asked days of a partial week; (e) the range's 400s carry the insights' messages (one range rule with routes 185–188) | (c), (d) not stated in routes-final — the natural reading of § 1.6 / § 1.5; (e) reuse (principle #3) | AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R5 | Routes 185–188, route 153's `insights`, the optional `instagram_manage_insights` | `instagram-insight/` (constants, types, dto, validator, serializer, range util, ranking util, repository, service, controller, routes, overview) — routes 185–187; nested `instagram-story-insight/` — route 188. All `instagram-account:read`, tag `Instagram account`, global limiter (allowlist). `meta.insights_status` + `meta.fix` (`reconnect`) beside the data; without the permission empty data. Range: `from`/`to` organization days, default 30, ≤ 13 months, ≤ today (`400` `from`/`to`). Capability `insights` in `CHANNEL_FEATURE_KEYS` with `permission: META_INSIGHTS_PERMISSION`, `planSwitch: null` (N-D1) — `ChannelFeatureRequirement.planSwitch` widened to `PlanFeatureKey \| null`. `InstagramAccountService.findAccountHistoryAccess` (a revoked account still reads, § 2.5). "DMs started from this post" (186–187) reads the analytics day counts through the port `InstagramInsightDmsStartedReader`, implemented by `InstagramAnalyticsService` (`sumDmsStartedByMedia`, `listDmsStartedByDay` over `instagram_media_id`). i18n en + es: `validation.insightRange{Order,TooOld,Future}`, noun `Instagram media`. Catalogs, OpenAPI response map (+ insights meta), query map, path label, authz / rate-limit / route lists, wiring test | (a) route 187's `{instagram_media_id}` is Meta's media id (digits), not our media row's public id; (b) 186 / 188 page with `after`, not `cursor`; (c) 186's ranking is computed in memory over the bounded candidate set (≤ 1,000 snapshotted posts ∪ posts that started DMs) with a keyset cursor `(rank_value, media id)` | (a) no public id on `app.instagram_media` (E-D13's reason); (b) every list route (E-D13); (c) the rank value spans two tables | (a) [N-D12](plans/decisions.md); (b), (c) AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R6 | WC-4: one upsert-increment per event in the commit that writes it — send result save (`dms_sent`), inbound intake (`replies_received`), the run engine's tap / email / phone, contact creation (`new_contacts`), the inbox's first response (`responses`, `response_seconds_total`) | The channel-neutral port `AnalyticsDayCountPort` in `app.channel-ports.ts` (automation/ and contact/ import no instagram-* folder); its one implementation `addAnalyticsDayCounts`, wired by the container into three places: **contact** `recordContactInteraction` when the row is inserted → `new_contacts`; **run engine** after the `hello_tapped` (the early kept tap counted once) / `follow_tapped` insert → `links_tapped`, after `email_received` / `phone_received` → `emails_collected` / `phones_collected`, with the run's automation and `trigger_instagram_media_id`; **conversation messages** `recordInboundMessage` (not a reaction) → `replies_received`; `recordSentMessage` (an automation's or broadcast's DM, stored once by Meta id) → `dms_sent` with automation, broadcast and the run's post (copied in SQL from the run); `sendTeamReply` when she wrote last → `responses` + seconds since her newest message. Each add rides the source row's once-only write; the day is `now()` in the organization's time zone, in the same statement | (e) `dms_sent` is counted at the conversation write of a sent DM (the same commit as the result save); (f) `links_tapped` = hello + follow button taps (no link-click tracking exists); (g) `replies_received` and `new_contacts` are account-level (no automation / broadcast); (h) a "response" is every team reply that answers her (she wrote last), not only the first; counted at the reply's write (a reply Meta later refuses still counts); (i) response seconds from her newest message | (e) the one place that writes each sent DM once; (f) the brief's "links tapped" = the button taps the engine records; (g) her reply or a new contact has no run yet to attribute; (h), (i) the conversation row carries no "waiting since" | AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R7 | WC-5: fill the day counts once from what is stored, resumable, idempotent (absolute values), run log for the operator | `fillAccountPastDays` (one SQL statement per account): days from 13 months back to before the organization's today, rebuilt from conversation messages (a year: automation / broadcast DMs with the run's post, her messages, team replies after hers with LAG seconds), run events (90 days: taps, emails, phones with the run's automation and post), contacts (`first_seen_at`); `ON CONFLICT … DO UPDATE SET` absolute values. Job `instagram-analytics-fill` on `instagram-database-tasks` (empty strict input, job id per organization, plan gate open `JOB_PLAN_GATE_OPEN_REASON.ANALYTICS` — new reason, N-D1); processor in `workers/`, JOB scope, each unit in a database slot, run-log line `app.instagram_analytics.fill_done` (counts only); `pnpm ops:instagram-analytics-fill` adds one task per organization with a connected Instagram account and prints the run log; `docs/reference/commands.md` | (j) today is left to the live adds (no overwrite race); (k) revoked accounts are not filled; (l) the start is an ops command adding worker tasks, not a scheduled job | (j) absolute writes on today would race the live increments; (k) the fill reads live accounts; (l) "once, at release" — pull-based worker, operator-started | AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R8 | The daily snapshot (WC-1): account + last 30 days' posts / reels + live-automation posts; retried within the day; no call without the permission | `instagram-insight/workers/instagram-insight-snapshot.{constants,processor}.ts`: hourly sweep `sweep-instagram-insight-snapshots` (cron `17 * * * *`, on the Instagram webhook queue, `env.SENDING_ENABLED`) over the subscription sweep's connected-account read → one `instagram-insight-snapshot` task per account and UTC hour on `instagram-tasks`. Task: send access, the `insights` check, the organization's ended day (yesterday in its time zone) already taken → skip, Meta pace `wait` → skip; outside any unit: `/media` (one page, 60) + live comment automations' posts, each post's `/insights`, then the account's day `/insights` (`since` / `until` = the day's bounds) and `follower_demographics` (fails open); then one unit writing every post row and the **account row last** (the day's completion marker). Usage recorder on every call. Only 190 breaks (`login_expired`); outage / throttle / circuit → `unavailable` (next hour); a refused post is left out. Meta client: `readInstagramAccountInsights`, `readInstagramAccountDemographics`, `readInstagramMediaInsights` (+ contract tests) | (a) "live automation posts" = the live **comment** automations' `target_instagram_media_id`; (b) retries are the next hourly task, not a BullMQ retry | (a) the one live-automation read with post targets; (b) the plan's "retried later that day" with no back-fill | AMBER (logged under /goal) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R9 | `story_insights` subscribed (WC-2) and processed (WC-3) | `story_insights` (`INSTAGRAM_INSIGHTS_WEBHOOK_FIELD`) is subscribed **only for an account that granted `instagram_manage_insights`** — `instagramWebhookFieldsFor(grantedScopes)` (the account's scopes, else its connection's, as the feature check) in the set-up and the subscription check; an account without it keeps the eight fields; a permission granted later is found missing by the check, whose repair runs the set-up again. Event kind `story_insight` (17 kinds), the CHECK widened in its own migration `20261129200100`; classifier `story_insights` → `story_insight:<media_id>` `received`, no contact (no valid id → `unknown`); `readInstagramWebhookStoryInsight` (the numeric fields but `media_id`). Taken in with the automation switch off (`INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS`). Intake `takeInStoryInsight`: one unit marks the event and stores / refreshes the row; split key = the event time. Seed: the `unknown` example moved to `ad_insights`, a `story_insight` event added (23) | (m) subscribed per account by its scopes (planned: every account) | owner test NO1 is open: whether Meta takes the field from an account without the permission — asking only with it can never break an account's set-up | [N-D13](plans/decisions.md) | `3a830ff` | 2026-11-29 · user · 3c6ff9f |
| R10 | Flow and close — every route's errors end to end; privacy (organization delete, no Meta text in logs); `docs/routes.txt`, OpenAPI, i18n, `plans/frontend-route-map.md` | HTTP tests for every routes-final § 1.9 / § 2.9 answer: 182 a revoked account still reads, a range past 13 months `400`, a personal organization `404 team_organization_required`; 183 an automation's own counts for the Viewer, still `200` once deleted, another organization's `404 automation_not_found`; 184 a broadcast's own counts, `404 broadcast_not_found` once deleted and for another organization's; 185 / 188 a revoked account still reads, for the Viewer (N-D6); 186 / 188 `limit` over 50 `400`; 188 keyset paging by `after`; 187 another organization's post under one's own account `404 instagram_media_not_found`; route 153's `insights` allowed once the permission is granted. The organization delete e2e also seeds a day-count row (snapshots and story numbers were seeded at R1–R9) and sees all three tables emptied. The log-redaction policy scans the insight and analytics folders (nothing to fix). `docs/routes.txt` (245 routes), OpenAPI and Postman in sync; the 404 nouns already in en + es; the frontend route map (sections 1, 2, 4 by hand, 3 generated) | An account's revoke and Meta's data deletion keep its snapshots, story numbers and day counts (readable behind the revoked account until the organization purge or the 13-month parts) — no erase step | § 1.10 keeps a revoked account's history readable; the three tables hold numbers and Meta ids only, no person's text or name (as E-D15 for comments) | AMBER (logged under /goal) | `a8b2117` | 2026-11-29 · user · 3c6ff9f |

Verification (R1–R9): built in two lanes (analytics R1 / R4 / R6 / R7, insight R2 / R3 / R5 / R8 / R9) and merged
into lane A, where the conflicts were resolved and the database suites run. The merge moved the date-key
`fn_create_monthly_partitions` into `20261129100000` (the day counts' parts needed it before `20261129200000`),
wired "DMs started" to the day counts (`InstagramAnalyticsService` is the insight sub-domain's reader), made the
day counts reuse the insights' keep time (396 days), range rule and messages, built N-D12 / N-D13, and fixed the
wide run's 10 failures (object params, two jobs' plan gates, route 153's `insights` expectation, the
`{instagram_media_id}` path placeholder, the id-less day counts in the id-keyed WITH CHECK list, the upkeep's old
insights parts, the erasure e2e's insights rows, the OpenAPI output). Then the wide Vitest set (`src/domains`,
`src/tests/{global,security,unit,integration,contract}`, `src/infrastructure`) — the 10 fixed files rerun green
(21 files, 437 tests), the changed e2e / integration files as the application role (6 files, 75 tests); `pnpm
validate`, `tsdoc:check`, `validate:domain`, `validate:domain:unit-matrix`, `db:migrate:lint`,
`routes:catalog:check`, `docs:check`, the constants, route-schema-docs, RLS-policy and test-naming validators
green.

## Revisions to upcoming rows

- Built in two lanes under the `/goal` (be-kickoff-iteration › Parallel lanes): analytics R1 / R4 / R6 / R7 and
  insight R2 / R3 / R5 / R8 / R9, merged into lane A, where the database suites run; R10 in lane A.
- R10 (privacy): Meta's data deletion and an account's erase of its snapshots and story numbers are R10's (the
  organization purge already removes them — the erasure e2e seeds both).

## Close

Built in two lanes under the `/goal` (analytics R1 / R4 / R6 / R7, insight R2 / R3 / R5 / R8 / R9), merged into lane A,
R10 in lane A. The pre-merge review (`/be-pre-merge-review`: SQL design, RLS, idempotency, production hardening, then
the verifier) found **4 major** findings, all fixed before done:

- Round one (`f85c6d3`) — production hardening, idempotency, SQL design and RLS:
  - **An optional webhook field could break the required ones** (N-D13): `story_insights` rode the one
    `subscribed_apps` call with the eight core fields, so a refusal of the unverified field (owner test NO1) left the
    account without `messages` and `comments`, or broke it. The eight are subscribed first; `story_insights` goes in a
    call of its own (the nine fields), best effort, logged, never failing the set-up
    (`subscribeInstagramInsightsWebhookField`). The subscription check counts only the eight as lost and adds a missing
    `story_insights` best effort when the permission is granted — never a lost subscription, a new set-up or the alert.
  - **A permission refusal crashed the daily snapshot every hour**: a Meta `auth` refusal that is not the token's 190
    now stops the post reads at the first one (`skipped · permission_not_granted`, no dead letter); Meta refusing the
    account's own read (a metric it does not offer, NO1) answers `refused`, logged; only Meta's outage / throttle and
    an open circuit read `unavailable` — any other error (a token that cannot be decrypted, a missing app secret) is
    logged at error and propagates; the account's send access skips only a 404; Meta's usage is read again every 10
    post reads and `wait` stops the snapshot (`usage_wait`).
  - **Snapshot tasks competed with the send path**: they are queued at the lowest priority on `instagram-tasks`
    (`INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY`, twice the intake's low priority), and the hourly sweep hands a task only to
    an account still without its organization's ended day (`listConnectedForInsightSnapshotSweep`, a `NOT EXISTS` on
    the account snapshot) — the 23 later hours cost one read per page, not one task per account.
  - **The one-time fill held the shared database slots, and a rerun could count twice**: the fill runs one account and
    one month at a time, each month in a unit of its own through the fill's own one-at-a-time limiter (never the
    Instagram database slots); a month is rebuilt — its rows deleted, then the rebuilt ones inserted adding to any row a
    commit wrote meanwhile — so a rerun never counts twice and a commit just before an organization's midnight is kept;
    reactions are out of the messages read (as the live response count); the run's post is read in its own parts
    (bounded by the message's time); the count comes from a CTE, not streamed rows; the first day is never before the
    table's first monthly part (no row in the DEFAULT part). `pnpm ops:instagram-analytics-fill`: each run's job ids
    carry its nonce (a finished job kept 7 days no longer swallows a rerun), the tasks are spread 5 s apart, and the run
    log names the tasks actually added, the failures and a reached page cap.

  Plus the minors: the day-count parts at `fillfactor = 80` (a counter updated in every source commit, as the other
  counters — the part maker's per-table branch and the DEFAULT part); the post-id CHECK renamed
  `chk_instagram_analytics_day_counts_instagram_media_id`; route 186's `DISTINCT ON` keyed as
  `idx_instagram_insight_snapshots_once` (`coalesce(instagram_media_id, '')`) and its 1,000-post cap logged when reached
  (`app.instagram_insight.media_ranking_capped`, deferred); the day-count port through
  `createWorkerInstagramAnalyticsRepository` (the organization context asserted in a worker); the day counts'
  `automation_id`, `broadcast_id` and Meta media id recorded as deliberately not keyed (the composite-key gate, db-changes);
  the FORCE-RLS list back in order; routes 182–184 and 186 carry the organization-scoped limit
  (`ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`, off the global-limiter allowlist); counted-once tests for the contact
  create, her inbound message (the same mid twice) and the team reply (a second reply after ours), and the
  `story_insight` intake (stored once at the event's time; a lost claim stores nothing); the misplaced saved-reply TSDoc.

- Round two (`be603be`, `3c6ff9f`) — the close gates and the verifier:
  - **`pnpm ci:local`'s contract lane** still expected the nine fields in one `subscribed_apps` call; the contract test
    now posts the eight core fields, then `story_insights` in its own call (`be603be`).
  - **SonarQube (6 issues)**: the email / phone answer handler and the comment-change classifier split below the
    complexity limit, the analytics repository's nested template literal and ternary flattened, one import per module
    in the partition upkeep constants.
  - **The verifier** (PASS, no critical or major): a day-count add that writes no row (its organization not visible to
    the handle) now logs `app.instagram_analytics.day_count_not_written` at error, ids only; the daily snapshot reads
    the account first and stops `refused` before any post read (no 60 wasted reads an hour); snapshot tasks rank below
    the missed-comment pass (three times the intake's low priority); the fill's tasks run at a low priority on
    `instagram-database-tasks`; the fill's read-committed window right after an organization's midnight is documented
    (the context wrapper takes no isolation level); tests for the snapshot sweep (its listing, sending off, the
    priority) and for an add that writes no row; "the eight core fields (nine with `instagram_manage_insights`)"
    wording.

Decided at Close: an account's revoke or Meta's data deletion keeps its numbers until the organization purge or the
13-month parts ([N-D14](plans/decisions.md), the user's "all approved", 2026-11-29).

Close gates: rerun on the closing tree (`pnpm ci:local`, `pnpm test:rls-role`, `pnpm sonar:scan`); the first run on
`be603be`'s parent failed only the contract lane (fixed in `be603be`), `pnpm test:rls-role` passed (2,028 tests) and
SonarQube found the 6 issues above. The acceptance: [`plans/acceptance.md`](plans/acceptance.md).

Freeze — overlap with the iteration merged meanwhile: `origin/feat/instagram-automation` carried the frozen
`fix-dm-engine-hardening-2026-11-27-yqjt` (26 commits), merged in `cd40c8e`. Both sides' behaviour kept: the last
`app.fn_manage_time_partitions` is the hardening review-fix body plus the five engage / insights month tables (fourteen
time-split tables, one function); `chk_instagram_webhook_events_kind` holds both sides' kinds (`unsend` with `unsent`,
`seen`, `mention`, `story_insight`); an `unsend` with the hardening flag on also erases the message from the inbox in the
same unit; the D39 recovery registry lists the inbox file copy, the insight snapshot and the analytics fill. Only our
unpushed migrations were edited — a local database that ran them before the merge needs `pnpm db:migrate --reset`.
Final gates on the merged tree: `pnpm ci:local` on `cd40c8e` passed (37 steps; 1,446 test files, 13,082 tests);
`pnpm test:rls-role` on `cd40c8e` passed (231 files, 2,047 tests); `pnpm sonar:scan` found one S3776 on the merged intake
processor, fixed in `c378531` (the after-commit steps in their own helper; the intake tests 56/56), then 0 issues and 0
hotspots on `c378531`.

Decided at kickoff: route 187 and the post snapshots keyed on Meta's media id ([N-D12](plans/decisions.md));
`story_insights` only with `instagram_manage_insights` ([N-D13](plans/decisions.md), its subscription made best effort in
round one).

Minor findings reported and left: [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 2.

Note for every machine that ran `pnpm db:migrate` on this branch before round one: `20261129100000` was edited in
place (unreleased), so such a local database needs `pnpm db:migrate --reset` (the test databases were reset here).

## Summary

- Planned, not built (deferred — user OK): — (BRIEF-4's plan limit is out of scope by [N-D1](plans/decisions.md))
- Built, not planned: the review fixes above (the separate best-effort `story_insights` call, the fill's own limiter and
  month-by-month rebuild, the snapshot priority and sweep filter, the day-count parts at `fillfactor = 80`, the
  organization-scoped limit on routes 182–184 and 186); `fn_create_monthly_partitions`' date split key
- Follow-ups for the next iteration: owner test NO1 (Meta's metric names, the `story_insights` payload and field, the
  login asking `instagram_manage_insights`); the minor findings in
  [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 2

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Route 187's path id and a post snapshot's key | our media row's public id | Meta's media id (digits) | feat-instagram-insights | [N-D12](plans/decisions.md) |
| `story_insights` subscription | every account | only an account that granted `instagram_manage_insights` | feat-instagram-insights | [N-D13](plans/decisions.md) |
| Routes 186 / 188 paging | `cursor` | `after`; 188 keyset by `received_at` | feat-instagram-insights | AS-BUILT R3, R5 |
| The day counts' unique key | `coalesce(...)` keys | `NULLS NOT DISTINCT` on the plain columns | feat-instagram-insights | AS-BUILT R1 |
| An account's revoke or Meta's data deletion and its numbers | not stated | snapshots, story numbers and day counts kept, readable behind the revoked account, until the organization purge or the 13-month parts | feat-instagram-insights | [N-D14](plans/decisions.md) |
