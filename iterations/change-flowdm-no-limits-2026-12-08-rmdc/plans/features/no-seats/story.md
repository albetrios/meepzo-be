# Feature — no-seats (job 8)

Status: ready
Kind: module (backend only; no screen)
Depends on: no-account-cap
ROUTE: R4 (the reset of existing Stripe quantities is R7, feature release-held-accounts)

## Stories

- As an organization owner I want to invite, reactivate and restore members freely so that my team is never capped.
- As a paying customer I want to be billed for the plan, not per member, so that adding a teammate never raises my
  bill.

## Rules

- Inviting, reactivating and restoring never check seats; `seat_limit_reached` goes
  (`operations.membership-no-seat-check`).
- Every Stripe subscription is billed for quantity 1: on create, on a scheduled plan change, never synced to members
  (`integrations.stripe-quantity-one`, `background.seat-sync-removed`).
- Existing subscriptions billed for more than 1 are reset once after the deploy (`background.stripe-quantity-reset`).
- No answer carries seat counters or seat limits (`operations.membership-no-seat-check`).
- No route or job declares a limit gate; the "limit" gate kind goes with seats, the last limit
  (`access.plan-gates-open`).

## Acceptance criteria

- AC-26 — No seat refusal and no seat re-check on invite, reactivate or restore — intake-files/BRIEF.md:80
- AC-27 — No seat quantity sync, no hourly reconcile — intake-files/BRIEF.md:80, intake-files/BRIEF.md:29
- AC-28 — A new Stripe subscription and a scheduled plan change carry quantity 1 — plans/decisions.md D15
- AC-29 — No seat counters or seat limits in subscription and entitlement answers — intake-files/BRIEF.md:29
- AC-30 — No limit gate is declared anywhere; the routes left without one declare themselves open —
  intake-files/BRIEF.md:72

## Work items

- `operations.membership-no-seat-check`
- `integrations.stripe-quantity-one`
- `background.seat-sync-removed`
- `background.stripe-quantity-reset`
- `access.plan-gates-open`
