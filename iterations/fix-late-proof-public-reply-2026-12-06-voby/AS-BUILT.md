# fix-late-proof-public-reply-2026-12-06-voby — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-06 — the active goal ("fix bugs following bug-fix-process.md, work
independently, only commit") gave every approval in advance ([P-D3](plans/decisions.md), [P-D4](plans/decisions.md))
· built in the detached worktree `meepzo-be-wt-b8` from `22b1e2b1`

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression tests first, red today | `automation-run.service.db.unit.test.ts` › "a comment’s first DM proved `sent` late (fix-late-proof-public-reply B8)": AC-1 hello `unknown` → proved `sent` → one reply, one hide, log `waiting` / `waiting`, the run at the hello's tap wait; AC-2 hello `sent` at once (unchanged); AC-3 `unknown` → late `failed` → nothing, still `any`; AC-4 a second proof → still one; AC-5 message 1 `unknown` → proved → no second reply / hide | none | — | P-D1 | the iteration's one commit | Claude (go given in advance) |
| R2 | B8: the reply / hide after a late-proved first DM | `AutomationRunService.applyBlockingResult`: `isFirstDirectMessageProvedLate` (`sent` + run `waiting` for `any` + `direct_message_sent_at` equal to `waiting_since_at`); `makePublicReplyAndHide` when it or `isFirstDirectMessage` holds on a comment run; doc comments on `applyBlockingResult`, `makePublicReplyAndHide` and the service header's step line | none | — | P-D1, P-D2 | the iteration's one commit | Claude (go given in advance) |
| R3 | Acceptance and close | `plans/acceptance.md` filled; the gates below; Status `done`, then `frozen`; one local commit on the detached HEAD | the full Close (`pnpm ci:local --selected`, `pnpm sonar:scan`, `/be-pre-merge-review`, `iteration:test-report`) not run — the brief's gate list; the tools ran with the worktree's `tsx` / `vitest` / `biome` / `tsc` directly, `pnpm exec` through a local shim (the symlinked `node_modules` makes `pnpm` try an install, which is refused) | P-D3, P-D4 | P-D3, P-D4 | the iteration's one commit | — |

## Verification

All test runs in the worktree's own test lane (`tooling/vitest/run-in-lane.ts`: lane `meepzo_be_wt_b8`, its own test
databases `meepzo_be_test_meepzo_be_wt_b8*` and Redis database 1 — never `meepzo` / `meepzo_ti`). The worktree has no
`.env.local`, so the global setup's migration child got throw-away test values (a fresh RSA key pair, the harness's
own fallbacks from `src/tests/setup.ts`, `DATABASE_SSL_ENABLED=false`) from the shell. The proof rows were read only
(`meepzo_ti`, 5–6 Dec 23:00–01:00Z).

| # | Test | Command | Result |
| --- | --- | --- | --- |
| 1 | Red proof — the new cases on the old code | `vitest run --project unit-db automation-run.service.db.unit.test.ts -t "fix-late-proof-public-reply"` | **red as expected: 2 failed / 3 passed** — AC-1 and AC-4 `expected { publicReplies: +0, hides: +0 } to deeply equal { publicReplies: 1, hides: 1 }` (no reply, no hide after the late proof); AC-2, AC-3, AC-5 green (unchanged behaviour) |
| 2 | Green — the whole engine file with the fix | `vitest run --project unit-db automation-run.service.db.unit.test.ts` | **80 / 80 passed** (409 s) |
| 3 | Static | `biome check src tooling` (`pnpm lint`), `tsc --noEmit` (`pnpm typecheck`, without the incremental cache in the shared `node_modules`), `pnpm tsdoc:check`, markdownlint | clean; TSDoc 0 / 0; 0 markdown issues |
| 4 | The gates, once at the end | `vitest run --project global --project unit --project unit-db` on `object-params.global.test.ts` and the `automation/automation-run/`, `instagram-sending/` folders (outgoing-message inside) | **global + unit: 35 files, 240 / 240 passed** (object-params 2 / 2 inside). **unit-db: 32 files, 389 passed, 1 failed of 390** (1,525 s) — the failure is `instagram-send-lane.service` "ends a lane's open stop row…": two stop rows of one millisecond in swapped order (`fast` / `broadcast`), the known flake recorded by fix-too-fast-group-ladder and fix-late-send-proof, outside this change |
| 5 | Re-run of the failing file alone | the same lane, `instagram-send-lane.service.db.unit.test.ts` | **8 / 8 passed** |

## Standing deviations

None. Built behaviour touched: AU24 / plan §7.2 — the public reply and hide now also follow a first DM proved `sent`
late after its `unknown` (P-D1); fix-late-send-proof-2026-12-05-ddcw P-D8 ("leave") revised (P-D2).

## Revisions to upcoming rows

None.

## Summary

A comment run whose first DM timed out (`unknown`) waits for `any` (D17); when a late proof shows it went out (Meta's
id, the echo or her tap — fix-late-send-proof B1 / B2), the run now also makes the public reply and the hide, as for a
first DM `sent` at once — the TB-42 runs 199192, 199421, 199447, 199616 and 199780 completed with none. The flag
needs the run to wait for `any` with `direct_message_sent_at` equal to `waiting_since_at`, which only the first DM's
`unknown` writes, so a later DM's late proof never makes them, and the proof moves the run out of `any`, so a second
proof makes nothing. No migration, no route change.

Follow-ups (not built): D17's re-ask of an `unknown` first DM still makes no reply / hide (P-D5); the TB-42 rows left
in `meepzo_ti` stay as they are (no data repair).
