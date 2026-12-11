# Quality — change-billing-and-team-2026-12-09-uajd

| Id | Requirement | Kind |
| --- | --- | --- |
| `quality.change-idempotent` | Change plan keeps its idempotency key and provider idempotency; the preview is a read and needs none | CHANGED |
| `quality.money-format` | Amounts on the wire are two-place decimal strings in the currency's major unit (routes-final K1) | NEW |
| `quality.last-seen-throttle` | The activity write runs at most once per five minutes per user and never fails a refresh | NEW |
| `quality.tenant-isolation` | No new tenant table; the plan prices are global reference data with the plans' row security | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.change-idempotent` | change-plan's provider idempotency covers a plan change | it also covers an interval change | D7 |
