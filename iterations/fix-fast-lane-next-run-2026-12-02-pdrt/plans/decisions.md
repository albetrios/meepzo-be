# Decisions — fix-fast-lane-next-run-2026-12-02-pdrt

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| N-D1 | The fix | as diagnosed: `next_run_at = NULL` for lane `fast` in `endStops` and `wake`, `now()` for the others | **as the user wrote it** — "Fix: in endStops and wake (instagram-send-lane.repository.ts), set next_run_at = NULL for lane 'fast'; keep now() for the other lanes" | 2026-12-02 | user | RED |
| N-D2 | The test | as the user wrote it | **access off → on → fast lane `next_run_at` NULL and `countLateLanes` 0** | 2026-12-02 | user | RED |
| N-D3 | Process, branch, push | lite on `feat/instagram-automation`, no PR, push once after the freeze with the user's OK | **as the session's earlier iterations** (F-D1, C-D3, C-D4) | 2026-12-02 | Claude | AMBER |
| N-D4 | Topic | — | **fast-lane-next-run** (the user gave the fix, not a topic) | 2026-12-02 | Claude | AMBER |
| N-D5 | Lanes already stuck in production with an old fast `next_run_at` | a data repair · leave them | **leave them** — the next access off → on, resume or reconnect clears each; a one-off repair is the user's call (reported) | 2026-12-02 | Claude | AMBER |
| N-D6 | Close scope | full · selected | **selected** — the tests the change reaches | 2026-12-02 | Claude | AMBER |
