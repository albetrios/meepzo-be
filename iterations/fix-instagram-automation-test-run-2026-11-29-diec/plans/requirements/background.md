# Background requirements — fix-instagram-automation-test-run-2026-11-29-diec

The list of background work is [worker-changes.md](../worker-changes.md). These rules hold for all of it: every wake is after the commit, never fails its caller, and the repair stays the safety net.

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `background.wake-on-save` | CHANGED | a saved slow / reply message wakes its idle lane; a sleeping lane is never woken early | § 1 SN1 |
| `background.reopen-job-id` | CHANGED | every reopen or retry gets a new fast job id, whatever the flags | § 1 SN2, SN3 · D2, D8 |
| `background.held-wake` | NEW | a contact's held messages can be woken in one call | § 1 SN7 |
| `background.proved-sent` | CHANGED | a DM proved sent late reaches its broadcast, the inbox and the day counts, once | § 1 SN4 |
| `background.audience-recovery` | CHANGED | a lost first audience add is recovered with the resume flag off | § 1 SN5 · D8 |
| `background.late-result` | CHANGED | a reply's or hide's result is written whatever the run's state | § 2 AR1 |
| `background.held-reason` | CHANGED | a held start hands back its reason, named by start type | § 2 AR4 |
| `background.follow-live-check` | CHANGED | the follow step checks Meta every run and saves the answer | § 2 AR5 · D5 |
| `background.broadcast-on-skip` | CHANGED | a skipped event from her still records her broadcast reply, tap and chat-open | § 3 WH3 · D6 |
| `background.subscription-check` | CHANGED | the subscription check finds our app by Meta's `app_id` | § 4 IA4 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.wake-on-save` | the 1-minute repair | woken on save | T1 |
| `background.reopen-job-id` | new id only with `SEND_FENCE_ENABLED` | always | D2 |
| `background.proved-sent` | runs only | runs, broadcasts, inbox, day counts | N1 |
| `background.audience-recovery` | flag on only | always | D8 |
| `background.late-result` | dropped after the run ended | written | T6 |
| `background.held-reason` | `once_per_post`, not handed back | by start type, handed back | T7 |
| `background.follow-live-check` | skips on a saved `true`; saves nothing | checks live; saves | D5 |
| `background.broadcast-on-skip` | dropped | recorded | D6 |
| `background.subscription-check` | never matches | matches | T4 |
