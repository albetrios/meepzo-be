# Operations — feat-automation-health

| Id | Requirement | New / changed |
| --- | --- | --- |
| `operations.automation-health` | Read one automation's status, its funnel for today / 7 days / 30 days with reasons, and its open problems (route 4); see each automation's health in the list and the get (routes 5, 6) | NEW + CHANGED |
| `operations.contact-lookup` | Read every automation outcome for one contact in the kept windows, newest first, up to 100, with each source's window (route 1) | NEW |
| `operations.comment-lookup` | The same for one comment (route 2) | NEW |
| `operations.account-health` | Read one Instagram account's health in one call (route 7) | NEW |
| `operations.problem-list` | List the organization's problems, open by default, filtered by state, subject, kind, automation and account, with live automations by status (route 3) | NEW |
| `operations.ad-window` | Every window check allows up to 7 days from the first message after a Click-to-Direct ad ([routes-final § 4](../routes-final.md)) | CHANGED |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.automation-health` (routes 5, 6) | an automation shows status, stopped reason, runs, taps | + its health status, reason and since; the list filters by health | `BRIEF.md:10` |
| `operations.ad-window` | the standard window is 24 h from her last message everywhere | the later of 24 h from her last message and 7 days from her first message after an ad | `BRIEF.md:27`, [H-D18](../decisions.md) |
