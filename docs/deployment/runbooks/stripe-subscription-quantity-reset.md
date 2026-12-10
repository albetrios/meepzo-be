# Stripe subscription quantity reset (one-off, change-flowdm-no-limits release 1)

Before release 1, creating a subscription billed the team's member count as the Stripe quantity
(the live seat bug). A plan is now a flat price billed once: create and a scheduled move down send
`STRIPE_SUBSCRIPTION_QUANTITY` (1), and nothing pushes a member count to Stripe (SB2, SB3). The
subscriptions created before the deploy still bill their old quantity; this one-off sets each one
billed above one seat to one seat, with **no proration**. Finance decides any credit (D15, D30).

Script: [`src/scripts/ops/stripe-subscription-quantity-reset.ts`](../../../src/scripts/ops/stripe-subscription-quantity-reset.ts)
(`pnpm ops:stripe:quantity-reset`).

---

## What it changes

| Subscription in Stripe | What the reset does |
| --- | --- |
| `canceled` or `incomplete_expired` | Left alone — it bills nothing any more |
| Every item at one seat (or no quantity) | Left alone — a rerun finds nothing to change |
| One item above one seat, no schedule | Quantity 1 on its item (`updateStripeSubscriptionQuantity`, `proration_behavior: 'none'`) |
| One item above one seat, with a schedule (a move down, waiting or already in effect) | Every schedule phase from the current one on rewritten at quantity 1, no proration (`updateStripeSubscriptionScheduleQuantity`); an ended phase is left out; the subscription's item follows the current phase at once |
| More than one item, any above one seat | Reported under `[several_items]`, never changed — look at it by hand |

Each write carries the Stripe idempotency key `quantity-reset:<run id>:<subscription id>` (the
schedule's with the `:schedule-update` suffix; the run id is printed first), so Stripe's retry of a
request within a run is not applied twice, and a later run is never answered with a failure Stripe
kept for an earlier run's key. Nothing is written to the
database: it is read only to name each subscription's organization (`billing.subscriptions` →
`tenancy.organizations`, under the retention maintenance context). Stripe then sends
`customer.subscription.updated`; the webhook sync ignores the quantity (SW2, SW4), so no customer
webhook, plan-state change or audit row follows.

## Before you run it

1. The release-1 deploy (ROUTE R4, the quantity-1 create) is live in the environment. Run earlier,
   a subscription created in between still bills the member count and needs a second run. Run it
   **straight after the deploy** (D39): a move up changes only the price, so until the reset runs a
   subscription created before release 1 that moves up is prorated at its old quantity × the new
   price. Finance decides any credit for that window (D15).
2. The environment's `STRIPE_SECRET_KEY` and `DATABASE_MAINTENANCE_URL` are set (the script stops,
   exit 1, without the key).

## Steps

1. **Stripe test mode first** (D30): in the development environment, with a test-mode key, create a
   subscription with quantity 3 and one with quantity 3 plus a scheduled move down; run
   `pnpm ops:stripe:quantity-reset`, then `pnpm ops:stripe:quantity-reset --apply`; check both are
   at one seat in the Stripe dashboard (the second on both schedule phases), with no proration
   invoice item; run it once more and see `0 subscription(s) above 1 seat`. Use a test-mode account
   (or a test clock) only this environment bills: the run takes every subscription in the account.
   With a test clock, also advance one move down past its period end before the run: the reset
   then rewrites only its current phase.
2. **Dry run in production:** `pnpm ops:stripe:quantity-reset`. It writes nothing and prints, per
   subscription, `stripe_subscription`, `customer`, `organization`, `old_quantity`, `new_quantity`,
   `schedule` and `result=would_set`. Hand the list to Finance and the owner. A line with
   `organization=unknown` has no local subscription row: find out whose it is before step 3 — the
   run sets it to one seat too.
3. **Apply, on the owner's word only:** `pnpm ops:stripe:quantity-reset --apply`. Each line ends
   `result=set` or `result=failed` with the Stripe message; one failure does not stop the others, and
   any failure exits 1.
4. **Failures:** fix the cause (for example a subscription Stripe will not update in its status),
   then run `--apply` again — it takes only what is still above one seat. A subscription still
   `incomplete` (its first payment not made) may be refused (unverified): run again once it is
   `active`, or once Stripe has expired it (`incomplete_expired`, 23 hours after creation), which
   the reset then leaves alone.
5. **Check:** run the dry run once more; it must print `0 subscription(s) above 1 seat` (and only the
   `[several_items]` ones, if any, handled by hand). Record the list and the result in the
   iteration's `AS-BUILT.md` (acceptance AC-38, AC-39).

## Related

- [stripe-subscription-reconciliation.md](stripe-subscription-reconciliation.md) — Stripe ↔ ledger
  drift (`pnpm ops:stripe:reconcile`)
- [`docs/reference/commands.md`](../../reference/commands.md) — every `ops:*` script
- [`src/domains/billing/sub-domains/subscription/subscription.overview.md`](../../../src/domains/billing/sub-domains/subscription/subscription.overview.md) — the quantity of one, no seats
