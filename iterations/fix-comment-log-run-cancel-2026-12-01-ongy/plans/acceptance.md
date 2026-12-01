# Acceptance — fix-comment-log-run-cancel-2026-12-01-ongy

Filled at Close: Result `pass` (Evidence: test file › test name), `partial`, `open` or `deferred`.
AC-1 is written first as a failing test (the re-test's Test 7a), then turned green.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — the owner pauses her while the comment's public reply and hide wait → the comment log shows `public_reply_status = skipped`, `public_reply_skip_reason = contact_excluded` and the same for the hide; `overall_status = cancelled` | KICKOFF R1, F-D1; re-test Test 7a | | |
| AC-2 — she says "stop" while they wait → `skipped` / `opted_out` | KICKOFF R1; re-test Test 7c | | |
| AC-3 — her contact is erased while they wait → `skipped` / `contact_deleted` | KICKOFF R1, F-D2 | | |
| AC-4 — the automation is deleted while they wait → `skipped` / `automation_deleted` | KICKOFF R1, F-D2 | | |
| AC-5 — the hourly 7-day expiry cancels the run while they wait → `expired`, no reason | KICKOFF R1, F-D7 | | |
| AC-6 — a single-run cancel while they wait: `replaced` → `skipped` / `replaced`; one run's `wait_expired` → `expired`; a step skipped with `paused_by_owner` (run `contact_excluded`) → `skipped` / `contact_excluded` | KICKOFF R2, F-D2 | | |
| AC-7 — a single-run `unsent` cancel leaves a waiting reply / hide `waiting` | KICKOFF R2, F-D3 | | |
| AC-8 — `window_closed` writes `skipped` / `window_closed` for the reply and leaves a waiting hide as it is (not in the hide's list) | KICKOFF R1, F-D7 | | |
| AC-9 — a step already `sent`, `skipped`, `failed` or `expired`, or never planned, is unchanged by any cancel | KICKOFF R1, R2, F-D8 | | |
| AC-10 — a **completed** run leaves its waiting reply `waiting`, and the reply later writes `sent` (Test 2 unchanged) | F-D9 | | |
| AC-11 — a late `sent` result after a cancel still writes `sent` and the text over the cancel's `skipped` | F-D10 | | |
| AC-12 — a run that is not a comment run writes no comment log (unchanged) | KICKOFF R1, R2 | | |
| AC-13 — live re-test on the real account: Test 7a (owner pause) and 7c ("stop") show `skipped` + the reason on the comment log; Test 2 and 7b still pass | KICKOFF R3; the user's process step 8 | | |
| AC-14 — the gates: `pnpm validate`, the touched suites, `pnpm test:rls-role:changed`, `pnpm tsdoc:check` | KICKOFF R3 | | |
