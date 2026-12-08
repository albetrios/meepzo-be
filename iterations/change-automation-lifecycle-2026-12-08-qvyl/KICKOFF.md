# KICKOFF — change-automation-lifecycle-2026-12-08-qvyl

## 1. Header

Iteration `change-automation-lifecycle-2026-12-08-qvyl` · Process **full** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake note "1 received (BRIEF.md) · from scratch", Intake hash `7ebdfb52a4ec`,
Drop placed 2026-12-08) · Schema-routes — · 2026-12-08. Source: plan v5, Developer A, § 5 (A1).

## 2. Goal and scope

Small, safe fixes to how an automation is saved, deleted, restored, duplicated, switched on and off, and chosen when
several match — built so they hold as traffic grows.

- In scope: restore; the 10-second change lock; newest wins and the clash warning by trigger type; "no cap" on public
  replies; tag cleaning and `tags.when`; duplicate with fresh reply lines; the delete and reply-like-a-person texts
  ([L-D6](plans/decisions.md)–[L-D14](plans/decisions.md)).
- Out of scope: keyword match modes and their clash rule (A2); date windows; message versions (A3); lowercasing contact
  tags; the retention worker and its 180 days; a separate restore window; the front end; billing / limit removal (B1)
  (`intake-files/BRIEF.md` › Out of scope).

## 3. Locked decisions

- Backend only; branch `change/automation-lifecycle`; push after each green row; build under `/goal`
  ([L-D2](plans/decisions.md)–[L-D5](plans/decisions.md)).
- Restore: draft stays draft, else paused; until the 180-day purge; ref code reassigned with a warning; gate
  `automation:delete`, audited, idempotency key required ([L-D6](plans/decisions.md), [L-D7](plans/decisions.md),
  [L-D15](plans/decisions.md)).
- Delete reason stays optional ([L-D8](plans/decisions.md)); duplicate takes optional `public_reply_texts`
  ([L-D9](plans/decisions.md)).
- Lock: `state_changed_at` under the row lock, database clock; no-ops answer 200; restore does not lock
  ([L-D10](plans/decisions.md), [L-D16](plans/decisions.md), [L-D17](plans/decisions.md)).
- Newest wins on every go-live; backfill from `created_at`; the keyword test uses the same order; `published_at`
  exposed ([L-D11](plans/decisions.md), [L-D18](plans/decisions.md), [L-D21](plans/decisions.md)).
- `0` = no per-automation cap; the account gap and the 80 % slow-down stay ([L-D12](plans/decisions.md)).
- Tags: trim, collapse spaces, case-insensitive dedupe, no lowercasing; `when` default on read
  ([L-D13](plans/decisions.md), [L-D19](plans/decisions.md), [L-D20](plans/decisions.md)).
- The route review, sub-domain 1 final ([L-D22](plans/decisions.md)) — [`plans/routes-final.md`](plans/routes-final.md).

## 4. Features and order

