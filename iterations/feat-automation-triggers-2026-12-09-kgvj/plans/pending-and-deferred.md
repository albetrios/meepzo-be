# Pending and deferred — feat-automation-triggers-2026-12-09-kgvj

Written at Close (2026-12-09, Asia/Calcutta), before the freeze. Nothing here blocks `done`; each item says who owns it.

## Deferred work

| # | Item | Why deferred | Owner | When |
| --- | --- | --- | --- | --- |
| P-1 | A boosted post or story whose row is not stored never matches a dated scope (`between`, `from_post`) — no Meta read on the hot path | T-D33: the intake reads stored rows only | backend | next iteration, if the owner sees misses |
| P-2 | "Any ad" past-comments read reads nothing | T-D33: no single ad to read | backend | when the past-comments read gains an ad list |
| P-3 | Story repost needs a live check with a real share payload (`story` / `ig_story` attachment) on the production app | no repost webhook exists; built on Meta's documented attachment types | owner (Meta test) | before announcing the feature |

## Open owner questions

- T-D36: go-live's refusal stays `409 automation_not_ready` (routes-final rev 1 said 400 — an erratum). Confirm at the freeze.
- A live `between` automation whose `target_ends_at` already passed cannot be saved while live (`window_ended`) — pause it, or move the date, first. As the brief asks; confirm at the freeze.

## Deploy steps

1. Run the migrations before the new API pods start (the normal `db-prepare` step): `migrations/20261209092314_app_automations_triggers.sql` (3 columns, the backfill, checks `NOT VALID`) and `…092315_…_checks.sql` (validates them).
2. Rollout window: old pods do not send `keyword_match`; inserts take the default `contains`, and the effective mode (T-D31) reads a keyword-less comment-type row as `any`, so old and new pods match the same.
3. Rollback: the columns may stay — old code ignores them. Before rolling back, pause any live `story_repost`, `ad_comment` / `ad_message` with `ad_id` null, and `from_post` automations (old code cannot match them).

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
