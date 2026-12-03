# fix-instagram-multi-account-webhook-2026-12-03-gbqi — as built

Baseline: none · KICKOFF.md go 2026-12-03 ([P-D10](plans/decisions.md)) · Process lite

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test: the factory accepts an Instagram id; three live accounts in one organization, one signed delivery, every entry stored; red on today's code | `insertTestInstagramAccountWithUserId({ organizationId, instagramUserId })` in `instagram-webhook-event.factory.ts` holds the insert; `insertTestInstagramAccount(organizationId)` now delegates to it with the derived id (its 6 calling files unchanged). New case in `instagram-webhook.integration.test.ts` › "stored once, then OK": the beforeEach account + two more (`connected_at` 30 / 20 / 10 minutes ago), one delivery with a comment entry per account → expects the three events and one intake job per account | the factory variant is a second exported function, not a second parameter | the object-params rule (`be-object-params.mdc`) allows no positional second parameter, and an options object would change 6 other test files | P-D7, P-D8 | uncommitted (one commit after R2, P-D1) | 2026-12-03 · user · working tree (R1 test + factory) |
| R2 | The account read by Instagram id replaces the oldest-first read; the webhook account state uses it; the two unused methods, their type and the freed settings dependency removed; the unit cases that pinned the old behaviour rewritten; TSDoc and the overview | `InstagramAccountRepository.findLiveByInstagramUserId({ organizationId, instagramUserId })` — one row: organization + Instagram user id + live channel account, `limit(1)` (the `(organization_id, instagram_user_id)` unique index) — replaces `findLiveByOrganizationId`. `InstagramAccountService.findWebhookAccountState` calls it and no longer compares ids. Removed: `findLiveAccount`, `findAutomationAccountAccess` (no production caller), `InstagramAutomationAccountAccess`, the `settingsService` constructor dependency (`app.container.ts`, `instagram-account.service.unit.test.ts`, `instagram-account-webhook-processing.service.db.unit.test.ts`). Tests: service unit — the "another account is connected now → null" case (it asserted the bug) replaced by "a newer account of the organization is read by its Instagram id", the `findLiveAccount` and `findAutomationAccountAccess` cases and the settings fixtures removed; repository db unit — the oldest-first `findLiveByOrganizationId` assertions replaced by a new case (the newer of two found; revoked, another organization's, unknown → `null`). `instagram-account.overview.md` names the webhook read instead of the removed run-engine read | none | — | P-D4, P-D6 | uncommitted (P-D1) | 2026-12-03 · user · working tree (R2) |
| R3 | Close and freeze: the Close gates the user picks, the pre-merge review, `plans/acceptance.md`, `AS-BUILT.md`, `plans/test-report.md` and its log row; the step 8 replay on the frozen version | The Close gates and the review below; the review's two nits fixed (P-D11): the service unit case "reads the switch from the channel account" removed (the first `findWebhookAccountState` case already checks the switch, with `false`), and one TSDoc sentence on `insertTestInstagramAccountWithUserId` (the id must be unique across live accounts — `idx_channel_accounts_provider_account_live`). Step 8 replay run before the freeze (P-D12) through a second API with a one-off secret (P-D13); acceptance, test report, `done`, `frozen` | step 8 ran before the freeze, not after; it went through a second API process, not the running one; the worker half of AC-4 was not observed | the running API has no `META_APP_SECRET` and the local worker runs no Instagram intake without the four `META_*` settings — a local-setup gap; the freeze commit adds only `iterations/` files and the two nits, so the replayed code is the frozen code | P-D11 – P-D15 | the freeze commit (asked first, P-D1) | 2026-12-03 · user · the Close and step 8 answers |

## Test runs (the user's pick, P-D5)

| Row | Offered (#) | Picked | Ran | Result | Skipped — risk |
| --- | --- | --- | --- | --- | --- |
| R1 | 1 the new case only · 2 the whole integration file (49 cases) · 3 the 5 other factory users | 1 | `pnpm vitest run --project integration src/domains/app/sub-domains/instagram-webhook/__tests__/integration/instagram-webhook.integration.test.ts -t "three accounts"` (22 s) | **red, as intended**: 1 failed, 48 skipped — stored only `comment:18000000000000101` (the oldest account, `9000000000000001`); the second (`17841400000000002`) and third (`17841400000000003`) dropped, 2 `instagram.webhook.unknown_account` log lines | 2 — the neighbouring cases not rerun (low: test-only addition); 3 — the factory's other users not rerun (low: a code move, typecheck green) |
| R1 static | `biome check` on the 2 files, `pnpm typecheck` | — | — | green | — |
| R2 | 1 the 3-account case · 2 the account service unit file · 3 the 2 changed repository db cases · 4 the webhook-processing db unit + app wiring unit · 5 the whole webhook integration file · 6 `pnpm test:global` | 1, 2, 3 | 1: `pnpm vitest run --project integration …/instagram-webhook.integration.test.ts -t "three accounts"` (16 s) · 2: `pnpm vitest run --project unit …/instagram-account.service.unit.test.ts` (9 s) · 3: `pnpm vitest run --project unit-db …/instagram-account.repository.db.unit.test.ts -t "reads the organization's live accounts\|reads a live account by its Instagram id"` (12 s) | **green**: 1 — 1 passed / 48 skipped; all three accounts' events stored, 3 `instagram.webhook.entry_stored` and 0 `unknown_account` log lines (before the fix: 1 stored, 2 unknown) · 2 — 33 / 33 passed · 3 — 2 passed / 16 skipped | 4 — the constructor change not run (low: the typecheck proves every construction); 5 — the unknown / revoked / other-organization receiver cases not rerun end to end (low: the repository case 3 proves those ids answer `null`, and the receiver code after the read is unchanged); 6 — `test:global` not run here (the pre-commit hook runs it at commit) |
| R2 static | `pnpm typecheck`; `biome check` on `instagram-account/`, `instagram-webhook/`, `app.container.ts`; a grep for `findLiveByOrganizationId`, `findLiveAccount`, `findAutomationAccountAccess`, `InstagramAutomationAccountAccess` in `src/`, `docs/`, `agent-os/` | — | — | green; 0 leftovers; 1 Biome warning that was already there (`createAppContainer` length, line 1382 — not touched) | — |
| Commit `1312ea5` | the pre-commit hook (`pnpm guard:pre-commit`, 24 steps) — not a pick: a commit cannot happen without it, and `--no-verify` is never used | — | the hook, as the commit ran it (41 s) | **green**, every step; the Architecture policy tests (`pnpm test:global`) 32 s — this is R2's skipped #6 | — |
| Close | 1 `pnpm validate` · 2 the 3-account case as the RLS-subject `meepzo_be_app` role · 3 `pnpm ci:local --selected` · 4 `pnpm sonar:scan` · 5 the whole webhook integration file as the app role · 6 `/be-pre-merge-review` (read-only, no tests) | 1, 2, 6 | 1: `pnpm validate` (13 s) · 2: `pnpm test:rls-role --project integration …/instagram-webhook.integration.test.ts -t "three accounts"` (15 s) · 6: the tenant-isolation reviewer and the verifier on `1312ea5~1..1312ea5` | **green**: 1 — lint, typecheck and markdown lint clean (the one Biome warning that was already there) · 2 — 1 passed / 48 skipped; 3 stored, 0 `unknown_account` under real row-level security · 6 — see the review line under this table | 3 — the selector's affected tests not run (medium: it would pick 523 files; the pre-push hook runs the changed domains' tests and the application-role tests anyway) · 4 — SonarQube not scanned here (low: the pre-push hook's gate blocks a push on any open issue) · 5 — the other 48 receiver cases not run as the app role (low: the read after the organization lookup is the only change, proven by 2) |
| Step 8 | 1 the replay script (3 accounts, one signed delivery, real HTTP API, database + API log) · 2 the whole webhook integration file (49 cases) · 3 the webhook-processing db unit + app wiring unit · 4 `pnpm test:global` · 5 the account service unit file (after the nit fix) | 1, 2 | 1: `pnpm exec tsx --tsconfig tsconfig.json <scratchpad>/step8/2026-12-03_step8-replay_v1.mts` against a second API on port 3100 (one-off secret, P-D13; up 8 s, stopped after) and the running worker (95 s) · 2: `pnpm vitest run --project integration …/instagram-webhook.integration.test.ts` (66 s) | **green**: 1 — HTTP 200; each of the three accounts stored its event (3 of 3), 3 `entry_stored`, 0 `unknown_account`, one `intake-comments` job per account queued; not processed — the local worker runs no Instagram intake without the `META_*` settings (P-D15) · 2 — 49 / 49 passed | 3 — not run (low: the typecheck proves every construction) · 4 — not run here (the freeze commit's pre-commit hook runs it) · 5 — not run after the nit fix (low: one redundant case removed, Biome and the typecheck green) |

Close review (`/be-pre-merge-review`, `1312ea5`): tenant-isolation reviewer — no finding (organization filter in the
statement, the composite `(organization_id, channel_account_id)` join, revoked excluded, the verified scope open on the
whole path, no worker touched); verifier (static, no tests run) — **pass**, no critical or major finding, two nits:
the service unit case "reads the switch from the channel account" now repeats the first case's check (it lost its
settings-not-read assertion with the settings dependency), and `insertTestInstagramAccountWithUserId`'s TSDoc does not
say the id must be unique across live accounts. It also confirmed nothing else on the webhook → intake → run path
assumes one account per organization (intake jobs, the event claim, contacts and the run engine are keyed by the
channel account), and noted that a newer account paused or stopped by the plan now has its events stored and its runs
started, with sending still held by the send gate — as the oldest account already had.

## Revisions to upcoming rows

none yet.

## Summary

The webhook store now reads each delivery entry's account by its own Instagram user id inside the organization
(`InstagramAccountRepository.findLiveByInstagramUserId`), so every live account of an organization gets its events
stored and its intake job queued, not only the oldest-connected one. The oldest-first single-account read and the two
unused methods built on it are gone, with the settings dependency they freed. No table, route, env variable or
migration changed. Proof: the regression case red before the fix (1 of 3 stored) and green after (3 of 3), also as
the RLS-subject role; the whole receiver file 49 / 49; the replay through a real API process 3 of 3 stored, 0
`unknown_account`. Not observed: the worker taking the replayed events in — the local worker runs no Instagram intake
without the Meta settings (P-D15). Every test ran only by the user's pick (P-D5); each skipped one is listed above
with its risk.

## Standing deviations

none — Baseline `none`, and this fix makes the build match the design (each live account's events stored, WH3 /
WH10).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
