# fix-never-connected-retry-and-attachment-claim-2026-12-08-ccqm — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-08

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests first, hardening flags off | `instagram-send-error.util.unit.test.ts` — 1 case: the flag-off ladder 5 / 15 / 60 / 60 s by `connectionFailures`, each `isConnectionFailure: true` (AC-1). `instagram-send-core.service.db.unit.test.ts` — `describe('a sure "not sent" with the hardening flags off')`, 3 cases: two `ECONNREFUSED` sends → `connection_failures` 1 then 2, `not_before` +5 s then +15 s, `tries` 0 (AC-2); the file service throwing a `55P03` after the claim → `waiting`, `tries` 0, `connection_failures` 1, +5 s, attempt `never_connected`, month and minute counts 0, Meta never called (AC-4); fence on → the error before the claim, nothing claimed (AC-5). Flags set through `withHardeningFlags` | The flag-on backoff case was already covered (`backs a sure "not sent" off with full jitter …`), kept as is for AC-3 | — | P-D1, P-D2 | uncommitted (P-D4) | 2026-12-08 · user · working tree (uncommitted) |
| R2 | Bug 1 fix in `decideInstagramSendOutcome`: flag-off ladder keyed on `connection_failures`, `isConnectionFailure: true` | `instagram-send-error.util.ts` — the `never_connected` flag-off branch returns `{ ...putBack({ isTryUsed: false, delayMilliseconds: ladderStep({ ladder: neverConnectedRetrySeconds, stopCount: connectionFailures }) × 1 000 }), isConnectionFailure: true }`. The caller (`InstagramSendCoreService.decideOutcome`) already passed `message.connection_failures` on both flag paths, and the result save already adds 1 when `isConnectionFailure` is set — no other change needed | none | — | P-D1, P-D8 | uncommitted (P-D4) | 2026-12-08 · user · working tree (uncommitted) |
| R3 | Bug 2 fix in `sendClaimed`: the after-claim `resolveAttachment` error caught, settled `never_connected` | `instagram-send-core.service.ts` — `sendClaimed` calls the new private `resolveAttachmentAfterClaim` when no prepared file is passed (fence off): it wraps `resolveAttachment`, and on any throw logs error `app.instagram_send.step_failed` (`what: 'attachment'`, `instagramMessagePublicId`, `error_name`, `error_code` — the failed-step event the runbooks watch) and answers `not_ready` with `readingOf('never_connected')` and no outcome (changed at the R5 pre-merge review, from its own warn event and the channel-dependent `classifyInstagramSendError` — see R5 Close) — so the existing `settle` decides it through `decideOutcome` (R2's ladder, `isConnectionFailure`, counts and the gate-1 place given back) and `applyStops` starts nothing (`never_connected` is no stop group). The fenced path (`prepared.file`, prepared before the claim) is unchanged | a private method instead of an inline `try` (keeps `sendClaimed` readable); a hide or a follow check has no file, so `hide_failed` / `check_not_possible` cannot arise here | — | P-D2, P-D9 | uncommitted (P-D4) | 2026-12-08 · user · working tree (uncommitted) |
| R4 | Docs: TSDoc on `decideInstagramSendOutcome` / `sendClaimed`, the `isConnectionFailure` and `neverConnectedRetrySeconds` comments, `instagram-sending.overview.md` | `instagram-send-error.util.ts` — `decideInstagramSendOutcome` @remarks (the ladder keyed on `connection_failures`, why not `tries`) and `InstagramSendOutcome.isConnectionFailure`; `instagram-send-core.service.ts` — `sendClaimed` (the unfenced file error settled), `decideOutcome` (`connection_failures` on both flag paths), `resolveAttachmentAfterClaim` (new, R3); `instagram-sending.constants.ts` — `neverConnectedRetrySeconds`; `instagram-outgoing-message.types.ts` + `.repository.ts` — the `isConnectionFailure` input comments; `instagram-sending.overview.md` — the flag-off wait (Sending fairness) and the unfenced after-claim file error (The fence) | also the types and repository comments, and `decideOutcome`'s TSDoc — they said the count was the backoff's only (the definition-of-done grep for `connection_failures`) | — | P-D1, P-D2 | uncommitted (P-D4) | 2026-12-08 · user · working tree (uncommitted) |

### R1 verification — test pick (P-D5)

Offered (from `pnpm test:select --why`, 14 files, + `pnpm test:global`): 1 the error-util unit file · 2 the send-core db file's new block · 3 the whole send-core db file · 4 the 4 iteration tooling files · 5 the other 5 tooling files · 6 the git-hook policy test · 7 `pnpm test:global`. **Picked: 1 + 2.** Skipped: 3–7 — risk: an R1-only change touches test files and the iteration folder only, so a skipped neighbour can only fail on a test-file or folder-shape problem; they are offered again at R2/R3 and Close.

| Run | Result |
| --- | --- |
| `pnpm exec vitest run --project unit …/instagram-send-error.util.unit.test.ts` | 1 failed / 35 passed — the new AC-1 case red: outcome without `isConnectionFailure: true` (today's flag-off branch) |
| `pnpm exec vitest run --project unit-db …/instagram-send-core.service.db.unit.test.ts -t 'a sure "not sent" with the hardening flags off'` | 2 failed / 1 passed / 27 skipped — AC-2 red (`connection_failures` 0, expected 1); AC-4 red (`Error: canceling statement due to lock timeout` escapes the turn); AC-5 green |
| `pnpm typecheck`, `biome check` on both files | clean |

Not our pick: the environment's turn-end hook ran the unit lane itself (2 files failed, one the expected AC-1 red; the second file was not named) — reported, not rerun (P-D5).


### R2 verification — test pick (P-D5)

Offered (from `pnpm test:select --why`, 452 files, grouped): 1 the error-util unit file · 2 the send-core db file's new block · 3 the whole send-core db file · 4 instagram-sending's other unit files (27) · 5 its other unit-db files (25) · 6 its e2e (2) + integration (5) · 7 the app-area files that boot the app (85) · 8 the always-run files (254) · 9 `pnpm test:global` (40) · 10 the iteration tooling files (12). **Picked: 1 + 2 + 3** (3 contains 2). Skipped: 4–10 — risk: a send-outcome change on the flag-off path only; the flag-on paths the other suites run (the harness turns the flags on) do not reach the changed branch; offered again at Close.

| Run | Result |
| --- | --- |
| `pnpm exec vitest run --project unit …/instagram-send-error.util.unit.test.ts` | 36 passed — AC-1 now green; AC-3 (the flag-on backoff case) green |
| `pnpm exec vitest run --project unit-db …/instagram-send-core.service.db.unit.test.ts` | 29 passed / 1 failed (59.7 s) — AC-2 now green; AC-5 green; the 27 neighbours green; AC-4 still red (`canceling statement due to lock timeout` escapes) — Bug 2, fixed by R3 |
| `pnpm typecheck`, `biome check` | clean |


### R3 verification — test pick (P-D5)

Offered (452 files, the R2 groups): 1 the error-util unit file · 2 the send-core db file's new block · 3 the whole send-core db file · 4 instagram-sending's other unit files (27) · 5 its other unit-db files (25) · 6 its e2e (2) + integration (5) · 7 the app-area files (85) · 8 the always-run files (254) · 9 `pnpm test:global` (40) · 10 the iteration tooling files (12). **Picked: 3 + 5** (3 contains 2). Skipped: 1 (unchanged since R2, green there), 4, 6–10 — risk: the change is one after-claim branch of the send core; the other suites run it with the fence on, where the branch is not taken; offered again at Close.

| Run | Result |
| --- | --- |
| `pnpm exec vitest run --project unit-db …/instagram-send-core.service.db.unit.test.ts` | **30 passed** (51.5 s) — AC-4 now green; AC-2, AC-5 and the 27 neighbours green |
| `pnpm exec vitest run --project unit-db` the 25 other instagram-sending unit-db files | 249 passed / **1 failed** (382 s): `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row when the next stop of its group starts (fix-stop-history-replace AC-1)" — the same 5 stop rows, `broadcast` and `fast` in swapped order. Not reached by this change: the test drives `InstagramSendLaneService` directly (no send core), and the diff touches neither stops nor the lane service; the rows are read `ORDER BY id`, so a lane group's insert order decides it — a likely order flake, unverified. The fence file (`instagram-send-fence.db.unit.test.ts`, the fenced `sendClaimed`) green |
| Re-run of the one failure, once (the user's pick): `pnpm exec vitest run --project unit-db …/instagram-send-lane.service.db.unit.test.ts -t "ends a lane"` | **1 passed** / 7 skipped (21.9 s) — a flaky order test, not caused by this change; follow-up below |
| `pnpm typecheck`, `biome check` | clean |

Not our pick: the turn-end hook's own unit + global runs reported "189 files failed" with an empty `Error:` while the picked db run was going — reported, not rerun (P-D5).


### R4 verification

No test run (docs and comments only — nothing offered, nothing picked, P-D5). Static checks: `pnpm tsdoc:check` — MISSING_DESCRIPTION 0, MISSING_REMARKS 0 (budget 0 / 0); `pnpm typecheck` clean; `biome check` on the sub-domain clean; markdownlint on the overview 0 issues. No `src/FLOWS.md`, `src/POLICIES.md` or `docs/` text names the flag-off wait or the after-claim file step (grep for `5 / 15 / 60`, `connection_failures`).


### R5 Close — test pick (P-D5)

Offered (the Close gates, 12 items): 1 `pnpm ci:local`'s static steps · 2 the bug-test files (error-util unit + send-core db) · 3 instagram-sending's other unit files (27) · 4 its other unit-db files (25) · 5 its e2e (2) + integration (5) · 6 the app-area files that boot the app (85) · 7 the always-run files (254) · 8 `pnpm test:global` · 9 contract tests · 10 `pnpm test:rls-role:changed` · 11 `pnpm sonar:scan` · 12 `/be-pre-merge-review`. **Picked: 1, 2, 3, 5, 8, 12.**

Skipped, with the risk:

- 4 — green at R3 (249/250, the one order flake green on re-run); only comments changed since.
- 6, 7 — they boot the app or always run; they run with the hardening flags on, so they do not reach the two flag-off branches changed here; an unrelated regression in them would show only in CI.
- 9 — no outbound client changed (Stripe, Resend, S3).
- 10 — the diff adds no query path and no table (one comment in a repository); a path missing its database context would show only under the app role.
- 11 — SonarQube not scanned; the pre-push gate runs it before any push (none planned, P-D4).
- `agent-os:guards` (a `ci:local` step that is a Vitest file) — not picked; it tests the agent hooks, untouched here.
- Property tests and `validate:route-success-coverage` (reads the full suite's observations) — not run.

| Run | Result |
| --- | --- |
| 1 — the 33 static steps of `tooling/validate/gates.ts` (one by one, `static-gates.sh`) | 32 passed: validate, scripts layout, domain strict / coverage / unit matrix, constants, test API prefix, API docs hub, test naming, route catalog, load coverage report, route HTTP coverage / success statuses / schema docs / param schemas / organization scope, structure tree, `docs:check`, docs links, `tsdoc:check` 0/0, agent-os check / triggers / generate / lock / outcomes, env example, project identity, migration lint, knip, build, build alias. **1 failed: `deps:audit:prod`** — 3 advisories (1 low, 1 moderate, 1 high; e.g. `minimatch` 11.0.6–11.0.9 via `glob` under `@sentry/node`, `@fastify/static`), GHSA-3924-r96c-gp9w; no package file in this diff — a pre-existing dependency finding, not this fix's (follow-up) |
| 2 — `instagram-send-error.util.unit.test.ts` + `instagram-send-core.service.db.unit.test.ts` | 36 passed; 30 passed (44.4 s) |
| 3 — the 27 other instagram-sending unit files | 27 files, 139 passed (22.4 s) |
| 5 — the 7 instagram-sending e2e + integration files | 7 files, 53 passed (40.9 s) |
| 8 — `pnpm test:global` | 40 files, 177 passed (30.9 s) |


### R5 Close — pre-merge review (item 12)

Reviewers: be-rls-reviewer, be-verifier (read-only; no tests run, per P-D5). Verifier verdict: **PASS** (`pnpm typecheck` 0, `biome check` on the 7 changed files clean).

| Severity | Where | Check | Finding | Fix (skill) |
| --- | --- | --- | --- | --- |
| minor | `instagram-send-core.service.ts:2079-2087` | Reuse before you create · observability | the new catch logs its own event `app.instagram_send.attachment_failed_after_claim` at warn; every other failed after-claim step logs `app.instagram_send.step_failed` at error with the same `{ what, error_name, error_code }` — the event the runbooks watch (`docs/reference/reliability/chaos-testing.md:118`); a lasting error would retry every 60 s seen only as a warn | log `step_failed` at error with `what: 'attachment'` — **fixed** (user's go, 2026-12-08) |
| nit | `instagram-send-core.service.ts:2090` | consistency · TSDoc accuracy | the catch reads the error with `classifyInstagramSendError({ error, channel })`, which remaps by channel (comment hide → `hide_failed`); its TSDoc and P-D9 say a sure "not sent" — unreachable today (those channels carry no file) | `readingOf('never_connected')`, as the compose sibling (`:1885`) — **fixed** (user's go, 2026-12-08) |
| major — pre-existing, outside the diff | `instagram-send-core.service.ts:1684` with `:2143-2153` | stops | an upload refused with a stop group (too fast, login expired, app limit) returns no `outcome`, so `applyStops` sees `outcome?.stop == null` and starts no lane stop; the message goes back at once against a throttled account | separate fix iteration (follow-up) |

Satisfied (RLS): no new query path, table, policy, context call, worker or job payload · the catch opens no context; the settle runs in a fresh unit with `target.scope` · no outer transaction left aborted by a caught 55P03 · no `getRequestDatabase()` · the new log carries no other organization's data.
Satisfied (verifier): Bug 1 count reaches the database (`decideOutcome` → `settle` → `putBackWaiting`) · the flag-on branch and the fenced path unchanged · `connection_failures` has no other reader · the new tests fail on the old code · docs match the code · no API, env, migration or i18n surface.
Untested (verifier): Bug 2 with the fence off and fair sending on; the gate-1 give-back on the new path (harness Redis null); a failed save after the catch (the repair is the net).


### R5 Close — re-test after the review fixes (P-D5)

Offered: 1 `instagram-send-core.service.db.unit.test.ts` (runs the changed method — AC-4, AC-5) · 2 `instagram-send-error.util.unit.test.ts` (unchanged this round) · 3 `pnpm test:global`. **Picked: 1 + 3.** Skipped: 2 — its code did not change since its 36/36 at Close. No test reads the log event's name.

| Run | Result |
| --- | --- |
| Biome (the file) + `pnpm typecheck` | clean, exit 0 |
| 1 — `instagram-send-core.service.db.unit.test.ts` | 30 passed (42.1 s) |
| 3 — `pnpm test:global` | 40 files, 177 passed (29.0 s) |


### Step 8 — automated re-test on the frozen version (P-D6, P-D10)

Offered: 1 bug tests · 2 replay Bug 1 · 3 replay Bug 2 · 4 instagram-sending unit · 5 its unit-db · 6 its e2e + integration · 7 the app comment-to-DM and outage-recovery e2e · 8 `pnpm test:global`. **Picked: 1, 2, 3, 4, 5, 6, 8.** Skipped: 7 — those flows run with the hardening flags on and reach neither changed path.

| Run | Result |
| --- | --- |
| 1 + 4 — `vitest --project unit` on instagram-sending | 28 files, 175 passed (27.2 s) |
| 1 + 5 — `--project unit-db` on instagram-sending | 26 files, 280 passed (421 s) — the order flake did not show |
| 6 — `--project e2e` / `integration` on instagram-sending | 2 files, 10 passed (40.7 s) · 5 files, 43 passed (55.9 s) |
| 8 — `pnpm test:global` | 40 files, 177 passed (41.8 s) |
| 2 — replay Bug 1 (organization 48, automation 1, comment "giveaway please" on a stored reel) | message `igm_nzqzot6xx1x0pyq9hw1c5` (private reply, slow lane): attempts at 06:05:35.6, 06:05:59.8, 06:06:24.1, 06:07:24.3 UTC, each `never_connected`; `not_before` − attempt start = **5.08 / 15.06 / 60.09 / 60.06 s**; `connection_failures` 1 → 2 → 3 → 4; `tries` 0, status `waiting`. A seeded message of organization 49 (`id` 3) showed the same ladder (4 → 5 → 6, 60 s) |
| 3 — replay Bug 2 (organization 49, automation 20 started from a DM "giveaway", first message an image; `LOCK TABLE app.instagram_attachments IN ACCESS EXCLUSIVE MODE` held 90 s from a second session; lock timeout 3 s) | message `igm_64xsor626vyfpgclst570`: two `app.instagram_send.step_failed` errors (`what: attachment`, `error_code: 55P03`), each followed by `waiting`, `tries` 0, `connection_failures` 1 then 2, `not_before` **+5.0 s / +15.0 s** after the log, attempts 53 and 67 `never_connected`; no message `unknown` in the database. After the lock: the placeholder upload is not found → `failed · attachment_failed` (expected, outside the bug) |

How the replay ran (scratch only, nothing committed): the API and worker restarted with `FAIR_SENDING_ENABLED=false`, `SEND_FENCE_ENABLED=false`, a throwaway local `META_APP_SECRET` (generated, never printed) and placeholder `META_APP_ID` / `META_CONFIG_ID` / `META_REDIRECT_URI` (the intake worker runs only when the Meta app is configured); the worker preloaded a file that refuses every Meta-host request in-process (modelled on `meta-graph-fake.preload.ts`) — no packet left for Meta; `WORKER_QUEUE_FAMILIES=instagram` after the first worker was seen calling Resend (below); accounts from `BULK_PROFILE=demo pnpm db:seed:bulk`; the signed webhook posted to `/api/v1/app/social/channel-connections/meta/webhooks/instagram`. The sending-state minimum was lowered to 1 for the flag-off build (`pnpm ops:sending-state --minimum 1`, the documented rollback step) and set back (2 / 2); automation 20's steps restored.

Found on the way (not this fix): the first replay worker ran every queue family, and the mail worker called Resend for the bulk seed's outbox — 21 rows to `@seed.local` / `@example.com`, all `failed` (Resend 422 / 429), none sent (`sent_at` and `resend_message_id` empty). The seed's webhook deliveries to `*.seed.local` failed on DNS.

## Revisions to upcoming rows

- none

## Summary

- Result: both bugs fixed with the flags off, as planned (R1–R5). Bug 1 — a sure "not sent" waits 5 / 15 / 60 s by `connection_failures`, each one counted. Bug 2 — an error while the file is prepared after the claim puts the message back to `waiting` (`never_connected`), never `unknown`. AC-1–AC-5 pass; AC-6 at step 8. Pre-merge review PASS; its minor and nit were fixed at Close.
- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row when the next stop of its group starts (fix-stop-history-replace AC-1)" is order-flaky — the 5 stop rows read `ORDER BY id`, `broadcast` / `fast` inserted in either order (failed once, passed on re-run, 2026-12-08); not this iteration's scope
- `pnpm deps:audit:prod` fails on 3 package advisories (1 high: `minimatch` via `glob`, GHSA-3924-r96c-gp9w) — no package file changed here; a dependency update for a separate change (be-dependency-security)
- An upload refused with a stop group starts no lane stop (`instagram-send-core.service.ts:1684` with `:2143-2153`, pre-existing, found by the R5 pre-merge review) — a separate `fix` iteration

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus
what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
