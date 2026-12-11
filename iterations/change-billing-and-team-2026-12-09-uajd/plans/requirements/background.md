# Background — change-billing-and-team-2026-12-09-uajd

The list of background work is [worker-changes.md](../worker-changes.md).

| Id | Requirement | Kind |
| --- | --- | --- |
| `background.provider-sync-safe-repeat` | The provider sync stays safe to repeat: writing the interval twice writes the same value | CHANGED |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.provider-sync-safe-repeat` | the sync never wrote the interval | it writes the interval from the provider's price | D10 |
