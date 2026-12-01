# KICKOFF — fix-instagram-pipeline-tuning-2026-12-01-gdjo

## 1. Header

Iteration `fix-instagram-pipeline-tuning-2026-12-01-gdjo` · Process **lite** · Mode initial · Baseline `none` · Intake mode
`brief` (`intake-files/BRIEF.md`, Intake hash `57b818be3d42`) · Schema-routes — · 2026-12-01.

## 2. Goal and scope

Make the Instagram pipeline's waits visible and remove the avoidable ones, with no new table and no new route.

- In scope: T1 metrics, T2 repair-duty offsets, T3 comment ageing, T4 one reply at a time per comment, T5 a stable A6
  test ([P-D2](plans/decisions.md)).
- Out of scope: T6 (splitting the worker service — after a week of T1's numbers), the owner tests, publishing, AI,
  real-time inbox push.

## 3. Locked decisions

- Push once after the freeze; backend only on `feat/instagram-automation`; lite process ([P-D1](plans/decisions.md),
  [P-D3](plans/decisions.md), [P-D4](plans/decisions.md)).
- Defaults to confirm with the go: Meta usage as a max + band counts (P-D5); duty offsets index × 3 s (P-D6); comment jobs
  raised after 2 minutes by the pick-up (P-D7); a second reply refused with `409 instagram_comment_reply_in_progress`
  under a short Redis lock, fail open (P-D8); `ANALYZE` before A6's plan (P-D9).

## 4. Features and order

The rows are independent; T5 first (it keeps the later full runs green), then T1 (it measures the rest), then T2, T3, T4.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | T5 — `ANALYZE` the runs parts before A6 reads its plan (P-D9) | flow | — | `/be-build-requirement` | AC-5 | Claude | open |
| R2 | T1 — oldest-waiting age per queue, slot wait histogram and give-back counter, Meta usage max and bands; the two alerts in the observability runbook (P-D5) | background | — | `/be-build-requirement` (be-production-hardening-guard, be-workers-events) | AC-1 | Claude | open |
| R3 | T2 — the 19 repair duties at index × 3 s in a six-field cron; the scheduler test pins the offsets (P-D6) | background | — | `/be-build-requirement` (be-workers-events) | AC-2 | Claude | open |
| R4 | T3 — the webhook pick-up raises comment intake jobs waiting > `INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES` to priority 1 (P-D7) | background | — | `/be-build-requirement` (be-workers-events) | AC-3 | Claude | open |
| R5 | T4 — a per-comment Redis lock around route 176's Meta call; the second reply `409 instagram_comment_reply_in_progress` (i18n `en`, `es`), fail open (P-D8) | feature | — | `/be-build-requirement` (be-api-contract-guard, be-idempotency-guard, be-i18n-message-guard) | AC-4 | Claude | open |
| R6 | Acceptance and close — `plans/acceptance.md`, the Close gates, the docs that name these numbers | flow | R1–R5 | — | AC-6 | Claude | open |

## 6. Requirements index

T1 metrics · T2 duty offsets · T3 comment ageing · T4 one reply at a time · T5 stable A6 — each is one `BRIEF.md`
paragraph and one acceptance item (`plans/acceptance.md`).

## 7. Open AMBER items

P-D5, P-D6, P-D7, P-D8, P-D9 ([`plans/decisions.md`](plans/decisions.md)) — confirmed by the user's go.

## 8. Standing deviations

n/a — Baseline `none`. Touches built behaviour of `fix-dm-engine-hardening` (the repair duties' schedule, the slot
limiter's metrics) and `change-instagram-ux-polish` (route 176), each recorded in `AS-BUILT.md` as it changes.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; `AS-BUILT.md` with its summary; the Close gates green
(`pnpm ci:local`, `pnpm test:rls-role`, `pnpm sonar:scan` 0 issues).

## 10. Verification

Brief mode: the five `BRIEF.md` acceptance criteria (AC-1 to AC-5) plus AC-6 (the existing suites of every touched area
and the Close gates).
