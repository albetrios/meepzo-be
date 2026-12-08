# Worker changes — fix-broadcast-missing-automation-2026-12-07-mesw

Mode initial · Intake hash `69a5c4b06d7c` · 2026-12-07

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 3 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | build a sending broadcast's audience, piece by piece | at start (now, or the scheduled time), and when a stalled build resumes | broadcast, its recipients and messages, a notice | retried as today; the cancel is guarded and the notice keyed by the broadcast, so a repeat stops and tells once | the automation editors, in-app + email, when an automation is missing | `flow.broadcast-missing-automation` | BRIEF.md › What changes 1 |
| WC-2 | CHANGED | match a contact whose chat opened to a waiting broadcast | each time a chat opens (inside the webhook event's commit) | broadcast, the recipient row, a notice | rolls back with the event, which is retried; told once | same as WC-1 | `flow.broadcast-missing-automation` | BRIEF.md › What changes 1 |
| WC-3 | CHANGED | count a waiting broadcast's matching contacts | after Send and on recount | broadcast, a notice | as today; guarded cancel, notice told once | same as WC-1 | `flow.broadcast-missing-automation` | decisions.md › P-D13 |

**Review fix (R6):** the notice runs in a savepoint — a failed notice is logged (`app.broadcast.stopped_notice_failed`) and never rolls back the cancel or, for WC-2, the event's inbound write; the "On failure" cells above read "rolls back" only for a read or cancel error.

**Built (R4):** WC-1 `BroadcastRecipientService.buildAudiencePiece` (job `broadcast-audience`), WC-2 `handleChatOpened` (webhook intake), WC-3 `BroadcastService.countWaitingBroadcastMatched` (job `segment-count`) — all through `resolveBroadcastAutomationsOrCancel`; see [AS-BUILT R4](../AS-BUILT.md).

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | audience build | a missing automation in the conditions | read as automation 0: `never` → everyone, the rest → nobody | the broadcast is cancelled (`automation_gone`), nothing more is built, the editors are told | P-D2 A |
| WC-2 | chat-opens match | same | same | same; the contact is not added | P-D2 A |
| WC-3 | matched count | a missing automation | answers `null` (screen shows no count) | the broadcast is cancelled (`automation_gone`), the editors are told | P-D13 |
