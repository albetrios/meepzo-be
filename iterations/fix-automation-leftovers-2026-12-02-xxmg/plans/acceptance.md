# Acceptance — fix-automation-leftovers-2026-12-02-xxmg

Filled at Close: Result `pass` (Evidence: test file › test name), `partial`, `open` or `deferred`.
AC-1, AC-5 and AC-7 are written first as failing tests, then turned green. Source: `intake-files/BRIEF.md`.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 A held conversation waiting on the team whose ad window ends within 2 hours (later than its 24-hour end) is told once; a second run does not tell it again | BRIEF.md:54 | | |
| AC-2 A conversation whose 24-hour window closes while its ad window stays open is not told | BRIEF.md:56 | | |
| AC-3 A plain 24-hour closing window is told as before, with the same dedupe key | BRIEF.md:57 | | |
| AC-4 Route 155 `is_window_closing=true` lists exactly the conversations the notice would tell | BRIEF.md:58 | | |
| AC-5 The check's first read finds an organization whose only closing window is an ad window | BRIEF.md:59 | | |
| AC-6 One 2-hour lead for the notice and route 155 | L-D8 | | |
| AC-7 A due, disconnected account's next check moves forward one cadence and is not claimed; a connected one is claimed as before | BRIEF.md:60 | | |
| AC-8 A reconnected account is due again within one cadence | L-D10 | | |
| AC-9 `idx_health_problems_automation` is partial `WHERE automation_id IS NOT NULL` in the schema and a new migration; index hygiene and the composite-key tests stay green | BRIEF.md:62 | | |
| AC-10 Only the reachable tests run; the Close gates pass | BRIEF.md:64 | | |
