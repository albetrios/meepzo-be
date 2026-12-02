# Test report — fix-comment-log-run-cancel-2026-12-01-ongy

Rendered on 2026-12-02 with the renderer behind `pnpm iteration:test-report` (`renderTestReport`), which refuses a frozen iteration — a back-fill · change: the files of its three commits `2185cb7`, `e7068b4`, `495cf40` · rules T-1–T-9 (`docs/reference/testing/testing-conventions.md` › Selecting the affected tests).

> **Back-filled on 2026-12-02 by `fix-comment-log-test-report-2026-12-02-qgee`** (decision C-D1). This iteration
> was frozen without its report (rule T-8). The selection below is the selector's answer today for the files its three
> commits changed (`2185cb7`, `e7068b4`, `495cf40`); the results are the runs its `AS-BUILT.md` records, not
> green-run stamps. Nothing else in this folder was changed.

## 1. What changed

11 file(s).

| Kind | Files |
| --- | --- |
| Docs | 1: `src/domains/app/sub-domains/automation/automation-run/automation-run.overview.md` |
| Domain code | 2: `src/domains/app/sub-domains/automation/automation-run/automation-comment-log.repository.ts`, `src/domains/app/sub-domains/automation/automation-run/automation-run.service.ts` |
| Iteration records | 5: `iterations/fix-comment-log-run-cancel-2026-12-01-ongy/AS-BUILT.md`, `iterations/fix-comment-log-run-cancel-2026-12-01-ongy/KICKOFF.md`, `iterations/fix-comment-log-run-cancel-2026-12-01-ongy/README.md`, `iterations/fix-comment-log-run-cancel-2026-12-01-ongy/plans/acceptance.md`, `iterations/fix-comment-log-run-cancel-2026-12-01-ongy/plans/decisions.md` |
| Tests | 3: `src/domains/app/__tests__/unit/app-updated-at.db.unit.test.ts`, `src/domains/app/sub-domains/automation/automation-run/__tests__/unit/automation-run.service.db.unit.test.ts`, `src/domains/app/sub-domains/automation/automation-run/__tests__/unit/automation-run.service.unit.test.ts` |

## 2. How the tests were chosen

Selection: **selected** — 439 of 1,527 (29 %) test files. 439 of 1527 test files: e2e 20, integration 72, unit-db 39, unit 142, chaos 10, global 40, performance 6, security 101, smoke 9.

| Rule | Test files it selected |
| --- | --- |
| always run | 302 |
| boots the app in a touched area | 53 |
| imports the changed code | 51 |
| names the changed path | 39 |
| loads a container that wires it | 15 |
| next to the changed code | 13 |
| the changed test | 3 |
| reads every source / test file | 2 |

| Project | Files |
| --- | --- |
| e2e | 20 |
| integration | 72 |
| unit-db | 39 |
| unit | 142 |
| chaos | 10 |
| global | 40 |
| performance | 6 |
| security | 101 |
| smoke | 9 |

## 3. Notable picks

Areas with no changed file that still ran, and the rule that picked them:

| Area | Selected / total | Why |
| --- | --- | --- |
| app/automation-outcome | 2 / 4 | imports the changed code |
| app/broadcast | 8 / 20 | boots the app in a touched area |
| app/channel-account | 2 / 8 | boots the app in a touched area |
| app/channel-connection | 6 / 25 | boots the app in a touched area |
| app/contact | 3 / 15 | always run |
| app/health-problem | 2 / 6 | imports the changed code |
| app/instagram-account | 14 / 52 | boots the app in a touched area |
| app/instagram-analytics | 1 / 6 | boots the app in a touched area |
| app/instagram-conversation | 5 / 24 | boots the app in a touched area |
| app/instagram-sending | 25 / 60 | imports the changed code |
| app/instagram-webhook | 11 / 33 | imports the changed code |
| app/saved-reply | 1 / 6 | boots the app in a touched area |
| audit | 2 / 23 | always run |
| auth | 3 / 33 | always run |
| auth/auth-webauthn | 1 / 12 | always run |
| billing | 1 / 11 | always run |
| billing/stripe-webhook | 5 / 28 | loads a container that wires it |
| billing/subscription | 4 / 39 | loads a container that wires it |
| infrastructure | 2 / 84 | imports the changed code |
| notify | 1 / 6 | always run |
| tenancy/member-roles | 1 / 22 | always run |
| tenancy/membership | 1 / 26 | always run |
| tenancy/organization | 1 / 47 | always run |
| tenancy/permission | 2 / 12 | always run |
| tests/chaos | 10 / 20 | always run |
| tests/e2e | 6 / 6 | always run |
| tests/global | 40 / 40 | always run |
| tests/integration | 23 / 62 | always run |
| tests/performance | 6 / 10 | always run |
| tests/security | 101 / 101 | always run |
| tests/smoke | 9 / 9 | always run |
| tests/unit | 103 / 366 | always run |
| upload | 1 / 30 | always run |
| user | 3 / 25 | always run |
| user/user-data-export | 1 / 17 | loads a container that wires it |

## 4. Skipped, and why

194 test files in 17 areas: nothing changed there, and no changed file is imported, booted or named by their tests.

| Area | Test files |
| --- | --- |
| auth/auth-method | 24 |
| auth/auth-mfa | 8 |
| auth/auth-mfa-session | 2 |
| auth/auth-session | 14 |
| auth/auth-trusted-device | 2 |
| billing/entitlement | 10 |
| billing/plan | 11 |
| notify/notification | 26 |
| notify/webhook | 39 |
| scripts | 3 |
| shared | 9 |
| tenancy | 10 |
| tests/contract | 16 |
| tests/helpers | 3 |
| user/user-bug-report | 4 |
| user/user-notification-preferences | 6 |
| user/user-settings | 7 |

## 5. Results

The green-run stamps that cover this working tree (rule T-4):

| Check | Result | Scope | Command | Duration | Tree |
| --- | --- | --- | --- | --- | --- |
| tests:fast | **no green stamp** | — | — | — | recorded in its AS-BUILT.md (no stamp — back-filled): TZ=UTC pnpm test fast lane 941 files / 8,498 tests green |
| tests:db-bound | **no green stamp** | — | — | — | recorded in its AS-BUILT.md (no stamp — back-filled): db-bound 159 / 161 files, 1,105 / 1,107 tests — 2 failures off this fix's path, each green alone |
| rls-role | **no green stamp** | — | — | — | recorded in its AS-BUILT.md (no stamp — back-filled): pnpm test:rls-role 232 files / 2,085 tests green |
| sonar | **no green stamp** | — | — | — | recorded in its AS-BUILT.md (no stamp — back-filled): not recorded |

## 6. Where the selection could be tuned

- 275 of 439 selected files ran only as always-run (security, cross-domain e2e, global policies, scanners).
- No green stamp for tests:fast, tests:db-bound, rls-role, sonar on this tree — run them before the freeze, or say in the log why not.
- Misses: CI's `pnpm test:selector-misses` lists any failing test the selection would have skipped; each becomes a fixture in `tooling/vitest/selector-fixtures.json` and a line in the log.
