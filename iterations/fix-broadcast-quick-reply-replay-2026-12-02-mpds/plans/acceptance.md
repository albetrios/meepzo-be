# Acceptance — fix-broadcast-quick-reply-replay-2026-12-02-mpds

Source: `intake-files/BRIEF.md` › Acceptance criteria. Result and Evidence stay empty until built.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A signed quick-reply webhook carrying a broadcast's `<brc_…>::<igm_…>`: the receiver answers 200 and stores one `message` event | `BRIEF.md` › Acceptance 1 | | |
| AC-2 — After intake: the broadcast's `taps` = 1, `replies` = 0 in the database; the tapped message `sent` | `BRIEF.md` › Acceptance 2 | | |
| AC-3 — Her "Yes please" is in the team inbox | `BRIEF.md` › Acceptance 3 | | |
| AC-4 — Automations off: skipped `automation_disabled`, `taps` = 1, `replies` = 0 | `BRIEF.md` › Acceptance 4 | | |
| AC-5 — Every test run picked by the user before it runs | `BRIEF.md` › Acceptance 5 | | |
