# Decisions — fix-bad-text-stop-clear-2026-12-06-cupy

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| P-D1 | The fix (bug fix process steps 2–3) | **A** `isDeepStrictEqual` (`node:util`) on the two `steps` values · **B** canonical stringify (sort keys recursively, then compare) · **C** compare in SQL (`steps IS DISTINCT FROM $1::jsonb`) | **A** — the user named it; built in, no helper to maintain, ignores key order and counts array order. Both sides are plain JSON (the `jsonb` read and the Zod-parsed body, whose optional parts are absent, never `undefined`), so the strict compare matches what Postgres stores. B is a hand-rolled canonicaliser for the same result; C moves an intent check into the repository and a second write path | 2026-12-06 | user | RED |
| P-D2 | Where the compare lives | inline in the service · a pure helper in `automation.validator.ts` | **a pure exported helper `isAutomationStepsChanged`** beside `mergeAutomationForUpdate`, so the unit suite proves it without the service's fakes; the service keeps the `stopped_reason === 'bad_text'` half | 2026-12-06 | Claude | AMBER |
| P-D3 | Process, repository and branch | lite · full; backend · both; branch | **lite fix, backend only**, on `feat/instagram-automation` (the automation domain is not on `main`) | 2026-12-06 | user | RED |
| P-D4 | Push and commit policy | push during the build · commit locally, push after the freeze · commit locally, never push | **commit locally, never push** — "dont push anything just commit"; no PR, no merge | 2026-12-06 | user | RED |
| P-D5 | Test selection (bug fix process v4) — overrides the repository default "tests are chosen automatically, never asked" | automatic · the user picks | **the user picks**: before every test run (each row, the Close gates, step 8) a numbered table, run only the picked tests, a one-line risk per skip, recorded in `AS-BUILT.md` and `plans/test-report.md`. `pnpm test:global` is always offered (the pre-commit hook runs it; `--no-verify` never) | 2026-12-06 | user | RED |
| P-D6 | R1/R2 test pick (drafted before the plan) | — | **the validator unit only** (33 / 33 green, incl. the 2 new cases); skipped: the service unit, the automation integration + comment-to-DM e2e, `pnpm test:global` (runs at commit) | 2026-12-06 | user | RED |
