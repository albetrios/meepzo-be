# Acceptance — fix-broadcast-quick-reply-taps-2026-12-01-ucob

Source: `intake-files/BRIEF.md` › Acceptance criteria. Filled at Close, 2026-12-02.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 — A `message` event with `quick_reply.payload = <brc_…>::<igm_…>` dispatches as a `postback` carrying `broadcastPublicId` and `messagePublicId` | `BRIEF.md` › Acceptance 1 | pass | unit test "a broadcast quick-reply tap reads as the postback a button tap is" (`instagram-webhook-event-dispatch.util.unit.test.ts:239`); runs 1–8, 10, Close 1 — [AS-BUILT › Test selection](../AS-BUILT.md) |
| AC-2 — A `message` with an automation payload, an email / phone payload or no quick reply still dispatches as `message` | `BRIEF.md` › Acceptance 2 | pass | same test: automation / email / no quick reply / malformed payload stay `message`; a story reply stays `story_reply` |
| AC-3 — Intake of that quick-reply tap: the broadcast's `taps` + 1, no reply recorded, the message marked `sent` | `BRIEF.md` › Acceptance 3 | pass | DB test "a tap on a broadcast quick reply (a message event)…": message `sent`, taps [77], no reply recorded; team inbox records "Yes please" (Q-D10) |
| AC-4 — Same with automations off (event skipped `automation_disabled`): `taps` + 1 | `BRIEF.md` › Acceptance 4 | pass | DB test "with the switch off a broadcast quick-reply tap is skipped `automation_disabled`…": taps [77], message `sent`, no reply, no run |
| AC-5 — A broadcast with a start automation: the quick-reply tap starts it | `BRIEF.md` › Acceptance 5 | pass | first DB test: the start-automation run is created though the text matches no keyword ("nothing-typed") |
| AC-6 — Re-test on the real account: Test 13 (Pass A off, Pass A on, Pass B) shows `taps 1, replies 0` per tap | `BRIEF.md` › Acceptance 6 | pending re-test | step 8 of the bug-fix process — Test 13 on the real account (Pass A off, Pass A on, Pass B), after the freeze and push |
| AC-7 — Test runs followed Q-D5: every run picked by the user, skips and their risk recorded | `plans/decisions.md` › Q-D5 | pass | every run picked by the user; skips with their risk — [AS-BUILT › Test selection](../AS-BUILT.md), [test-report § 7](test-report.md) |
