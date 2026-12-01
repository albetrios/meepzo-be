# Decisions — fix-broadcast-quick-reply-taps-2026-12-01-ucob

Add-only. A changed mind is a new row that supersedes an old one.

| # | Question | Options | Decision | Date | Who | Kind |
| --- | --- | --- | --- | --- | --- | --- |
| Q-D1 | Push policy | push during the build · commit locally after every green row, push once after the freeze | **Commit locally after every green row, push once after the freeze** (asked before the push) | 2026-12-01 | user | RED |
| Q-D2 | Process and repositories | lite · full; backend only · `--both` | **Lite, backend only**, on `feat/instagram-automation` (the session's mandated branch, not `fix/<topic>`) | 2026-12-01 | user | RED |
| Q-D3 | How to count a quick-reply tap | A: read it as a tap when the event is parsed · B: read it in `readTapBeforeEngine`, keep it a message · C: send postback buttons instead of quick replies | **A** — one parse function; it reuses the tested postback path (taps + 1, message `sent`, start automation, not a reply); no double run (B), no change to what the customer sees (C) | 2026-12-01 | user | RED |
| Q-D4 | A broadcast quick reply titled like a stop word ("Stop") | tap only · also run the stop-word check | **Tap only.** The owner wrote that button; she can still type "stop" | 2026-12-01 | user | RED |
| Q-D5 | Who chooses the tests to run (every row and the Close) | automatic selection (repository default, `be-kickoff-iteration` › How tests are chosen) · user picks | **The user picks.** Before any test run: stop and send a numbered table `# · test file · type (unit / db / e2e / global) · why picked · rough time`; run only the numbers the user picks; for each skipped test give a one-line risk and do not run it unless asked; record the selection and the skips in `AS-BUILT.md` and `plans/test-report.md`. Overrides the "never asked" default for this iteration only | 2026-12-01 | user | RED |
| Q-D6 | Does the quick-reply text still show in the team inbox? | — | **Yes, unchanged.** The inbox reads the raw stored event (`instagram-webhook-conversation-message.util.ts`), which stays `message`; only intake's dispatch changes | 2026-12-01 | Claude (code read) | AMBER |
| Q-D7 | The skipped steps for that event | — | A quick-reply tap read as a tap skips what a postback button tap skips today: keyword matching, the stop word (Q-D4), the owner-chatting read, "chat opened", and the unsend check. The flood count still applies | 2026-12-01 | Claude (code read) | AMBER |
