# Worker changes — change-billing-and-team-2026-12-09-uajd

Mode `brief` · Intake hash `073381e3a335` · 2026-12-09.

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 2 |
| REMOVED | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | keep a subscription in step with the payment provider | the provider reports a subscription change (also when a scheduled yearly → monthly move takes effect) | Subscription (`billing_cycle`, scheduled change), Plan price (found by the provider's price) | retried by the provider; safe to repeat (writes the same values) | nobody | `integrations.provider-sync-interval` | D10 |
| WC-2 | CHANGED | fill the provider's test catalog from the plan prices | by hand (`db:seed:stripe-catalog`), test accounts only | Plan price (`stripe_price_id`) | stops on the first error; safe to rerun (finds prices by their lookup key) | the person running it | `integrations.provider-catalog` | D1 |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | keep a subscription in step | what it writes | plan and period only; the interval only when it creates a missing row | also the interval, found from the provider's price in any currency | D10 |
| WC-2 | fill the test catalog | what it creates | two prices per plan, in the plan's one currency | one price per plan × currency × interval | D1 |