`newest-wins` (first, as plan v5 asks) → `automation-state-lock` → `automation-restore` → `public-reply-no-cap` →
`automation-tags` → `automation-duplicate` → `lifecycle-end-to-end` ([`plans/features/`](plans/features/)).
`public-reply-no-cap`, `automation-tags` and `automation-duplicate` depend only on R1 and may run in parallel lanes.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `app.automations`: `published_at`, `state_changed_at`, the backfill, hour-limit check with `0` — spec [`routes-final.md` § 1.A.3](plans/routes-final.md); checklist ALC1 | table | — | `/be-build-requirement` (CHANGE table) | AC-6, AC-8 (data part) | Claude | done |
| R2 | Newest wins — go-live sets `published_at`; candidates, matcher and keyword test newest first; serializer field — spec AL5; checklist ALC5 | sub-domain | R1 | `/be-build-requirement` | AC-6 | Claude | done |
| R3 | Clash warning by trigger type, "any" clashes — spec AL6; checklist ALC6 | sub-domain | R2 | `/be-build-requirement` | AC-7 | Claude | done |
| R4 | 10-second lock on go-live and pause — spec AL4; checklist ALC4 | sub-domain | R2 | `/be-build-requirement` | AC-5 | Claude | done |
| R5 | Restore route — spec AL3, § 1.A.8–9; checklist ALC3 | sub-domain | R1 | `/be-build-requirement` (route chain) | AC-1–AC-4 | Claude | done |
| R6 | "No cap" — constants, DTO, reply lane branch — spec AL7; checklist ALC7 | background | R1 | `/be-build-requirement` | AC-8 | Claude | open |
| R7 | Tags — cleaning and `when` — spec AL8; checklist ALC8 | sub-domain | — | `/be-build-requirement` | AC-9, AC-10 | Claude | open |
| R8 | Duplicate with `public_reply_texts` — spec AL9; checklist ALC9 | sub-domain | — | `/be-build-requirement` (route chain) | AC-11 | Claude | open |
| R9 | Texts and docs — DELETE text, the 20 % skip, OpenAPI `en` / `es`, `docs/routes.txt` — spec AL10; checklist ALC2, ALC10 | flow | R1–R8 | `/be-routes-sync` + be-openapi-multilingual | AC-12, AC-13 | Claude | open |
| R10 | Acceptance and Close — `plans/acceptance.md`, the Close gates, the frontend route map, the test report | flow | R1–R9 | be-kickoff-iteration › Close | AC-1–AC-13 | Claude | open |

## 6. Requirements index

| File | Identifiers |
| --- | --- |
| [`data.md`](plans/requirements/data.md) | `data.automation-restore`, `data.automation-published-at`, `data.automation-state-changed-at`, `data.public-reply-hour-limit-no-cap`, `data.automation-tags-clean`, `data.automation-tags-when` |
| [`access.md`](plans/requirements/access.md) | `access.restore-automation` |
| [`operations.md`](plans/requirements/operations.md) | `operations.restore-automation`, `operations.state-change-lock`, `operations.newest-wins`, `operations.keyword-shared-warning`, `operations.duplicate-fresh-lines`, `operations.delete-reason-optional` |
| [`background.md`](plans/requirements/background.md) | `background.reply-pacing-no-cap` |
| [`integrations.md`](plans/requirements/integrations.md) | `integrations.meta-reply-limits` |
| [`quality.md`](plans/requirements/quality.md) | `quality.restore-audit`, `quality.restore-idempotent`, `quality.lock-database-clock`, `quality.scale-no-extra-reads`, `quality.reply-like-person-docs`, `quality.docs-and-locales` |
| [`notifications.md`](plans/requirements/notifications.md), [`realtime.md`](plans/requirements/realtime.md), [`files.md`](plans/requirements/files.md) | n/a |

## 7. Open AMBER items

- [L-D15](plans/decisions.md)–[L-D21](plans/decisions.md) — recommendations inside your answers (restore gate, audit
  and idempotency; restore does not lock; no-ops answer 200; `published_at` exposed; `tags.when` default on read; old
  tags cleaned on next save; keyword-test order). All confirmed with the route review; listed for the Close review.

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of `feat-instagram-dm-sending` (the automation routes, the matcher's
order) and the reply lane (`instagram-sending`) — each change recorded in `AS-BUILT.md` as it is built.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with your OK); `plans/acceptance.md` filled; the `AS-BUILT.md` summary and
Standing deviations written; the Close gates green; `plans/frontend-route-map.md` current; `plans/test-report.md` and
its log row written.

## 10. Verification

Brief mode: AC-1 to AC-13 (`intake-files/BRIEF.md`). Tests by the selection rules (be-kickoff-iteration › How tests are
chosen): each row runs what its change can reach. The plan touches code on the escalation list — `src/shared/locales/`
(new keys) — so the Close runs the full suite once (`pnpm ci:local --selected` escalates), with `pnpm test:rls-role`
and `pnpm sonar:scan`; the Close writes the test report (`pnpm iteration:test-report`).
