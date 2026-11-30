# KICKOFF — fix-instagram-automation-test-run-2026-11-29-diec

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-instagram-automation-test-run-2026-11-29-diec` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-11-29 · Intake hash `07f3f58e86eb` · Schema-routes — |
| Code base | `feat/instagram-automation` at `8465c3ed` |
| Date | 2026-11-29 |

## 2. Goal and scope

**Goal.** What the real Instagram test run of 2026-11-27 found, re-verified on the latest code, is fixed, along with the
same kinds of bugs the sweep found in the newly merged code. Messages leave the moment they are due. The logs, inbox,
contacts and broadcasts keep what really happened. Every Meta answer is read by its real shape. No fix waits for a
default-off flag.

**In scope:** T1, T2 (without the flag, [D2](plans/decisions.md)), T3's leftover copy, T4–T7, N1–N10, the flag-off rules
and tests ([D8](plans/decisions.md)), and the re-test on the real account.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the test run's 7 product questions; turning any
hardening flag on in production; `main`'s four clinic-removal commits; the test run's small notes. Backend only
([D9](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once, after the freeze.
- [D2](plans/decisions.md): T2's re-ask job id works whatever `SEND_FENCE_ENABLED` says.
- [D4](plans/decisions.md): a held DM / story start's reason is a new `ignored_reason` on the webhook event.
- [D5](plans/decisions.md): the follow answer is saved on the contact; the run still checks Meta every time.
- [D6](plans/decisions.md): a skipped event from her still counts for her broadcast (not erased, unsent or own).
- [D7](plans/decisions.md): tag counts add the deltas not yet folded.
- [D8](plans/decisions.md): three narrow fixes leave their flag (T2's id, N10's id, the audience recovery); flag-off tests for all 7 flags.
- [D9](plans/decisions.md): fix · full · backend only · `feat/instagram-automation` · Baseline none · brief.
- [D10–D14](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features, in build order:

1. [prompt-sending](plans/features/prompt-sending/story.md): every message leaves the moment it is due.
2. [complete-records](plans/features/complete-records/story.md): the logs, inbox and contacts keep what happened.
3. [broadcast-counting](plans/features/broadcast-counting/story.md): broadcasts count every delivery and reply.
4. [meta-answers](plans/features/meta-answers/story.md): every Meta answer is read by its real shape.
5. [tag-counts](plans/features/tag-counts/story.md): tag counts are current.
6. [flag-off](plans/features/flag-off/story.md): no fix waits for a flag.
7. [real-account-retest](plans/features/real-account-retest/story.md): proved on the real account.

## 5. ROUTE

Schema first, then the sending fixes the others build on, then records, broadcasts, Meta answers, counts, the flag-off
tests, the re-test and Close. Each row's spec is its routes-final section; each row's checklist is that section's
code changes, including its TSDoc, overview and seed lines. The chain for every row: be-change-completeness-guard,
be-test-generator, be-tsdoc-export-guard, plus the skills named.

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `app.automation_comment_logs`: widen `public_reply_skip_reason`, add `hide_skip_reason` (routes-final § 2 ARC3, schema part) | table | — | `/be-build-requirement` · be-schema-generator → be-sql-design-guard → be-db-migration-maintainer → be-rls-tenant-isolation-guard | AC-11 | Claude | done |
| R2 | `app.instagram_webhook_events`: `ignored_reason` + its CHECKs (§ 3 WHC1) | table | — | `/be-build-requirement` · the schema chain as R1 | AC-7 | Claude | done |
| R3 | Fast job ids whatever the flag: reopen and retry `asks + 1`, the retry's tickets and lane wake (§ 1 SNC2, SNC3) | background | — | `/be-build-requirement` · be-workers-events | AC-2, AC-16, AC-17 | Claude | done |
| R4 | Wake an idle slow / reply lane on save (§ 1 SNC1) | background | — | `/be-build-requirement` · be-workers-events | AC-1 | Claude | done |
| R5 | "Wake a contact's held messages" helper (§ 1 SNC7) | background | R3 | `/be-build-requirement` · be-workers-events | AC-13 | Claude | done |
| R6 | A DM proved sent late reaches its broadcast, the inbox and the day counts (§ 1 SNC4) | background | — | `/be-build-requirement` · be-workers-events | AC-8 | Claude | done |
| R7 | The audience recovery with `RESUME_SWEEPS_ENABLED` off (§ 1 SNC5) + the wrong-email copy (§ 1 SNC6) | background | — | `/be-build-requirement` · be-workers-events · be-i18n-message-guard | AC-3, AC-17 | Claude | done |
| R8 | The comment service's "the automation hid this comment" write (§ 4 IAC1) | sub-domain | — | `/be-build-requirement` | AC-9 | Claude | done |
| R9 | Reply / hide results whatever the run state, the sent text, the skip reasons (§ 2 ARC1–ARC3) | sub-domain | R1 | `/be-build-requirement` | AC-6, AC-11 | Claude | done |
| R10 | Run-start hold reasons by start type, stored and shown on the event (§ 2 ARC4, § 3 WHC2–WHC3; RC-1) | sub-domain | R2 | `/be-build-requirement` · be-api-contract-guard → be-route-schema-doc-guard → be-route-catalog (+ be-openapi-multilingual) | AC-7 | Claude | done |
| R11 | The follow answer saved by the follow check and the profile read; the run checks live; the contact filter (§ 2 ARC5, § 5 CTC1–CTC2; RC-8) | sub-domain | — | `/be-build-requirement` | AC-5 | Claude | done |
| R12 | An automation hide marks the comment hidden; unhide works (§ 2 ARC6; RC-2, RC-3) | sub-domain | R8 | `/be-build-requirement` | AC-9 | Claude | done |
| R13 | A skipped event's broadcast reply, tap and chat-open (§ 3 WHC4) | sub-domain | — | `/be-build-requirement` · be-workers-events | AC-10 | Claude | done |
| R14 | Conversation releases and route 154 wake sending (§ 4 IAC2–IAC3; RC-4–RC-6) | sub-domain | R5 | `/be-build-requirement` · be-route-schema-doc-guard | AC-13, AC-14 | Claude | done |
| R15 | Meta readers: `subscribed_apps` by `app_id`; the mention readers answer nothing; `is_text_read` (§ 4 IAC4–IAC5, § 3 WHC5) | feature | — | `/be-build-requirement` · be-contract-test-maintainer | AC-4, AC-12 | Claude | done |
| R16 | Contract fixtures of Meta's documented answers for the listed readers (§ 4 IAC6) | feature | R15 | `/be-build-requirement` · be-contract-test-maintainer | AC-18 | Claude | done |
| R17 | Tag counts with the pending deltas (§ 5 CTC3; RC-7) | sub-domain | — | `/be-build-requirement` | AC-15 | Claude | done |
| R18 | Flag-off tests: each of the 7 hardening flags' user-visible path, and every fix above flag-off (K1, K2) | flow | R3–R17 | `/be-build-requirement` · be-env-schema-add (read only) | AC-17 | Claude | done |
| R19 | The re-test on the real account: the brief's checklist at production defaults and at `.env.example` (K4), with the owner | flow | R18 | be-kickoff-iteration › verify | AC-1–AC-7, AC-19 | owner + Claude | deferred — revised → AS-BUILT #19 (D24) |
| R20 | Close: the gates, `/be-pre-merge-review`, `plans/acceptance.md`, the `AS-BUILT.md` summary, `frontend-route-map.md` | flow | R19 | be-kickoff-iteration › Close | AC-19 | Claude | open — R21 added before it, AS-BUILT #21 (D25) |

Rows without a dependency between them (R1–R4, R6–R8, R11, R13, R15, R17) may run in parallel lanes only under a `/goal`
or your go (be-kickoff-iteration › Parallel lanes), each lane in separate files.

## 6. Requirements index

| Requirement | File |
| --- | --- |
| `data.ignored-reason`, `data.comment-log-reply`, `data.comment-hidden`, `data.contact-follow`, `data.mention-text-read`, `data.tag-counts-current` | [data.md](plans/requirements/data.md) |
| `operations.retry-at-once`, `operations.unhide-automation-hidden`, `operations.release-wakes`, `operations.message-access-wakes`, `operations.contact-follow-filter`, `operations.webhook-event-reason`, `operations.tag-list-current` | [operations.md](plans/requirements/operations.md) |
| `background.wake-on-save`, `background.reopen-job-id`, `background.held-wake`, `background.proved-sent`, `background.audience-recovery`, `background.late-result`, `background.held-reason`, `background.follow-live-check`, `background.broadcast-on-skip`, `background.subscription-check` | [background.md](plans/requirements/background.md) |
| `notifications.subscription-alarm-true` | [notifications.md](plans/requirements/notifications.md) |
| `integrations.subscribed-apps-shape`, `integrations.mention-readers`, `integrations.meta-fixtures` | [integrations.md](plans/requirements/integrations.md) |
| `quality.flag-off`, `quality.reuse`, `quality.no-double-count`, `quality.real-account-retest`, `quality.copy-invalid-email` | [quality.md](plans/requirements/quality.md) |
| access, realtime, files | n/a ([access.md](plans/requirements/access.md), [realtime.md](plans/requirements/realtime.md), [files.md](plans/requirements/files.md)) |

## 7. Open AMBER items

- **IA6 unverified fields:** any Meta field the docs do not show (e.g. `mentioned_comment.username`) stays marked
  unverified until R19's real-account re-test.
- **AR3 / AR4 reason lists:** the exact allowed values are listed from the code at R1 / R10 (each list is the set of
  reasons the code can produce there), and recorded in `AS-BUILT.md`.

## 8. Standing deviations

n/a — Baseline none. Related frozen iterations whose behaviour this fix changes, each recorded in decisions:
fix-dm-engine-hardening D9 (one flag per step, narrowed by D2 / D8), feat-instagram-inbox I-D3 (the release resumes the
bot, made prompt by IA2), fix-meta-unified-login F2 (the quick-reply removal, whose copy leftover SN6 finishes).

## 9. Definition of done

- Every ROUTE row `done` (or `deferred` with your OK).
- `plans/acceptance.md` filled with results and evidence.
- `AS-BUILT.md` rows, its summary and its Standing deviations written.
- The gates green: `pnpm ci:local`, `pnpm test:rls-role`, `pnpm sonar:scan` (pre-push), `pnpm routes:catalog:check`,
  `pnpm tsdoc:check`.

## 10. Verification

Brief mode: the `BRIEF.md` acceptance criteria, as AC-1–AC-19 in [acceptance.md](plans/acceptance.md). Each fix is
tested flag-off and flag-on (D8). The test run's cases are re-run on the real account (R19). The existing end-to-end
tests of every touched sub-domain stay green.
