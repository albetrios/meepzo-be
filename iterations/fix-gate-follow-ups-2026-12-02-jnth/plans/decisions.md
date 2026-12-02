# Decisions — fix-gate-follow-ups-2026-12-02-jnth

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| F-D1 | Push policy | push per row · push once after the freeze | **commit locally per green row, push once after the freeze** | 2026-12-02 | user | RED |
| F-D2 | Process | lite · full | **lite** | 2026-12-02 | user | RED |
| F-D3 | Repositories and branch | own `fix/gate-follow-ups` branch · `feat/instagram-automation` | **backend only, `feat/instagram-automation`, no PR** — the user's "Branch feat/instagram-automation - no PR" | 2026-12-02 | user | RED |
| F-D4 | Which gate-test-reuse follow-up | per-lane stamp start · docs-only fast-lane skip · slot give-back metric · migration foreign-key rule | **per-lane stamp start only**; the rest stay follow-ups | 2026-12-02 | user | RED |
| F-D5 | `test:select --run` on an "everything" selection with no `--lane` delegates to `pnpm test` | re-record each lane with the run's start · leave `pnpm test`'s own per-lane stamps | **leave them** — `pnpm test` already stamps every lane, with the tree it hashed before its first test; a second record only overwrote the lane's start with the run's | 2026-12-02 | Claude | AMBER |
| F-D6 | Close scope | selected · full | **full once** — the change is gate tooling (`tooling/vitest/**`), on the escalation list (T-2); about 106 min + `test:rls-role` about 26 min, as gate-test-reuse measured | 2026-12-02 | Claude | AMBER |
| F-D7 | Close scope (supersedes F-D6) | full once · only the tests the change reaches | **only the affected tests** — the unit tests of the changed tooling; no full suite, no `test:rls-role` (no `src/domains` code changed) — the user: "don't run full suite-application-role - only what's affected in the iteration" | 2026-12-02 | user | RED |
