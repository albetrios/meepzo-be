# fix-reopen-stale-meta-id-2026-12-08-emhb — as built

Baseline: none · KICKOFF.md go 2026-12-08 (lite)

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug test first: a reopened `sent` row with `mid.first` claimed and stuck past the lease → the repair; the existing flag-matrix case expects `instagram_message_id: null` for every flag | In `instagram-outgoing-message.service.db.unit.test.ts` › "a reopened fast message's ticket id, whatever the hardening flags": the shared set-up moved into `reopenFastMessage({ status, isOn })` and `repairFor(messageService)` (no copy beside the old one); the 4-case flag matrix now expects the id NULL; new `it.each` over flags off / on: reopen → `claimMessage` (the row's own lane and channel, count group `fast`) → `settleStuckSends` at now + lease + 60 s → one match: id NULL and flag off `unknown · worker_lost`, flag on `waiting`. Imports: `INSTAGRAM_SEND_CORE_SETTINGS`, `InstagramSendLane`, `InstagramOutgoingMessageChannel` | none in scope; the repair is driven by a future `now` rather than moving `sending_at` back, so the claim's attempt still matches `sending_at` to the ms | moving `sending_at` alone would break the repair's attempt match and prove nothing on the flag-on side | [P-D1](plans/decisions.md), [P-D6](plans/decisions.md) | — (no commit, [P-D5](plans/decisions.md)) | user, 2026-12-08 (at the R4 Close review) |
| R2 | `reopenAsWaiting` always sets `instagram_message_id: null`; the `isFenced` parameter and the caller's `isFenced: env.SEND_FENCE_ENABLED` removed (P-D8); TSDoc | `instagram-outgoing-message.repository.ts` › `reopenAsWaiting`: `instagram_message_id: null` unconditionally; the `isFenced` parameter and its doc removed; TSDoc says every reopen clears Meta's old id, whatever the flags, and why. `instagram-outgoing-message.service.ts` › `reuseRunPlace`: the `isFenced` argument removed (`env` stays imported, still used). The owner retry (`retryAllowedFailedMessages`) unchanged — [P-D3](plans/decisions.md) | none | — | [P-D1](plans/decisions.md), [P-D2](plans/decisions.md), [P-D8](plans/decisions.md) | — (no commit, [P-D5](plans/decisions.md)) | user, 2026-12-08 (at the R4 Close review) |
| R3 | Docs: `instagram-outgoing-message.overview.md` (the clear no longer flag-gated); grep `src/`, `docs/`, `agent-os/` for other mirrors | `instagram-outgoing-message.overview.md` › status machine: "a reopen also clears Meta's old id, whatever the flags, so the stuck-send repair never settles a re-send `sent` with the earlier send's id (P-D2)" (written with R2's change, reviewed here). Sweep found no other mirror: the repair's own `isFenced` (`instagram-sending-repair.service.ts:549-564`) is its fenced-attempt logic, unchanged; `instagram-sending.overview.md:48-53` (WC-14 settle by facts) and `docs/deployment/runbooks/observability.md:62` (`duplicate_delivery_total`) stay true; `src/OVERVIEW.md` / `PATTERNS.md` / `FLOWS.md` / `POLICIES.md` do not describe the reopen's id | the overview line landed with R2 | it describes the code R2 changed | [P-D2](plans/decisions.md) | — (no commit, [P-D5](plans/decisions.md)) | user, 2026-12-08 (at the R4 Close review) |
| R4 | Acceptance and close — the Close gates by the Test selection rule, `test-report`, `done` | Close run on option A, then two revisions from the pre-merge verifiers: option B ([P-D9](plans/decisions.md)) — the repair, not the reopen; then the stuck claim's own attempt id still counts as proof with the flag off ([P-D11](plans/decisions.md)); new repair db unit test; acceptance AC-1 / AC-5 revised; results in R4 Close below | the fix moved from `reopenAsWaiting` to `decideStuckSettle` | option A broke the flag-off own-echo lookups; B dropped fenced proof across a flag switch | [P-D9](plans/decisions.md), [P-D10](plans/decisions.md), [P-D11](plans/decisions.md) | — (no commit, [P-D5](plans/decisions.md)) | user, 2026-12-08 |
| R5 | Freeze, then step 8: the bug test, a webhook replay through the running stack, neighbours | Frozen (`pnpm iteration:status … frozen`); step 8 picks #1 bug + repair db units, #2 stack check flag off, #5 `test:global`. #2: the bug's row reproduced on the dev database through the real reopen and claim; the running worker's `repair-stuck-sends` is gated off on the dev stack (`settings_version_too_old`), so one `settleStuckSends` round ran in a script on that database (user's option B) → `unknown · worker_lost · NULL`. Worker restarted as before; fixture organizations 14, 15 and users 19, 20 removed | not through the worker process; no Meta webhook | a webhook alone cannot reopen a sent message and crash its re-send; the dev stack refuses sending | [P-D7](plans/decisions.md) | — (no commit, [P-D5](plans/decisions.md)) | user, 2026-12-08 |

### R1 verification

- `pnpm typecheck` — clean; `biome check` on the test file — clean.
- Test selection ([P-D6](plans/decisions.md)): offered #1 the test file, #2 `instagram-send-fence.db.unit.test.ts`, #3 the
  12 tooling unit files `pnpm test:select` picked for the new iteration folder, #4 `pnpm test:global`. **Picked: #1.**
  Skipped: #2 (risk: none yet, no source changed — offered again at R2), #3 (risk: a tooling test rejecting the new
  iteration folder's shape would surface only at Close), #4 (risk: a global policy, e.g. object params or test
  naming, would surface only at Close / pre-commit).
- `pnpm vitest run --project unit-db <test file>` on unfixed code: **2 failed, 21 passed** — red as planned. Both are
  the flag-off cases: the matrix case received `instagram_message_id: "mid.first"` after the reopen; the new case
  received `"mid.first"` after the repair (it then stopped at its id check, so its two assertions were merged into one
  match that also shows the status; the merged form runs at R2).

### R2 verification

- `biome check` on `instagram-outgoing-message/` — clean (21 files); `pnpm typecheck` — clean; `pnpm tsdoc:check` —
  MISSING_DESCRIPTION 0 / MISSING_REMARKS 0 (budget 0 / 0).
- Test selection ([P-D6](plans/decisions.md)): `pnpm test:select` reached ~477 files (the whole app area: e2e 22,
  integration 69, unit 159, unit-db 38, security 101, global 40, chaos 10, smoke 9, performance 6, contract 1).
  Offered #1 the bug file + 4 neighbours, #2 all 38 instagram-sending unit / unit-db files, #3 the sending e2e and
  integration files, #4 `pnpm test:global`. **Picked: #1.**
- #1 run — `pnpm vitest run --project unit-db` on `instagram-outgoing-message.service.db.unit.test.ts`,
  `instagram-send-fence.db.unit.test.ts`, `instagram-sending-repair.service.db.unit.test.ts`,
  `instagram-outgoing-message.repository.db.unit.test.ts`, `instagram-outgoing-message.proved-sent.db.unit.test.ts`:
  **5 files, 67 tests passed, 0 failed** (82.8 s). The 2 flag-off cases red at R1 are green (the merged assertion
  included); the flag-on fence and repair rules unchanged.
- Skipped, with risk: #2 the other 33 sending unit / unit-db files (risk: low — no other code reads the reopen's id;
  a test pinning the old flag-off id elsewhere would surface at Close); #3 sending e2e / integration (risk: a flow
  that reopens through the HTTP stack is first proven at step 8's replay); #4 `pnpm test:global` (risk: a global
  policy break surfaces only at Close / pre-commit).

