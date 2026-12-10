# Background — feat-automation-messages-2026-12-10-dfga

The list of background work and its before → after: [`worker-changes.md`](../worker-changes.md). The rules every
piece follows:

| Identifier | Kind | Requirement |
| --- | --- | --- |
| `background.version-draw-once` | NEW | A version is drawn once (run start, recipient creation) and stored; a retry, resend or replay reuses it (K5). |
| `background.replied-skip` | NEW | A "no reply" message is skipped as `replied` at its send when her DM, story reply or tap is newer than the waiting message; the run or broadcast then moves on to its next message (M-D9). |
| `background.hello-wait-timing` | NEW | The hello's earliest send time adds its wait to the account's extra delay (M-D10). |
| `background.text-picture-row` | NEW | A text message's picture goes as its own message just before the text; only the text moves the run or broadcast; a failed picture never stops the text (M-D20). |
| `background.live-end-reuse` | CHANGED | Ending waiting Live replies after the Live stays the existing watch's job; nothing new runs (M-D17). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.live-end-reuse` | the watch ends waiting Live replies of ended Lives | unchanged; `next_live` also relies on the same ended-Live record | M-D17 |
