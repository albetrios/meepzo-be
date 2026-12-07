# fix-token-check-own-failure-2026-12-07-nben — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-07 · Test selection rule in force (P-D7): every run is the user's pick.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first, red on today's code | Unit `channel-connection-token-check.processor.unit.test.ts`: the classifier case now expects `own_failure` for `new Error('not Meta')` and a non-`Error` value (was `defer`); new "rethrows our own failure at the list read …" and "… at a profile read too, writing nothing after it" (rejects with the same error; no break, no profile write, no check stamp). Integration `channel-connection-token-check.integration.test.ts`: new "a stored token that does not decrypt fails the check …" — two accounts connected through routes 1–3, the token row set to `<current version>:` + 48 bytes that fail the auth tag, the job rejects, the assigned-list interceptor unused (no Meta call), status / `last_checked_at` / `last_check_error` / account statuses / ciphertext unchanged, no notice, no stop. Guards (green today and after — nothing else affected): `channel-connection-meta-callback-verify.integration.test.ts` "our own failure … also leaves the check pending" (`deferredCount` 1, `failedCount` 0, check `pending`); `instagram-account-tasks.processor.unit.test.ts` "never breaks the account on our own failure …" (`unavailable`, no break) | Two guard tests added beyond R1's text (the account-tasks unit case; the callback case sits in the callback-verify integration file) | AC-5 needs proof for both untouched callers | P-D3, P-D4 | uncommitted (P-D6) | 2026-12-07 · user · working tree (R1 tests) |
| R2 | The fix: `own_failure` in the classifier; the list read and the profile read rethrow it; the callback check maps it to `deferred`; TSDoc true | `channel-connection-token-check.processor.ts`: `ChannelConnectionTokenCheckFailureAction` gains `'own_failure'` (TSDoc: what it means, who does what with it); `classifyChannelConnectionTokenCheckFailure` returns `own_failure` for any non-`MetaGraphApiError` (was `defer`; TSDoc algorithm rewritten); `processChannelConnectionTokenCheckJob`'s list-read catch `throw error` on `own_failure` before any other branch; `handleProfileFailure` `throw profile.error` on `own_failure` (after `break` / `defer`); `workCallbackCheck` `failure === 'defer' \|\| failure === 'own_failure'` → `'deferred'`; the job's TSDoc failure modes and `channel-connection-token-check.worker.ts` TSDoc name the attempts → dead letter + Sentry. `instagram-account-tasks.processor.ts` untouched (`readAccountBreakReason` already returns `null` for anything but `break` / `permission`) | none | — | P-D2, P-D3, P-D10, P-D11 | uncommitted (P-D6) | 2026-12-07 · user · working tree (R2 fix) |
| R3 | Docs: `src/FLOWS.md` (the token check's failure line); the channel-connection overview if it states the old behaviour | `src/FLOWS.md` › the account-break flow's Failure modes: new bullet "Our own failure" (rethrown → the queue's attempts → dead letter + one Sentry issue; nothing changed; callback check pending; account jobs break nothing). `channel-connection.overview.md` › the token-check paragraph: after "Meta down defers …", our own failure fails the job (attempts, dead letter, Sentry). `src/POLICIES.md`: no change (no new constant). `channel-connection-meta.overview.md`: no change (already says a token that does not decrypt is our failure) | none | — | P-D2 | uncommitted (P-D6) | 2026-12-07 · user · working tree (R3 docs) |

### R1 verification

User's pick (P-D7): #2 and #3 (2026-12-07). Skipped: #1 and #4 (already run by the turn-end hook below — risk: none
beyond that run), #5 `pnpm test:global` (deferred to Close — risk: none for the red proof; needed before any commit).

- `pnpm exec vitest run --project integration channel-connection-token-check.integration.test.ts
  channel-connection-meta-callback-verify.integration.test.ts` on today's code: **1 failed | 23 passed (2 files)**.
  The one failure is the bug test, as expected — "a stored token that does not decrypt fails the check …":
  `promise resolved "{ outcome: 'deferred', … }" instead of rejecting` (the bug, reproduced on real Postgres).
  The callback-check guard ("our own failure … also leaves the check pending") and every existing case pass.

- Environment-started run (not a pick — P-D7: reported, not rerun): the turn-end hook ran the unit tests the
  uncommitted change reaches (3 unit files) on today's code. Failed exactly the 3 expected red cases in
  `channel-connection-token-check.processor.unit.test.ts`: the classifier case (`expected 'defer' to be 'own_failure'`),
  "rethrows our own failure at the list read …" and "… at a profile read too …" (both: `promise resolved
  "{ outcome: 'deferred', … }" instead of rejecting`). No other failure reported.

### R2 verification

- Static (not tests): `pnpm typecheck` clean; `pnpm exec biome check` on the touched folders — 73 files, no fixes;
  `pnpm tsdoc:check` — MISSING_DESCRIPTION 0 / MISSING_REMARKS 0 (budget 0 / 0).
- RLS / tenant path (be-rls-tenant-isolation-guard reminder): no query, context wrapper, job payload or scope changed —
  the rethrow happens after `readTarget`'s organization-scoped unit returned; nothing to re-check.
- User's pick (P-D7): #1–#5 (2026-12-07). Skipped: #6 the neighbouring e2e files (`instagram-reconnect-flow.e2e`,
  `instagram-acceptance-gaps.e2e`) and #7 `pnpm test:global` — deferred to Close / step 8 (risk: a neighbouring flow
  through the token check is not re-checked until then; `test:global` is needed before any commit).
