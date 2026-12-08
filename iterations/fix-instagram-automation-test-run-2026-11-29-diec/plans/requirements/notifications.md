# Notifications requirements — fix-instagram-automation-test-run-2026-11-29-diec

Who is told what.

| Requirement | Kind | Rule | Route review |
| --- | --- | --- | --- |
| `notifications.subscription-alarm-true` | CHANGED | the "webhook subscription lost" alarm fires only when a field is really missing | § 4 IA4 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.subscription-alarm-true` | every 10 minutes, false | only when true | T4 |
