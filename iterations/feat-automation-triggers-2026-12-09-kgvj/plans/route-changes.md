# Route changes — feat-automation-triggers-2026-12-09-kgvj

MODE initial · Intake mode brief · Intake hash `401d522262de` · 2026-12-09 · paths under `/api/v1`

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Automations | 1 | 7 | 0 |

## Automations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | POST | `/app/automations` | automation · create | createAutomation | `BRIEF.md` What changes 1, 2, 4 | as planned — R2–R5 (AS-BUILT R2–R5) |
| RC-2 | CHANGED | PATCH | `/app/automations/{automation_id}` | automation · update | updateAutomation | `BRIEF.md` What changes 1, 2, 3, 4 | as planned — R2–R5 (AS-BUILT R2–R5) |
| RC-3 | CHANGED | GET | `/app/automations` | automation · read | listAutomations | `BRIEF.md` What changes 2 | as planned — R2, R3 |
| RC-4 | CHANGED | GET | `/app/automations/{automation_id}` | automation · read | getAutomation | `BRIEF.md` What changes 1, 2 | as planned — R2, R3 |
| RC-5 | CHANGED | POST | `/app/automations/{automation_id}/go-live` | automation · update | goLiveAutomation | `BRIEF.md` What changes 1, 3, 5 | as planned; refusal stays `409 automation_not_ready` (T-D36) — R2–R6 |
| RC-6 | CHANGED | POST | `/app/automations/{automation_id}/keyword-test` | automation · read | testAutomationKeyword | `BRIEF.md` What changes 1 | as planned + `outside_window` — R7 |
| RC-7 | CHANGED | POST | `/app/automations/{automation_id}/duplicate` | automation · create | duplicateAutomation | `BRIEF.md` What changes 1, 2 | as planned (copies the 3 fields) — R2 |
| RC-8 | NEW | POST | `/app/automations/keyword-test` | automation · read | testDraftAutomationKeyword | `BRIEF.md` What changes 6 | `POST /api/v1/app/automations/keyword-test` — R7 |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1, RC-2 | create, change | input | no match mode, no active window, no `from_post` | `keyword_match`, `active_starts_at`, `active_ends_at`, `target_scope: from_post` accepted | BRIEF 1, 2, 4 |
| RC-2 | change | behaviour | a live automation's save re-runs the content checks | also the window checks (T-D17) | BRIEF 3 |
| RC-3 | list | output | — | each row adds `keyword_match`, `active_starts_at`, `active_ends_at`, `window_state` | T-D8 |
| RC-4 | read | output | — | adds the same four fields | T-D8 |
| RC-5 | go-live | behaviour | "add a keyword" for `dm_keyword`; `ad_id` required for ad triggers; `between` needs both dates | skipped for `any`; `ad_id` optional; `window_order`, `window_too_short`, `window_ended`, `target_post_not_found`; the clash warning reads the match mode | BRIEF 1, 3, 5, 7 |
| RC-6 | saved keyword test | behaviour | today's single rule | the automation's `keyword_match` | BRIEF 1 |
| RC-7 | duplicate | behaviour | copies the trigger fields | also copies the new three | BRIEF 1, 2 |
