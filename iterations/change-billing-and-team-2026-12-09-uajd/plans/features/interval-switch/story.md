Status: ready
Kind: flow
Depends on: currency-prices

## Stories
- As a workspace owner I want to move between monthly and yearly billing from change plan so that I can take the yearly discount or go back to monthly.
- As a workspace owner I want to see what I will pay before I confirm so that there are no surprise charges.

## Rules
- Monthly → yearly now, charged now; yearly → monthly at the end of the paid year (`operations.interval-switch`).
- The current plan and interval again take back a scheduled change.
- The preview changes nothing (`operations.change-preview`, `integrations.provider-preview`).

## Acceptance criteria
- AC-5, AC-6, AC-7, AC-8 — `intake-files/BRIEF.md` Acceptance criteria 4–6.

## Work items
- `operations.interval-switch`, `operations.change-preview`, `data.scheduled-interval`, `integrations.provider-sync-interval`, `access.change-preview`, `quality.change-idempotent`, `quality.money-format`, `background.provider-sync-safe-repeat`
