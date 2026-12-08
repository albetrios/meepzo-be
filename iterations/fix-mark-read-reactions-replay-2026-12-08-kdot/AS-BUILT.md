# fix-mark-read-reactions-replay-2026-12-08-kdot — as built

Baseline: none · KICKOFF.md go 2026-12-08 (lite)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The replay e2e test (AR-1–AR-3) | `src/domains/app/__tests__/e2e/instagram-mark-read-reactions.e2e.test.ts`: a team connects an account (route 1, Instagram via nock); Jordan's text M, text T and ❤️ on T (Meta's `reaction` item, built inline) delivered one by one, signed, to route 61 and taken in by the real intake (`processInstagramEvents`); the database holds `text, text, reaction` and `unread_count` 2; route 162 up to M as the Viewer answers 1 and the row holds 1 | none | — | RP-D4, RP-D5 | none (staged only) | 2026-12-08 · user · working tree (uncommitted) |
| R2 | Close — the picked gates, acceptance, test report, `done`, `frozen` | #1 static gates 33/33 (after fix round 1: `src-structure-tree.txt` +1 line for the new test, `pnpm tool:project-structure-tree`); #2 `pnpm sonar:scan` 0 / 0; skipped #3 (risk none); `plans/acceptance.md` AR-1–AR-3 pass; `pnpm iteration:test-report` + log row; Status `done`, `frozen` | one generated docs line not planned | the structure-tree gate lists every `src/` file | RP-D3 | none (staged only) | — |

### R1 verification (picked by the user, RP-D3: #1 #2 #3)

| # | Test | Result |
| --- | --- | --- |
| 1 | `pnpm vitest run --project e2e src/domains/app/__tests__/e2e/instagram-mark-read-reactions.e2e.test.ts` | 1 / 1 green |
| 2 | red proof: the recount's `notInArray(kind, …)` removed from `instagram-conversation.repository.ts` in the working tree (backup first), #1 run, the file restored from the backup | **red as expected**: `expected 2 to be 1` (route 162 counted the reaction); restored file sha256 identical to before |
| 3 | `pnpm test:global` | 40 / 40 files, 177 / 177 green |

## Revisions to upcoming rows

none

## Summary

- Planned, not built: none.
- Built, not planned: one line in `docs/reference/architecture/src-structure-tree.txt` (generated).
- Step 8 of `fix-mark-read-reactions-2026-12-07-mvcw` (its AC-5): **passed** here — that iteration stays frozen and
  unedited; this iteration is its step 8 record.
- Follow-ups: none.

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
