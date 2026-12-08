# Acceptance — fix-broadcast-quick-reply-replay-2026-12-02-mpds

Source: `intake-files/BRIEF.md` › Acceptance criteria. Filled at Close, 2026-12-02.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A signed quick-reply webhook carrying a broadcast's `<brc_…>::<igm_…>`: the receiver answers 200 and stores one `message` event | `BRIEF.md` › Acceptance 1 | pass | e2e case 1: the receiver fixture throws on any status but 200; exactly one `received` `message` event stored — P1 runs and Close 1, 2 ([AS-BUILT](../AS-BUILT.md)) |
| AC-2 — After intake: the broadcast's `taps` = 1, `replies` = 0 in the database; the tapped message `sent` | `BRIEF.md` › Acceptance 2 | pass | e2e case 1: `taps 0, replies 0` before the tap, `taps 1, replies 0` after; the message `unknown` → `sent`; red check: fails with F2 undone |
| AC-3 — Her "Yes please" is in the team inbox | `BRIEF.md` › Acceptance 3 | pass | e2e case 1: her messages in the inbox are exactly `[{ text: "Yes please" }]` |
| AC-4 — Automations off: skipped `automation_disabled`, `taps` = 1, `replies` = 0 | `BRIEF.md` › Acceptance 4 | pass | e2e case 2: automations off over the settings route → skipped `automation_disabled`, `taps 1, replies 0` |
| AC-5 — Every test run picked by the user before it runs | `BRIEF.md` › Acceptance 5 | pass | every run picked by the user — [AS-BUILT › Test selection](../AS-BUILT.md), [test-report § 7](test-report.md) |
