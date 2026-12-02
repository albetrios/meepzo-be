# Acceptance — fix-instagram-access-wake-2026-12-02-pzhe

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and at step 8.
No item needs a re-test on the real Instagram account ([W-D4](decisions.md)).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — route 154 answering `on` after an `access_off` stop promotes or adds the fast ticket of every due waiting fast message of the account (up to 20), and still wakes the slow, reply and broadcast lanes; the bug test fails before the fix and passes after | `intake-files/BRIEF.md` (Acceptance 1) | | |
| AC-2 — a repeat `on` that ends no stop adds no fast ticket | `intake-files/BRIEF.md` (Acceptance 2) | | |
| AC-3 — a fast message dated later (`not_before` > now) is not ticketed by the access wake | `intake-files/BRIEF.md` (Acceptance 3) | | |
| AC-4 — the contact wake (conversation release) still tickets only that contact's fast messages, as before | `intake-files/BRIEF.md` (Acceptance 4) | | |
| AC-5 — step 8: on the running stack, a route 154 replay with Meta stubbed to `on` → the waiting fast DM leaves in seconds (database: `sent`), not after the minute repair | `intake-files/BRIEF.md` (Acceptance 5) | | |
| AC-6 — every test run followed the Test selection rule; picks and skips recorded in `AS-BUILT.md` and `plans/test-report.md` | `intake-files/BRIEF.md` (Acceptance 6) | | |
