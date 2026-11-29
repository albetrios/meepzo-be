# Notifications requirements — fix-dm-engine-hardening-2026-11-27-yqjt

| Requirement | Kind | Rule |
| --- | --- | --- |
| `notifications.backlog-alerts` | NEW | warn and page on backlog age, tiered per duty (D14) → on-call |
| `notifications.duplicate-alert` | NEW | the team is alerted above 0.1 % duplicates in an hour, or a spike for one organization (D1, D10) |
| `notifications.connection-still-active` | NEW | the owner is told when a person removed the app but the connection is still valid (CC1) |
| `notifications.period-notice-once` | CHANGED | the 80 / 100 % notice is sent once per (organization, period, line) (SN4) |
| `notifications.default-part-alert` | NEW | on-call is alerted when any default part holds a row (AW1) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.period-notice-once` | once per month line; could repeat after a give-back | once per period line | v3 5.3 |
