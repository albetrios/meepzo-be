`src/domains/billing/sub-domains/stripe-webhook/`

# Stripe webhook

Parent: [billing](../../billing.overview.md)

## Purpose

Inbound endpoint for every Stripe billing event. Verifies the `Stripe-Signature` header against `STRIPE_WEBHOOK_SECRET`, persists the event idempotently keyed on `event.id`, dispatches the work to the appropriate `subscription` sub-domain method, and reclaims rows stuck in `processing` after worker crashes.

The receiver is registered at the canonical path:

- `POST /api/v1/billing/webhook` — Stripe Dashboard endpoints and the Stripe CLI (`stripe listen --forward-to`) must use this URL.

## Key invariants

- **Raw body for signature verification**: the route sets `captureRawBody` with its `rawBodySignatureHeader` (`stripe-signature`), so the app-level `onRoute` hook records it in the shared raw-body registry (`src/shared/utils/http/raw-body-route.registry.ts`, shared with the Instagram receiver — WH2) and the JSON parser keeps the exact bytes on `request.rawBody` for a request that carries the header and parses nothing: the Stripe SDK verifies the bytes first and only then parses them (D53), so a wrong signature never costs a parse and a signed body that is not JSON still answers 400. A request without the header answers its 400 in a `preParsing` hook, before its body is read. The 5 MB body limit is the shared `WEBHOOK_INGRESS_BODY_LIMIT_BYTES`.
- **Idempotent on `event.id`**: `stripe_webhook_events.provider_event_id UNIQUE`. Stripe retries are no-ops once we've persisted an event.
- **The ingress records, the worker claims.** `recordAtIngress` inserts the ledger row or classifies the one already there (`recorded` / `already_recorded` / `processed_duplicate` / `abandoned`) and never claims it; `recorded` and `already_recorded` enqueue (the job id is the event id). Claiming at the ingress spent the worker's first claim whenever Stripe redelivered before the job ran, and the worker then waited out the 15-minute lease.
- **A `.deleted` with nothing left to cancel is processed.** When the row exists but the cancel matches nothing (already terminal, or a newer event applied), the event completes with `stripe.webhook.subscription_cancel_already_terminal_or_stale` instead of retrying into an alert. A resumed subscription's sync writes `canceled_at = null`, so no stale cancellation date survives.
- **Stale-event protection**: subscription sync uses strict `<` on `last_stripe_event_created_at`, so an older event cannot overwrite newer state; cancellation uses `<=` so a terminal delete at the same timestamp wins. Stripe's `event.created` has one-second resolution, so a `customer.subscription.created` / `.updated` event that lands in the **same second** as the stored watermark is ambiguous: the handler re-reads the subscription from Stripe (`retrieveStripeSubscriptionSnapshot`, one bounded attempt) and applies that snapshot only if the row is still the version it read (`xmin` compare-and-set). A concurrent write makes the update miss and the event retry. Terminal rows are never re-read.
- **The interval follows Stripe's price** (change-billing-and-team WC-1, D10): every `customer.subscription.created` / `.updated` sync writes `billing_cycle` from the `billing.plan_prices` row that holds the item's price — in any currency — beside the `plan_id` it resolves; an unknown price writes neither. Safe to repeat: a redelivered event writes the same values.
- **No quantity copy** (change-flowdm-no-limits SW2, SW4): the subscription sync never reads the item's `quantity` and never writes `subscriptions.seats` — Stripe bills one and nothing reads the column (it goes in release 2). A `customer.subscription.updated` whose only change is the quantity moves nothing but the watermark: the customer-visible state is unchanged, so no customer webhook, no plan-state change and no audit row.
- **Tenant scope is database-authoritative when a mapping exists**: the owning organization for a subscription-lifecycle event is resolved from the locally-persisted subscription row (by provider subscription id) or, for a not-yet-mapped `customer.subscription.created`, from the customer mapping (`resolve_organization_public_id_for_stripe_customer`). When either mapping resolves, Stripe `metadata.organization_id` is reduced to a **cross-check** — a disagreement throws and the database value wins, so an attacker with Stripe-side write access who stamps `metadata.organization_id` on an existing customer's subscription cannot redirect its events to another tenant. Metadata is the binding of **last resort** only for a genuinely first-contact Dashboard-origin subscription whose customer is also unknown locally (the fallback-INSERT path); the `subscriptions_tenant_isolation` WITH CHECK is the backstop there — a metadata value naming a non-existent organization resolves to no GUC id and the write fails closed.
- **Subscription writes are RLS-confined**: the `subscriptions_tenant_isolation` policy declares an explicit `WITH CHECK` pinned to the active-organization GUC (no retention bypass on the write side), so every webhook-driven INSERT/UPDATE must land in the resolved tenant.
- **Reclaim window**: rows in `processing` longer than `STRIPE_WEBHOOK_STUCK_PROCESSING_LEASE_MINUTES = 15`, and `failed` rows, are reclaimed for retry by the reclaim worker — the one retry path for a Stripe event (its DLQ entries are a record, not replayed).
- **Attempt cap, one alert**: `attempt_count` counts the attempts in which our handler ran (a Stripe outage before the claim costs none; the same-second re-read above runs after the claim, so an outage there costs one attempt). A failed attempt below `STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS = 25` throws `StripeWebhookRetryLaterError` (`expectedFinalFailure` — no page when a cycle's BullMQ attempts run out). The last one — or, at once, a failure no retry fixes (conflicting organization metadata, an event Stripe answers `resource_missing` for) — turns the row `abandoned` and fails the job with `UnrecoverableError`: recorded and alerted once. The reclaim sweep abandons capped rows a crash loop left behind (one `stripe.webhook.event_abandoned` alert each) and never selects an abandoned row; `pnpm tool:stripe-webhook-replay -- --retry <event id>` gives one a fresh budget. The reclaim scan and the failed-count gauge use the partial index `idx_stripe_webhook_events_reclaimable` (`WHERE processing_status IN ('failed','processing')`); the failed-count tally is capped at `STRIPE_WEBHOOK_FAILED_COUNT_CAP = 10000` so a prolonged Stripe outage cannot turn the gauge refresh into an unbounded scan.
- **Catch-up sweep**: the `stripe-webhook-event-catchup` worker polls `events.list` over the last `STRIPE_WEBHOOK_EVENT_CATCHUP_WINDOW_MINUTES` and re-ingests events absent from the ledger entirely — the durable backstop for webhooks dropped while the API was down longer than the signature-tolerance window (`STRIPE_WEBHOOK_TOLERANCE_SECONDS`). Reclaim retries known-but-failed rows; catch-up recovers never-seen events.
- **The plan-state cases (feat-instagram-dm-sending § 8.D BL22, `stripe-webhook-plan-state.util.ts`)**: in the same organization unit as the sync or the cancel, a row that was live before the event decides one case. Ended (`.deleted`, or `.updated` with status `canceled`): an **unpaid trial end** (it was `TRIALING`, or its period never passed `trial_end`) or a **scheduled move to Free** (`scheduled_plan_id` is a Free plan) inserts the organization's local `ACTIVE` Free row in the same commit (`createLocalFreeRowUnlessLive` — none when it already holds a live row) and says `trial_ended` / `moved_down`; any other paid plan says `plan_ended` (no Free row — the plan ends at its period end with no grace). Synced and still live: Stripe's price now the `scheduled_plan_id`'s on the `scheduled_billing_cycle` (the schedule's flip) moves `plan_id` and the interval and clears the schedule columns in the same write → `moved_down` (no kept accounts: every account takes the organization's plan, change-flowdm-no-limits SW3) — a yearly → monthly move on the same plan clears them and says nothing, the plan did not move (change-billing-and-team WC-1); paid again from `PAST_DUE` / `UNPAID` → `resumed`; paid for the first time → `upgraded`; another plan (a Dashboard change) → `upgraded` or, cheaper on the row's cycle, `moved_down`. Entering the grace says nothing (the plan and its features stay; its end is the plan-state check's). `subscription.plan_state_changed` runs **after the commit** (`emitPlanStateChangedAfterCommit`) and only when the entitlement moved; a stale, replayed or already-terminal event decides nothing.
- **Per-source DLQ**: `stripe-webhook-dlq`, `stripe-webhook-event-reclaim-dlq` and `stripe-webhook-event-retention-dlq` capture final-retry failures.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> verified: Stripe-Signature ok, then the raw body parsed
  verified --> persisted: INSERT stripe_webhook_events ON CONFLICT DO NOTHING
  persisted --> processing: dispatch to subscription service
  processing --> processed: subscription state updated
  processing --> reclaim_eligible: worker crashed (>15m in processing)
  reclaim_eligible --> processing: reclaim worker re-dispatches
  processing --> dlq: retries exhausted
  processed --> retained: stays for retention window
  retained --> purged: retention worker
  purged --> [*]
  dlq --> [*]
```

## Events

- Consumes: every Stripe webhook type currently registered (subscription, invoice, customer). Subscribed via `STRIPE_WEBHOOK_SECRET` configuration on the Stripe side.

## External integrations

- **Stripe** — inbound only.

## Failure modes

- **Invalid signature** → 400; Stripe retries.
- **Duplicate `event.id`** → 200 (idempotent no-op); the unique constraint deduplicates.
- **Worker crash mid-processing** → row stays `processing`; reclaim worker recovers after 15 min.
- **Subscription dispatch failure** → row stays `processing`, retried; final failure → DLQ + Sentry.

## Policy constants

- `STRIPE_WEBHOOK_STUCK_PROCESSING_LEASE_MINUTES = 15`
- `STRIPE_WEBHOOK_FAILED_COUNT_CAP = 10000`

## Related runbooks

- Stripe webhook replay procedure (when present in [docs/deployment/runbooks/](docs/deployment/runbooks/))