### R3 verification

- `grep` over `src/`, `docs/`, `agent-os/` (`*.md`, `*.ts`, `*.mdc`) for the fenced-only clear, `isFenced`, "old id",
  `SNM2`, `worker_lost` and reopen + Meta id: hits listed in the row; none stale. No tests run (docs only — nothing to
  select).

### R4 Close — first run (option A, superseded) and the revision

- First Close run on option A (picked: static gates, sending tests, `test:global`): static 33 / 34 (`deps:audit:prod`
  failed — pre-existing dompurify `<3.5.0` advisory via `isomorphic-dompurify`, no package change here); sending unit
  18 files / 126, unit-db 20 / 232, integration 5 / 43, e2e 4 / 47, the same 9 as `meepzo_be_app` / 90,
  `test:global` 40 / 177 — all passed. Skipped: the full selection (~360 more files), `test:rls-role:changed` in full,
  `sonar:scan`, the contract step (risks in [test report › 7](plans/test-report.md)).
- `/be-pre-merge-review` (2 reviewers, the diff touched a repository): `be-rls-reviewer` — no finding;
  `be-verifier` — **major**: option A broke own-echo recognition with the flag off (P-D9); **minor**: P-D3's wording
  (P-D10). Both checked in the code. The user chose **B** ([P-D9](plans/decisions.md)); R2 / R3 revised (above).
