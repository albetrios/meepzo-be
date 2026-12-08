# change-automation-lifecycle-2026-12-08-qvyl — as built

Baseline: none · KICKOFF.md approved 2026-12-08 · built under the user's go to run on without stops (L-D5); every row
is reviewed at Close.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema — `published_at`, `state_changed_at`, backfill, hour-limit check with `0` (ALC1) | `migrations/20261208163513_app_automations_lifecycle.sql` (2 nullable columns, backfill `published_at = created_at` for live/paused inside NO FORCE / FORCE RLS, check re-added NOT VALID) + `20261208163514_app_automations_lifecycle_checks.sql` (VALIDATE, SHARE UPDATE EXCLUSIVE only); Drizzle columns; `AUTOMATION_PUBLIC_REPLY_HOUR_LIMITS` gains `0` + `AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP` | the check change is split across two files (add NOT VALID, then validate) | be-db-migration-maintainer: `add_check_without_not_valid`; validating in its own file never blocks writes as the table grows | — | `557db1b` | — |
| R2 | Newest wins — go-live sets `published_at`; candidates, matcher, keyword test newest first; serializer field (ALC5) | `changeState` sets `published_at = now()` on every go-live (resume included); one shared order `NEWEST_PUBLISHED_FIRST` (`published_at DESC NULLS LAST, id DESC`) on `listRunCandidates` and `listLiveOfAccount`; `AutomationMatchCandidate.published_at`; `byAge` → `byNewest` (8 call sites, same order in memory); read-only `published_at` on the Automation object; overview + `src/FLOWS.md` | the test factory now gives live/paused fixtures `published_at = now()`; four tests that assumed oldest-wins re-pointed at the newest go-live (AC-3.6 run test, keyword-test route + unit tests, the next-post e2e AC-10.4 — the last caught by the pre-push application-role run) | a fixture row with `published_at` null would never exist in production after R1's backfill and would order by id alone | — | `ee0e50e`, `85f8d74` | — |
| R3 | Clash warning by trigger type, "any" clashes; text names the winner (ALC6) | `listOtherLiveSharingKeywords` takes `triggerType` + `isMatchWithoutKeywords` (same `trigger_type` only; an empty list on either side clashes where the matcher takes it as "any") and reads newest go-live first, `LIMIT 10`; `listKeywordWarnings` gets the saved row and names the winner with the matcher's exported `byNewest`; new key `keywordSharedWithoutKeyword` + `{{winner}}` in `keywordShared` (en, es); route 2 and 5 descriptions; overview | "any" types listed as `AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES` (comment kinds, `story_reply`, `shared_post`) — the plan said "comment-like"; warnings capped at `AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT = 10`; the copy is agent-os's (the plan left it open) | the matcher also takes an empty list as "any" for a story reply and a shared post (`isOwnTargetedMatch`), so they clash the same way; the cap keeps one save's response bounded as accounts grow | — | `e1e81f1` | — |
| R4 | 10-second lock on go-live and pause (ALC4) | `changeState` stamps `state_changed_at = now()` only on a real status change (`CASE WHEN status <> new`); `readStateChangeWaitSeconds` reads the seconds left on the database clock (`GREATEST(0, CEIL(10 − elapsed))`) under the row lock the action already holds; `assertStateChangeAllowed` runs in go-live after the already-live no-op and in pause only for live → paused (a paused one's later `cancel` cut-off is not a status change); `409 automation_recently_changed` with `retry_after_seconds` and `Retry-After`; locales `en`/`es`; route text 32/33; `response-codes.md` and the overview; tests: service unit (the 409), integration (go-live → pause → 409 → after the lock 200; a never-changed draft goes live at once), test factory `expireAutomationStateChangeLock`, and the shared e2e helper `editAutomation` moves past the lock before a status action | none — `changeState`'s only callers are go-live and pause (L-D16) | one stamp in the one write path; the database clock, never the API's, so several API pods agree | L-D25 | `27d6fd9` | — |
| R5 | Restore route 4 (ALC3) | `POST /api/v1/app/automations/:automation_id/restore` (`automation:delete`, `idempotencyRequired`, rate limit, plan gate open — it never goes live); `lockDeletedByPublicId` (`FOR UPDATE`, deleted rows only) + `restore` (clears `deleted_at` / reason / note and the health fields, `draft` stays, else `paused`, clears `state_changed_at`, the `ref_code` given); `restoreAutomation` takes a free `ref_code` under `withRefCodeRace` when another automation holds it and answers warning `ref_code_changed` in `meta.warnings`; controller `createAutomationRestoreHandlers` (empty body); audit `app.automation.restore` (`automation_public_id`, `status`); locales `en`/`es` `refCodeChanged`; the DELETE text says restorable; `audit-logs.md`; the route lists (wiring test, authz coverage, organization scope, success statuses, authorization model); `docs/routes.txt` 253 → 254; integration: draft → draft, live → paused with its `published_at` and goes live at once, reason cleared, audited; taken link name → a free one + warning; missing / live / foreign → 404 | audit `app.automation.restore`, not `automation.restored`; `state_changed_at` cleared, not untouched; the DELETE text changed here (planned in R9) | the repo's audit naming; L-D16's "undo, then go live" (untouched kept the pre-delete stamp → 409); the DELETE text belongs with the route it now contradicts | L-D27, L-D28 | (this commit) | — |

## Revisions to upcoming rows

None yet.

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
