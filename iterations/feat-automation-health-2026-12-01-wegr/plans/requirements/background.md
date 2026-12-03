# Background — feat-automation-health

The list of background work is [`worker-changes.md`](../worker-changes.md). Rules every piece follows:

| Id | Requirement | New / changed |
| --- | --- | --- |
| `background.outcome-counting` | Outcomes are counted in the same unit of work that records them, never after (K1, WC-1) | NEW |
| `background.one-time-fill` | The day counts are filled once from the rows still kept; resumable, no double counts (WC-2) | NEW |
| `background.health-evaluation` | Every 5 minutes, one job per organization evaluates from recorded facts; a repeat or a missed round changes nothing wrong (WC-3) | NEW |
| `background.webhook-silence` | Silence comes from the existing missed-comment look and the messages-webhook check; the last event is stamped at most once every 5 minutes (WC-4) | CHANGED |
| `background.retention` | Day counts 13 months; resolved problems 90 days (WC-8) | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.webhook-silence` | the missed-comment look only sends a notice | it also records since when the account is silent; intake clears it | `BRIEF.md:19` |
