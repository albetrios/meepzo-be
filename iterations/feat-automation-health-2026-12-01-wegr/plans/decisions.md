# Decisions — feat-automation-health-2026-12-01-wegr

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| H-D1 | Push policy | push per row · push once after the freeze | **commit locally per green row, push once after the freeze** | 2026-12-01 | user | RED |
| H-D2 | Process and repositories | full · lite; backend only · both | **full process (route review), backend only** on `feat/instagram-automation`; meepzo-fe builds its screens from the frontend route map | 2026-12-01 | user | RED |
| H-D3 | Scope | as the brief · without the ad window · health without alerts | **as the brief**: delivery funnel, health status, contact lookup, account health, webhook-silence detection, alerts, the 7-day ad window | 2026-12-01 | user | RED |
| H-D4 | Baseline | none · an earlier iteration | **none** — from scratch (brief mode); the current code is the reference | 2026-12-01 | user | RED |
