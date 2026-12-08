# Decisions — fix-mark-read-reactions-replay-2026-12-08-kdot

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| RP-D1 | How to run step 8 of fix-mark-read-reactions (the webhook replay) | a script on the running stack · reopen the frozen iteration · a follow-up replay iteration with an e2e test | **a follow-up replay iteration**: the stack's Meta signing secret is off-limits to the agent (guardrail `be-guard-edits`: secrets files), and `iteration:status` refuses any move out of `frozen` ("a frozen iteration is never edited"); same shape as `fix-broadcast-quick-reply-replay-2026-12-02-mpds` | 2026-12-08 | user | RED |
| RP-D2 | Process, repository, branch, push | — | **lite fix, backend only, `feat/instagram-automation`; nothing pushed; staged only, the commit message in a file** (carries M-D3, M-D4, M-D11 of the frozen iteration) | 2026-12-08 | user | RED |
| RP-D3 | How tests are chosen | automatic · the user picks | **the user picks before every run** (bug fix process v4, Test selection rule — carries M-D5): numbered table, only the picks run, skips with a one-line risk in `AS-BUILT.md` and `plans/test-report.md`; environment-started runs reported, never rerun without the user | 2026-12-08 | user | RED |
| RP-D4 | Where the test lives and what it reuses | a new helper · the existing flow helpers | **`src/domains/app/__tests__/e2e/instagram-mark-read-reactions.e2e.test.ts`**, reusing `connectInstagramTeam`, `deliverInstagramEvents`, `processInstagramEvents`, `mockInstagramConversation`, `directMessageItem`, `contactOf`, `JORDAN` (`instagram-retention-erasure.helper.ts`); the reaction item is built inline (no helper builds one today) | 2026-12-08 | Claude | AMBER |
| RP-D5 | The red proof on the old code | none (the frozen iteration's R1 red already stands) · revert only the recount's filter in the working tree for one run, then restore | **offered in the test table** — the user decides at the run; if picked, the revert is one line, restored right after, and `git diff` checked equal before and after | 2026-12-08 | Claude | AMBER |