- First try blocked: the turn-end hook's own unit run held the test-database lock (pid 21512); waited for it to end
  (not stopped), then ran. Its result was not looked into (P-D7).
- Unit #1, #4, #5 — first run: **1 failed | 69 passed**. The token-isolation policy test (#5) failed: "decryptFieldSecret
  used on the Instagram token outside the client: …token-check.processor.ts" — it scans source text, and R2's new
  classifier TSDoc named `decryptFieldSecret`. No code called it. Fix 1 of 2: the comment reworded ("the client's token
  decryption"). Rerun: **3 files, 70 passed**.
- Integration #2, #3 (real Postgres + Redis): **2 files, 24 passed** — the bug test now green (the check rejects, no
  Meta call, nothing changed), the callback-check guard green, every existing token-check case green.
- So: the 3 unit cases and the 1 integration case red before R2 are green after it (AC-1, AC-2, AC-3); the callback
  check and the account tasks unchanged (AC-5); Meta down still defers and every other outcome unchanged (AC-4).

### R3 verification

- `pnpm exec markdownlint-cli2` on `src/FLOWS.md`, the overview and the iteration's files — 0 issues (static, not a
  test). Mirrors grepped (`does not decrypt`, `own failure`, `'break' | 'permission'`) across `src/`, `docs/`,
  `agent-os/`: no other stale statement of the old behaviour.

### R4 (Close) verification

- `pnpm test:select --files <the 8 changed files>` (list only, no run): **391 of 1535** test files (≈270 always-run;
  ≈120 by the change — 51 boot the app, 14 load the worker containers, ≈43 next to / mention the overview, 5 import the
  changed code).
- User's pick (P-D7): **#1, #2, #5, #7** (2026-12-07). Skipped: **#3** `pnpm test:select --run` (391 files) and **#4**
  `pnpm ci:local --selected` — risk: the app-boot / always-run files are not rerun on this tree; low (no wiring, route,
  schema or registration changed; the tests that import the changed code ran green in R2). **#6** `pnpm sonar:scan` —
  risk: a SonarQube issue on the two changed source files is unseen until a pre-push run; nothing is pushed (P-D6).
- #1 `pnpm test:global`: **40 files, 177 passed**.
- #2 `instagram-sending/__tests__/e2e/instagram-reconnect-flow.e2e.test.ts` +
  `app/__tests__/e2e/instagram-acceptance-gaps.e2e.test.ts`: **2 files, 19 passed** (the table had placed the
  reconnect-flow file under `instagram-account/` — same file).
- #5 `pnpm test:rls-role:changed`: **"Application-role tests: none selected"** — it selects from commits since the
  merge base, and this change is uncommitted (P-D6). Ran, proved nothing; a replacement was offered to the user.
- #7 `/be-pre-merge-review`: the RLS reviewer and the verifier (the only two whose `when` matches), read-only, told not
  to run tests — results below when they report.

- #7 `/be-pre-merge-review` (2026-12-07): **no critical / major / minor**; verifier **pass**; RLS reviewer: no
  findings (no new database path; the list-read rethrow sits after `readTarget`'s committed unit and outside any open
  unit; the profile-read rethrow adds no new kind of partial write). Two nits, both fixed at the user's word ("fix both
  nits"):
  - nit 1 — the processor's TSDoc and `src/FLOWS.md` said "nothing is written" on our own failure; true for the failing
    step, but at a profile read the earlier accounts' writes (profile refresh, a guarded break) stand. Reworded in the
    TSDoc, `src/FLOWS.md` and `plans/worker-changes.md` (WC-1 On failure). `intake-files/BRIEF.md` › Rules keeps its
    line (intake locked by the hash); it holds for a token that does not decrypt, which fails at the list read first.
  - nit 2 — the bug test's `rejects.toThrow(Error)` passed for any rejection; now it asserts an `Error`, **not** a
    `MetaGraphApiError`, with the AES-GCM message `unable to authenticate data`.
  - Static after the fixes: `pnpm typecheck` clean, biome 72 files no fixes, markdownlint 0, `pnpm tsdoc:check` 0 / 0.
    The tightened integration file — user's pick #1 (2026-12-07): **1 file, 15 passed**. Skipped: the application-role
    run of the two integration files (risk: low — no query, scope or job payload changed; the RLS reviewer found no
    new database path).
  - `pnpm agent-os:review-clean` not run: it records the review for HEAD, and this change is uncommitted (P-D6).

