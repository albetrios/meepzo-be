`src/domains/billing/`

# Billing

## Purpose

Owns plan catalog, subscription lifecycle, and the Stripe webhook integration. Stripe is the **source of truth** for subscription state — every state change in our database is the result of a Stripe-confirmed event. Internal endpoints that "create" or "change" a subscription proxy the call to Stripe and rely on the webhook to reconcile state shortly after.

What it owns:

- The `billing.plans`, `billing.subscriptions`, `billing.trial_accounts` (the Instagram accounts each 7-day trial covered — feat-instagram-dm-sending R24; no new trial starts since change-flowdm-no-limits SB5, and the table goes in release 2), `billing.stripe_webhook_events`, and `billing.stripe_subscription_tombstones` tables.
- Two ports wired by the composition roots (§ 8.10): the accounts port it reads (the app's channel accounts — billing never reads app tables) and the trial port it gives the app's pick.
- The Stripe client wrapper and webhook signature verification.
- Idempotent inbound webhook ingestion (the `transactional-outbox` pattern, applied inbound).
- The user-facing subscription HTTP API (create — a paid subscription only; no new trial since change-flowdm-no-limits SB5 —, change-plan — up at once, down at the period end through a Stripe subscription schedule, and the monthly ↔ yearly switch (monthly → yearly at once, yearly → monthly at the end of the paid year; change-billing-and-team D7) —, cancel and resume are all `POST`; there is no PATCH or DELETE; the change preview `GET …/change-plan/preview` reads what a change would do and charge, changing nothing — D9) that proxies to Stripe, and the internal `subscription.plan_state_changed` event the app acts on.

What it does not own: invoicing UI; customer dunning emails (Stripe's own dunning handles the retries and emails); an audit trail (billing emits no audit events today).

## Key invariants

- **Stripe is authoritative**: state transitions on `subscriptions.status` are gated by Stripe webhook events. We never optimistically write `active` → `past_due` from internal logic.
- **Inbound idempotency on `event.id`**: Stripe retries are safe — a `UNIQUE (provider_event_id)` constraint on `stripe_webhook_events` rejects duplicates.
- **Stale-event rejection**: if a webhook arrives with `event.created_at` older than the row's last update, we reject the change so out-of-order delivery doesn't roll state backwards.
- **Network I/O outside RLS contexts**: Stripe API calls **must not** run inside `withAppDatabaseContext` (would hold a pool checkout across a remote round trip). Enforced by `pnpm test:global` (`rls-context-network-isolation.global.test.ts`).
- **No seats**: a plan is a flat price and a team has any number of members — Stripe bills `STRIPE_SUBSCRIPTION_QUANTITY` (1) on create and on a scheduled move down's next phase, and nothing pushes a member count to Stripe (change-flowdm-no-limits SB2, SB3, D15). The stored `included_seats` / `seats` columns stay until release 2 and are never read.
- **One subscription per organization**: enforced at the service layer; many concurrent attempts to create a second subscription resolve to a single Stripe subscription via the forwarded idempotency key.
- **One currency per workspace** (change-billing-and-team K2, SB1): subscribe and change-plan pick every price — the provider price and the amounts the change-plan direction compares — in the organization's own `currency` (`INR` or `USD`, fixed when the workspace was created; read through tenancy's `requireOrganizationByPublicId`), from `billing.plan_prices` for that currency × the interval. Nothing converts; a plan with no provider price in that currency for the interval answers `422 plan_not_available_for_billing_cycle`.
- **No Stripe-vs-DB plan divergence**: a Stripe-backed subscription cannot change to a plan that has no Stripe price id for its billing cycle (the target interval's, when change-plan switches it) — `changePlan` fails closed (`422 planNotAvailableForBillingCycle`) rather than updating the local plan while Stripe keeps billing the old price. Only a genuinely local-only subscription (no `provider_subscription_id`) may change to a price-less plan. Every mutating Stripe call (create / change-plan / cancel / cancel-now / **offboarding cancel** / resume) carries a stable idempotency key so retries dedup.

## Sub-domains

| Sub-domain | Purpose |
| --- | --- |
| [plan](src/domains/billing/sub-domains/plan/) | Plan catalog (price, feature switches — no limits, change-flowdm-no-limits). Public read; admin-only write. |
| [subscription](src/domains/billing/sub-domains/subscription/) | Subscription lifecycle bound to a Stripe customer + Stripe subscription. |
| [stripe-webhook](src/domains/billing/sub-domains/stripe-webhook/) | Inbound webhook ingestion, signature verification, idempotent persistence, reclaim worker. |
| [entitlement](src/domains/billing/sub-domains/entitlement/) | Per-organization plan overrides (feature switches; global-admin set and remove, audited) merged in the one plan read, and the entitlements read. |

## Patterns used

This domain implements the contracts documented in [src/PATTERNS.md](src/PATTERNS.md):

- `tenant-isolation` / `rls-context` — subscriptions are organization-scoped; reads/writes run inside `withAppDatabaseContext` (organization scope). The `subscriptions_tenant_isolation` policy carries an explicit `WITH CHECK` pinned to the active-organization GUC (the `USING` arm keeps the retention bypass for SELECT/DELETE), so no write — including a retention-context one — can land a foreign `organization_id`. Stripe webhook side effects resolve their tenant from the **database mapping** (subscription id, then customer id) whenever one exists, overriding attacker-influencable Stripe metadata; metadata is only the last-resort binding for a first-contact Dashboard-origin subscription, backstopped by the WITH CHECK.
- `idempotency` — every mutating subscription endpoint requires `X-Idempotency-Key`; the same key is forwarded to Stripe.
- `transactional-outbox` — applied **inbound** to Stripe webhooks (claim row, process, mark processed; reclaim if stuck).
- `soft-delete` does **not** apply to subscriptions or plans (immutable billing ledger).

## Cross-domain flows

- `subscription-change-flow` — Stripe-driven reconciliation of subscription state.
- `dunning-flow` — Stripe-driven `past_due` → recovery or cancellation (Stripe handles the dunning emails).
- `organization-resource-webhook-flow` — emits the subscription events.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> incomplete: subscription created with Stripe (no trial)
  [*] --> active: subscription created without Stripe
  incomplete --> active: first payment succeeds
  trialing --> active: an earlier trial ends paid (none starts now)
  active --> past_due: invoice.payment_failed
  past_due --> active: invoice.paid
  past_due --> canceled: Stripe gives up dunning
  active --> canceled: customer cancels
  canceled --> [*]
```

## Events

- Emits: `SUBSCRIPTION_EVENT.CREATED` / `UPDATED` / `CANCELLED` (`subscription/events/subscription.events.ts`) with the subscription's public JSON, inside the write's organization context — from the HTTP mutations and from the Stripe webhook dispatch, which emits only when a customer-visible field changed and fails its job when the fan-out fails, so the event is retried. Organization offboarding cancels without an event (nothing could deliver it). The notify domain delivers them to the organization's subscribed webhooks (`organization-resource-webhook-flow` in [src/FLOWS.md](src/FLOWS.md)).
- Consumes: Stripe webhook events (verified, deduplicated, persisted, then dispatched to the appropriate `subscription` sub-domain method).

## External integrations

- **Stripe** — subscriptions, invoices, customer portal links, webhooks. Wrapped by [src/infrastructure/payment/stripe.client.ts](src/infrastructure/payment/stripe.client.ts), which runs every call through `outboundCall` behind the shared Redis-backed `stripe` circuit.
  Required in production: the env schema refuses to boot without `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Elsewhere both may be unset, and a subscription is then recorded locally (no provider id) and never charged.

## Failure modes

- **Stripe API timeout or outage (user-initiated path)** → 503 `paymentProviderUnavailable` (with `Retry-After` while the circuit is open); nothing is written locally; if Stripe did apply the change, its webhook reconciles the row.
- **Invalid Stripe signature** → 400; Stripe retries with backoff.
- **Worker crash mid-processing** → row stays in `processing`; reclaim worker (`stripe-webhook-event-reclaim.processor`) restarts after `STRIPE_WEBHOOK_STUCK_PROCESSING_LEASE_MINUTES = 15`.
- **Event that keeps failing** → abandoned after `STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS = 25` attempts (at once for a permanent failure), with one alert; never reclaimed again until an operator runs `tool:stripe-webhook-replay -- --retry`.
- **DLQ** — `stripe-webhook-event-reclaim` and `stripe-webhook-event-retention` queues each have a sibling `<name>-dlq` for final-retry failures.

## Policy constants

See [src/POLICIES.md](src/POLICIES.md) for the full rationale:

- `STRIPE_WEBHOOK_STUCK_PROCESSING_LEASE_MINUTES = 15`
- `STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS = 25`
- `IDEMPOTENCY_RESPONSE_CACHE_TTL_SECONDS = 86 400` (mirrors Stripe's replay window)

## Related runbooks

- Stripe webhook replay script: `src/scripts/admin/stripe-webhook-replay.ts` (runbook pending)
