# Decisions — fix-broadcast-quick-reply-replay-2026-12-02-mpds

Add-only. A changed mind is a new row that supersedes an old one.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| P-D1 | Where the automated re-test (F2 step 8, AC-6) lives | in the frozen F2 iteration · a new fix iteration | **A new lite fix iteration**, backend only, on `feat/instagram-automation` | 2026-12-02 | user | RED |
| P-D2 | Push policy | push during the build · commit locally after every green row, push once after the freeze | **Commit locally, push once after the freeze** — the user's standing answer in F2 (Q-D1), asked again before the push | 2026-12-02 | user (carried from F2 Q-D1) | RED |
| P-D3 | Who picks the tests | automatic · the user | **The user picks every run** (F2's Q-D5 carried over): a numbered table first, only the picked runs, each skip with its one-line risk, recorded in `AS-BUILT.md` and `plans/test-report.md` | 2026-12-02 | user (carried from F2 Q-D5) | RED |
| P-D4 | How the broadcast is made | direct inserts · the existing route helpers | **The routes:** `sendBroadcastOverRoutes` and the broadcast lane with Meta faked by nock, as `instagram-broadcast-flow.e2e.test.ts` does — a real sent broadcast, recipient and message, no inserts | 2026-12-02 | Claude (code read) | AMBER |
| P-D5 | The live replay against the running dev stack (F2 step 8, test 2) | the agent runs it · the user runs it · drop it | **Not in this iteration**: it needs the real app secret and database login, which the repository's guardrail keeps from the agent. The user's choice is asked separately | 2026-12-02 | Claude | AMBER |
| P-D6 | The live replay against the running dev stack (P-D5) | the agent runs it · the user runs it · drop it | **Dropped.** Test 1 replays the signed webhook through the real receiver and intake; only the separate worker process and the Redis queue hop stay unproven by it | 2026-12-02 | user | RED |
