# fix-automation-ref-code-race-2026-12-06-phje — as built

Baseline: none · KICKOFF.md go 2026-12-06 (lite) · no commit, no push by Claude (R-D4) · tests picked by the user (R-D5)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression tests first (AC-1–AC-4) | `automation.integration.test.ts` › "a lost ref-code race answers 409, not 500": route 28 (create) and route 30 (save) with the "is it taken?" lookup made to miss (`vi.spyOn(AutomationRepository.prototype, 'findOtherWithRefCode')` → `null`) while the account already holds the code — the real Postgres refusal on `idx_automations_account_ref_code`; checks 409, reason, detail, one holder row, the loser's row unchanged. `automation.service.unit.test.ts` › "a lost ref-code race": duplicate whose insert rejects with the ref-code index (→ 409, `errors:automationRefCodeTaken`) and with `idx_automations_public_id` (rethrown as is); the setup's repository mock gains `findOtherWithRefCode` | duplicate's race is a unit case, not a database one | the copy's code is generated at random (`generateAutomationRefCode`), so a database test cannot make it collide without mocking the generator; create's generated `link-xxxx` code goes through the same wrapped insert as a given code | R-D1 | the B-06 commit (R-D7) | 2026-12-06 · user · working tree (no commit) |
| R2 | The fix: a helper like `withTitleRace` around the three writes; the index name as a constant; the new key en + es | `automation.service.ts`: module-private `REF_CODE_UNIQUE_INDEX = 'idx_automations_account_ref_code'` and `withRefCodeRace(write)` — `getPostgresConstraintName(error) === REF_CODE_UNIQUE_INDEX` → `ConflictError('errors:automationRefCodeTaken').withReason('automation_ref_code_exists')`, else rethrow; wraps `automationRepository.insert` in `createAutomation` (route 28), `automationRepository.update` in `updateAutomation` (route 30) and `automationRepository.insert` in `duplicateAutomation` (route 34). `errors.json` en "This link name is already used. Choose another one." · es "Este nombre de enlace ya está en uso. Elige otro." The lookup in `resolveRefCode` / `freeRefCode` is unchanged | none | — | R-D1, R-D2 | the B-06 commit (R-D7) | 2026-12-06 · user · working tree (no commit) |
| R3 | Docs: the `automation_ref_code_exists` line in `response-codes.md`; route descriptions / OpenAPI only if they list the 409's detail | `docs/reference/api/response-codes.md` — the reason's entry adds the race (create, edit, duplicate) with detail `errors:automationRefCodeTaken`, never a 500; `automation.overview.md` › Failure modes — one bullet for the race. Route descriptions of routes 28 and 30 left as they are (they name the reason, not the detail, and stay true) — no OpenAPI or `openapi.json` change | the overview bullet was not planned | the overview's Failure modes lists this sub-domain's 409s (be-overview-doc-maintainer) | R-D1 | the B-06 commit (R-D7) | 2026-12-06 · user · working tree (no commit) |
| R4 | Close: gates by the user's pick, `/be-pre-merge-review`, acceptance, summary, test report, `done` → `frozen`; then step 8 | Gates as picked (1 + 3 + 4 + 5 + 6), then the app-role run of the integration file and the static `ci:quality` steps one by one — details in [test-report § 7](plans/test-report.md); pre-merge review PASS, one nit kept; acceptance AC-1–AC-5, AC-7 pass (AC-6 at step 8); no frontend route map — no route changed | `ci:quality` stopped at the dependency audit (unrelated advisories); `test:rls-role:changed` selected nothing on an uncommitted change | both handled by the user's picks (audit recorded out of scope; a direct app-role run) | R-D5 | the B-06 commit (R-D7) | — |

### Verification

- R1 red run (user pick 1 + 2, the 4 new cases only; skipped: the rest of both files — risk: none for a red run, they run at R2):
  - `pnpm vitest run --project unit …/automation.service.unit.test.ts -t "lost ref-code race"` → 1 failed (AC-3: `Error: Failed query` is not a `ConflictError`), 1 passed (AC-4, guards the narrow catch).
  - `pnpm vitest run --project integration …/automation.integration.test.ts -t "lost ref-code race"` → 2 failed (AC-1, AC-2: `expected 500 to be 409`); the log shows `SQLSTATE 23505, constraint idx_automations_account_ref_code` as "Unhandled error".

- R2 green run (user pick 1 + 2 + 3 + 5; skipped: 4 `pnpm test:global` whole and 6 the full suite that `pnpm test:select` escalated to because `src/shared/locales/` changed — risk: another reader of `errors.json` breaks on one added key, very unlikely; `test:global` runs at pre-commit when the user commits):
  - `pnpm vitest run --project unit …/automation.service.unit.test.ts` → 22 passed (AC-3, AC-4 and the existing cases).
  - `pnpm vitest run --project integration …/automation.integration.test.ts` → 36 passed (AC-1, AC-2, the existing ref-code case AC-5).
  - `pnpm vitest run --project global src/tests/global/locale-parity.global.test.ts` → 5 passed.
  - `pnpm validate` → first run 1 format error in the new test (one long line); `biome format --write`, rerun → green (lint, typecheck, markdown lint).
- R3: `markdownlint-cli2` on the two changed docs → 0 issues (no test run — docs only).

## Revisions to upcoming rows

None.

## Summary

- Planned, not built: none. Step 8 (AC-6) runs after the freeze.
- Built, not planned: the `automation.overview.md` Failure modes bullet (R3).
- Follow-ups for the next iteration: the 3 dependency advisories (`dompurify`, `minimatch`) — a separate dependency fix
  (be-dependency-security); `freeRefCode` giving up after 5 tries throws `refCodeExistsError('')`, whose message reads
  `used by ""` (pre-existing, seen by the review); optional wording for the race message on generated codes (review nit,
  kept); the step-8 live replay (skipped) — it needs a dev team with a connected Instagram account whose owner signs
  in without 2FA (the bulk-seeded owners answer `mfa_required`).

## Standing deviations

None — Baseline `none`, no drop.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
