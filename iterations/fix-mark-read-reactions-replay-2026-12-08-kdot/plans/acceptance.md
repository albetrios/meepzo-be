# Acceptance — fix-mark-read-reactions-replay-2026-12-08-kdot

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AR-1 — after a text M, a text T and her reaction to T, delivered signed and taken in, the intake holds 2 texts + 1 reaction and `unread_count` 2 | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | `instagram-mark-read-reactions.e2e.test.ts`: kinds `text, text, reaction`, `unread_count` 2 ([AS-BUILT](../AS-BUILT.md) › R1 verification 1) |
| AR-2 — route 162 up to M answers `unread_count` 1 and the database holds 1 | `intake-files/BRIEF.md` (item 2) | pass | same test: `200`, `unread_count` 1, the row 1 (R1 verification 1) |
| AR-3 — the test fails on the code before the fix (route 162 answered 2) | `intake-files/BRIEF.md` (item 3), [RP-D5](decisions.md) | pass | red proof: `expected 2 to be 1` with the recount's filter removed; file restored identical (R1 verification 2) |
