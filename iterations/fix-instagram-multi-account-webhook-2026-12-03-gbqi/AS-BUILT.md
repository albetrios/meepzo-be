# fix-instagram-multi-account-webhook-2026-12-03-gbqi — as built

Baseline: none · KICKOFF.md go 2026-12-03 ([P-D10](plans/decisions.md)) · Process lite

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The regression test: the factory accepts an Instagram id; three live accounts in one organization, one signed delivery, every entry stored; red on today's code | `insertTestInstagramAccountWithUserId({ organizationId, instagramUserId })` in `instagram-webhook-event.factory.ts` holds the insert; `insertTestInstagramAccount(organizationId)` now delegates to it with the derived id (its 6 calling files unchanged). New case in `instagram-webhook.integration.test.ts` › "stored once, then OK": the beforeEach account + two more (`connected_at` 30 / 20 / 10 minutes ago), one delivery with a comment entry per account → expects the three events and one intake job per account | the factory variant is a second exported function, not a second parameter | the object-params rule (`be-object-params.mdc`) allows no positional second parameter, and an options object would change 6 other test files | P-D7, P-D8 | uncommitted (one commit after R2, P-D1) | 2026-12-03 · user · working tree (R1 test + factory) |
| R2 | The account read by Instagram id replaces the oldest-first read; the webhook account state uses it; the two unused methods, their type and the freed settings dependency removed; the unit cases that pinned the old behaviour rewritten; TSDoc and the overview | `InstagramAccountRepository.findLiveByInstagramUserId({ organizationId, instagramUserId })` — one row: organization + Instagram user id + live channel account, `limit(1)` (the `(organization_id, instagram_user_id)` unique index) — replaces `findLiveByOrganizationId`. `InstagramAccountService.findWebhookAccountState` calls it and no longer compares ids. Removed: `findLiveAccount`, `findAutomationAccountAccess` (no production caller), `InstagramAutomationAccountAccess`, the `settingsService` constructor dependency (`app.container.ts`, `instagram-account.service.unit.test.ts`, `instagram-account-webhook-processing.service.db.unit.test.ts`). Tests: service unit — the "another account is connected now → null" case (it asserted the bug) replaced by "a newer account of the organization is read by its Instagram id", the `findLiveAccount` and `findAutomationAccountAccess` cases and the settings fixtures removed; repository db unit — the oldest-first `findLiveByOrganizationId` assertions replaced by a new case (the newer of two found; revoked, another organization's, unknown → `null`). `instagram-account.overview.md` names the webhook read instead of the removed run-engine read | none | — | P-D4, P-D6 | uncommitted (P-D1) | 2026-12-03 · user · working tree (R2) |

## Test runs (the user's pick, P-D5)

| Row | Offered (#) | Picked | Ran | Result | Skipped — risk |
| --- | --- | --- | --- | --- | --- |
| R1 | 1 the new case only · 2 the whole integration file (49 cases) · 3 the 5 other factory users | 1 | `pnpm vitest run --project integration src/domains/app/sub-domains/instagram-webhook/__tests__/integration/instagram-webhook.integration.test.ts -t "three accounts"` (22 s) | **red, as intended**: 1 failed, 48 skipped — stored only `comment:18000000000000101` (the oldest account, `9000000000000001`); the second (`17841400000000002`) and third (`17841400000000003`) dropped, 2 `instagram.webhook.unknown_account` log lines | 2 — the neighbouring cases not rerun (low: test-only addition); 3 — the factory's other users not rerun (low: a code move, typecheck green) |
| R1 static | `biome check` on the 2 files, `pnpm typecheck` | — | — | green | — |
| R2 | 1 the 3-account case · 2 the account service unit file · 3 the 2 changed repository db cases · 4 the webhook-processing db unit + app wiring unit · 5 the whole webhook integration file · 6 `pnpm test:global` | 1, 2, 3 | 1: `pnpm vitest run --project integration …/instagram-webhook.integration.test.ts -t "three accounts"` (16 s) · 2: `pnpm vitest run --project unit …/instagram-account.service.unit.test.ts` (9 s) · 3: `pnpm vitest run --project unit-db …/instagram-account.repository.db.unit.test.ts -t "reads the organization's live accounts\|reads a live account by its Instagram id"` (12 s) | **green**: 1 — 1 passed / 48 skipped; all three accounts' events stored, 3 `instagram.webhook.entry_stored` and 0 `unknown_account` log lines (before the fix: 1 stored, 2 unknown) · 2 — 33 / 33 passed · 3 — 2 passed / 16 skipped | 4 — the constructor change not run (low: the typecheck proves every construction); 5 — the unknown / revoked / other-organization receiver cases not rerun end to end (low: the repository case 3 proves those ids answer `null`, and the receiver code after the read is unchanged); 6 — `test:global` not run here (the pre-commit hook runs it at commit) |
| R2 static | `pnpm typecheck`; `biome check` on `instagram-account/`, `instagram-webhook/`, `app.container.ts`; a grep for `findLiveByOrganizationId`, `findLiveAccount`, `findAutomationAccountAccess`, `InstagramAutomationAccountAccess` in `src/`, `docs/`, `agent-os/` | — | — | green; 0 leftovers; 1 Biome warning that was already there (`createAppContainer` length, line 1382 — not touched) | — |

## Revisions to upcoming rows

none yet.

## Summary

Written at Close.

## Standing deviations

none — Baseline `none`, and this fix makes the build match the design (each live account's events stored, WH3 /
WH10).

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