### R5 (step 8) verification — on the frozen version

- User's pick (P-D7): **#1–#4** (2026-12-07), and "look into the hook failure". Skipped: **#5** the two neighbouring e2e
  files — risk: low (green at Close; only docs changed since).
- The turn-end hook's failure ("173 file(s), unit + global: `Error:`", no test named) — looked into, at the user's
  word: a **stale test-database lock**, not this change. `/tmp/meepzo-be-test-database-18ffbd233229.lock` named pid
  3361, the vitest run from 14:02, before the container restarted; after the restart pid 3361 was reused by SonarQube's
  `docker-proxy`, so the lock's stale check (`process.kill(pid, 0)`) took it as alive and every vitest run on this
  database stopped in global setup ("Another test run is already using this database"). The hook showed a bare
  `Error:` because that message starts with a newline and the hook keeps the first line of each matching line only.
  The lock was moved aside (scratchpad `_to_delete/`, not deleted); runs work again. Both weaknesses are in the test
  tooling, outside this fix — follow-up below.
- #3 unit (`channel-connection-token-check.processor.unit`, `instagram-account-tasks.processor.unit`): **2 files, 65
  passed**.
- #1 + #4 integration (`channel-connection-token-check.integration` — the bug test — and
  `channel-connection-meta-callback-verify.integration`; real Postgres + Redis): **2 files, 24 passed**.
- #2 the replay through the running stack (AC-6) — **pass**. Two deviations from R5's text, both told to the user:
  - no demo connection existed (the dev database held 0 connections), so a throwaway one was inserted in organization
    1 (`chc_stepeightreplaynben01`, status `connected`) with a token `v1:` + 48 bytes that fail the auth tag;
  - the stack's `META_APP_SECRET` is unset since the restart, so the token-check worker was off
    (`isMetaConfigured()`); at the user's choice a temporary worker ran beside the stack's —
    `WORKER_QUEUE_FAMILIES=retention`, `WORKER_HEALTH_PORT=9091`, a dummy 32+ character secret in that process's
    environment only (no file changed). Two start-up tries failed first (the secret's minimum length; port 9090 in
    use), each fixed once.
  - One job added through `enqueueChannelConnectionTokenChecks` (`sweptAt` 2000-01-01, so no clash with a real sweep's
    job id). The worker failed it **3 / 3** with `Unsupported state or unable to authenticate data` (backoff 1 min,
    2 min) → state `failed` → one job in `channel-connection-token-check-dlq` and one `audit.dead_letter_jobs` row
    (`attempts_made` 3, `max_attempts` 3, `replay_depth` 0). Worker log: `app.channel_connection.token_check.processing`
    ×3, `queue.dead_letter.enqueued`, `queue.dead_letter.persisted`. The connection row **byte-identical** before and
    after (status `connected`, `last_checked_at` / `last_check_error` null); the token unchanged; no Meta call (the
    failure is at the token read, before any request). Sentry is off locally (`SENTRY_DSN` unset), so the alert
    itself is not shown — the dead-letter path that raises it ran.
  - Cleanup: the temporary worker stopped (SIGTERM, clean shutdown; the stack's worker untouched); copies of the
    three rows and the two Redis jobs saved to scratchpad `_to_delete/s8-replay-artifacts/`, then removed — the local
    database back to 0 connections, 0 tokens, 0 dead-letter rows, so the 15-minute auto-retry has nothing to replay.

## Revisions to upcoming rows

- none

## Summary

- Planned, not built (deferred — user OK): none. Step 8 (R5) done on the frozen version — AC-6 pass.
- Built, not planned: two guard tests (the callback-verify integration case, the account-tasks unit case — AC-5);
  the review's two nit fixes (docs wording, a tighter bug-test assertion).
- Not run (user's picks, P-D7): `pnpm test:select --run` (391 files), `pnpm ci:local --selected`, `pnpm sonar:scan`,
  the application-role run — each with its risk above. `pnpm test:rls-role:changed` ran but selects from commits only.
- Follow-ups for the next iteration: the callback check still keeps a check pending forever on our own failure
  (P-D3, the user's decision to keep it) — a candidate fix if it should alert too; `pnpm test:rls-role:changed` cannot
  see an uncommitted change; the test-database lock's stale check is fooled by pid reuse after a
  container restart, and the turn-end hook shows only the first line of a multi-line error (R5); the token-check
  queue's `attempts` comment still says the attempts cover "our own one-off failure (the database)" — now also a token
  that does not decrypt.

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| none | — | — | — | Baseline `none`; the fix matches its brief (the brief's "nothing is written" rule is narrowed in the docs to the failing step — see R4 nit 1) | 
