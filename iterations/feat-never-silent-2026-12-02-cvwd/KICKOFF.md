# KICKOFF — feat-never-silent-2026-12-02-cvwd

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | feat-never-silent-2026-12-02-cvwd |
| Process | full |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-02 · Intake hash `05090ad57aca` · Schema-routes — |
| Branch | feat/instagram-automation |
| Date | 2026-12-02 |

## 2. Goal and scope

**Goal:** every automation miss gets a reason — a per-comment and per-contact trace, a dry-run test, a guard that names Meta's Business
Agent owning conversations (only from what Instagram sends), one support bundle without personal data, and three Meta-side name fixes.

**In scope:** the five sub-domains of [plans/routes-final.md](plans/routes-final.md) (final 2026-12-02): 4 new routes (1–4), 3 changed (5–7).
**Out of scope:** meepzo-fe screens (N-D2); changing Meta's routing setting for the customer (RG6); "Is it Meta or me?", ban-safety,
AI Assist, pricing; rule clarity (rank 11, not taken — N-D1); backfilling traces beyond stored rows.

## 3. Locked decisions

N-D1 scope (core + diagnostics) · N-D2 feat, full, backend only · N-D3 current branch · N-D4 push once after the freeze ·
N-D5 Baseline none · N-D6 only reachable tests · N-D7 record no-match comments · N-D8 only what Instagram sends ·
N-D9 test gate `automation:read` · N-D11–N-D15 the five route-review sub-domains confirmed (F1 retired names dropped, no replacement).
All in [plans/decisions.md](plans/decisions.md).

## 4. Features and order

comment-trace → automation-test → routing-guard → support-diagnostics; meta-fixes independent. Stories in `plans/features/`.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation trace — routes-final § 1 (TR1–TR6, TRC1–TRC4): the `nothing_matched` comment log + migration, `AutomationTraceService`, routes 1–2 | sub-domain | — | `/be-build-requirement` (CHANGE table + routes) | AC-1, AC-2, AC-3 | Claude | open |
| R2 | Automation test — routes-final § 2 (AT1–AT5, ATC1–ATC3): `AutomationTestService`, route 3 | sub-domain | R1 | `/be-build-requirement` | AC-4 | Claude | open |
| R3 | Routing guard — routes-final § 3 (RG1–RG6, RGC1–RGC6): the reason + migration, account facts, intake hand-off, problem kind + alert, routes 5–7 | sub-domain | R1 | `/be-build-requirement` (CHANGE tables, background) | AC-5, AC-6 | Claude | open |
| R4 | Support diagnostics — routes-final § 4 (SD1–SD4, SDC1–SDC3): route 4 | sub-domain | R1, R3 | `/be-build-requirement` | AC-10 | Claude | open |
| R5 | Meta fixes F1–F3 — routes-final § 5 (MF1–MF4, MFC1–MFC5) | background | — | `/be-build-requirement` | AC-7, AC-8, AC-9 | Claude | open |
| R6 | Flow — a comment that misses is explained by the trace; a 2534037 refusal opens the problem and shows in diagnostics | flow | R1–R5 | `/be-build-requirement` (flow e2e) | AC-1, AC-5, AC-10 | Claude | open |
| R7 | Close — gates on the reachable tests, application-role, SonarQube, pre-merge review, acceptance, frontend route map, test report; done → frozen → one push | verify | R1–R6 | the Close gates | AC-11 | Claude | open |

## 6. Requirements index

[data](plans/requirements/data.md): `data.trace-from-records`, `data.no-match-log`, `data.routing-reason`, `data.handoff-facts`,
`data.one-reason-vocabulary`, `data.meta-names-only` · [access](plans/requirements/access.md): `access.trace-scope` ·
[operations](plans/requirements/operations.md): `operations.comment-trace`, `operations.contact-trace`, `operations.automation-test`,
`operations.support-diagnostics`, `operations.routing-visible` · [background](plans/requirements/background.md): `background.routing-problem` ·
[notifications](plans/requirements/notifications.md): `notifications.routing-alert` · [integrations](plans/requirements/integrations.md):
`integrations.routing-webhooks`, `integrations.message-edit`, `integrations.insight-metric-names`, `integrations.story-metric-names` ·
[quality](plans/requirements/quality.md): `quality.read-only-explanations`, `quality.no-personal-data`, `quality.carried-fixes`,
`quality.reachable-tests`.

## 7. Open AMBER items

None. Owner tests (not questions): OT-1 standby / handover delivered to our login type; OT-2 an edited DM arrives; NO1 the story-insights payload.

## 8. Standing deviations

n/a — Baseline none. Related: fix-automation-leftovers carried the route 155 TSDoc line here (MF4).

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with your OK); `plans/acceptance.md` filled; `AS-BUILT.md` with its summary and Standing
deviations; the Close gates green; `plans/frontend-route-map.md`; `plans/test-report.md` and its log row; done → frozen; one push.

## 10. Verification

Each row runs the tests its change can reach (`pnpm test:select`); the plan touches no `src/shared`, `src/core` or `src/infrastructure`
code, so no full-suite escalation is expected (a migration selects the app domain). Close: `pnpm ci:local --selected`,
`pnpm test:rls-role:changed`, `pnpm sonar:scan`, `/be-pre-merge-review`, `pnpm iteration:frontend-map`, `pnpm iteration:test-report`.
Acceptance: the `BRIEF.md` criteria AC-1–AC-11.
