# Integrations — change-billing-and-team-2026-12-09-uajd

| Id | Requirement | Kind |
| --- | --- | --- |
| `integrations.provider-prices` | Each plan price maps to one payment-provider price in its currency; a missing provider price cannot be bought | NEW |
| `integrations.provider-preview` | The change preview asks the payment provider for the invoice the change would make, without making it | NEW |
| `integrations.provider-sync-interval` | The provider sync keeps the subscription's interval in step with the provider's price | CHANGED |
| `integrations.provider-catalog` | The test-account catalog sync creates one provider price per plan price | CHANGED |
| `integrations.ip-place` | The workspace's country comes from the existing offline IP-to-place file — never an outside call | NEW |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.provider-sync-interval` | interval written only when a missing row is created | written on every sync | D10 |
| `integrations.provider-catalog` | two prices per plan in one currency | one price per plan × currency × interval | D1 |
