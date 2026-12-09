# Pending and deferred — change-automation-lifecycle-2026-12-08-qvyl

Written at Close (2026-12-09, Asia/Calcutta), before the freeze. Nothing here blocks `done`; each item says who owns it.

## Deferred work

| # | Item | Why deferred | Owner | When |
| --- | --- | --- | --- | --- |
| P-1 | Release migration: re-fill any `published_at` still NULL on a live or paused row, then add `chk_automations_published` (`status = 'draft' OR published_at IS NOT NULL`) as `NOT VALID` and `VALIDATE` it | the R1 backfill fills every row live or paused at migrate time; a row written by an old API pod during the rollout window could still land NULL, so the check waits for one release after every pod runs the new code | backend | the next release after this one is deployed |
| P-2 | AL6 "newest published wins" versus the matcher's group order — a keyword DM still checks its own way to start before "also start from", then newest first | the BRIEF's rule is per group; whether the newest should beat the group order across groups is a product question | product / design | next automation iteration |
| P-3 | Untested edges: the exact 10-second boundary (9.9 s vs 10.0 s), "no cap" at ≥ 80 % monthly usage (40 s gap) end-to-end, restore by a member without `automation:delete` (403) | covered by unit logic (`LEAST/GREATEST/CEIL`, `pacedReadyAt`) and the permission matrix, not by a dedicated test | backend | a hardening pass |

## Open owner questions

- P-2 above.

## Deploy steps

1. Run the migrations before the new API pods start (the normal `db-prepare` step) — `migrations/20261208163513_app_automations_lifecycle.sql` adds `published_at`, `state_changed_at`, the backfill, and lets `public_reply_hour_limit` be `0`.
2. Rollout window: old pods do not write `published_at` on go-live; P-1 closes that gap. Old pods reject `public_reply_hour_limit = 0` in validation but read it fine.
3. Rollback: before rolling the code back, set any `public_reply_hour_limit = 0` row back to the default (old code treats `0` as "no replies this hour"). The new columns may stay — old code ignores them.

## Sibling-repository work (meepzo-fe)

| Change | What the frontend does |
| --- | --- |
| `published_at` on every automation | sort and label by it ("live since") instead of `created_at` |
| `POST /api/v1/app/automations/{automation_id}/restore` | an Undo after delete; a `ref_code_changed` warning shows the new link name |
| `409 automation_recently_changed` with `retry_after_seconds` (and `Retry-After`) | disable go-live / pause for the seconds left, then re-enable |
| `public_reply_hour_limit = 0` | a "No cap" option in Reply like a person |
| `steps.tags.when` (`sent`, the default) | send `when: 'sent'`; older steps read back with it filled |
| duplicate body `public_reply_texts` | the duplicate dialog can replace the public reply lines |
| tags are cleaned server-side | show the cleaned list from the response |
