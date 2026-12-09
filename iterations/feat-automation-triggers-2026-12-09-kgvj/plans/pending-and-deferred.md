# Pending and deferred — feat-automation-triggers-2026-12-09-kgvj

Written at Close (2026-12-09, Asia/Calcutta), before the freeze. Nothing here blocks `done`; each item says who owns it.

## Deferred work

| # | Item | Why deferred | Owner | When |
| --- | --- | --- | --- | --- |
| P-1 | A boosted post or story whose row is not stored never matches a dated scope (`between`, `from_post`) — no Meta read on the hot path | T-D33: the intake reads stored rows only | backend | next iteration, if the owner sees misses |
| P-2 | "Any ad" past-comments read reads nothing | T-D33: no single ad to read | backend | when the past-comments read gains an ad list |
| P-3 | Story repost needs a live check with a real share payload (`story` / `ig_story` attachment) on the production app | no repost webhook exists; built on Meta's documented attachment types | owner (Meta test) | before announcing the feature |
| P-4 | The missed-comment watch lists live comment automations by today's window (`listLiveCommentAutomations` reads `now`), not by each missed comment's time — a comment made just before a window ended and recovered after it is skipped | verifier minor at Close; the live path checks the event's time | backend | next iteration (small: pass the comment time) |
| P-5 | No intake wiring test asserts `isStoryShare`, `originalMediaId` and `storyPublishedAt` reach the run engine end to end; no go-live integration case for "any ad" (`ad_id: null`) or a story reply `between` | the unit tests cover the classifier, the dispatch and the matcher each; the joins are one-line passes | backend | next iteration |

## Open owner questions

- T-D36: go-live's refusal stays `409 automation_not_ready` (routes-final rev 1 said 400 — an erratum). Confirm at the freeze.
- A live `between` automation whose `target_ends_at` already passed cannot be saved while live (`window_ended`) — pause it, or move the date, first. As the brief asks; confirm at the freeze.

## Deploy steps

1. Run the migrations before the new API pods start (the normal `db-prepare` step): `migrations/20261209092314_app_automations_triggers.sql` (3 columns, the backfill, checks `NOT VALID`) and `…092315_…_checks.sql` (validates them).
2. Before the deploy: count the rows the one fill touches (`cardinality(keywords) > 0`) on a Neon branch of production (migrations.md › Neon branch rehearsal); the file holds ACCESS EXCLUSIVE on `app.automations` through the fill, so every automation read (intake included) waits for it. More than a few seconds → deploy off-peak with no long transaction open.
3. Deploy the **worker service before or together with the API**: an old intake worker runs the old matcher, which ignores `active_starts_at` / `active_ends_at` (a future window fires early) and matches `exact` / `contains` rows with the old typo rule. It fails closed for `from_post`, story-reply `between`, any ad and an `any` keyword DM.
4. Rollout window (API): old pods do not send `keyword_match`; their inserts take the default `contains` (T-D38), and the effective mode (T-D31) reads a keyword-less comment-type row as `any`, so old and new API pods save keyword-less rows alike.
5. Before the deploy, on the Neon branch: count live or paused automations with `cardinality(also_start_from) > 0` and no keywords — T-D14 now refuses their next save (`also_start_from` needs keywords). Tell those owners, or add a keyword, before the release.
6. Rollback: the columns may stay — old code ignores them. Before rolling back, pause any live `story_repost`, `ad_comment` / `ad_message` with `ad_id` null, and `from_post` automations (old code cannot match them).

## Sibling-repository work (meepzo-fe)

| Change | What the frontend does |
| --- | --- |
| `keyword_match` | a mode picker (contains · exact · similar · any) in the keyword step |
| `active_starts_at` / `active_ends_at`, `window_state` | a date window on every trigger; a badge for upcoming / ended |
| `target_scope: 'from_post'` | a "from this post on" option in the post picker |
| `ad_id: null` | an "any ad" option on ad triggers |
| `POST /api/v1/app/automations/keyword-test` | test keywords in the builder before saving |
| new go-live problems and `outside_window` | show them next to the field |
| untested lists shrink | unhide story repost, ad triggers, cards, quick replies, mark as seen |
