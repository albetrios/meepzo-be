# Route changes — feat-automation-messages-2026-12-10-dfga

MODE initial · Intake mode brief · Intake hash `e9c2c7f87599` · 2026-12-10

No new route and none removed: every change is in the body of existing routes. Proposals — kickoff confirms each; the
built truth is `docs/routes.txt`.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Automations | 0 | 5 (in 4 rows; duplicate unchanged) | 0 |
| Broadcasts | 0 | 3 | 0 |

## Automations

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | POST | `/api/v1/app/automations` | automation · create | create an automation | `BRIEF.md:11`, `:20`, `:24`, `:27` |
| RC-2 | CHANGED | PATCH | `/api/v1/app/automations/{automation_id}` | automation · update | change an automation | `BRIEF.md:11`, `:20`, `:24`, `:27` |
| RC-3 | CHANGED | GET | `/api/v1/app/automations`, `/api/v1/app/automations/{automation_id}` | automation · read | list / read automations | `BRIEF.md:75` |
| RC-4 | CHANGED | POST | `/api/v1/app/automations/{automation_id}/go-live` | automation · update | go live | `BRIEF.md:56`, `:63`, `:69`, `:72` |
| RC-5 | UNCHANGED | POST | `/api/v1/app/automations/{automation_id}/duplicate` | automation · create | duplicate — copies `steps` whole, so versions come along; a test proves it | `BRIEF.md:41` |

## Broadcasts

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED | POST | `/api/v1/app/broadcasts` | automation · create | create a broadcast | `BRIEF.md:17` |
| RC-7 | CHANGED | PATCH | `/api/v1/app/broadcasts/{broadcast_id}` | automation · update | change a broadcast | `BRIEF.md:17` |
| RC-8 | CHANGED | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | automation · update | send (content checks) | `BRIEF.md:56`, `:63` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1/RC-2 | create / change an automation | input | `steps.messages[]` one body; `condition` `always`; no hello wait; Live has no scope choice | each message may carry 1–3 `versions`; `condition` `always` · `no_reply`; `steps.hello.wait`; `live_comment` takes `target_scope` `any_live` · `next_live` | M-D6, M-D7, M-D9, M-D10, M-D13 |
| RC-3 | list / read | output | — | the new `steps` fields; for `next_live`, the locked Live (media id) once locked | M-D13 |
| RC-4 | go live | behaviour | content checks per message | each version checked as its kind (1–3, `versions_and_body`); `no_reply_first`; `feature_not_offered` for card pictures while untested; `live_wait_not_allowed`; `next_live` starts waiting | M-D7, M-D9, M-D11, M-D12 |
| RC-6/RC-7 | create / change a broadcast | input | messages one body each | messages may carry `versions` and `condition: no_reply` (shared schema) | M-D7, M-D9 |
| RC-8 | send a broadcast | behaviour | content checks per message | each version checked; `no_reply` on the first message refused | M-D7, M-D9 |
