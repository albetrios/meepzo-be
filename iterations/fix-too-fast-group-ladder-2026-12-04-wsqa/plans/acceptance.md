# Acceptance — fix-too-fast-group-ladder-2026-12-04-wsqa

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — broadcast holds `too_fast` with `stop_count` 1; a slow-lane 429 stops slow and broadcast for 30 minutes (step 2); broadcast's count 2, slow's 1. Red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | new case "a lane group's too fast takes the ladder step of its furthest lane …" in `instagram-send-core.service.db.unit.test.ts`: red on the old code (`expected 14.9996 to be greater than 29`), green with the fix ([AS-BUILT](../AS-BUILT.md) › Verification 1–2) |
| AC-2 — a group with no earlier stop of this reason still takes step 1 (15 minutes) | `intake-files/BRIEF.md` (item 2) | pass | the same case's first half: slow and broadcast each count 1, 15 minutes — green before and after (Verification 1–2) |
| AC-3 — lint, typecheck, the one-options-object rule and the nearby instagram-sending tests pass | `intake-files/BRIEF.md` (item 3) | pass | `pnpm lint`, `pnpm typecheck`, object-params 2 / 2, markdownlint clean; core file 27 / 27; nearby unit files 8 / 8 (108 tests — one known flaky case, green alone); instagram-sending integration 14 / 14 (Verification 3–5) |
