# Decisions — fix-gate-test-reuse-2026-12-01-spvw

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| G-D1 | Push policy | push per row · push once after the freeze | **commit locally per green row, push once after the freeze** | 2026-12-01 | user | RED |
| G-D2 | Process | lite · full | **lite** | 2026-12-01 | user | RED |
| G-D3 | Repositories and branch | backend only on `feat/instagram-automation` · own branch | **backend only, `feat/instagram-automation`**; meepzo-fe's sibling recorded as pending | 2026-12-01 | user | RED |
| G-D4 | Ask the user which tests to run? | ask at Close · choose automatically | **automatically, inside the iteration, no prompt** — "asking everytime again is the problem" | 2026-12-01 | user | RED |
| G-D5 | Migrations | always everything · by the domain that owns the tables | **by domain**; shared objects and unreadable SQL → everything | 2026-12-01 | user | RED |
| G-D6 | Reporting | none · a report per iteration · + a running log | **a report in every iteration at the freeze, plus one log across iterations**, so the process can be corrected later | 2026-12-01 | user | RED |
| G-D7 | Where the green stamp lives | committed file · `.git/` · `node_modules/.cache` | **`.git/meepzo-be-test-stamps/<tree-hash>.json`** — per clone, never committed, cannot be forged by a commit, survives `pnpm install` | 2026-12-01 | Claude | AMBER |
| G-D8 | When a stamp is reused | a fixed docs / records path list · the selector on the diff since the stamped tree | **the selector**: a lane reruns only when the diff since the stamped tree selects a test in it — one rule, the same one that chose the tests; an error → rerun (T-7) | 2026-12-01 | Claude | AMBER |
| G-D9 | This iteration's Close | selected · full | **full, once** — it changes `tooling/vitest/**`, on the escalation list (T-2) | 2026-12-01 | Claude | AMBER |
| G-D10 | Narrow `src/shared` / `src/infrastructure` changes (additive vs behaviour-changed) | now · later | **later** — decided after a few log rows show the cost (pipeline-tuning report § 5) | 2026-12-01 | Claude | SCOPE |
| G-D11 | Go | — | **go, 2026-12-01** — build all rows, rows run on and are reviewed at Close; G-D7, G-D8, G-D9 confirmed | 2026-12-01 | user | RED |
| G-D12 | pipeline-tuning's `plans/test-report.md` was never committed — `.gitignore`'s `**/*-report.*` hid it, though its AS-BUILT and acceptance link to it | leave it out · add it now | **add it now, unchanged** (the file as it stood at that freeze), with `.gitignore` negations for `iterations/*/plans/test-report.md` and the report tooling — the freeze check now requires the report (T-8), and the record was meant to be in the freeze; not merged to `main`, so `iteration:freeze-check` accepts it | 2026-12-01 | Claude | SCOPE |
| G-D13 | Pre-merge review (verifier): 3 major, 6 minor, 2 nits | fix · accept | **fix all in one round** — the stamp credits a selected run only for the files it ran, filtered runs write no stamp; a migration statement is judged by every table it names; core = the `auth`, `audit`, `tenancy` schemas (AS-BUILT › Close — pre-merge review) | 2026-12-01 | Claude | SCOPE |
| G-D14 | Re-verification: 1 minor introduced (report credits no selected stamp), 1 minor + 1 nit left (`--` / `;` in multi-line or escape strings; reason text) | fix · accept | **fix** before the Close run, so it covers the final code | 2026-12-01 | Claude | SCOPE |
| G-D15 | The Close gate's production audit fails on two advisories published after the last push — cross-spawn 7.0.x (critical, GHSA-ghv9-86vm-4v8m, via argon2 › cross-env) and glob 13.0.5–14.0.5 (moderate, GHSA-qxr8-q827-836c, via @fastify/static and @sentry/bundler-plugins) | fix here · a separate fix iteration first · stop | **fix here** — `cross-spawn@>=7.0.0 <7.1.0` → `^7.1.0` (same major, resolves 7.1.2); the existing `@fastify/static>glob` / `@sentry/bundler-plugins>glob` parent overrides raised `^14.0.2` → `^14.0.6` (resolves 14.0.7) instead of a second glob entry; `deps:audit:prod` and the full-tree audit clean | 2026-12-01 | user | RED |
