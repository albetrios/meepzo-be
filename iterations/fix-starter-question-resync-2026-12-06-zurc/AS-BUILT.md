# AS-BUILT — fix-starter-question-resync-2026-12-06-zurc

What each ROUTE row actually built. Test runs follow the Test selection rule ([P-D5](plans/decisions.md)): the user
picks; runs the environment started itself are reported, never counted as a pick.

## Rows

| # | Built | Tests picked → result | Skipped (risk) | Reviewed |
| --- | --- | --- | --- | --- |
| R1 | `automation.validator.unit.test.ts`: `isStarterQuestionSyncNeeded` block — 6 `message` types asserted; SQ → each of 5 (true); each of 5 → SQ with stored questions (true) and with new questions (true); SQ → SQ changed (true) / same (false); every non-SQ pair, questions changed or not (false). `automation.service.unit.test.ts`: `updateAutomation` block — live SQ → `ref_link` syncs; `ref_link` → SQ with stored questions syncs; draft never syncs; live move to SQ past 4 → `400 starter_questions_over_limit`, no write, no sync; repeated question → `400 starter_question_repeated`; unrelated live edit not checked, no sync. Test harness: `acquireResourceQuotaLock` mocked; repository `update`, `findOtherWithRefCode`, `listOtherLiveSharingKeywords`, `listOtherLiveStarterQuestions` faked; `planFeatures` setup option | **No user pick.** The turn-end hook ran the two files (not a pick): red as expected — 17 predicate cases `isStarterQuestionSyncNeeded is not a function`; 4 save cases (no sync on move away / back; over-limit and repeat not refused). The draft and unrelated-edit cases passed on the old code, as they should | typecheck, `test:global`, the wider selection — nothing changed in source yet, no risk | pending (user) |
| R2 | `isStarterQuestionSyncNeeded({ stored, merged })` exported from `automation.validator.ts` (TSDoc + `@remarks`). Service: private `isStarterQuestionChange` removed; new private `checkLiveStarterQuestionChange` (live + predicate → runs go-live's `listStarterQuestionProblems` → `assertNoContentProblems` when the new type is SQ; returns whether to sync) called after the content checks, before the write; the post-commit `enqueueStarterQuestionSync` keyed on its result. Extracted to a helper because Biome's complexity cap (25) on the save callback was hit (27). TSDoc of `updateAutomation`, `listStarterQuestionProblems`; `automation.overview.md` (new bullet + sync sentence). `biome check` clean on the 4 files; markdownlint clean | **User picked 1–6** (2026-12-06): (1+2) the two unit files 75 / 75 — the first try stopped in Vitest's global setup (a stale-lock clash with a parallel call, no test ran), retried once, green; (3) `pnpm typecheck` exit 0; (4) `pnpm tsdoc:check` 0 / 0; (5) `automation.integration.test.ts` 34 / 34 (route 30 save, go-live incl. the 4-question check); (6) `pnpm test:global` 40 files, 177 / 177 | (7) the 444-file `test:select` set — low risk: two private methods and one pure function in `automation/`, no route, schema or worker change; the real save path covered by (5) | pending (user) |
| R2b | Pre-merge review follow-up ([P-D6a](plans/decisions.md), [P-D7](plans/decisions.md)). `goLiveAutomation` takes the organization's `AUTOMATION_NEXT_POST` advisory lock before its account lock (advisory → account → automation; the same first lock as the save and the next-post link — no inversion), TSDoc step 1 and the overview's lock-order and B-04 bullets updated. Tests: the repeated-question unit case asserts no write and no sync; new unit case pins go-live's lock order (save lock before the account read); new integration block on route 30 — live SQ → `ref_link` → 200 and back → 200 with questions kept; a live move to SQ past four → `400 body.starter_questions: starter_questions_over_limit`, repeating one → `starter_question_repeated`, row unchanged; then one that fits → 200 | **User picked 1, 3, 4, 5, 6** (2026-12-06): (1) service unit 27 / 27 — the first try met the database suite lock held by an environment-started run (hook, not a pick), waited for it to exit, then green; (3) `automation.integration.test.ts` 36 / 36 (the 2 new B-04 cases); (4) `pnpm typecheck` exit 0, `pnpm tsdoc:check` 0 / 0; (5) `pnpm test:global` 40 files, 177 / 177; (6) e2e `instagram-other-starts`, `automation-health-flow`, `instagram-next-post-flow` 3 files, 43 / 43 (go-live under the new lock) | (2) validator unit — unchanged since its R2 green run, no risk | pending (user) |

## Close (R3)

User picked Close gates 1, 3, 5 (2026-12-06):

- (1) `pnpm validate` — Biome 3399 files clean, typecheck, markdownlint 0 issues.
- (3) `pnpm test:rls-role:changed` — exit 0 but **no test selected** ("Application-role tests: none selected"): it
  proved nothing for this change. Not rerun (the user's say needed).
- (5) `/be-pre-merge-review` — only `be-verifier` matched the diff (no schema, migration, repository, route, worker or
  infra file): PASS; minor race (save vs go-live, fixed in R2b, P-D6a); minor test gaps (added in R2b, P-D7); nit 400
  vs go-live's 409 (kept — the save's content-check shape). `agent-os:review-clean` not recorded: it stamps HEAD and the
  fix is uncommitted.

Skipped Close gates: (2) `pnpm ci:local --selected` — low risk, its reachable parts ran (typecheck, global, the
automation unit / integration / e2e); (4) `pnpm sonar:scan` — medium risk, runs at the pre-push hook before any later
push (Biome's complexity rule already held at the save).

## Deviations from the plan

- R2b (from the review) changes go-live's lock order — not in KICKOFF; the user chose it (P-D6a).
- R2 adds a private helper (`checkLiveStarterQuestionChange`) not named in KICKOFF — forced by Biome's complexity rule.

## Standing deviations

Route 30 (AU12): a live save moving to or from `starter_question`, or editing its questions, now re-syncs Instagram
and, landing on `starter_question`, answers `409 automation_not_ready` past 4 account-wide questions or on a repeat, with go-live's other account
checks (combined with fix B-01, user decision D-1 — [P-D9](plans/decisions.md)).
