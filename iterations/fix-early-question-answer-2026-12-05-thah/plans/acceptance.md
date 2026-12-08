# Acceptance — fix-early-question-answer-2026-12-05-thah

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — an email answer that arrives between the question's send and its saved result is applied exactly once: `answer_kept`, her contact's email saved, one `email_received`; the `sent` result moves the run on (no wait for `email`, no second ask). Red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | AC-1 cases in `automation-run.service.db.unit.test.ts`: red on the old code (`nothing_matched`, not `answer_kept`), green with the fix — one `email_received`, `['email', 'messages#1']`, a repeated result and a retried event do nothing more ([AS-BUILT](../AS-BUILT.md) › Verification 1, 3) |
| AC-2 — the same for a phone answer; an `unknown` result with a kept answer goes on as `sent` | `intake-files/BRIEF.md` (item 2) | pass | AC-2 case: red on the old code, green with the fix — `phone_received` once, `unknown` goes on to `messages#1`, no wait for `any` (Verification 1, 3) |
| AC-3 — invalid early text is not kept (the run then waits for `email` as today); a second early message for the same ask is not applied again | `intake-files/BRIEF.md` (item 3) | pass | AC-3 cases: invalid text `nothing_matched`, the run then waits for `email` (green before and after); the re-ask case red then green; the AC-1 case's second early message not kept (Verification 1, 3) |
| AC-4 — lint, typecheck, the one-options-object rule, the new tests and the automation-run unit / unit-db / integration and instagram-sending outgoing-message tests pass | `intake-files/BRIEF.md` (item 4) | pass | `pnpm lint`, `pnpm typecheck`, `pnpm tsdoc:check` clean; object-params, automation-run and outgoing-message unit / unit-db / integration: 23 / 23 files, 259 / 259 tests (Verification 2, 3) |
