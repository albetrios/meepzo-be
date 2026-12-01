# Decisions — fix-comment-log-run-cancel-2026-12-01-ongy

Add-only. Kind: `RED` (answered by the user), `AMBER` (safe default, still open), `SCOPE`.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| F-D1 | Where to fix the waiting reply / hide a run cancel leaves behind | A: where runs are cancelled (the comment-log cancel write) · B: report each skipped message back to the engine · C: show "skipped" only when read | **A** — one rule in one place covers every cancel path, and the stored row becomes true; B is wider and slower inside the pause's unit, C leaves the data wrong | 2026-12-01 | user | RED |
| F-D2 | Which cancel paths | the bulk cancels only (Test 7) · bulk and single-run cancels | **both** — the bulk cancels (pause, stop, erase, automation delete, the hourly 7-day expiry) and the single-run cancels (one run's 7-day expiry, unsent, replaced, a skipped step that cancels) | 2026-12-01 | user | RED |
| F-D3 | A run cancelled as `unsent` (in neither skip-reason list) | leave the waiting step as it is · add `unsent` to both lists (migration on the two CHECKs) | **leave it** — rare, and the overall status already says `cancelled`; no migration | 2026-12-01 | user | RED |
| F-D4 | Branch | `fix/comment-log-run-cancel` · current branch | **current branch** `feat/instagram-automation` | 2026-12-01 | user | RED |
| F-D5 | Push policy | push during the build · commit locally after every green row and push once after the freeze | **commit locally after every green row, push once after the freeze**, after the user's yes | 2026-12-01 | user | RED |
| F-D6 | Process | lite · full | **lite** — no table, route or background-work change | 2026-12-01 | user | RED |
| F-D7 | The status a cancel writes per reason | — | in that step's skip-reason list → `skipped` + the reason (`contact_excluded`, `opted_out`, `contact_deleted`, `automation_deleted`, `replaced`; `window_closed` for the reply only); `wait_expired` / `expired` → `expired`, no reason; any other reason → the step is left as it is (F-D3). The same rule as a skip at send time (`replyLogChanges`), so both write alike | 2026-12-01 | Claude | AMBER |
| F-D8 | Which steps a cancel may change | every step · only a `waiting` one | **only `waiting`**, checked in the same database statement: a `sent`, `skipped`, `failed` or `expired` step (or one never planned) is never touched | 2026-12-01 | Claude | AMBER |
| F-D9 | A **completed** run with its reply still waiting ("Reply like a person") | change it · leave it | **leave it** — the reply still goes out after the run ends (Test 2, re-test 2026-11-30); only `cancelled` ends write the rule | 2026-12-01 | Claude | SCOPE |
| F-D10 | The reply was already being sent when the cancel came, and Meta then took it | — | the late `sent` result overwrites the log, as today (AR1, re-test Test 7a try 3); the rule writes nothing new for it | 2026-12-01 | Claude | AMBER |
| F-D11 | A single-run cancel from a skipped step (path P9) whose waiting reply message may not itself be ended | end the message too · log only | **log only** in this fix; the build checks whether that path's waiting reply message is ended, and if it is not and is sent later, F-D10 writes `sent` over it — recorded in `AS-BUILT.md`. Ending the message itself is a scope change → ask | 2026-12-01 | Claude | AMBER |
| F-D12 | AC-13 (the live re-test on the real account) before or after the freeze | before · after | **after** — the user's process tests the frozen version (step 8); the iteration is `done` with AC-13 `open`, and a failed re-test is a new `fix` iteration | 2026-12-01 | user | SCOPE |

## Source

The analysis, the proof and the timeline: `../../../bug-fixes/F1-comment-log-cancel.md` (outside the repository). Re-test evidence: re-test 2026-11-30, Test 7 (7a ×3, 7c).
