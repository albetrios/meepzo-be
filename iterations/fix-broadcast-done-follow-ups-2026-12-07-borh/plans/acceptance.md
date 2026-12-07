# Acceptance — fix-broadcast-done-follow-ups-2026-12-07-borh

Source: `intake-files/BRIEF.md` › Acceptance criteria. Filled at Close, 2026-12-07. Evidence runs are in
[AS-BUILT › Test selection](../AS-BUILT.md).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A `sending` broadcast whose audience is built, no recipient `waiting`, a message 2 `waiting` (not before a future time): the end list does not list it and the guarded end leaves it `sending` | `BRIEF.md` › Acceptance 1 | pass | duties db case: end duty `done` 0, status `sending`; `markDone` → `null` directly. Red before the fix (`done` 2) — R1 |
| AC-2 — The same with a message 2 in `sending` | `BRIEF.md` › Acceptance 2 | pass | duties db case: #2 `sending` → end duty 0, `markDone` → `null` |
| AC-3 — Once every message of the broadcast is settled (`unknown` included), the end list lists it and it becomes `done`; the "done" notice is sent once | `BRIEF.md` › Acceptance 3 | pass | duties db case: #2 `sent` / `unknown` → `done` 2, one notice each, a repeat 0; flow e2e: 3 `broadcast.done` notes once |
| AC-4 — A "when her chat opens" broadcast past its end time behaves the same | `BRIEF.md` › Acceptance 4 | pass | duties db case: the `waiting_for_chats` arm stays `waiting_for_chats` while #2 waits / sends, `done` once #2 is `unknown` |
| AC-5 — A `sent` result for message N of a `done`, `cancelled` or deleted broadcast saves no message N + 1; message 1's settle and the numbers still apply | `BRIEF.md` › Acceptance 5 | pass | recipient service db case (`done`; `done` + deleted): recipient `sent`, `sent` 1, 0 message-2 saves — red before (2 saves); unit cases: `cancelled` (existing) and deleted-while-active (new) save nothing |
| AC-6 — A bug test reproduces B-09: red on the code before the fix, green after | `BRIEF.md` › Acceptance 6 | pass | R1 run red (2 failed for the bug's reasons), R2 + R3 run green — AS-BUILT › Test selection |
| AC-7 — Step 8 replay: a 2-message broadcast with a wait before message 2 — after message 1's result and an end run it is `sending` with message 2 `waiting`; after message 2 settles and an end run it is `done` | `BRIEF.md` › Acceptance 7 | pass (in-process) | `instagram-broadcast-flow.e2e.test.ts` new case: routes 71 + 75, the audience task, the real broadcast lane (Meta by nock), the real end duty — also green as `meepzo_be_app` (`pnpm test:rls-role`). The running-stack replay was skipped by the user ([B-D10](decisions.md)) |
| AC-8 — Every test run picked by the user before it ran; nothing pushed | `plans/decisions.md` B-D5, B-D6, B-D11 | pass | every run in AS-BUILT › Test selection was picked first; at Close nothing was committed (`HEAD` = `origin/feat/instagram-automation`, `6959628`); after the freeze one local commit on the user's word, not pushed ([B-D11](decisions.md)) |
