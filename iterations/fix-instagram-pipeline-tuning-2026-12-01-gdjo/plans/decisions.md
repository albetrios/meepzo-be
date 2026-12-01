# Decisions — fix-instagram-pipeline-tuning-2026-12-01-gdjo

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| P-D1 | Push policy | push per row · push once after the freeze | **commit locally per green row, push once after the freeze** | 2026-12-01 | user | RED |
| P-D2 | Scope | T1–T5 (T6 later) · T2–T4 only · T1–T6 now | **T1–T5**; T6 (splitting the worker service) decided after a week of T1's numbers | 2026-12-01 | user | RED |
| P-D3 | Process | lite · full | **lite** — one planning step, one go | 2026-12-01 | user | RED |
| P-D4 | Repositories and branch | backend only on `feat/instagram-automation` · own branch | **backend only, `feat/instagram-automation`** | 2026-12-01 | user | RED |
| P-D5 | T1 — the Meta usage metric's shape | a gauge per connection · the highest usage + a count of connections per band | **`meta_usage_percent_max` gauge and `meta_usage_connections` gauge by band (`normal` < 80, `slow` 80–94, `wait` ≥ 95)** — one series per connection would grow with every account (label cardinality) | 2026-12-01 | Claude | AMBER |
| P-D6 | T2 — how the duties spread | an offset per duty in the cron's seconds field · a delayed start | **a stable offset per duty: the duty's index × 3 s in a six-field cron (`<offset> * * * * *`)** — 19 duties spread over seconds 0–54; each still runs once a minute | 2026-12-01 | Claude | AMBER |
| P-D7 | T3 — how comment jobs age | the every-minute pick-up raises them · a separate duty · a reserved place | **the existing every-minute webhook pick-up raises a comment intake job waiting longer than `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` (2) to the messages' priority (1)** — no new job | 2026-12-01 | Claude | AMBER |
| P-D8 | T4 — the second simultaneous reply | wait for the first · refuse it | **refuse it: `409 instagram_comment_reply_in_progress`** (new reason, i18n `en` then `es`) while a short per-comment Redis lock is held around the Meta call; Redis unreachable → the reply goes ahead (fail open, logged) — the lock only narrows a rare race | 2026-12-01 | Claude | AMBER |
| P-D9 | T5 — making A6 stable | `ANALYZE` the parts right before the plan · loosen the assertion | **`ANALYZE` the runs table's parts right before the plan is read**; the assertion stays as strict | 2026-12-01 | Claude | AMBER |
| P-D10 | The plan's go (lite) | go · change | **go — build all rows without stops, reviewed at Close; P-D5–P-D9 accepted** | 2026-12-01 | user | RED |
| P-D11 | R4 — where a raised comment job goes among the priority-1 jobs | behind every waiting priority-1 job · at their front (`lifo`) | **at their front (`changePriority({ priority: 1, lifo: true })`)** — behind a DM backlog it would not be taken next (AC-3) | 2026-12-01 | user go /goal 2026-12-01 | AMBER |
| P-D12 | R4 — raise a flooded account's comment jobs (priority 10) too | raise them · leave them | **leave them**: only priority-5 comment jobs are raised; priority 10 is the flood protection that keeps one busy account from crowding out the others | 2026-12-01 | user go /goal 2026-12-01 | AMBER |
