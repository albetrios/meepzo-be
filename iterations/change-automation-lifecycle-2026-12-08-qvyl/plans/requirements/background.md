# Background requirements

The list of background work is [`../worker-changes.md`](../worker-changes.md).

| Id | Requirement | Kind | Source |
| --- | --- | --- | --- |
| `background.reply-pacing-no-cap` | An automation with "no cap" sends public replies without its own hourly box; the account-wide 20 s gap and the slow-down at Meta's 80 % usage still apply | CHANGED | BRIEF.md:18, :58 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.reply-pacing-no-cap` | every automation paced by its hour limit | "no cap" skips only its own box | L-D12 |
