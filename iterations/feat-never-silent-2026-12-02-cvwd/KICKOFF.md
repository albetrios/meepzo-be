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

### 5b. Row details — what each row builds, and when it is done

Each row builds its route-review section **as written** (ditto); where agent-os cannot, it stops and asks. Paths are under
`src/domains/app/sub-domains/`.

**R1 — Automation trace** (routes-final § 1)

| Part | Build |
| --- | --- |
| Migration | `automation_comment_logs`: `overall_status` CHECK adds `nothing_matched`; `automation_id` NOT NULL → a CHECK "null only when `nothing_matched`"; schema + constants (`AUTOMATION_COMMENT_LOG_OVERALL_STATUSES`) |
| Engine | `automation/automation-run/automation-run.service.ts` `handleComment`: when no automation matched and the account has a live comment automation, write one `nothing_matched` log (no outcome count — no automation) |
| Readers made null-safe | every reader of comment logs: `automation-outcome.repository.ts` (lookups), `instagram-comment.repository.ts` (comment inbox), `broadcast-segment.repository.ts` (segments), the bulk seed — a `nothing_matched` row never counts as an automation's |
| Service | `automation-outcome/automation-trace.service.ts` (+ types, serializer): steps `received → matched → allowed → started → public_reply → opening_dm → replied`, reason → fix-key map, the 90-day window |
| Routes | route 1 in `instagram-account/instagram-comment/`, route 2 in `contact/`: controller, DTO / validator, OpenAPI, route catalog, authorization model, i18n (en, es) for the fix keys |
| Tests | trace service unit (every AC-1 reason); comment-log repository db (`nothing_matched` written, readers skip it); routes 1–2 integration (200, BOLA 404, team-only, 404 unknown comment) |
| Done when | AC-1, AC-2, AC-3 pass; the comment inbox, lookups and segments tests still green |

**R2 — Automation test** (routes-final § 2)

| Part | Build |
| --- | --- |
| Read-only checks | the comment gate and start limits made callable **without locks or writes** — today `commentGate` locks her waiting runs (`lockWaitingRunsOfContact`); the test reads them plainly instead. The engine's own path is unchanged |
| Service | `automation/automation-test.service.ts`: the engine's pure matcher (`automation-run-matching.util.ts`), `not_checked` without post or contact, `automation_not_testable` for other kinds |
| Route | route 3 in `automation/automation.routes.ts` (`POST`, no idempotency key), DTO (exactly one of `text` / `instagram_comment_id`), OpenAPI, catalog, authorization model |
| Tests | unit for each step state; db test "row counts before = after" (nothing written); integration (400 not testable, 404s, BOLA) |
| Done when | AC-4 passes; the run engine's tests still green |

**R3 — Routing guard** (routes-final § 3)

| Part | Build |
| --- | --- |
| Migration | CHECKs regenerated from constants: `instagram_send_attempts.result_group`, `instagram_outgoing_messages.reason`, `automation_outcome_day_counts.reason`, `health_problems.kind`; `instagram_accounts` + `routing_owned_elsewhere_at`, `last_handoff_reason` (+ CHECK on its four values) |
| Sending | `instagram-sending/instagram-sending.constants.ts`: 2534037 → group `conversation_owned_elsewhere`; `instagram-send-error.util.ts`: → skipped · `conversation_owned_elsewhere`; every list built from them (run skip reasons, broadcast recipient reasons) |
| Facts | the send core's result save writes `routing_owned_elsewhere_at` on that result; the webhook classifier records a hand-off notice's time and reason, then still ignores it for automations |
| Problem | `health-problem/`: kind `conversation_routing` (account), decide open / resolve from the account facts vs its last sent message; notification type, en / es copy, dedupe key |
| Routes | routes 5–7 serializers and OpenAPI; the fix key |
| Tests | error-table unit; settled reason + outcome count; facts from both sources (db); problem open → resolve (db); routes 5–7 integration |
| Done when | AC-5, AC-6 pass (OT-1 recorded in `plans/pending-and-deferred.md`); the send-core and intake tests still green |

**R4 — Support diagnostics** (routes-final § 4)

| Part | Build |
| --- | --- |
| Service | `instagram-account/instagram-account-health/instagram-account-diagnostics.service.ts`: route 5's object + open problems + the account funnel (a new sum-by-account in the outcome repository) + the trace without text |
| Route | route 4 beside route 5: query DTO, OpenAPI, catalog, authorization model |
| Tests | integration: the bundle; a scan of the whole JSON for comment text, usernames and names (none); BOLA 404; team-only |
| Done when | AC-10 passes |

**R5 — Meta fixes** (routes-final § 5)

| Part | Build |
| --- | --- |
| F1 | `instagram-insight.constants.ts`: drop `profile_views`, `website_clicks` (N-D15); test and the contract fixture |
| F2 | `channel-connection-meta/meta-graph.client.ts`: `message_edit` in the subscribed fields; the 10-minute subscription check's expected list; a refusal of that one field recorded, the others kept |
| F3 | `instagram-story-insight.constants.ts`: the retired names removed, no replacement (N-D16) — `reach`, `replies`; route 188's description; OpenAPI regenerated |
| MF4 | the route 155 service's TSDoc line |
| Tests | the metric list, the subscription list and the refusal tolerance; OT-2 recorded |
| Done when | AC-7, AC-8 (code side), AC-9 pass |

**R6 — Flow** (end-to-end)

| Part | Build |
| --- | --- |
| Test | `app/__tests__/e2e/never-silent-flow.e2e.test.ts`: a comment that matches nothing → the trace says so; a comment that matches but whose DM Meta refuses with 2534037 → the trace names it, the funnel counts it, the account problem opens, the diagnostics show it without text; a later sent DM resolves the problem |
| Done when | the flow is green |

**R7 — Close** — as section 9; the frontend route map lists routes 1–4 and the changes to 5–7 for meepzo-fe.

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
