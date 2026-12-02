# KICKOFF — feat-automation-health-2026-12-01-wegr

## 1. Header

Iteration `feat-automation-health-2026-12-01-wegr` · Process **full** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake note "1 received (BRIEF.md) · from scratch", Intake hash `dab4192df8d7`,
Drop placed 2026-12-01) · Schema-routes — · 2026-12-01.

## 2. Goal and scope

Every automation and Instagram account shows its health, and the team hears about problems before customers do.

- In scope: the delivery funnel with reasons, a health status per automation, the contact and comment lookup, account
  health in one read, webhook-silence detection, alerts, Meta's 7-day window for ad-started conversations
  ([H-D3](plans/decisions.md)).
- Out of scope: the frontend screens (meepzo-fe, from the frontend route map); outbound customer webhooks and a Zapier
  / Make app (the next iteration); an agency view; a public status page; AI; send or retry changes beyond the window
  rule ([H-D3](plans/decisions.md)).

## 3. Locked decisions

- Push once after the freeze; full process; backend only; Baseline none ([H-D1](plans/decisions.md)–[H-D4](plans/decisions.md)).
- Counts in `app.automation_outcome_day_counts`, kept 13 months ([H-D5](plans/decisions.md), [H-D9](plans/decisions.md)).
- Problem episodes in `app.health_problems`, resolved kept 90 days ([H-D6](plans/decisions.md), [H-D9](plans/decisions.md)).
- Alerts to Owner, Admin and Editor (`automation:update`), in-app and email ([H-D15](plans/decisions.md)).
- The lookup reads each source's own keep time ([H-D8](plans/decisions.md)); reads gated by existing codes ([H-D11](plans/decisions.md), HP10).
- The 7-day ad window: Meta confirmed, one rule for every caller ([H-D18](plans/decisions.md), [H-D19](plans/decisions.md)).
- The route review, all four sub-domains confirmed ([H-D14](plans/decisions.md), [H-D16](plans/decisions.md),
  [H-D17](plans/decisions.md), [H-D19](plans/decisions.md)) — [`plans/routes-final.md`](plans/routes-final.md).

## 4. Features and order

Screen features first, then the flow: `automation-outcomes` → `health-problems` → `account-health` → `ad-window` →
`health-end-to-end` ([`plans/features/`](plans/features/)). `ad-window` depends on nothing here and may run in a
parallel lane.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Sub-domain 1 — Automation outcomes: `app.automation_outcome_day_counts`, the counting through the analytics seam, the one-time fill, routes 1–2 — spec [`routes-final.md` § 1](plans/routes-final.md); checklist AOC1–AOC6 | sub-domain | — | staged-build prompt (NEW table) → `/be-build-requirement` (be-schema-generator chain, be-workers-events) | AC-1, AC-3 | Claude | open |
| R2 | Sub-domain 2 — Health problems: `app.health_problems`, the automation health fields, the evaluation, alerts, routes 3–6 — spec [`routes-final.md` § 2](plans/routes-final.md); checklist HPC1–HPC6 | sub-domain | R1 | staged-build prompt (NEW table) → `/be-build-requirement` (be-workers-events, be-i18n-message-guard, be-api-contract-guard) | AC-2, AC-5 | Claude | open |
| R3 | Sub-domain 3 — Instagram account health: the two account fields, the throttled stamp, silence from the missed-comment look, route 7 — spec [`routes-final.md` § 3](plans/routes-final.md); checklist AHC1–AHC4 | sub-domain | R2 | `/be-build-requirement` (CHANGE table; be-api-contract-guard, be-workers-events) | AC-2, AC-4 | Claude | open |
| R4 | Sub-domain 4 — Ad window: the contact field, intake, the one window rule for all 17 callers — spec [`routes-final.md` § 4](plans/routes-final.md); checklist AWC1–AWC4 | sub-domain | — | `/be-build-requirement` (CHANGE table + flow) | AC-6 | Claude | open |
| R5 | Flow — health end to end: a token break → problem → stopped → one alert → fixed → resolved → healthy; a delivery failure rate; webhook silence; the ad window with the engine, a lane and the broadcast audience — `plans/features/health-end-to-end/story.md` | flow | R1–R4 | `/be-build-requirement` (be-test-generator) | AC-2, AC-5, AC-6 | Claude | open |
| R6 | Acceptance and Close — `plans/acceptance.md`, the Close gates, the frontend route map, the test report | flow | R1–R5 | — | AC-1–AC-6 | Claude | open |

## 6. Requirements index

| File | Identifiers |
| --- | --- |
| [`data.md`](plans/requirements/data.md) | `data.delivery-counts`, `data.health-problems`, `data.health-state`, `data.account-signals`, `data.ad-conversation-start` |
| [`access.md`](plans/requirements/access.md) | `access.health-reads` |
| [`operations.md`](plans/requirements/operations.md) | `operations.automation-health`, `operations.contact-lookup`, `operations.comment-lookup`, `operations.account-health`, `operations.problem-list`, `operations.ad-window` |
| [`background.md`](plans/requirements/background.md) | `background.outcome-counting`, `background.one-time-fill`, `background.health-evaluation`, `background.webhook-silence`, `background.retention` |
| [`notifications.md`](plans/requirements/notifications.md) | `notifications.health-alerts` |
| [`integrations.md`](plans/requirements/integrations.md) | `integrations.meta-window`, `integrations.no-new-meta-calls` |
| [`quality.md`](plans/requirements/quality.md) | `quality.no-personal-data`, `quality.counts-in-commit`, `quality.no-edit-conflicts`, `quality.contention`, `quality.rls`, `quality.one-window-rule` |
| [`realtime.md`](plans/requirements/realtime.md), [`files.md`](plans/requirements/files.md) | n/a |

## 7. Open AMBER items

- [H-D12](plans/decisions.md) — no notice when a problem is resolved.
- [H-D13](plans/decisions.md) — the degraded / stopped thresholds (20 messages, 25 % failed, 24 h), tuned from the test report.
- [H-D18](plans/decisions.md) — Meta's webhook field for an ad-started message is confirmed at kickoff on a recorded webhook (R4's first step).

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of: `feat-instagram-insights` (the analytics day-count seam gains
outcomes, AO3), `feat-instagram-dm-sending` (every standard-window computation, AW3), `feat-instagram-inbox` (the window
end and the window-closing notice), `feat-instagram-engage` (the missed-comment look records silence, AH4) — each
recorded in `AS-BUILT.md` as it changes.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with your OK); `plans/acceptance.md` filled; the `AS-BUILT.md` summary and
Standing deviations written; the Close gates green; `plans/frontend-route-map.md` current; `plans/test-report.md` and
its log row written.

## 10. Verification

Brief mode: AC-1 to AC-6 (`intake-files/BRIEF.md`). Tests by the selection rules (be-kickoff-iteration › How tests are
chosen), never a fixed list: each row runs what its change can reach. The plan touches code on the escalation list —
`src/shared/` (the notification types, the public-id prefix) and the partition upkeep registry — so the Close runs the
full suite once (`pnpm ci:local --selected` escalates), with `pnpm test:rls-role` and `pnpm sonar:scan`; the Close
writes the test report (`pnpm iteration:test-report`).
