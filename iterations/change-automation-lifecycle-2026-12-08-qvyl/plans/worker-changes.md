# Worker changes — change-automation-lifecycle-2026-12-08-qvyl

MODE initial · Intake mode `brief` · Intake hash `7ebdfb52a4ec` · 2026-12-08.

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 0 | 2 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | choose which automation starts a run for an incoming comment, DM, story reply or other event | each incoming Instagram event | Automation, Automation run | as today: retried; the open-run key never starts two runs for one event | nobody | `operations.newest-wins` | BRIEF.md:14, :56 | R2: `listRunCandidates` + `byNewest` in `automation-run-matching.util.ts` (no new job) |
| WC-2 | CHANGED | pace public comment replies | each public reply waiting to be sent | Outgoing message | as today: retried; a reply is sent once | nobody | `background.reply-pacing-no-cap` | BRIEF.md:18, :58 | R6: `InstagramReplyLaneRules.pacedReadyAt` — hour limit `0` takes no box (no reply-state write); the 20 s gap, 40 s when slowed |
| WC-3 | EXISTING | purge automations deleted more than 180 days ago | daily, as today | Automation | as today | nobody | `data.automation-restore` (the end of the undo window) | BRIEF.md:48 | — |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | choose the automation | which one wins when several match | the oldest created | the newest published (`published_at`, then newest id) | L-D11 |
| WC-2 | pace public replies | an automation with the hour limit `0` | `0` is not allowed (and would clamp to 1 an hour) | no per-automation box; the 20 s account gap and the 80 % slow-down still apply | L-D12 |
