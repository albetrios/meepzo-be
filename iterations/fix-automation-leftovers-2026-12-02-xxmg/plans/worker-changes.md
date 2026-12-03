# Worker changes — fix-automation-leftovers-2026-12-02-xxmg

Iteration `fix-automation-leftovers-2026-12-02-xxmg` · MODE initial (lite) · Intake hash `329b1530417f` · 2026-12-02

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 2 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the team inbox's window-closing notice | every few minutes, as today | conversation, contact activity, notification | one organization failing is logged and the rest go on; never told twice per window (L-D6) | the conversation's holder, else the members who may update contacts — as today | `notifications.window-closing-follows-the-real-end` | `intake-files/BRIEF.md:7` |
| WC-2 | CHANGED | the missed-comment sweep | every minute, as today | Instagram account's next check date | one organization failing is logged and the rest go on; moving a date twice is harmless | nobody | `background.disconnected-accounts-move-forward` | `intake-files/BRIEF.md:15` |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | window-closing notice | which windows are closing; which organizations are looked at | the 24-hour window only; an ad window that outlasts it is left out; organizations with a message in the last 24 hours | the window's real end (24-hour or 7-day ad, the later one); organizations with a message in the last 7 days | [L-D5](decisions.md)–[L-D7](decisions.md) |
| WC-2 | missed-comment sweep | a due account that is not connected | never moves, so every run reads past it first | moves forward one cadence (30 min) and is not checked; a reconnected account is due again within 30 minutes | [L-D9](decisions.md), [L-D10](decisions.md) |
