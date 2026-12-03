# Acceptance — fix-slow-lane-held-wake-2026-12-03-pnyl

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and at step 8.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — with the slow lane asleep on a held opening DM (`not_before`, next run ~22 h ahead), saving a new person's DM marks the lane due now and adds one ticket with delay 0 | `intake-files/BRIEF.md` (Acceptance, item 1) | | |
| AC-2 — the woken turn sends the new person's DM; the held DM stays `waiting` with its `not_before` unchanged and the lane sleeps again until that time | `intake-files/BRIEF.md` (item 2) | | |
| AC-3 — the minute repair wakes a lane asleep on `not_before` whose waiting work is already due | `intake-files/BRIEF.md` (item 3) | | |
| AC-4 — a lane asleep on `gap` (or `box`, `hour_limit`, `day_limit`) is never woken early; "a sleeping lane is never woken earlier than its next run" stays green | `intake-files/BRIEF.md` (item 4) | | |
| AC-5 — step 8: a signed comment webhook replay (Meta mocked) shows the new person's DM sent and the held DM still waiting | `intake-files/BRIEF.md` (item 5) | | |
