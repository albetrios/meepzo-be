# fix-attachment-upload-stop-2026-12-08-pmjq — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-08

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests first: an upload refused with 613 → lane stop; 190 → connection broken; a plain refusal unchanged — fence on and off | `instagram-send-core.service.db.unit.test.ts` — `describe('an upload Meta refuses with a stop answer')`, 3 cases × fence on / off (`withHardeningFlags`), the attachment service answering `upload_failed` with a `MetaGraphApiError` (Graph code in `details.code`): 613 → slow and broadcast lanes `stop_reason` `too_fast`, reply lane free, message `waiting`, `tries` 0, month 0, no DM call (AC-1, AC-3); 190 → one connection break (AC-2, AC-3); 100 → no stop, no break, `tries` 1, attempt `attachment` (AC-4). The slow lane's file-composing plug moved to a shared `slowRulesWithFile()` used by these and the last iteration's `coreWithFailingFile` | the lane stop is checked on the lane row's `stop_reason` (the stop's own state), not on an `app.instagram_send_stops` history row; the "never connected" part of AC-4 stays covered by the last iteration's AC-2 test | the lane row is what holds the lane; the history row follows from the same `startStop` | U-D1 | uncommitted (U-D3) | 2026-12-08 · user · working tree (uncommitted) |
| R2 | The fix: `sendClaimed`'s file-not-ready branch decides the outcome once and passes it to `settle` and `applyStops` | `instagram-send-core.service.ts` — in `sendClaimed`, `if (file.kind !== 'ready')`: `const outcome = file.outcome ?? (await this.decideOutcome({ target, message, reading: file.reading, context }))`, then `settle({ reading: file.reading, outcome })` and `applyStops({ …, outcome, … })` (was `file.outcome` / `file.outcome ?? null`), with a one-line comment citing U-D1. Same pattern as `callAndSettle` | — | — | U-D1, U-D7 | uncommitted (U-D3) | |
| R3 | Docs: the not-ready file decides its outcome once, and a refused upload's stop starts | `instagram-send-core.service.ts` — `sendClaimed` TSDoc (not-ready file: one outcome, its own else `decideOutcome`, its stop applied, no try used) and `resolveAttachment` TSDoc (a refused upload returns no outcome; `sendClaimed` decides it); `instagram-sending.overview.md` — one sentence after the fix-never-connected paragraph (613 `too_fast`, 190 `login_expired` start the same stop as a refused DM, other refusals `attachment`, a used try of 3). No other doc names refused uploads (grep over `src/*.md`, `docs/`) | — | — | U-D1 | uncommitted (U-D3) | |

### R1 verification — test pick (U-D4)

Offered: 1 the new block only (`-t 'an upload Meta refuses'`) · 2 the whole send-core db file · 3 `pnpm test:global`. **Picked: 2 + 3.** Skipped: 1 — inside 2.

| Run | Result |
| --- | --- |
| `pnpm exec vitest run --project unit-db …/instagram-send-core.service.db.unit.test.ts` | 4 failed / 32 passed (43.7 s) — the four AC-1 / AC-2 cases red on today's code, as planned: `expected null to be 'too_fast'` (no lane stop) and `expected [] to have a length of 1` (no connection break), fence on and off; the two AC-4 cases and every earlier case green (the helper refactor held) |
| `pnpm test:global` | 40 files, 177 passed (28.6 s) |
| `pnpm typecheck`, `biome check` on the file | clean |


### R2 verification — test pick (U-D4)

Offered (`pnpm test:select` selects 921 files — the core is imported widely — so a narrowed table): 1 the send-core db file · 2 `instagram-send-fence.db.unit.test.ts` · 3 the five lane service db files · 4 all 26 instagram-sending unit-db files · 5 `pnpm test:global`. **Picked: 1 + 2 + 5.** Skipped: 3 — the lanes see the result only through `sendClaimed`, and for groups without a stop the outcome is the one `settle` decided before (low risk); 4 — kept for Close.

| Run | Result |
| --- | --- |
| `pnpm exec vitest run --project unit-db …/instagram-send-core.service.db.unit.test.ts …/instagram-send-fence.db.unit.test.ts` | first try did not start — another Vitest run (pid 13630, not ours; gone a moment later) held the test-database lock; second try: 2 files, **49 passed** (54.9 s) — the four R1 cases now green |
| `pnpm test:global` | 40 files, 177 passed (24.8 s) |
| `pnpm typecheck`, `biome check` on the service | clean |


### R3 verification

Docs only, so no tests ran and nothing needed a pick (U-D4). `biome check` on the service: clean · `markdownlint-cli2` on the overview: 0 issues · `pnpm tsdoc:check`: MISSING_DESCRIPTION=0, MISSING_REMARKS=0 (budget 0/0).


