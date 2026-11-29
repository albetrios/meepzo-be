# Worker changes — fix-instagram-automation-test-run-2026-11-29-diec

Mode initial · Intake mode brief · Intake hash `07f3f58e86eb` · 2026-11-29 · Stage: Step 4 (D4–D9 applied).
WHAT, never HOW: kickoff names the pieces and records them in `AS-BUILT.md`. No new background work: every row changes an
existing piece.

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 11 |
| REMOVED | 0 |
| **Total** | **11** |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | send an opening private reply or a public reply (slow and reply lanes) | as soon as the message is saved, at its planned time (the lane's gap) | the lane, the message | a failed wake is logged; the repair still adds it (≤ 2 min) | nobody | | T1, `BRIEF.md:17` | `InstagramSendLaneService.markIdleLaneDue` (+ `InstagramSendLaneRepository.markIdleLanesDue`) after a slow / reply save's commit — R4 ([D19](decisions.md)) |
| WC-2 | CHANGED | send a re-asked fast message | at once when the question is asked again, whatever `SEND_FENCE_ENABLED` says | the message | the repair adds it under the same id, never twice | nobody | | T2, `BRIEF.md:18`, D2 | `instagramSendFastMessageJobId` (`fast-<igm>-r<asks>-<tries>` whatever the flag) + `reopenAsWaiting` (`asks + 1` every reopen) — R3 |
| WC-3 | CHANGED | check the account's webhook subscription | every 10 minutes | the account's subscribed fields | retried next round | the team: the "subscription lost" alarm, only when a field is really missing | | T4, `BRIEF.md:20` | `readInstagramWebhookSubscribedFields` finds our entry by `app_id`, then `id` — R15 ([AS-BUILT](../AS-BUILT.md)) |
| WC-4 | CHANGED | read a contact's profile | when a new person writes | the contact, now with the follow answer | logged, skipped | nobody | | T5, `BRIEF.md:21` | `createInstagramContactProfileReadTaskHandler`: `toContactProfile` passes `isFollowingAccount` when Meta said true / false, nothing on `null` — R11 |
| WC-5 | CHANGED | the follow check of a run | at the run's follow step | the contact's follow answer, saved; the step itself still checks Meta every run ([D5](decisions.md)) | one more try, then counted as following (today's rule) | nobody | | T5 | `AutomationRunService.applyFollowCheckResult` → `ContactService.recordContactProfile({ isFollowingAccount })`, `checkedAt` = the result's time, same unit; `saveStage` no longer skips on the saved value — R11 |
| WC-6 | CHANGED | record a public reply's or a hide's result | when Meta answers, whatever the run's state | the comment log (text, time, skip reason), the comment's hidden state | retried with the result | nobody | | T6, N2, N4 || `AutomationRunService.recordMessageResult` → `applyCommentStepResult` before the open-run check; `ChannelMessageResultInput.text` from the reply lane's `sentText`; `replyLogChanges` writes `public_reply_text`, `hide_skip_reason` — R9 ([D22](decisions.md)); a `sent` hide → `ChannelCommentHidePort.recordAutomationHide` (the comment's `is_hidden`) — R12 |
| WC-7 | CHANGED | take in a webhook event | per event | the held reason ([D4](decisions.md)); broadcast reply, tap and chat-open on a skipped event ([D6](decisions.md)); a mention's text-read flag | retried as today | nobody | | T7, N3, N5 | the held reason: `AutomationRunHandlingResult.ignoredReason` (`onceReasonOf` by start type) → `InstagramWebhookEventService.recordEventIgnoredReason` after the engine and the mention start, same unit — R10 ([D23](decisions.md)); the skipped event's broadcast work: `decideAfterContact` runs `readTapBeforeEngine` + `recordBroadcastActivity` (tap, reply, chat-open) for `BROADCAST_COUNTED_SKIP_REASONS` (`automation_disabled`, `flood`, `account_disconnected`), no engine — R13; the mention's text-read flag: `readInstagramMentionedMedia` / `readInstagramMentionedComment` answer `null` without Meta's field, so `isTextRead: read !== null` is `false` — R15 |
| WC-8 | CHANGED | settle a DM proved `sent` after `unknown` | when Meta's echo or id proves it | the broadcast recipient and counts, the next broadcast message, the inbox thread, `dms_sent` | retried; never counted twice | nobody | | N1, `BRIEF.md:29` | `InstagramOutgoingMessageService.reportProvedSent` from `matchEchoedMessage` (fence off), `reconcileEcho` / `recordProviderMessageId` (`writeProviderMessageId`), `markTappedMessageSent`; `BroadcastRecipientRepository.settleWaiting` takes `unknown` → `sent` — R6 ([D20](decisions.md)); an echo after her tap adds Meta's id to the tap-proved row and reports nothing again ([D32](decisions.md)) |
| WC-9 | CHANGED | release a conversation after 24 h idle | the inbox upkeep duty | the held DMs to that contact, now woken | next round | nobody | | N7, `BRIEF.md:42` | the helper `InstagramSendLaneService.wakeContactHeldMessages` (+ `promoteInstagramSendFastMessages`, `listContactWaitingFastMessages`) — R5; its callers R14: `runInstagramConversationUpkeepDuty`'s idle release (`releaseIdle` now answers the account and contact) calls `heldMessageWaker.wakeContactHeldMessages` after each release's commit, wired through `InstagramSendRepairDutyServices.heldMessageWaker` |
| WC-10 | CHANGED | retry the owner's failed messages | after routes 26 / 37 | the messages, now woken on every lane with a new fast id | the repair adds them | nobody | | N10, `BRIEF.md:45` | `createInstagramRetryFailedTaskHandler`: `retryFailedPiece` `asks + 1` → `addMissingInstagramSendFastMessages` + `wakeLaneTurns` per piece — R3; an idle lane marked due by `wakeLaneTurns` — R4 ([D18](decisions.md)) |
| WC-11 | CHANGED | build a broadcast's audience | when a broadcast starts | the broadcast: a lost first audience add is recovered whatever `RESUME_SWEEPS_ENABLED` says ([D8](decisions.md)) | today: lost for good with the flag off | the owner sees it stuck `sending` | | `BRIEF.md:52` | `runBroadcastAudienceResumeDuty`: flag off, `listAudienceToResume({ isFirstPieceOnly: true })` (no piece, no recipient) → the first piece re-added after 2 min — R7 ([D21](decisions.md)) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | slow / reply lane send | when it starts | the 1-minute repair wakes the lane (7–61 s, at `:00`) | woken on save; leaves at its planned time | T1 |
| WC-2 | re-asked fast message | its ticket | flag off: same id as the first ask, dropped; sent by the repair 60–120 s later | a new id per ask, whatever the flag | T2, D2 |
| WC-3 | subscription check | matching our app | never matches → "all 6 fields missing" + re-subscribe every 10 min | matches Meta's `app_id` | T4 |
| WC-4, WC-5 | profile read, follow check | the contact | follow answer dropped | saved with its time | T5 |
| WC-6 | reply / hide result | an ended run | dropped | written by comment id | T6 |
| WC-7 | intake | a held DM / story | no reason, `once_per_post` | the reason by start type | T7 |
| WC-8 | proved-sent | broadcasts, inbox, day counts | only automation runs told | everyone told | N1 |
| WC-9 | idle release | held DMs | wait 5 min / the repair | woken | N7 |
| WC-10 | owner's retry | ticket and wake | repair only (60–120 s) | at once | N10 |
| WC-11 | audience build | a lost first add, flag off | stuck for good | recovered | D8 |
