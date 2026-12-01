# Acceptance — fix-instagram-pipeline-tuning-2026-12-01-gdjo

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — `/metrics` exposes the oldest-waiting age per queue, the slot wait histogram and give-back counter per limiter and class, and the Meta usage max + band counts; the runbook documents the two alerts | `intake-files/BRIEF.md` (Acceptance, item 1) | | |
| AC-2 — the 19 repair duties each have a distinct, stable start second within the minute and still run every minute | `intake-files/BRIEF.md` (item 2) | | |
| AC-3 — under a stream of DM intake jobs, a comment intake job waiting past the ageing time is taken next | `intake-files/BRIEF.md` (item 3) | | |
| AC-4 — two route-176 replies to one comment with different keys at the same moment make exactly one Meta call; the second answers `409 instagram_comment_reply_in_progress` | `intake-files/BRIEF.md` (item 4) | | |
| AC-5 — the A6 test passes 10 runs in a row under a loaded parallel run | `intake-files/BRIEF.md` (item 5) | | |
| AC-6 — no behaviour change for a single request or a quiet queue: the existing suites of every touched area stay green; Close gates (`ci:local`, `test:rls-role`, `sonar:scan`) green | `intake-files/BRIEF.md` (Rules) | | |
