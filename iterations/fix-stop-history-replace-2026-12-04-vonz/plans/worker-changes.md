# Worker changes — fix-stop-history-replace-2026-12-04-vonz

Mode initial · Intake hash `6ef034e8799f` · 2026-12-04

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Work | What changes | Requirement | Source |
| --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED (behaviour only) | a lane's error stop (`InstagramSendLaneService.startLaneStop`, run by the send core, the organization app-limit stop and the account's break) | a new stop of the same group on a lane ends that lane's open history row (and the `all` row when every lane took it) at the new row's start, `ended_by = 'test'` | P-D1 | `BRIEF.md` › Rules |
| WC-2 | CHANGED (behaviour kept) | `repair-owner-emails` (WC-57, `decideOwnerProblems`) | rows of one account and group that touch or overlap are read as one stop, so `long_stop` keeps today's timing with the rows WC-1 now ends | P-D5 | `BRIEF.md` › Rules |

## Before → after

| # | Work | Before | After | Why |
| --- | --- | --- | --- | --- |
| WC-1 | a lane's stop | the ladder's 15-minute row stays open beside the 30-minute row, and both end together when the stop finally ends (`test` or `owner`) | the 15-minute row ends (`test`) the moment the 30-minute row starts; one open row per lane and group | the history recorded a wrong end (P-D1) |
| WC-2 | the owners' problem emails | `long_stop` told an hour after the ladder's first row started (that row stayed open) | the same — the ladder's rows are joined into one stop before the hour check | keep the email unchanged (P-D5) |
