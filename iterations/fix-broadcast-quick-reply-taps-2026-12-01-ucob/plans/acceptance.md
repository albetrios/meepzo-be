# Acceptance — fix-broadcast-quick-reply-taps-2026-12-01-ucob

Source: `intake-files/BRIEF.md` › Acceptance criteria. Result and Evidence stay empty until built.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A `message` event with `quick_reply.payload = <brc_…>::<igm_…>` dispatches as a `postback` carrying `broadcastPublicId` and `messagePublicId` | `BRIEF.md` › Acceptance 1 | | |
| AC-2 — A `message` with an automation payload, an email / phone payload or no quick reply still dispatches as `message` | `BRIEF.md` › Acceptance 2 | | |
| AC-3 — Intake of that quick-reply tap: the broadcast's `taps` + 1, no reply recorded, the message marked `sent` | `BRIEF.md` › Acceptance 3 | | |
| AC-4 — Same with automations off (event skipped `automation_disabled`): `taps` + 1 | `BRIEF.md` › Acceptance 4 | | |
| AC-5 — A broadcast with a start automation: the quick-reply tap starts it | `BRIEF.md` › Acceptance 5 | | |
| AC-6 — Re-test on the real account: Test 13 (Pass A off, Pass A on, Pass B) shows `taps 1, replies 0` per tap | `BRIEF.md` › Acceptance 6 | | step 8 of the bug-fix process, after the freeze |
| AC-7 — Test runs followed Q-D5: every run picked by the user, skips and their risk recorded | `plans/decisions.md` › Q-D5 | | |
