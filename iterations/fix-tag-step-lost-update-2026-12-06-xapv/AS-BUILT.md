# fix-tag-step-lost-update-2026-12-06-xapv — as built

Baseline: none · KICKOFF.md go (lite) 2026-12-06 · built on `feat/instagram-automation` @ `6959628`; one local commit
after step 8, asked first, never pushed ([P-D4](plans/decisions.md), [P-D9](plans/decisions.md)); no database change;
tests only as the user picks them ([P-D5](plans/decisions.md))

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Regression test first: another unit holds the contact `FOR NO KEY UPDATE` and adds `B`; the tag step adds `C`; expect `A, B, C` and `added` for `C` only | `contact.service.db.unit.test.ts` › "addContactTags waits for the owner's tag change and keeps it — never writes a stale array (B-03)". The owner unit runs route 20's own repository calls (`lockLiveByPublicId` `'no key update'`, `updateOwnerFields`) and holds its commit on a promise; the tag step runs in a job-scoped unit; `waitForBlockedContactWrite` polls `pg_stat_activity` (the pattern of `instagram-outgoing-message.proved-sent.db.unit.test.ts`); a spied `tagEventRecorder` port | the second connection is a real app-context unit, not a raw operator transaction | it runs route 20's real statements and holds under `test:rls-role` | P-D2 | after step 8 | user, 2026-12-06 |
| R2 | `lockLiveById({ …, strength })`; `addContactTags` locks `'no key update'` in place of `findLiveById`; unit mock; TSDoc | `contact.repository.ts` `lockLiveById`: `strength` option, `'key share'` default (the run engine's `lockLiveContact` unchanged), TSDoc for both strengths. `contact.service.ts` `addContactTags`: `lockLiveById({ …, strength: 'no key update' })`; `@remarks` rewritten — the "no other write races this one" claim replaced by the lock and why the lock order is unchanged. `contact.service.unit.test.ts`: `lockLiveById` mocked, and the counts case asserts the lock call and no `findLiveById` | none | — | P-D6, P-D7 | after step 8 | user, 2026-12-06 |
| R3 | Docs: `contact.overview.md`, other mirrors of the claim | `contact.overview.md` › "Only this service writes contacts": the tag step's `FOR NO KEY UPDATE` before the read (B-03). Grep: the "no other write races" claim lived only in the TSDoc (fixed in R2); `src/FLOWS.md` / `POLICIES.md` mention the tag intake's hand-over, not this lock — unchanged. markdownlint 0 issues; `tsdoc:check` 0 / 0 | none | — | — | after step 8 | user, 2026-12-06 |
| R4a | Step 8's replay test (added at Close, P-D12) | `instagram-comment-to-dm.e2e.test.ts` › "the tag step and the owner's tag change at the same moment (fix-tag-step-lost-update, B-03)": `createFinalMessageAutomation` (the comment's DM is the run's only message, slow lane, no contact lock in its claim), tags `guide-lead`. A route-20-shaped unit (`lockLiveByPublicId` `'no key update'` + `updateOwnerFields`, `vip`) held while `driver.drain` runs. `waitForBlockedTagWrite` polls for a `Lock` wait on `"contacts"` whose query is the tag step's (`for no key update`, or the old `set "tags"`), released in `finally` | a fourth local lock-wait poll | the shared helper is a follow-up (P-D11); this one filters on the tag step's own statement | P-D8, P-D12 | after step 8 | user, 2026-12-06 |
| R5 | Step 8 automated re-test on the frozen version | Picks 1–4: the bug test (1 passed), the signed webhook replay (1 passed), the database after it (tags `{vip,guide-lead}`, run `completed`, one `guide-lead` automation tag event, the webhook event `processed`), the neighbours (10 files, 241 passed) — [acceptance](plans/acceptance.md) › Step 8 | none | — | P-D8, P-D12 | after step 8 | user, 2026-12-06 |

## Test selection record (P-D5)

| Run | Offered | Picked | Skipped (risk) | Result |
| --- | --- | --- | --- | --- |
| R1 red proof | 1 the B-03 case · 2 the whole `contact.service.db` file · 3 `pnpm test:global` | 1 | 2 — a neighbour broken by the new case would show only later (low: test-only add); 3 — not needed for a red check (the commit runs it) | **red as expected**: `expected [ 'A', 'C' ] to deeply equal [ 'A', 'B', 'C' ]` (1 failed, 20 skipped, 16 s) |
| R2 green | 1 `contact.service.db` · 2 `contact.service.unit` · 3 `contact.repository.db` · 4 `automation-run.service.db` · 5 the tag neighbours (bulk-action processor, tag-count fold, tag-event service, tag-event intake processor) · 6 `contact.integration` · 7 RLS security (contact, automation-run) · 8 `pnpm test:global` · 9 the full `test:select` set | 1–5 | 6 — a route-20 HTTP regression would surface at Close (low: route code unchanged); 7 — the lock query under RLS unproven until Close (low: same `WHERE` as `KEY SHARE`, only the strength differs); 8 — runs at commit (pre-commit hook); 9 — the wide reach is through imports, not behaviour | **green: 8 files, 154 passed** (152 s); B-03 now `A, B, C` with `added` for `C` only |
| Close gates | 1 `pnpm validate` · 2 contact integration + RLS security (contact, automation-run) · 3 contact integration as the app role · 4 `pnpm test:global` · 5 `/be-pre-merge-review` · 6 `pnpm sonar:scan` · 7 `pnpm ci:local --selected` | 1–5 | 6 — a Sonar issue would surface only at a push's gate (low: ~20 changed lines, no new branch logic; never pushed here); 7 — the selection vs `origin/main` is the whole feature branch (~520 files), not this fix; its reach for this fix was covered by R2's 1–5 and gates 2–4 | **green**: 1 exit 0 (markdownlint 0 issues) · 2 3 files, 76 passed · 3 1 file, 65 passed (`meepzo_be_app`) · 4 40 files, 177 passed · 5 no critical or major; verifier PASS |
| Nit re-test | 1 `contact.service.db` whole file · 2 `pnpm validate` | 1 | 2 — Biome, tsc and markdownlint already ran clean on the edited files | **green**: 21 passed |
| R4a replay | 1 the B-03 case with the fix · 2 the same case with the fix undone (backup, then restored, `cmp` identical) · 3 the whole `instagram-comment-to-dm.e2e` file | 1, 2, 3 | — | 1 **green** (1 passed) · 2 **red as expected**: `expected [ 'guide-lead' ] to deeply equal [ 'vip', 'guide-lead' ]` · 3 **green**: 22 passed (82 s) |

Environment-started runs (not picks): the turn-end hook reported "unit + global failed (208 files)" with an empty error, several times, while the picked runs above were running; not rerun (P-D5). The picked `pnpm test:global` passed 40 / 40.

## Pre-merge review (Close)

Reviewers: be-rls-reviewer, be-verifier (no schema, route, infrastructure or billing file changed). Verifier: **PASS**.

- **minor** · `contact.service.ts:1727` · lock scope — the no-op path now locks too → accepted ([P-D10](plans/decisions.md))
- **minor** · `contact.service.db.unit.test.ts:41` · reuse before create — a third lock-wait poll → follow-up ([P-D11](plans/decisions.md))
- **nit** · the B-03 test — the held owner unit released in `finally`, `Promise.race([ownerLocked, ownerUnit])` → fixed
- **nit** · `contact.overview.md:93` — "never for the engine" → "waits … for the run's tag step, never for the engine's `KEY SHARE`" → fixed

## Summary

- Planned but not built: none.
- Built but not planned: R4a, the step-8 replay test (P-D12).
- Follow-ups: the shared lock-wait helper (P-D11); the pre-existing route-20-pause vs run-unit deadlock path (out of scope, P-D7).

## Standing deviations

none: Baseline `none`, and the fix brings the code in line with the brief.
