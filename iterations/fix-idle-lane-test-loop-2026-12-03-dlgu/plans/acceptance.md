# Acceptance — fix-idle-lane-test-loop-2026-12-03-dlgu

Brief mode: each item is a `BRIEF.md` acceptance criterion, plus AC-6 for the test-selection record. Result and Evidence
are filled at Close; AC-5 is filled at the step 8 re-test, on the frozen version.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — flag off: after a `too_fast` stop on slow and broadcast whose time is over, the empty broadcast lane takes the test and leaves `stop_until` unchanged on every lane, with `testing_lane` null after it | `intake-files/BRIEF.md` (criterion 1) | | |
| AC-2 — right after that, the slow lane (with a message) takes the test and sends; a passed test ends the stop | `intake-files/BRIEF.md` (criterion 2) | | |
| AC-3 — flag on: the existing D19 case "an idle lane taking the test never pushes the stop back…" still passes | `intake-files/BRIEF.md` (criterion 3) | | |
| AC-4 — `idleTurnSeconds` is gone, with no dangling reference | `intake-files/BRIEF.md` (criterion 4) | | |
| AC-5 — step 8: the running worker, started with the flag off and fed the bug's state, no longer moves `stop_until` minute after minute | `intake-files/BRIEF.md` (criterion 5) | | |
| AC-7 — after an idle lane's test, no stopped lane whose stop is over is re-ticketed at once (no ticket for it in the turn's end), with the hardening flags off and on; the flag-off late-lane pass brings it back at most about once a minute | [L-D11](decisions.md) (Close review) | | |
| AC-6 — every test run was the user's pick from a numbered table; picks, skips and their risks are recorded in `AS-BUILT.md` and `plans/test-report.md` | [L-D4](decisions.md) | | |
