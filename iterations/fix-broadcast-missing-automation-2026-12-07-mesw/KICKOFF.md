# KICKOFF — fix-broadcast-missing-automation-2026-12-07-mesw

## 1. Header

Iteration `fix-broadcast-missing-automation-2026-12-07-mesw` · Process **lite** · Mode initial · Baseline `none` ·
Intake mode `brief` (`intake-files/BRIEF.md`, 1 received, from scratch, Intake hash `69a5c4b06d7c`) · Schema-routes — ·
2026-12-07. Bug B-08, bug fix process v4.

## 2. Goal and scope

A broadcast whose conditions name an automation that is missing (purged) or deleted never resolves it to id `0`: today
a `never` condition then matches every contact with an open chat, and every other automation condition matches nobody,
silently ([BRIEF](intake-files/BRIEF.md) › Why).

- In scope: **A** the audience build and the chat-opens match check every automation resolved, else the broadcast is
  `cancelled` · `automation_gone` and the automation editors get one in-app + email notice; **B** Send refuses a
  soft-deleted automation (`422 broadcast_incomplete`, item on `conditions`); **C** `automationIdOf` throws instead of
  answering `0`; the cancel-reason value list and its CHECK (one migration); the notification type and its copy
  (en + es); the Send route's description; TSDoc, overviews, the regression tests (red first).
- Out of scope: the frontend; the automation purge; the segment routes (already refuse an unresolved id); the
  automation delete route ([BRIEF](intake-files/BRIEF.md) › Out of scope). The matched-count job's `null` is now in
  scope ([P-D13](plans/decisions.md), E1).

## 3. Locked decisions

- Real bug ([P-D1](plans/decisions.md)); fix A + B + C ([P-D2](plans/decisions.md)); `cancelled` · `automation_gone`
  ([P-D3](plans/decisions.md)); in-app + email notice, type `broadcast.stopped` in `automation_problem`
  ([P-D4](plans/decisions.md)).
- Lite, backend only, `feat/instagram-automation` ([P-D5](plans/decisions.md)); no commits, no push
  ([P-D6](plans/decisions.md)); **the user picks every test run** ([P-D7](plans/decisions.md), RED — overrides the
  repository's automatic selection).
- AMBER: check in the service before the query ([P-D8](plans/decisions.md)); a stopped build answers an empty last
  piece ([P-D9](plans/decisions.md)); B's item on `conditions` ([P-D10](plans/decisions.md)); a live-only option on the
  existing lookup ([P-D11](plans/decisions.md)); a typed internal error for C ([P-D12](plans/decisions.md)).

## 4. Features and order

One flow, `flow.broadcast-missing-automation`. R1 (tests, red) → R2 (C) → R3 (B) → R4 (A) → R5 (docs) → R6 (close).
C lands first so any path that still reaches the fallback fails loudly while A and B are built.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (red today): the segment repository's id lookup throws on a missing public id; Send with a soft-deleted automation in the conditions → `422 broadcast_incomplete` naming `conditions`, still a draft; a scheduled broadcast whose automation row is purged before start → after the start and audience piece: `cancelled` · `automation_gone`, 0 recipients, 0 messages, one `broadcast.stopped` notification; a waiting (when-chat-opens) broadcast + a chat opening → contact not added, broadcast cancelled, one notification; the same waiting broadcast's matched count → cancelled, not `null`; a second run sends no second notice | flow | — | be-test-generator | AC-1–AC-4 | Claude | done |
| R2 | **C** — `automationIdOf` throws a typed internal error on a missing id (P-D12) | change | R1 | `/be-build-requirement` (be-tsdoc-export-guard) | AC-4 | Claude | done |
| R3 | **B** — Send's completeness check reads the conditions' automations live-only (option on the existing lookup, P-D11) and adds the `conditions` item (P-D10); copy key en + es; route 75 description; routes catalog / OpenAPI in sync | change | R2 | `/be-build-requirement` (be-api-contract-guard, be-route-schema-doc-guard, be-i18n-message-guard) | AC-3 | Claude | done |
| R4 | **A** — `automation_gone` in the cancel-reason list + schema CHECK + one migration; a guarded cancel in the broadcast repository; one shared "all resolved?" check used by the audience piece, the chat-opens match and the matched-count job (P-D8, P-D9, P-D13); the `broadcast.stopped` type in `automation_problem` + its copy (en + es); the notice through `notifyOrganizationKind`, keyed by the broadcast, in the cancel's unit | change | R2 | `/be-build-requirement` (be-db-migration-maintainer, be-schema-generator, be-workers-events, be-i18n-message-guard, be-rls-tenant-isolation-guard) | AC-1, AC-2, AC-7 | Claude | done |
| R5 | Docs: the broadcast and broadcast-recipient overviews, `src/FLOWS.md` / `src/POLICIES.md` where they list cancel reasons or notification types, TSDoc on every touched export | change | R3, R4 | be-overview-doc-maintainer, be-system-narrative-maintainer, be-change-completeness-guard | — | Claude | done |
| R6 | Close — the Close gates under P-D7 (numbered table, the user picks), `/be-pre-merge-review`, `plans/acceptance.md`, `pnpm iteration:test-report`, `done`; step 8 automated re-test (AC-6, the user picks); `frozen`; then ask about commit | flow | R1–R5 | — | AC-1–AC-7 | Claude | done |

## 6. Requirements index

`flow.broadcast-missing-automation` (AC-1–AC-7) — each `BRIEF.md` acceptance criterion is one row of
[`plans/acceptance.md`](plans/acceptance.md). Change files: [`plans/db-changes.md`](plans/db-changes.md) (1 CHANGED),
[`plans/route-changes.md`](plans/route-changes.md) (2 CHANGED), [`plans/worker-changes.md`](plans/worker-changes.md)
(3 CHANGED).

## 7. Open AMBER items

P-D8 – P-D12 — [`plans/decisions.md`](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled with evidence; `AS-BUILT.md` rows (with each row's picked and
skipped tests) and summary; the picked Close gates green; `plans/test-report.md` and its log row written; Status `done`
then `frozen`; nothing committed or pushed without the user's say.

## 10. Verification

Brief mode → the `BRIEF.md` acceptance criteria (AC-1–AC-5) plus the step 8 replay (AC-6). Tests are offered from
`pnpm test:select` for the change (broadcast, broadcast-segment, notification constants, one migration) and **run only
as the user picks** (P-D7); `pnpm test:global` is always offered. The plan touches a migration (`migrations/`) — the
selection counts it for the broadcast domain; it does not touch `src/infrastructure/`, so no full suite is expected.
