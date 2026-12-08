# Acceptance — fix-tag-step-lost-update-2026-12-06-xapv

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and at step 8.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — two real connections: another unit holds the contact `FOR NO KEY UPDATE` and adds `B` while the tag step adds `C`; the contact ends with `A`, `B`, `C` and the step records `added` for `C` only; red today, green with the fix | `intake-files/BRIEF.md` (Acceptance, item 1) | pass | `contact.service.db.unit.test.ts` › "… (B-03)": red on the old code (`expected [ 'A', 'C' ] to deeply equal [ 'A', 'B', 'C' ]`), green with the fix (8 files / 154 passed; the file re-run 21 passed) ([AS-BUILT](../AS-BUILT.md) › Test selection record) |
| AC-2 — an erased contact returns `null` and nothing is written; the 50-cap, order and counts tests still pass | `intake-files/BRIEF.md` (item 2) | pass | `contact.service.db.unit.test.ts` › "every operation answers null for an erased contact …", "… stops at 50 …", the tag counts case; `contact.service.unit.test.ts` counts and dropped-tags cases; all green (R2, the nit re-test) |
| AC-3 — a webhook replay through the running stack completes a run with a tag step while a concurrent unit adds a tag to the same contact; both tags are held in the database | `intake-files/BRIEF.md` (item 3), as an e2e replay (P-D12) | pass (pre-freeze, and again in step 8 on the frozen version) | `instagram-comment-to-dm.e2e.test.ts` › "… (fix-tag-step-lost-update, B-03)": a signed comment through route 17, intake, the run engine and the real send core (Meta nocked), then tags `[ 'vip', 'guide-lead' ]` in the database; red with the fix undone (`expected [ 'guide-lead' ] …`) |
| AC-4 — the TSDoc no longer claims "no other write races this one"; lint, typecheck and `tsdoc:check` green | `intake-files/BRIEF.md` (item 4) | pass | `addContactTags` `@remarks` rewritten; `pnpm validate` exit 0; `tsdoc:check` 0 / 0; `pnpm test:global` 40 files / 177 passed |

## Step 8: automated re-test on the frozen version (bug fix process v4)

Status `frozen`, 2026-12-06, in this session. Only the user's picks ran (1, 2, 3, 4).

| # | What | Command | Result |
| --- | --- | --- | --- |
| 1 | Bug test | `vitest run contact.service.db.unit.test.ts -t "B-03"` | 1 passed |
| 2 | Signed webhook replay (route 17 → intake → run engine → send core → result save → tag step, a route-20-shaped unit adding `vip` meanwhile) | `vitest run --project e2e instagram-comment-to-dm.e2e.test.ts -t "B-03"` | 1 passed |
| 4 | Database after the replay (`meepzo_be_test_worker_1`) | `psql` on `app.contacts`, `app.automation_runs`, `app.contact_tag_events`, `app.instagram_webhook_events` | contact tags **`{vip,guide-lead}`**; run `completed` (GUIDE); tag events: `guide-lead · added · automation` only; webhook events stored 1, `processed` |
| 3 | Around the fix | the 8 R2 files + `contact.integration` + the whole `instagram-comment-to-dm.e2e` | **10 files, 241 passed** (274 s) |

Bug B-03 is closed by this proof: no re-test on the real Instagram account (P-D8).
