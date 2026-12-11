Status: ready
Kind: screen
Depends on: none

## Stories
- As a creator in India I want to see and pay prices in rupees so that I pay a price set for India.
- As a creator anywhere else I want to see and pay in dollars, as today.

## Rules
- Each paid plan has INR and USD prices for both intervals (`data.plan-prices`).
- The workspace currency comes from where the workspace was created and never changes once set (`data.workspace-currency`).
- Subscribing charges the workspace currency's price (`operations.subscribe-in-currency`).

## Acceptance criteria
- AC-1, AC-2, AC-3, AC-4 — `intake-files/BRIEF.md` Acceptance criteria 1–3.

## Work items
- `data.plan-prices`, `data.workspace-currency`, `operations.plan-list-prices`, `operations.subscribe-in-currency`, `integrations.provider-prices`, `integrations.provider-catalog`, `integrations.ip-place`, `quality.tenant-isolation`