### R4 Close — test pick (U-D4)

Offered (12 items): 1 `ci:local`'s static steps · 2 the bug-test files (send-core db + fence db) · 3 instagram-sending's 28 unit files · 4 its other 24 unit-db files (the 7 lane files among them) · 5 its 7 e2e + integration files · 6 the app-area files that boot the app (~85) · 7 the always-run files (~250) · 8 `pnpm test:global` · 9 contract tests · 10 `pnpm test:rls-role:changed` · 11 `pnpm sonar:scan` · 12 `/be-pre-merge-review`. **Picked: 1, 2, 3, 4, 5, 8, 12.**

Skipped, with the risk:

- 6, 7 — they run with the hardening flags on and reach the changed branch only through the send core, which 2/4/5 cover; an unrelated regression in them would show only in CI.
- 9 — no outbound client changed (Stripe, Resend, S3).
- 10 — the diff adds no query path and no table.
- 11 — SonarQube not scanned; the pre-push gate runs it before any push (none planned, U-D3).

| Run | Result |
| --- | --- |
| 1 — the 33 static steps of `tooling/validate/gates.ts` (one by one, `static-gates.sh`) | 32 passed (validate, scripts layout, domain strict / coverage / unit matrix, constants, test API prefix, API docs hub, test naming, route catalog, load coverage report, route HTTP coverage / success statuses / schema docs / param schemas / organization scope, structure tree, `docs:check`, docs links, `tsdoc:check` 0/0, agent-os check / triggers / generate / lock / outcomes, env example, project identity, migration lint, knip, build, build alias). **1 failed: `deps:audit:prod`** — the same 3 advisories as the last iteration (1 low, 1 moderate, 1 high; GHSA-3924-r96c-gp9w); no package file in this diff (follow-up) |
| 2 + 4 — `--project unit-db` on all 26 instagram-sending files | 25 files passed, **1 failed** · 285 passed / 1 failed (347 s). The failure: `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row when the next stop of its group starts (fix-stop-history-replace AC-1)" — the 5 stop rows with `broadcast` / `fast` swapped: the known order flake logged as a follow-up by fix-never-connected-retry-and-attachment-claim (it drives `InstagramSendLaneService` directly, no send core). The send-core and fence files — the four R1 cases among them — green |
| 3 — the 28 instagram-sending unit files | 28 files, 175 passed (31 s) |
| 5 — the 7 instagram-sending e2e + integration files | 7 files, 53 passed (46 s) |
| 8 — `pnpm test:global` | 40 files, 177 passed (34 s) |

Not ours, reported, not rerun: the Stop hook's turn-end run (unit + global, 185 files) failed several times with an empty error line while the picked runs held the test database; the picked unit (3) and global (8) runs above are green.

Follow-up runs (the user's 1a + 2a): the one failure rerun once — `pnpm exec vitest run --project unit-db …/instagram-send-lane.service.db.unit.test.ts -t "ends a lane"` — **1 passed** / 7 skipped (11.4 s): the known order flake, not caused by this change. After the two nit fixes: `biome check` on the service clean · `markdownlint-cli2` on the overview 0 issues · `tsdoc:check` 0/0 (comments only — no test run).

### R4 Close — pre-merge review (item 12)

Reviewers: be-verifier only (the diff touches no schema, migration, repository, worker, route, controller or infrastructure file — `pipelines.json` › `when`); read-only, no tests run. Verdict: **PASS** (`pnpm typecheck` clean; `biome check` on the two changed `.ts` files clean). No critical, major or minor finding.

| Severity | Where | Check | Finding | Fix (skill) |
| --- | --- | --- | --- | --- |
| nit | `instagram-send-core.service.ts` › `resolveAttachment` TSDoc | TSDoc accuracy | "else a used try of 3" omits an upload failure that reads `never_connected` (open circuit, refused connection): a sure "not sent", no try | be-tsdoc-export-guard — **fixed** (the user's 2a): `(…; `never_connected` — an open circuit, a refused connection — a sure "not sent", no try; else `attachment`, a used try of 3)` |
| nit | `instagram-sending.overview.md` (the fix-attachment-upload-stop sentence) | doc accuracy | the same omission | be-overview-doc-maintainer — **fixed** (2a): "an upload that never reached Meta (`never_connected`) waits as a sure \"not sent\", no try" |

Satisfied: layer discipline · no RLS or context change · no money, route, i18n or NODE_ENV surface · `decideOutcome` once per send, as `callAndSettle` · `tries` and `connection_failures` not counted twice · no test deleted or skipped. Untested (noted by the reviewer): an upload stop answer during a lane test (`finishTest`), now the same as the DM path; `retryAt` / `connection_failures` not asserted on the 613 case.


### Step 8 — automated re-test on the frozen version (U-D5, U-D8)

Offered: 1 bug tests (send-core db + fence db) · 2 instagram-sending unit · 3 its other unit-db · 4 its e2e + integration · 5 `pnpm test:global` · 6a replay, fence off · 6b replay, fence on · 7 `pnpm test:rls-role:changed`. **Picked: 1, 2, 3, 4, 5, 6a, 6b.** Skipped: 7 — the diff adds no query path or table (low).

| Run | Result |
| --- | --- |
| 1 + 3 — `--project unit-db` on instagram-sending | 26 files, 286 passed (318 s; the first try waited once for another run's test-database lock) — the order flake did not show |
| 2 — `--project unit` on instagram-sending | 28 files, 175 passed (35 s) |
| 4 — `--project e2e` / `integration` on instagram-sending | 7 files, 53 passed (55 s) |
| 5 — `pnpm test:global` | 40 files, 177 passed (30 s) |
| 6a — replay, fence off (`FAIR_SENDING_ENABLED=false`, `SEND_FENCE_ENABLED=false`): organization 49, automation 20 started from a DM "giveaway please", first message an image (`upl_step8uploadstopfixaaa`) | message `igm_6y63jes8dcnzi2zm76xnl` (fast lane): attempt 49 `never_connected` (the Meta circuit open from the seeded events — no call, no stop, `tries` 0, waited 5 s, `connection_failures` 1 — AC-4's never-connected half), attempt 50 the upload answered **613** (HTTP 400) → `too_fast`; **`app.instagram_send_stops` 11 (`broadcast`) and 12 (`fast`): `too_fast`, `error_code` 613, open, `stop_until` +15 min**; message `waiting`, `tries` **0**, `error_code` 613; no `…/messages` call for the account |
| 6b — replay, fence on (`FAIR_SENDING_ENABLED=true`, `SEND_FENCE_ENABLED=true`): organization 48, automation 1, the same DM, image `upl_step8uploadstopfixbbb` | message `igm_b352dobv3yf75oc53201o` (fast lane): attempts 79, 80 `never_connected` (open circuit), attempt 82 the upload answered **613** → `too_fast`, `call_started_at` empty (the file is prepared before any call); **stops 13 (`broadcast`) and 14 (`fast`): `too_fast`, 613, open, +15 min**; message `waiting`, `tries` **0**, `error_code` 613; no `…/messages` call for the account after the webhook |

How the replay ran (scratch only, nothing committed): the environment's API and worker stopped (`pnpm dev:stack:stop`, then its left-over `tsx watch src/worker.ts` child), so no worker of every family ran; accounts from `BULK_PROFILE=demo pnpm db:seed:bulk` with no worker up (no mail sent); one confirmed `message-media` JPEG upload row per organization (`upload.uploads`, file key `message-media/<organization>/step8.jpg`, no object in storage — the upload never reaches Meta); automations 20 and 1 changed to `hello` off and one image message (their steps backed up first); `pnpm ops:sending-state --minimum 1` for the flag-off build; the API and an instagram-only worker (`WORKER_QUEUE_FAMILIES=instagram`) started with a throwaway local `META_APP_SECRET` (never printed) and placeholder `META_APP_ID` / `META_CONFIG_ID` / `META_REDIRECT_URI`; the worker preloaded `meta-upload-613.preload.ts` — `POST /{id}/message_attachments` answered in-process with HTTP 400, code 613, every other Meta-host request refused in-process; no packet left for Meta. The signed DM webhook went to `/api/v1/app/social/channel-connections/meta/webhooks/instagram`. Both processes stopped after 6b. Afterwards, at the user's go (1a): `pnpm dev:stack:reset-db` — the dev database dropped, migrated and reseeded, the environment's API and worker restarted (stack live; 3 organizations, no automation, no step-8 upload, sending state 2 / 2).

Seen on the way (not this fix): the worker initialises PostHog from the environment's own settings, as the normal stack does.

## Revisions to upcoming rows

- none

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: `deps:audit:prod` — 3 advisories (1 low, 1 moderate, 1 high; GHSA-3924-r96c-gp9w), pre-existing, no package file here · `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row…" is still order-flaky (failed at this Close, passed on its one rerun) — already logged by fix-never-connected-retry-and-attachment-claim · an upload stop answer during a lane test (`finishTest`) and the all-accounts test now starts its stop as the DM path does, but no test drives it (reviewer note)

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus
what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
