# Acceptance — fix-fast-lane-next-run-2026-12-02-pdrt

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — access off → on: fast `next_run_at` NULL, `countLateLanes` 0 | `intake-files/BRIEF.md` (item 1) | met | N1: `instagram-sending-watch.processor.db.unit.test.ts` › "access off → on: the fast lane has no next run and readiness counts no late lane" — fails on the old code (`expected 2026-12-02T09:39:30.596Z to be null`), passes with the fix; the real `outage-check` duty's late-lane gauge reads 0 |
| AC-2 — `wake`: fast NULL, the other lanes `now()` | `intake-files/BRIEF.md` (item 2) | met | N1: › "a wake gives the fast lane no next run and the other lanes one now" — fails on the old code, passes with the fix |
| AC-3 — existing lane, repair and watch tests green | `intake-files/BRIEF.md` (item 3) | met | `pnpm test:select --run` (466 of 1,528 selected), lane by lane: fast 208 files / 1,754 passed, 3 skipped; unit-db 40 / 444; e2e 21 / 149; integration 72 / 837; security 101 / 1,564; performance 6 / 15 — all green, stamped. Not in the lanes: chaos (10) and smoke (9), their own commands |
| AC-4 — closes with its test report and log row | `intake-files/BRIEF.md` (item 4) | met | [test report](test-report.md) and its log row; typecheck, Biome, `tsdoc:check` 0 / 0, markdownlint clean |
