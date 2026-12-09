# Operations — change-billing-and-team-2026-12-09-uajd

| Id | Requirement | Kind |
| --- | --- | --- |
| `operations.plan-list-prices` | The plan list and a plan show every price per currency × interval | CHANGED |
| `operations.subscribe-in-currency` | Subscribing charges the price for the workspace currency and the chosen interval | CHANGED |
| `operations.interval-switch` | Change plan also changes the interval: monthly → yearly now (charged now), yearly → monthly at the end of the paid year; the current plan and interval again take back a scheduled change | CHANGED |
| `operations.change-preview` | Before a change, preview what is due now, the new recurring amount, the currency and when it takes effect; nothing changes | NEW |
| `operations.member-last-seen` | The member list shows each member's last activity time, or none | CHANGED |
| `operations.read-only-in-production` | The lapsed-plan read-only mode is on in production | CHANGED |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.plan-list-prices` | one USD price per interval | plus every price per currency × interval | D6 |
| `operations.subscribe-in-currency` | the plan's one USD price | the workspace currency's price | D4 |
| `operations.interval-switch` | plan only; interval fixed | plan and/or interval | D7, D8 |
| `operations.member-last-seen` | no activity time | `user.last_active_at` | D12 |
| `operations.read-only-in-production` | off in production | on (hosted value, owner's step) | D13 |
