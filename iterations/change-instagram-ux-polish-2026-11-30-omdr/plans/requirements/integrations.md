# Requirements — integrations

Outside systems. Every change here is to Meta's Instagram Graph reads. `B:<line>` = `intake-files/BRIEF.md`.

| Identifier | Change | Requirement | Source | Route review |
| --- | --- | --- | --- | --- |
| `integrations.live-read-pace` | CHANGED | The post and story pickers (routes 13, 14) and the tagged-media list (route 181) record Meta's usage from every answer and check the account's pace before each page — the same reading the senders use. When the pace says wait, the read makes no Meta call and answers busy with a time to retry (the answer these routes already give when Meta is down); a usage reading that fails lets the read go on. These reads stop only at wait, so the senders' own slow-down keeps its room | B:24, B:56, B:73 | MD1–MD4; [U-D13](../decisions.md) |

Reads this iteration adds or widens rest on owner tests, and each fails soft — whatever Meta leaves out reads empty and
the behaviour falls back to today's (open items in [`KICKOFF.md`](../../KICKOFF.md) § 7): the mention author's id
(EO1 — MNQ1, MNQ3, serving `data.mention-contact`), a past day's account insights (NO1 — ISQ1, serving
`background.insights-catch-up`), a comment's replies (CMQ1, serving `background.comment-reply-settle`).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.live-read-pace` | the live reads record no Meta usage and never check the pace — heavy browsing can use up the budget DMs need | usage recorded on every read; a pace wait answers busy with a time to retry, no Meta call | U9, [U-D13](../decisions.md) |
