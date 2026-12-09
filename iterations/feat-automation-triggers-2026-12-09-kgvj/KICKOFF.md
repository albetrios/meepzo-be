# KICKOFF — feat-automation-triggers-2026-12-09-kgvj

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-automation-triggers-2026-12-09-kgvj` |
| Mode | initial (Baseline `none`; the code at A1's frozen tip `2d6f7e2` is "today") |
| Intake | mode `brief` · note "1 received (BRIEF.md) · from scratch" · placed 2026-12-09 · hash `401d522262de` · Schema-routes — |
| Branch | `feat/automation-triggers` (T-D2) |
| Date | 2026-12-09 |

## 2. Goal and scope

**Goal:** more ways to decide when an automation answers — keyword match modes, a date window on every trigger, "this
post and newer", any ad and boosted posts, a keyword test before saving, story reposts, and the features Meta has
confirmed taken off the untested lists.

**In scope:** `intake-files/BRIEF.md` What changes 1–9 (routes-final § 1; 8 routes, 3 columns, no new table, no new
background work).

**Out of scope:** the follow trigger and Live (A3), message versions (A3), a synonym list (T-D7), work at a window's end
(T-D8), `schedBy` (T-D11), `live_comment` and `mention` on the untested list (T-D24).

## 3. Locked decisions

- T-D2 — build on A1's frozen tip, branch `feat/automation-triggers`; the merge to `main` carries A1 + A2.
- T-D3 — backend only. T-D4 — commit per green row, push once after freeze; no PR; merge only after a separate approval.
- T-D5, T-D26 — rows run on to Close after the plan approval; stop before freeze, push and merge.
- T-D6 — story repost = a DM with a `story` / `ig_story` attachment.
- T-D7 — `contains` = substring, `similar` = + one-letter typos (today), no synonyms; rows with keywords → `similar`.
- T-D8 — a window's end stops matching only; status stays `live`.
- T-D9 — keyword match beats `any` on the same target, then newest.
- T-D10 — boosted-post ad comments match the post's comment automations, always.
- T-D24 — untested lists as plan v5; `live_comment`, `mention` stay.
- T-D25 — route review final (rev 1).

All rows: [`plans/decisions.md`](plans/decisions.md).

## 4. Features and order

1. [`keyword-match-modes`](plans/features/keyword-match-modes/story.md) (screen)
2. [`active-window`](plans/features/active-window/story.md) (screen)
3. [`post-and-ad-targets`](plans/features/post-and-ad-targets/story.md) (screen)
4. [`draft-keyword-test`](plans/features/draft-keyword-test/story.md) (screen)
5. [`story-repost`](plans/features/story-repost/story.md) (flow)
6. [`untested-lists`](plans/features/untested-lists/story.md) (flow)

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `app.automations`: `keyword_match` (+ backfill), `active_starts_at`, `active_ends_at`, `target_scope` `from_post`; the checks — spec [`routes-final.md` § 1.A.3](plans/routes-final.md); checklist ATC1 | table | — | `/be-build-requirement` (CHANGE table) | A-1, A-3, A-5 (data part) | Claude | done |
| R2 | Match modes — constants, DTO, validator (keywords unless `any`), serializer, matcher (`contains` / `exact` / `similar` / `any`, keyword before `any`), saved keyword test, clash warning by mode — spec AT4, AT9, AT12; checklist ATC4–ATC6, ATC9, ATC10 | sub-domain | R1 | `/be-build-requirement` | A-1, A-2, A-9 | Claude | done |
| R3 | Active window — fields, `window_state`, the window filter on every matcher path (live events, catch-up, past comments) by event time, `story_reply` `between` — spec AT5; checklist ATC4–ATC8 | sub-domain | R1 | `/be-build-requirement` | A-3 | Claude | done |
| R4 | Window checks — `window_order`, `window_too_short`, `window_ended` at go-live and live save — spec AT6; checklist ATC5 | sub-domain | R3 | `/be-build-requirement` | A-4 | Claude | done |
| R5 | `from_post` — save resolves the post's publish time; matcher; `target_post_not_found` — spec AT7; checklist ATC4–ATC6, ATC10 | sub-domain | R1 | `/be-build-requirement` | A-5 | Claude | done |
| R6 | Any ad + boosted post — `ad_id` optional, specific before any; dispatch reads `original_media_id`; intake looks up the original post — spec AT8; checklist ATC5–ATC8 | sub-domain | R2 | `/be-build-requirement` | A-6, A-7 | Claude | done |
| R7 | Draft keyword test — `POST /app/automations/keyword-test` (DTO, validator, controller, route schema, service) — spec AT11, routes-final 1.7 #8; checklist ATC9 | sub-domain | R2 | route-change chain | A-8 | Claude | done |
| R8 | Story repost — dispatch marks a shared story; run engine offers it to `story_repost` first — spec AT10; checklist ATC6–ATC8 | flow | R3 | `/be-build-requirement` | A-10 | Claude | done |
| R9 | Untested lists — remove the six entries; keep `live_comment`, `mention` — checklist ATC3 | flow | R6, R8 | `/be-build-requirement` | A-11 | Claude | done |
| R10 | Docs and copy — route text, OpenAPI (`en`, `es`), locales, `docs/routes.txt`, overviews, seeds — checklist ATC2, ATC11 | flow | R2–R9 | `/be-routes-sync` + be-change-completeness-guard | A-12 | Claude | done |
| R11 | Acceptance and Close — `plans/acceptance.md`, the Close gates, the frontend route map, the test report | flow | R1–R10 | be-kickoff-iteration › Close | A-1–A-12 | Claude | open |

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `data.keyword-match`, `data.active-window`, `data.from-post-target`, `data.any-ad` | [data.md](plans/requirements/data.md) |
| `access.keyword-test` | [access.md](plans/requirements/access.md) |
| `operations.keyword-match-modes`, `operations.clash-ranking`, `operations.clash-warning-by-mode`, `operations.active-window`, `operations.window-checks`, `operations.from-post`, `operations.story-reply-between`, `operations.any-ad`, `operations.draft-keyword-test` | [operations.md](plans/requirements/operations.md) |
| `background.event-time-window`, `background.no-end-of-window-work` | [background.md](plans/requirements/background.md) |
| `integrations.story-repost`, `integrations.boosted-post`, `integrations.untested-lists` | [integrations.md](plans/requirements/integrations.md) |
| `quality.backward-compatible`, `quality.hot-path-cost`, `quality.migration-safety`, `quality.docs-and-copy` | [quality.md](plans/requirements/quality.md) |
| notifications, realtime, files | n/a |

## 7. Open AMBER items

T-D11 (no `schedBy`), T-D12 (`exact` normalising), T-D13 (`any` keeps keywords), T-D14 (extra starts need keywords),
T-D15 (six keyword triggers), T-D16 (event time), T-D17 (checks at go-live and live save), T-D18 (`from_post` resolved at
save), T-D19 (`from_post` comment only), T-D20 (story share stays a `message` event), T-D21 (repost first), T-D22 (`any`
DM needs text), T-D23 (draft test gate; 400 for an unknown account).

## 8. Standing deviations

Baseline `none`. A1's standing deviations (restore clears `state_changed_at`; audit action `app.automation.restore`;
"no cap" doubles the gap to 40 s at 80 %) are untouched by this iteration — kept.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with the user's OK); `plans/acceptance.md` filled; the `AS-BUILT.md` summary and
Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

Brief mode: A-1 to A-12 (`intake-files/BRIEF.md`). Tests by the selection rules (be-kickoff-iteration › How tests are
chosen): each row runs what its change can reach. The plan touches code on the escalation list — a migration and
`src/shared/locales/` (new keys) — so the Close runs the full suite once (`pnpm ci:local --selected` escalates), with
`pnpm test:rls-role` and `pnpm sonar:scan`; the Close writes the test report (`pnpm iteration:test-report`).
