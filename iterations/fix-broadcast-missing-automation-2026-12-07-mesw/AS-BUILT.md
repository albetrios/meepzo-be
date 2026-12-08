# fix-broadcast-missing-automation-2026-12-07-mesw — as built

Baseline: none · KICKOFF.md go 2026-12-07 (lite, P-D14) · no commits, no push (P-D6) · the user picks every test run (P-D7)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (red) — AC-1–AC-4 (+ AC-7, P-D13) | 6 new cases: `broadcast-recipient/__tests__/unit/broadcast-missing-automation.db.unit.test.ts` (new — audience piece, chat-opens match, matched count; `notifyOrganizationKind` mocked as in `automation-backfill-read.db.unit.test.ts`; the purge simulated by deleting the `app.automations` row); `broadcast-segment.repository.db.unit.test.ts` +2 (throw on a missing id for `never` / `started` / `came_in`; `liveOnly`); `broadcast.integration.test.ts` +1 (Send with a soft-deleted automation → 422 on `conditions`, still a draft) | the matched-count case added (P-D13) | E1 taken at the go | P-D13 | — (P-D6: no commits) | 2026-12-07 · user · working tree |
| R2 | **C** — `automationIdOf` throws a typed internal error (P-D12) | `broadcast-segment.repository.ts` `automationIdOf` throws `Error('segment condition names automation <aut_…>, which did not resolve')`; `SegmentAutomationIds` TSDoc updated | a plain `Error`, not a new typed class | reuse before create: repositories throw a plain `Error` for an invariant (5 precedents, e.g. `automation.repository.ts:436`); it is never user-facing (the error handler answers 500 `errors:internal`); `came_in` · `first_automation` always carries a value (DTO refine), so `?? ''` cannot reach the throw on valid data | P-D12 superseded by agent-os (reuse) | — | 2026-12-07 · user · working tree |
| R3 | **B** — Send refuses a soft-deleted automation: live-only option on the existing lookup (P-D11), `conditions` item (P-D10), copy en + es, route 75 description, catalog / OpenAPI in sync | `findAccountAutomationIds({ …, liveOnly })` (`isNull(deleted_at)` when set; default unchanged); `BroadcastService.requireCompleteDraft` → private `areConditionAutomationsLive` → `errors[]` item `{ field: 'conditions', reason: 'automation_deleted' }`, key `errors:broadcastProblems.automation_deleted` (en + es); route 75 description names `conditions`; `pnpm docs:all` regenerated the (gitignored) OpenAPI + Postman, `docs:check` and `routes:catalog:check` in sync | none — the check runs only when the audience resolved (no second item beside `audience`) | — | P-D10, P-D11 | — | 2026-12-07 · user · working tree |
| R4 | **A** + **E1** — `automation_gone` reason + CHECK migration; guarded cancel; one shared check in the audience piece, the chat-opens match and the matched count (P-D8, P-D9, P-D13); `broadcast.stopped` in `automation_problem` + copy en + es; notice via `notifyOrganizationKind`, keyed by the broadcast, in the cancel's unit | `migrations/20261207120000_app_broadcasts_cancel_reason_automation_gone.sql` (CHECK + `automation_gone`); `BROADCAST_CANCEL_REASONS` + `automation_gone`; `BroadcastRepository.cancelForAutomationGone` (from `BROADCAST_ACTIVE_STATUSES`; `RETURNING` the organization's public id by sub-select, name, creator — `null` when it moved meanwhile); new `broadcast/broadcast-automation-check.service.ts` → `resolveBroadcastAutomationsOrCancel` (resolve → else cancel → notice only when this call cancelled; warn log `app.broadcast.cancelled_automation_gone`); callers: `buildAudiencePiece` (empty last piece, `channelAccount: null` — no sending wake), `handleChatOpened` (`continue` — she is not added), `countWaitingBroadcastMatched` (`null`); `NOTIFICATION_TYPES` + `broadcast.stopped` in kind `automation_problem` (automation editors + the creator as subject, email + in-app on by default); copy `common:notifications.broadcastStopped{Title,Message}` en + es; the notify dispatch unit test's pinned kind list + 1 | the check is a function in a `*.service.ts` file at the broadcast folder root (no class) | it is called from two services in two folders (broadcast, broadcast-recipient) — one function both import keeps the three paths identical; file name after `automation-test.service.ts` | P-D8, P-D9, P-D13 | — | 2026-12-07 · user · working tree |
| R5 | Docs: the broadcast and broadcast-recipient overviews, `src/FLOWS.md` / `src/POLICIES.md` where they list cancel reasons or notification types | `broadcast.overview.md` (Layout names `broadcast-automation-check.service.ts`; the state diagram's three cancels gain `automation_gone`; a Lifecycle paragraph: route 75's `automation_deleted` refusal, the one check, the guarded cancel, the `broadcast.stopped` notice, `automationIdOf` throws); `broadcast-recipient.overview.md` (the piece and the chat-opens row run the check); `docs/reference/runtime/workers-and-events.md` (the audience-build row's `automation_gone` cancel) | `src/FLOWS.md` / `src/POLICIES.md` unchanged | neither lists cancel reasons or notification types (grep: no `organization_off`, `automation_problem` or `NOTIFICATION_TYPES` there) | — | — | 2026-12-07 · user · working tree |

## Test runs (P-D7 — the user's picks)

| Row | Offered | Picked | Skipped (risk) | Result |
| --- | --- | --- | --- | --- |
| R1 | 1 missing-automation db · 2 segment repository db · 3 broadcast integration · 4 git-hook policy unit · 5 ten tooling units (they mention the iteration folder) · 6 `pnpm test:global` | 1, 2, 3 | 4 (a test-file convention break surfaces at commit), 5 (low — no tooling code changed), 6 (a global policy break surfaces at Close) | **red as intended**: 6 new cases fail, 31 existing pass — #1+#2 `5 failed / 9 passed` (the audience built `createdCount: 2` — everyone — from `never` on a purged automation; the chat-opens match added her; the count left it waiting; `countAudience` answered `matched: 3` for a missing id; `liveOnly` returned the deleted one); #3 `1 failed / 22 passed` (Send answered 200 instead of 422). Logs: scratchpad `r1-run.log`, `r1-run-int.log` |
| R2 | 1 segment repo db · 2 segment integration · 3 segment count cache + once integration · 4 recipient service db · 5 broadcast flow e2e · 6 full selection (421 files, every app-booting test) · 7 `pnpm test:global` | 1–5 | 6 (app-boot tests that never build a segment — low), 7 (a global policy break surfaces at Close) | `1 failed / 45 passed`, 6 files: the C case **green**; the one failure is the `liveOnly` case (R3's, red by design). Log: scratchpad `r2-run.log` |
| R3 | 1 broadcast integration · 2 segment repo db · 3 broadcast service unit · 4 locale parity global · 5 broadcast flow e2e · 6 `pnpm test:global` · 7 full selection | 1–5 | 6 (a global policy break surfaces at Close), 7 (app-boot tests that never send a broadcast — low) | **`57 passed / 57`**, 5 files — the Send 422 case and the `liveOnly` case now green. Log: scratchpad `r3-run.log` |
| R4 | 1 missing-automation db · 2 recipient service db + unit · 3 audience processor + duties + resume db · 4 broadcast repository db + service unit · 5 notification dispatch unit · 6 broadcast flow + quick-reply e2e · 7 `pnpm test:global` · 8 `pnpm test:rls-role:changed` · 9 full selection (escalated: `src/shared` changed) | 1–7 | 8 (the cancel's `RETURNING` reads `tenancy.organizations` by sub-select; db-unit tests bypass RLS — proven instead by the step 8 replay, where the API and worker run as `meepzo_be_app`), 9 (Close decides) | **1–6: `70 passed / 70`, 11 files** — AC-1, AC-2, AC-7 green (the `recipient_failed` error lines are an existing negative case of the dispatch test); **7: `177 passed / 177`, 40 files**. Static: typecheck, Biome, `db:migrate:lint` 0 violations, `tsdoc:check` 0/0, `validate:domain` ✅. Logs: scratchpad `r4-run.log`, `r4-global.log` |
| R5 | 1 `enqueue-recovery.global.test.ts` (parses the edited workers-and-events table) · 2 `pnpm test:global` | 1 | 2 (a global policy break surfaces at Close; `test:global` was 177/177 at R4 and docs-only changes since) | **1: `5 passed / 5`**; markdown lint 0 issues (415 files) |
| R6 Close gates | 1 `pnpm ci:local --selected` · 2 `pnpm test:rls-role:changed` · 3 `pnpm sonar:up` + `sonar:scan` · 4 `pnpm test:global` | 2, 3, 4 | 1 (the build and the wide selection's app-boot tests; static gates green — typecheck, Biome, tsdoc 0/0, `validate:domain`, `db:migrate:lint`, `routes:catalog:check`, `docs:check`) | **2: exit 0 but selected nothing** (it reads committed changes; the change is uncommitted, P-D6) — the RLS question answered by the RLS reviewer instead (`plans/pre-merge-review.md`); **3: 0 issues / 0 hotspots**; **4: `177 passed / 177`** |
| R6 review fixes | 1 missing-automation db (4 cases, + the failed-notice case) · 2 neighbours: recipient service db + unit, audience processor db, broadcast service unit · 3 `pnpm test:global` · 4 broadcast integration as `meepzo_be_app` | 1, 2, 3 | 4 (the Send refusal under RLS unproven by a run; the RLS reviewer found no gap, and step 8 runs the API as the app role) | **1+2: `28 passed / 28`, 5 files** (the `app.broadcast.stopped_notice_failed` warn line seen); **3: `177 passed / 177`** · logs: scratchpad `fix-run.log`, `fix-global.log` |
| Step 8 re-test | 1 bug tests (missing-automation, segment repository, broadcast integration) · 2 replay through the running stack (AC-6) · 3 neighbour e2e (broadcast flow, quick-reply taps) | 1, 2 | 3 (an end-to-end flow break around the broadcast surfaces in PR CI; R4's pick ran them green) | **1: `38 passed / 38`, 3 files**; **2: AC-6 ✅** — see `plans/acceptance.md` (dev database: `pnpm db:migrate`, replay rows added and left in place under `org_imkm27hldrprz8p4fzvzi`, names "Step 8 replay B-08") |

## Revisions to upcoming rows

none.

## Pre-merge review (R6) — [plans/pre-merge-review.md](plans/pre-merge-review.md)

No critical or major finding; verifier PASS. The user chose to fix all four (2026-12-07):

- minor — the `broadcast.stopped` notice now runs in `withSavepoint` with `catch` → `logger.warn`
  (`app.broadcast.stopped_notice_failed`), the inbox new-message notice's pattern: a failed notice no
  longer rolls back the webhook intake's inbound write on the "chat opens" path, nor the cancel on
  the job paths (a failed notice is lost, logged). New case in
  `broadcast-missing-automation.db.unit.test.ts`.
- minor — `broadcast.overview.md`: the `scheduled --> cancelled` edge loses `automation_gone`
  (every caller acts on `sending` or `waiting_for_chats` only).
- nit — the migration header no longer says "metadata-only" (the CHECK scans the table).
- nit — local `pnpm docs:all` (gitignored output), `docs:check` in sync again.

`pnpm agent-os:review-clean` not recorded: it marks HEAD, and the change is uncommitted (P-D6) —
record it after the commit, if the user commits.

## Summary

B-08 is fixed all three ways the brief asked, plus E1:

- **A** — one check, `resolveBroadcastAutomationsOrCancel`, before the audience piece, the
  "when her chat opens" match and (**E1**, P-D13) the waiting broadcast's matched count: a purged
  automation → `cancelled` · `automation_gone` (new CHECK value, migration
  `20261207120000`), nothing built or matched, one `broadcast.stopped` notice (`automation_problem`,
  in-app + email, en + es).
- **B** — route 75 refuses a soft-deleted automation in the conditions: `422 broadcast_incomplete`,
  `errors[]` `conditions` · `automation_deleted` (en + es); the broadcast stays a draft.
- **C** — `automationIdOf` throws instead of reading automation `0` (a plain `Error`, the
  repository's precedent — P-D12 revised, the user's OK).

Proof: every bug test red before its fix and green after (AC-1–AC-4, AC-7); the step 8 replay through
the running stack as the application role (AC-6 ✅); the pre-merge review found no critical or major
issue and its four findings were fixed; Sonar 0 / 0; `test:global` 177/177.

- **Planned but not built:** none.
- **Built but not planned:** the notice in a savepoint (the pre-merge review's minor finding, the
  user's choice) — a failed notice is logged and never rolls back the cancel or the webhook intake.
- **Follow-ups (not in this iteration):**
  - meepzo-fe copy for the three new values (`plans/frontend-route-map.md` § 1) — the frontend is out
    of scope (KICKOFF), a sibling task under "same task, same pattern".
  - Local mail delivery fails in this environment (every outbox row `failed`, unrelated to B-08).
  - The replay rows stay in the local dev database (`org_imkm27hldrprz8p4fzvzi`, "Step 8 replay B-08");
    `pnpm dev:stack:reset-db` clears them if wanted.
  - `pnpm agent-os:review-clean` once a commit exists (it marks HEAD).

## Standing deviations

none — Baseline `none`, and the build matches `intake-files/BRIEF.md` (E1 and the notice savepoint
are additions the user decided, recorded in `plans/decisions.md` P-D13 and above, not deviations).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
