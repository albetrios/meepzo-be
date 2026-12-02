# Acceptance — fix-instagram-access-wake-2026-12-02-pzhe

Brief mode: each item is a `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close and at step 8.
No item needs a re-test on the real Instagram account ([W-D4](decisions.md)).

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — route 154 answering `on` after an `access_off` stop promotes or adds the fast ticket of every due waiting fast message of the account (up to 20), and still wakes the slow, reply and broadcast lanes; the bug test fails before the fix and passes after | `intake-files/BRIEF.md` (Acceptance 1) | met | A1/A2 (`ae19b81`) + the fix round: red without the fix (route 154 `off` → `on`: `expected undefined to be defined`; the account-wide unit tests: `expected [] …`), green with it; after review M2 the route 154 test asserts the fast job is `waiting` (ready now) and the IA3 lane-turn test still passes — AS-BUILT › Test runs |
| AC-2 — a repeat `on` that ends no stop adds no fast ticket | `intake-files/BRIEF.md` (Acceptance 2) | met | route 154 integration "a repeat `on` that ends no stop adds no fast ticket" — green before and after (a guard) |
| AC-3 — a fast message dated later (`not_before` > now) is not ticketed by the access wake | `intake-files/BRIEF.md` (Acceptance 3) | met | held-wake db unit "skipping slow, sent, later-dated and other-account ones" — the `not_before` + 10 min row not re-added |
| AC-4 — the contact wake (conversation release) still tickets only that contact's fast messages, as before | `intake-files/BRIEF.md` (Acceptance 4) | met | held-wake db unit: the existing contact-wake tests unchanged and green, plus "with a contact, still tickets her later-dated waiting fast message"; the contact path still promotes (review M1 changed only the account-wide path) |
| AC-5 — step 8: on the running stack, a route 154 replay with Meta stubbed to `on` → the waiting fast DM leaves in seconds (database: `sent`), not after the minute repair | `intake-files/BRIEF.md` (Acceptance 5) | | |
| AC-6 — every test run followed the Test selection rule; picks and skips recorded in `AS-BUILT.md` and `plans/test-report.md` | `intake-files/BRIEF.md` (Acceptance 6) | met (to step 8) | every run offered as a numbered table, only the user's picks run; picks, skips and the hook's own run in AS-BUILT › Test runs and plans/test-report.md |
