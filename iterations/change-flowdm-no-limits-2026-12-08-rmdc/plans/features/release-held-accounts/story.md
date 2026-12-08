# Feature — release-held-accounts (flow; D14, D15)

Status: ready
Kind: flow
Depends on: no-dm-limit, no-account-cap, no-seats
ROUTE: R7 (the release right after the release-1 deploy: two sweeps changed, one one-off step)

## Stories

- As an organization owner whose account was held back by the old account cap I want it to work again as soon as the
  limits are gone, without doing anything.
- As an organization owner whose DMs were held by the old monthly limit I want them sent as soon as the limit is gone.
- As a customer billed per member I want my subscription brought back to one seat so that I pay the plan's price.

## Rules

- Within minutes of the deploy the 15-minute plan-stop repair releases every account held by `plan_downgrade`; a
  released account follows only its organization's plan state (`background.held-accounts-released`, D27).
- The month wake kept in release 1 lifts every month-limit stop still open without waiting for the month to turn, so
  every lane held by `plan_limit` drains (`background.month-wake-drains`, D27).
- `plan_downgrade` and `plan_limit` stay readable as history; nothing writes them again (`data.history-values-kept`).
- Once, after the deploy, every Stripe subscription billed for more than one seat is set to one with no proration;
  the report gives finance each old and new quantity (`background.stripe-quantity-reset`).
- The Stripe one-off step runs a dry run first; it and the two sweeps are safe to run again, and their results are recorded in `AS-BUILT.md`; the edits it needs in
  Developer A's folders are the listed minimal ones (`quality.developer-a-minimal-edits`).

## Acceptance criteria

- AC-35 — Every account held by `plan_downgrade` follows its organization's plan state again — plans/decisions.md D14
- AC-36 — Every lane held by `plan_limit` is drained and its messages go out — plans/decisions.md D14
- AC-37 — No account or lane is held by either value afterwards; both stay readable — plans/decisions.md D14, D21
- AC-38 — Every Stripe subscription above one seat is set to one, no proration, reported for finance —
  plans/decisions.md D15
- AC-39 — Both steps: dry run first, a second run changes nothing, result recorded — plans/decisions.md D14, D15

## Work items

- `background.held-accounts-released`
- `background.month-wake-drains`
- `background.stripe-quantity-reset`
- `data.history-values-kept`
- `quality.developer-a-minimal-edits`
