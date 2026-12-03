# Acceptance — fix-slow-lane-held-wake-2026-12-03-pnyl

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and at step 8.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — with the slow lane asleep on a held opening DM (`not_before`, next run ~22 h ahead), saving a new person's DM marks the lane due now and adds one ticket with delay 0 | `intake-files/BRIEF.md` (Acceptance, item 1) | pass (Close · step 8 on `14e2afc`) | R1 case "a new person's DM saved while the lane sleeps on her held opening DM wakes it…" in `instagram-slow-lane.service.db.unit.test.ts`: red on the old code (no ticket), green with the fix — one ticket, turn + 1, delay 0, `next_run_at` ≈ now ([AS-BUILT](../AS-BUILT.md) › Verification 1–3) |
| AC-2 — the woken turn sends the new person's DM; the held DM stays `waiting` with its `not_before` unchanged and the lane sleeps again until that time | `intake-files/BRIEF.md` (item 2) | pass (Close · step 8 on `14e2afc`) | same R1 case: the second turn sends to the new person's comment, the held DM stays `waiting` with `not_before` = opened + 24 h; the sleep back on the held time is shown by the R3 replay (`drain({ passTime: true })` → `sleeping` on `not_before`) and the existing case "holds a second opening private reply…" (AS-BUILT R1 difference) |
| AC-3 — the minute repair wakes a lane asleep on `not_before` whose waiting work is already due | `intake-files/BRIEF.md` (item 3) | pass (Close · step 8 on `14e2afc`) | R2 case "wakes a lane asleep on a held message time when another message is due…" in `instagram-sending-repair.service.db.unit.test.ts`: red on the old code (woke 0), green with the fix; fix round F1 — a paused or stopped automation's due DM wakes nothing (red on `46ea38e`'s query, green with P-D11), green as the application role |
| AC-4 — a lane asleep on `gap` (or `box`, `hour_limit`, `day_limit`) is never woken early; "a sleeping lane is never woken earlier than its next run" stays green | `intake-files/BRIEF.md` (item 4) | pass (Close · step 8 on `14e2afc`) | the R2 case's reply lane asleep on `gap` keeps its sleep; "a sleeping lane is never woken earlier than its next run" green under both hardening flags; idle-wake file 20 / 20 (Close check #5) and its "a lane sleeping on its next box" case green after the nit (F1) |
| AC-5 — step 8: a signed comment webhook replay (Meta mocked) shows the new person's DM sent and the held DM still waiting | `intake-files/BRIEF.md` (item 5) | pass (Close · step 8 on `14e2afc`) | R3 case in `instagram-comment-to-dm.e2e.test.ts`: red on the old code (lane `sleeping`), green with the fix; green as the application role (Close check #4) — signed webhook (route 17) → Mia's private reply sent, Riya's held DM still `waiting` |

Step 8 (the automated re-test on the frozen version `14e2afc`, 2026-12-03, the user's pick 1–5): the bug case (AC-1,
AC-2), the repair case with the F1 check (AC-3, AC-4), the neighbours "holds a second opening private reply…", "a
sleeping lane is never woken earlier than its next run…" (both hardening flags, AC-4) and "re-adds a late turn, wakes
an idle lane with work…" — 6 passed, 38 skipped; the signed webhook replay (AC-5) — 1 passed, and 1 passed again as
the application role. Detail: [`test-report.md`](test-report.md) § 8.
