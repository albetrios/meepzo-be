# Decisions — fix-comment-log-test-report-2026-12-02-qgee

Add-only: a changed mind is a new row that supersedes an old one. Kind: `RED` (answered by the user), `AMBER` (safe
default, still open), `SCOPE` (a scope decision during implementation).

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| C-D1 | How to supply the report `iteration:test-report` refuses for a frozen iteration | back-fill the file into the frozen folder · teach the tool a back-fill mode | **back-fill the file**, rebuilt with the repository's renderer from the target's commits and its `AS-BUILT.md` evidence | 2026-12-02 | user | RED |
| C-D2 | Topic | comment-log-test-report · frozen-report-backfill | **comment-log-test-report** | 2026-12-02 | user | RED |
| C-D3 | Push policy | push once after the freeze, asking first · push right after the freeze | **push once after the freeze, asking first** | 2026-12-02 | user | RED |
| C-D4 | Process, branch, PR | lite on `feat/instagram-automation`, no PR | **lite, `feat/instagram-automation`, no PR, backend only**; the user's "A - create the fix iteration" and the three answers above are the go | 2026-12-02 | user | RED |
| C-D5 | The target's changed files | the files of its three commits · a diff against a base | **the union of the files its three commits changed** (`2185cb7`, `e7068b4`, `495cf40`) — the branch has merges in between, so a base diff would mix in other work | 2026-12-02 | Claude | AMBER |
| C-D6 | Close scope | full · selected | **selected** — no code changes, so the selection is none; the static gates and the freeze check only | 2026-12-02 | Claude | AMBER |