- Revision (option B) — `instagram-sending-repair.service.ts` › `decideStuckSettle`: `metaId = isFenced ?
  (message.instagram_message_id ?? message.provider_message_id ?? null) : null`, TSDoc; `instagram-sending.overview.md`
  stuck-send line; the reopen code and its overview back to HEAD; the flag-matrix case back to `mid.first` with the
  flag off. `biome check` (157 files) and `pnpm typecheck` clean.
- Revision run (picked #1 bug + repair core, #2 all sending unit + unit-db, #4 `test:global`; #1 is inside #2, run
  once): unit 18 files / 126 passed; unit-db 20 files — **231 passed, 1 failed**; `test:global` 40 / 177 passed. The
  bug file, fence, repair, repository and proved-sent files all passed. The failure:
  `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row when the next stop of its group starts
  (fix-stop-history-replace AC-1)" — same 5 rows, `broadcast` / `fast` in the other order (`readStopHistory` orders by
  `id`; one `startLaneStop` call inserts both lanes' rows in an unfixed order). Not reached by this diff (lane stops
  untouched); it passed in the first Close run. Pre-existing order dependence — not rerun (P-D6: the user's say).
  Skipped: #3 sending integration + e2e and the app-role run (risk: low — the repair duty is exercised by the db units;
  step 8's replay is the end-to-end proof).

- Re-check on option B (user's picks: static gates again, `be-verifier` again): static 33 / 34 (only the pre-existing
  `deps:audit:prod`). `be-verifier` — **PASS**: every flag-off writer of `instagram_message_id` checked, the bug test red
  without the fix, flag on unchanged. **minor**: with the flag off, ignoring every id also dropped real proof a fenced
  claim wrote before a crash and the fence being turned off — checked in the code (an attempt holds an id only when its
  call began; `call_started_at` is written only by the fenced claim's `isCallStarting`). The user chose to fix it
  ([P-D11](plans/decisions.md)). **nits**: the `settleStuckSends` TSDoc and the bug test's describe title — fixed.
- Revision 2 ([P-D11](plans/decisions.md)) — `decideStuckSettle`: flag off, `metaId = message.provider_message_id` (the
  stuck claim's own attempt; the message's own id still ignored), TSDoc on it and `settleStuckSends`;
  `instagram-sending.overview.md` stuck-send line; new test in `instagram-sending-repair.service.db.unit.test.ts` (fence
  off: the attempt-id row `sent` with `mid.fenced`, the reopen-kept-id row `unknown` · `worker_lost`, id NULL); the
  describe title in the outgoing-message db unit test widened. Backups:
  `/tmp/claude-0/s/680399745390/scratchpad/backup/optB/`. `biome check` and `pnpm typecheck` clean.
- Revision 2 run (picked #4 all 20 sending unit-db files, #5 `test:global`, #6 `tsdoc:check`): unit-db 20 files —
  **232 passed, 1 failed** (233: the new test counted; the repair and bug files passed) — the failure the same
  pre-existing stop-history order test (`instagram-send-lane.service.db.unit.test.ts`), not rerun; `test:global` 40 /
  177 passed; `tsdoc:check` MISSING_DESCRIPTION 0, MISSING_REMARKS 0. Skipped: #1–#3 (inside #4).

## Revisions to upcoming rows

- #R2: **revised** ([P-D9](plans/decisions.md), SCOPE): R2's clear-on-every-reopen undone — `reopenAsWaiting`, `reuseRunPlace` and
  the outgoing-message overview back to HEAD; instead `InstagramSendingRepairService.decideStuckSettle` takes Meta's id as proof only
  with `SEND_FENCE_ENABLED` on (TSDoc says why); the flag-matrix reopen case back to expecting `mid.first` with the flag off; the R1
  bug test unchanged (flag off the repair's `unknown` save writes the null id, so it still ends id NULL). Docs: `instagram-sending.overview.md`
  (the stuck-send line) instead of the outgoing-message overview.
- #R3: revised with R2 — the docs line is in `instagram-sending.overview.md`; the R3 sweep result stands.
- Acceptance AC-1 and AC-5 **revised** ([P-D9](plans/decisions.md), SCOPE, user 2026-12-08): AC-1 — flag off the reopened row keeps its old id and the repair never takes it as proof; AC-5 — step 8 shows a stuck reopened re-send repaired to `unknown · worker_lost`, not `sent`. The `BRIEF.md` wording stays as placed (intake locked); [`plans/acceptance.md`](plans/acceptance.md) carries both texts.
- Lane test rerun (user's pick): `instagram-send-lane.service.db.unit.test.ts` — 8 / 8 passed; the R4 revision failure was its stop-history row order (pre-existing order dependence; follow-up below).

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: the fix is in the stuck-send repair (`decideStuckSettle` — with the flag off only the stuck claim's own attempt id is proof), not in the reopen as BRIEF.md planned ([P-D9](plans/decisions.md), [P-D11](plans/decisions.md)).
- Follow-ups for the next iteration:
  - `instagram-send-lane.service.db.unit.test.ts` › "ends a lane's open stop row …": `readStopHistory` orders by `id`, and one
    `startLaneStop` call inserts its lanes' rows in an unfixed order — fails now and then (`broadcast` / `fast` swapped). Order by
    `(id)` within a fixed lane order, or compare as a set per call.
  - Fence on: a `follow_check` put back to `waiting` by the repair keeps the id `recordMetaIdFirst` wrote; its next send counts a false
    `duplicate_delivery_total{net="save"}` ([P-D10](plans/decisions.md)).
  - Flag switched off → on: a row reopened with the flag off keeps `mid.first`; if its fenced re-send sticks before
    `recordMetaIdFirst`, the repair (flag on) takes `mid.first` as proof, and a good fenced send counts a false
    `duplicate_delivery_total{net="save"}` ([P-D11](plans/decisions.md)).
  - The dev stack refuses sending (`app.sending_state.sending_refused` · `settings_version_too_old`): every gated repair duty, `repair-stuck-sends` included, is off there — a stack check of the repair needs the sending state row brought up to this build first.
  - `pnpm deps:audit:prod`: dompurify `<3.5.0` via `isomorphic-dompurify` (GHSA-hrxw-jjj6-2g2j high, GHSA-qm7q-q8h9-jg8q moderate).

## Standing deviations

The complete list of where the code differs from the drop — empty for an initial iteration.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
