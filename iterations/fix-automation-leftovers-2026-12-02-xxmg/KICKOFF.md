# KICKOFF — fix-automation-leftovers-2026-12-02-xxmg

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | fix-automation-leftovers-2026-12-02-xxmg |
| Process | lite (one plan step, one go) |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-02 · Intake hash `329b1530417f` · Schema-routes — |
| Sources | feat-automation-health AS-BUILT (the R4 deferral, the accepted review minors); fix-dm-engine-hardening pending-and-deferred § 1.1 ([D71](../fix-dm-engine-hardening-2026-11-27-yqjt/plans/decisions.md)) |
| Branch | feat/instagram-automation |
| Date | 2026-12-02 |

## 2. Goal and scope

**Goal:** three leftovers closed — the window-closing notice and route 155's filter follow the
window's real end (the 7-day ad window included), the missed-comment sweep stops reading past
disconnected accounts on every run, and the health problems' automation lookup covers automation
problems only.

**Today:**

| Leftover | What the code does | Where |
| --- | --- | --- |
| Ad-window notice | the closing condition is "her last DM + 24 h ends within 2 h", and leaves out any conversation whose ad window lasts longer; the first read across organizations looks back 24 hours | `instagram-conversation-notice.repository.ts:78`, `instagram-conversation.repository.ts:175`, `instagram-conversation-window-check.processor.ts:53` |
| Disconnected accounts | the due listing reads in due-date order and drops not-connected accounts after the read; their date never moves, so they stay at the front of every run | `instagram-media.repository.ts:286`, `instagram-missed-comment-check.processor.ts:395` |
| Automation index | full index on (organization, automation), while the account and connection ones beside it are partial | `migrations/20261201110002_*.sql`, `health-problem.schema.ts:100` |

**In scope:** the three rows above ([L-D1](plans/decisions.md)).
**Out of scope:** the month-limit copy (already fixed — L-D1); any new route, field, notification
type or locale copy; renaming `notified_by_existing_notice`; an organization-wide funnel index; owner
tests on a real account; meepzo-fe.

## 3. Locked decisions

- L-D1 the three leftovers; L-D2 lite, backend only; L-D3 current branch; L-D4 push once after the
  freeze; L-D13 only the reachable tests — RED

All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

Three independent fixes; R1 and R2 touch different folders and could run as parallel lanes, but they
are small, so they run in order R1 → R2 → R3 → R4 (Close).

## 5. ROUTE

| Row | What | Kind | Depends on | Build with | Proves | Status |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | The window's real end for "closing" (L-D5): one SQL closing condition beside the rule's other SQL forms, used by the notice's organization read and route 155's filter; the key's start from the window that ends last (L-D6); the first read across organizations looks back 7 days (L-D7); one 2-hour lead (L-D8); TSDoc and the instagram-conversation overview | background + route behaviour | — | `/be-build-requirement` | AC-1–AC-6 | open |
| R2 | The sweep moves a due, not-connected account forward one cadence (L-D9): the due listing also returns due not-connected accounts (a deleted organization still left out, L-D11), the per-organization step claims the connected ones and moves the others forward, and the run's counts say how many it moved; TSDoc and the overview | background | — | `/be-build-requirement` | AC-7, AC-8 | open |
| R3 | `idx_health_problems_automation` partial (L-D12): the schema and a new append-only migration with its safety note | table (index only) | — | the schema-change chain (`be-sql-design-guard`, `be-db-migration-maintainer`) | AC-9 | open |
| R4 | Close: the gates on the reachable tests, the application-role tests, SonarQube, the pre-merge review, `plans/acceptance.md`, `AS-BUILT.md`, the test report; done → frozen → one push | verify | R1–R3 | the Close gates | AC-10 | open |

## 6. Requirements index

- `notifications.window-closing-follows-the-real-end` — R1
- `operations.inbox-window-closing-filter` — R1
- `background.disconnected-accounts-move-forward` — R2
- `quality.health-problem-automation-lookup` — R3
- `quality.reachable-tests-only` — R4

## 7. Open AMBER items

L-D5–L-D12 — see [plans/decisions.md](plans/decisions.md).

## 8. Standing deviations

n/a — Baseline none. Related frozen work this changes: feat-automation-health's deviation "The
window-closing notice — follows the 7-day window (AW5) — built with 24-hour bounds; an ad window
outlasting them is left out — AMBER, follow-up" is **resolved** by R1.

## 9. Definition of done

Every ROUTE row `done`; [plans/acceptance.md](plans/acceptance.md) filled; `AS-BUILT.md` with its
summary and Standing deviations; the Close gates green; `plans/test-report.md` and its log row
written; `pnpm iteration:status … done`, then `frozen`; one push after the freeze.

## 10. Verification

Each row runs the tests its change can reach (`pnpm test:select`); none of the rows touches
`src/infrastructure/` or `src/shared/`, so no full-suite escalation is expected. Close:
`pnpm ci:local --selected`, `pnpm test:rls-role:changed`, `pnpm sonar:scan`, `pnpm tsdoc:check`,
`pnpm routes:catalog:check` (no route change expected), then `pnpm iteration:test-report`.
Acceptance: the `BRIEF.md` criteria, AC-1–AC-10.
