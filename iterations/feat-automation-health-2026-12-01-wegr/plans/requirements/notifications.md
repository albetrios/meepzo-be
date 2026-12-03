# Notifications — feat-automation-health

| Id | Requirement | New / changed |
| --- | --- | --- |
| `notifications.health-alerts` | When a problem episode opens, Owner, Admin and Editor (`automation:update` holders) are told once, in-app and by email, by their preferences in the `automation_problem` setting; a fixed problem that returns alerts again; none on resolve; none where a check already sent a notice for the same problem ([routes-final § 2](../routes-final.md) HP6–HP8, [H-D15](../decisions.md)) | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.health-alerts` | the `automation_problem` setting covers `automation.stopped` and `instagram.reconnect_required` | + six types: delivery failing, delivery stopped, token expiring, permission missing, insights refused, webhooks silent | `BRIEF.md:21–26` |
