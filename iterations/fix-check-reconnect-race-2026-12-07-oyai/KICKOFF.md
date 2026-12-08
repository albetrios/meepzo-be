# KICKOFF — fix-check-reconnect-race-2026-12-07-oyai

## 1. Header

Iteration `fix-check-reconnect-race-2026-12-07-oyai` · Process **lite** · Mode initial · Baseline `none` · Intake
mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `967b4ce18726`) · Schema-routes — ·
2026-12-07.

## 2. Goal and scope

A check that read the connection's token before a reconnect never breaks, re-stamps or revokes the connection the
reconnect left behind: its verdict applies only while the stored token is still the one it read.

- In scope: the token check job (`channel-connection-token-check.processor.ts` — the connection break, the two
  one-account breaks, the check stamp) and the callback check duty (same file — the revoke on an invalid
  `debug_token`); a connection-repository read that locks the connection row and tells whether the token is still the
  expected one; the outcomes and logs; TSDoc; the channel-connection overview; the reproducing tests (red today).
- Out of scope: senders, webhook intake and every other worker that breaks on a live Meta error
  ([P-D5](plans/decisions.md)); a migration ([P-D6](plans/decisions.md)); the profile refresh
  ([P-D9](plans/decisions.md)); the frontend; Meta app settings ([BRIEF](intake-files/BRIEF.md) › Out of scope).

## 3. Locked decisions

- Option A — the same-token guard ([P-D1](plans/decisions.md)); no database change ([P-D6](plans/decisions.md));
  scope = the two checks ([P-D5](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation`; no commit, no stage, no push by Claude
  ([P-D2](plans/decisions.md), [P-D3](plans/decisions.md)).
- **Test selection rule** — every test run: numbered table → the user picks → only those run; skips get a one-line
  risk ([P-D4](plans/decisions.md)). Automated acceptance, no real account ([P-D7](plans/decisions.md)).
- One guard unit in the processor, row lock then token re-read ([P-D8](plans/decisions.md)); every verdict write
  guarded, not the profile refresh ([P-D9](plans/decisions.md)); `superseded` / stays pending
  ([P-D10](plans/decisions.md)).

## 4. Features and order

One flow. R1 (tests, red) → R2 (the guard, green) → R3 (docs) → R4 (close). Step 8 (automated re-test) runs on the
frozen version.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Reproducing tests first (red on today's code), in `channel-connection-token-check.integration.test.ts` (or a sibling suite if it reads better): a reconnect between the check's read and its write — token check with Meta code 190 → connection and accounts stay `connected`, no notice; an account missing from a complete list / refused for a permission → stays `connected`; a permission refusal on the list → `scopes` and `last_check_error` unchanged; callback check with `debug_token` invalid → nothing revoked, token kept, check `pending`. Tests chosen by P-D4 | test | — | be-test-generator | AC-1–AC-4 | Claude | done |
| R2 | The guard: a connection-repository method that locks the connection row and answers whether the stored token equals the expected ciphertext; one guarded unit in the processor around `markConnectionBroken`, `markAccountBroken` (both stop reasons), `recordTokenCheck`, and around `revokeConfirmedInvalidConnection` in the callback duty; outcome `superseded` (+ step) and its log; the callback duty leaves the check pending (counted deferred) with its log; TSDoc (summary + `@remarks`) on every changed export; the result type's other readers updated | change | R1 | `/be-build-requirement`, be-workers-events, be-rls-tenant-isolation-guard, be-tsdoc-export-guard | AC-1–AC-5 | Claude | done |
| R3 | Docs: `channel-connection.overview.md` (the guard and the new outcome), any system narrative or doc that lists the token check's outcomes (grep), be-change-completeness pass | change | R2 | be-overview-doc-maintainer, be-change-completeness-guard | — | Claude | done |
| R4 | Acceptance and close — `plans/acceptance.md`, the Close gates under P-D4, `iteration:test-report`, `done`, `frozen`; no commit (P-D3) | flow | R1–R3 | be-kickoff-iteration › Close | AC-1–AC-5 | Claude | done |

## 6. Requirements index

`flow.check-reconnect-race` (AC-1–AC-6); each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). Background work: 2 CHANGED pieces —
[`plans/worker-changes.md`](plans/worker-changes.md). No table, no route — no `db-changes.md` or `route-changes.md`.

## 7. Open AMBER items

P-D8 (the guard's place and lock order), P-D9 (which writes), P-D10 (`superseded`, the check left pending) —
[`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`. Changes built behaviour of feat-instagram-dm-sending R51 (the token check, MC10) and
fix-dm-engine-hardening CC1/CC4 (the callback check's revoke). Recorded in `AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled (AC-1–AC-5 at Close, AC-6 at step 8); `AS-BUILT.md` with its
rows, the picked and skipped tests per row (P-D4); `plans/test-report.md`; Status `done`, then `frozen`; nothing
committed (P-D3).

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-6). Touches `src/domains/app/sub-domains/channel-connection/`
only (no `src/infrastructure/`, no shared code) → no full-suite escalation. Every test run follows P-D4: the
candidates from `pnpm test:select` and the Close gates (`pnpm ci:local --selected`, the application-role tests,
`pnpm sonar:scan`) are listed as a numbered table and only the user's picks run. Step 8 on the frozen version: the
bug tests, a replay through the running API and worker, the neighbouring tests — again by the user's pick.
