# fix-broadcast-done-follow-ups-2026-12-07-borh — as built

Baseline: none · KICKOFF.md go 2026-12-07 (lite) · No commit, no push ([B-D5](plans/decisions.md)) — the Commit
column says `uncommitted` · every test run picked by the user ([B-D6](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug tests, red on today's code | `broadcast-duties.db.unit.test.ts` › "keeps a broadcast going while a follow-up message waits or is sending…" — a built `sending` broadcast and a "when her chat opens" one (row made through `addChatOpenedRecipient`, then its end moved past; the audience mark set after the build — set before, the piece skips the broadcast), each with 2 messages (60 min wait before #2): message 1 `sent` + its result → end duty: neither ends, nobody told; #2 `sending` → still not; #2 `sent` / `unknown` → both `done`, told once, a repeat does nothing. `broadcast-recipient.service.db.unit.test.ts` › "settles message 1 and counts it, but saves no next message, for a broadcast already done or deleted…" | none | — | B-D1–B-D3 | uncommitted | 2026-12-07 · user (R1 test pick) · working tree |
| R2 | One shared "nobody waits" condition for the end list and the guarded end | `broadcast.repository.ts`: module-private `nobodyWaitsCondition({ organizationId, broadcastId })` (SQL column refs in) — no `waiting` recipient AND no `app.instagram_outgoing_messages` row of the broadcast in `waiting`/`sending`; `listToEnd`'s `nobodyWaits` (the `sending` and `waiting_for_chats` arms) and `markDone`'s guarded update use it; the BC2 `lockFirst` row lock unchanged. TSDoc of `listToEnd`, `markDone`, `runBroadcastEndDuty`, and `broadcast.overview.md` updated | none — the cancelled arm still lists `waiting` messages only (it settles them) | — | B-D1, B-D2 | uncommitted | 2026-12-07 · user (R2+R3 test pick) · working tree |
| R3 | A result saves message N + 1 only while the broadcast is active and not deleted | `BroadcastRecipientRepository.findBroadcast` also selects `deleted_at` (return type widened; `PARENT_COLUMNS` unchanged, so the other reads are untouched; `InstagramSendComposeService` reads it unchanged); `recordMessageResult` returns before the next message unless `deleted_at` is null and the status is in `BROADCAST_ACTIVE_STATUSES` (was: not `cancelled`); message 1's settle and numbers unchanged. TSDoc (class + method) updated; the unit test's broadcast fixture carries `deleted_at: null` | none | — | B-D3 | uncommitted | 2026-12-07 · user (R2+R3 test pick) · working tree |
| R4 | Step 8: an e2e flow case, then the running-stack replay | `instagram-broadcast-flow.e2e.test.ts` › "a follow-up after a 60-minute wait: the broadcast stays sending until message 2 is sent, then done with the note…" — one open `vip` contact; a 2-message broadcast (60 min before #2) over routes 71 + 75; the app's `broadcast-audience` task; message 1 through the real broadcast lane (Meta by nock) → recipient `sent`, message 2 `waiting` +60 min → end duty: 0 done, `sending`, 0 `broadcast.done` notes → `not_before` moved past → the lane sends message 2 (body carries its text) → end duty: `done`, `sent` 1, 3 notes; a repeat does nothing. `sendBroadcastOverRoutes` (helper) takes optional `messages` | the running-stack replay not run | its setup script failed 3 times; the user chose to skip it | B-D8, B-D10 | uncommitted | 2026-12-07 · user (R4 test pick, B-D10) · working tree |
| R5 | Close: gates, review, records, `done` → `frozen`; no commit, no push | `/be-pre-merge-review` (be-rls-reviewer: no findings; be-verifier: 2 minor + 2 nits, all fixed — `broadcast-recipient.overview.md` mirror; direct `markDone` → `null` checks in the duties case; a mocked deleted-while-active unit case + a comment on the guard; TSDoc reflow). Close gates as the user picked; `plans/acceptance.md` filled; `pnpm iteration:test-report` + the user's picks (§ 7) and its log row | the full `ci:local --selected` not run (user's pick); `deps:audit:prod` and `validate:route-success-coverage` red for reasons outside this change (below) | B-D6 | B-D5, B-D6 | uncommitted | 2026-12-07 · user (Close test pick) · working tree |

## Test selection

| Row | Offered | Picked | Skipped (risk) | Result |
| --- | --- | --- | --- | --- |
| R1 | 15: the 2 changed db suites, 12 tooling unit tests that read the iteration files, `pnpm test:global` | 1–2 (`broadcast-duties.db.unit.test.ts`, `broadcast-recipient.service.db.unit.test.ts`, `--project unit-db`) | 3–14 tooling units — only the new iteration's markdown reaches them (low; run at Close if picked) · 15 `test:global` — no product code changed yet (low) | **red as intended**: 2 failed / 10 passed. Duties case: the first end run ended both broadcasts (`done` 2, expected 0) while message 2 waited — B-09 reproduced. Recipient case: 2 message-2 saves for a `done` and a deleted broadcast (expected 0). First duties run failed on test setup (mark set before the build — fixed, the picked test rerun) |
| R2 + R3 | 11 groups (423 auto-selected files): 1 duties db, 2 recipient service db, 3 recipient service unit, 4 broadcast repository db, 5 app query plans db, 6 four broadcast db neighbours, 7 broadcast lane + proved-sent db, 8 broadcast flow + quick-reply e2e, 9 broadcast integration, 10 `test:global`, 11 the other ~400 | 1–9 | 10 `test:global` — repository policies (imports, naming, `NODE_ENV`); the edits follow them and Biome + typecheck pass (low; offered again at Close) · 11 the other ~400 boot-the-app files — selected by area, not by a call path into the changed code (low–medium: an unrelated flow that reads `findBroadcast` would be missed — `InstagramSendComposeService` only reads more columns) | **green**: 1–7 → 11 files, 67 tests passed; 8–9 → 3 files, 33 tests passed. Both bug tests green (AC-1–AC-5, AC-6 red → green) |
| R4 | 4: 1 broadcast flow e2e (with the new case), 2 live replay through the running worker, 3 duties + recipient db rerun, 4 `test:global` | 1–2 | 3 — green after R2/R3, no product change since (none) · 4 `test:global` — offered again at Close (low) | 1 **green**: 1 file, 10 tests passed (the new case included). 2 **not run**: setup failed 3× (CJS top-level `await`; `drizzle-orm` from the scratchpad; env loader not imported) — 2-retry limit; nothing written to the dev database; user chose to skip ([B-D10](plans/decisions.md)) |
| Close | 8: 1 duties db · 2 recipient unit · 3 `test:rls-role` (flow e2e + broadcast integration) · 4 `test:global` · 5 the static `ci:local` gates · 6 `sonar:scan` · 7 the 12 iteration-tooling units · 8 the full `ci:local --selected` | 1–7 | 8 — medium: ~400 boot-the-app files and the route-success observations not run | 1, 2, 7: 14 files / 180 tests passed · 3: 2 files / 32 tests passed as `meepzo_be_app` · 4: 40 / 177 passed · 5: 32 of 34 green; `deps:audit:prod` red on 3 advisories already there (`dompurify` ×2, `minimatch` via `@sentry/*`, `@bull-board`) — no dependency changed here; `validate:route-success-coverage` red because it needs the full run's observations (6 files observed) — no route changed · 6: SonarQube clean, 0 issues / 0 hotspots |

## Revisions to upcoming rows

- none

## Summary

- Planned, not built (deferred — user OK): the running-stack replay (B-D8 → skipped, [B-D10](plans/decisions.md)).
- Built, not planned: direct `markDone` checks and a deleted-while-active unit case (pre-merge review); the flow
  helper's optional `messages`.
- Follow-ups for the next iteration: (1) `pnpm deps:audit:prod` is red on 3 advisories already on the branch
  (`dompurify` ×2, `minimatch`) — a dependency fix of its own; (2) the compose re-check (SNM1,
  `instagram-send-compose.service.ts`) checks only that a broadcast exists, not its status — out of this brief;
  (3) no query-plan case covers the end list's new message read (the cancelled arm already reads the same way).
- Committed locally in one commit on `feat/instagram-automation` (parent `6959628`), not pushed
  ([B-D11](plans/decisions.md), superseding B-D5). The Commit column's `uncommitted` means "in that one commit".

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |

None — the build follows `BRIEF.md` (Baseline `none`).
