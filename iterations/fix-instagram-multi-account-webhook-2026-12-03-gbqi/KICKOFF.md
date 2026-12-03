# KICKOFF — fix-instagram-multi-account-webhook-2026-12-03-gbqi

## 1. Header

Iteration `fix-instagram-multi-account-webhook-2026-12-03-gbqi` · Process **lite** · Mode initial · Baseline `none` ·
Intake mode `brief` (`intake-files/BRIEF.md`, Intake note "1 received (BRIEF.md) · from scratch", Drop placed
2026-12-03, Intake hash `24a3d3a9b3b3`) · Schema-routes — · 2026-12-03.

## 2. Goal and scope

Every live Instagram account of an organization gets its webhook events saved and its automations run — not only the
oldest-connected one.

- In scope: the webhook store's account read (by the entry's Instagram user id instead of the organization's
  oldest-connected account); removing the oldest-first single-account read and the two unused methods built on it
  ([P-D4](plans/decisions.md)); the regression test that reproduces the bug.
- Out of scope: the frontend; the organization lookup SQL function (correct today — keyed per account); the webhook
  subscription per account; recovering the events dropped during the night test (never stored, so nothing can
  re-queue them).

## 3. Locked decisions

- Ask before every commit and push, no pull request; backend only on `feat/instagram-automation`; lite with a
  `BRIEF.md` drop ([P-D1](plans/decisions.md), [P-D2](plans/decisions.md), [P-D3](plans/decisions.md)).
- Fix option A ([P-D4](plans/decisions.md)).
- Tests run only as the user picks them from a numbered table, at every row, the Close and the step 8 re-test
  ([P-D5](plans/decisions.md)).
- Defaults to confirm with the go: remove the freed settings-service dependency (P-D6); the regression test first, seen
  failing (P-D7); a picked file runs only the cases this fix adds or changes (P-D8); step 8 as an automated replay
  through the running stack (P-D9).

## 4. Features and order

One flow, built test-first: R1 reproduces the bug, R2 fixes it and removes the leftovers, R3 closes.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test: the webhook test factory accepts an Instagram id; one organization with three live accounts, one signed delivery with an entry per account → every entry stored, none unknown. It must fail on today's code (P-D7) | flow | — | `/be-build-requirement` (be-test-generator) | AC-1 (red half) | Claude | done |
| R2 | The fix: the account read by Instagram id inside the organization replaces the oldest-first read; the webhook account state uses it; the two unused oldest-first methods, their type and the freed settings dependency removed (P-D4, P-D6); the unit cases that pinned the old behaviour rewritten; TSDoc and the account overview updated | flow | R1 | `/be-build-requirement` (be-change-completeness-guard, be-tsdoc-export-guard, be-rls-tenant-isolation-guard, be-overview-doc-maintainer) | AC-1 (green half), AC-2, AC-3, AC-5 | Claude | done |
| R3 | Close and freeze: the Close gates as the user picks them, the pre-merge review, `plans/acceptance.md`, `AS-BUILT.md`, `plans/test-report.md` and its log row; then the step 8 replay on the frozen version (P-D9) | flow | R1, R2 | `/be-iteration` (be-kickoff-iteration › Close) | AC-4, AC-5 | Claude | done |

## 6. Requirements index

Brief mode: the `BRIEF.md` "What changes" items (the account read by Instagram id; the one-account read removed) and
its Rules (revoked, unknown and other-organization ids still dropped; the verified scope; no new table, route, env
variable or migration) — each traced to an acceptance item in [`plans/acceptance.md`](plans/acceptance.md).

## 7. Open AMBER items

P-D6, P-D7, P-D8, P-D9 ([`plans/decisions.md`](plans/decisions.md)) — confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of the launch (`launch-2026-11-20-ujai`, the single-account webhook
store, WH3 / WH10) and the DM-sending iteration (the channel account per account); each change is recorded in
`AS-BUILT.md`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary and Standing deviations; the
Close gates the user picked green and the skipped ones listed with their risk; `plans/test-report.md` and its row in
`docs/reference/testing/test-selection-log.md`; the step 8 replay passed; Status `frozen`.

## 10. Verification

Brief mode: the `BRIEF.md` acceptance criteria (AC-1 to AC-4) plus AC-5. No changed file is on the escalation list
(`ESCALATION_GLOBS`, `tooling/vitest/test-selection.util.ts`), so no full suite is due. Every test run — each row,
the Close gates (`pnpm ci:local --selected`, the application-role tests, `pnpm sonar:scan`) and step 8 — follows
the Test selection rule ([P-D5](plans/decisions.md)): a numbered table, the user's pick, only those run; the
pre-commit hook's `pnpm test:global` is always offered because a commit cannot happen without it. The Close writes
the test report (`pnpm iteration:test-report`).
