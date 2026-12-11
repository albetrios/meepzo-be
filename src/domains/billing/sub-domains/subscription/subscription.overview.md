`src/domains/billing/sub-domains/subscription/`

# Subscription

Parent: [billing](../../billing.overview.md)

## Purpose

The organization's active subscription record. One row per organization, bound to a Stripe customer and Stripe subscription. State changes always flow Stripe webhook → service → DB; we never write subscription state to DB without a Stripe-confirmed webhook behind it.

## Key invariants

- **One subscription per organization**: enforced at the service layer; concurrent create attempts resolve to a single Stripe subscription via the forwarded idempotency key.
- **State changes are Stripe-driven**: `subscriptions.status` only transitions in response to a webhook event whose `event.created_at` is newer than the row's last update.
- **Stale-event rejection**: out-of-order webhooks are rejected so state cannot roll backward.
- **Network I/O outside RLS contexts**: Stripe API calls run **outside** `withAppDatabaseContext`. The service interleaves: `withAppDatabaseContext(read)` → Stripe call → `withAppDatabaseContext(write)`.
- **Retained mutable state (not an immutable ledger)** (audit-#B2): subscription rows are updated in place as status transitions (Stripe syncs, cancel/resume, plan changes) and are never soft- or hard-deleted — cancellation transitions to `canceled` and the row stays for forensic + invoice-history value. DB-level append-only enforcement (as on `audit.logs`) is intentionally NOT applied, because in-place status transitions are the table's purpose; immutability is scoped to the monotonic `last_stripe_event_created_at` watermark that blocks stale/out-of-order events, not to the row as a whole.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> incomplete: created with Stripe
  [*] --> active: created without Stripe
  incomplete --> active: first payment succeeds
  trialing --> active: an earlier trial ends paid (none starts now)
  active --> past_due: invoice.payment_failed
  past_due --> active: invoice.paid
  past_due --> canceled: Stripe gives up dunning
  active --> canceled: customer cancels
  canceled --> [*]
```

## No seats (change-flowdm-no-limits SB2–SB4, D15)

- **A plan is a flat price; a team has any number of members.** Create sends Stripe the constant `STRIPE_SUBSCRIPTION_QUANTITY` (1), and so does the next phase of a scheduled move down (the current phase keeps what was billed). Nothing pushes a member count to Stripe: the seat sync, its queue and worker, the hourly seat reconcile, `BILLING_SEAT_SYNC_ENABLED` and the port's `updateSubscriptionQuantity` are gone, and so is the member-count port into tenancy (billing reads nothing of tenancy's members). The subscriptions created before release 1 are set to one seat once, with no proration, by `pnpm ops:stripe:quantity-reset` (SB11, R7 — dry run by default; `updateStripeSubscriptionQuantity`, or `updateStripeSubscriptionScheduleQuantity` for a waiting move down; [runbook](../../../../../docs/deployment/runbooks/stripe-subscription-quantity-reset.md)).
- **No seat counters and no seat ceiling.** The subscription answer has no `seats_total` / `seats_used`; no member add is refused for seats (`reserveSeatCeilingForMemberAdd`, `findActiveSeatStateByOrganizationForUpdate` and `409 seat_limit_reached` are gone). The Stripe webhook no longer copies the item's quantity into `subscriptions.seats` (SW2). The stored `subscriptions.seats` and `plans.included_seats` columns stay until release 2 (D12) and are never read.
- **Losing the entitlement keeps the team.** When a Stripe event leaves the subscription cancelled, expired, paused or never paid, `logEntitlementLossAfterCommit` logs `billing.entitlement_lost` once the event commits; the dunning grace's end (which has no event) is found by the plan-state check below. No member is suspended: until 2026-10-17 both paths suspended the most recently joined non-owner members down to the Free plan's `included_seats`, which locked an organization's team out with a bare 404 (owner decision D3: a grace period, then read-only, replaces it — see **Plan access** below). Since feat-instagram-dm-sending R24 (BL9) an owner's plan downgrade suspends nobody either.
- **Plan changes run one at a time per subscription** (`withRedisLock` on `billing:subscription:change-plan:<subscription>`; contention → `409 subscription_change_in_progress`) and never write `current_period_start` / `current_period_end` — the billing period is Stripe's, synced by the webhook.
- **Compensation only for a failed write.** Create cancels the just-created Stripe subscription only when the local insert fails; a failure after the commit never cancels a subscription the organization now has, and when the webhook's `.created` inserted the row first (`idx_subscriptions_provider_subscription_id_unique`) the create returns that row. The webhook inserts use `createUnlessProviderSubscriptionExists` (`ON CONFLICT DO NOTHING` on that index), so a lost race returns `null` without aborting the event's transaction.

## Plan access — the plan entitlement (D3, routes-final BL2–BL4)

- **What it is.** `SubscriptionService.getPlanAccess({ organizationPublicId })` answers the organization's plan entitlement — the one plan read every decision uses: `state` (`active`, `grace` or `read_only`), `graceEndsAt`, `trialEndsAt`, the `plan` (`{ publicId, name }`) whose features apply and its typed `features` (`planFeaturesSchema`, BL12). Outside subscription only the entitlement module calls it (change-plan-gates EN7, K3 — a policy test, `no-plan-access-outside-entitlement.global.test.ts`): every other domain asks `EntitlementService.resolve`, whose snapshot keeps this `PlanAccess` unchanged. `GET /auth/me/context` and both organization switches carry `{ state, grace_ends_at, trial_ends_at, plan, features, is_plan_choice_required }` as `active_organization.plan_access` (`serializePlanAccess`, BL16 — `is_plan_choice_required` while the live row is on a switched-off plan, BL24) and the not-revoked channel account count as `channel_accounts_count` (billing's accounts port); the entitlement module's one plan guard (`entitlement-plan-guard.util.ts`) turns `read_only` into 403 `organization_read_only` (`errors:organizationReadOnly`) on the writes declaring `config.planGate` `read_only` (go-live and broadcast send, change-plan-gates RG3).
- **Behind `LAPSED_PLAN_READ_ONLY_ENABLED`** (static default `false` since change-plan-gates P5, BL4). Off, every organization is `active`; the plan and features are read either way.
- **The decision** (`resolvePlanAccess` in `subscription-entitlement.util.ts`, pure, BL3): **Free never ends** — PERSONAL, no subscription, the Free plan, INCOMPLETE / PAUSED or an expired checkout → `active` on Free. ACTIVE / TRIALING on a paid plan → `active` on it (`trialEndsAt` while TRIALING). PAST_DUE / UNPAID → `grace` until `current_period_end + BILLING_DUNNING_GRACE_DAYS`, then `read_only` on Free. A cancelled paid plan → `active` until its period end, then `read_only` with no grace. A switched-off old plan carries Free's features in its row (P80).
- **One query** (`SubscriptionRepository.findPlanAccessSubject`): the organization LEFT JOIN its subscriptions LEFT JOIN the plan LEFT JOIN the Free plan (the active plan priced zero, a scalar subquery), live row first then newest, `LIMIT 1`, under the organization's own context — inside `GET /auth/me/context` it shares that call's transaction. No cache: the read is indexed and a write already costs more.
- **Nothing is stored and nobody is suspended**: paying (an ACTIVE paid row) lifts read-only on the next request. Billing, auth, user, tenancy and upload never check it.

## The quota period (fix-dm-engine-hardening BP1–BP3, ROUTE rows R3, R4)

- **What it is.** `SubscriptionService.readQuotaPeriod(scope)` answers the organization's monthly DM-count window
  `{ start, end, source, hadSubscription }` (`resolveQuotaPeriod` / `monthlyQuotaWindow` in `subscription-period.util.ts`, pure, the
  database clock): anchored on the latest cycle-billing subscription's `current_period_start` (`ACTIVE`, `TRIALING`,
  `PAST_DUE`, `UNPAID`), else on the organization's creation day (D24), the day clamped in short months; past the
  stored period end it rolls forward without waiting for the webhook (BP2). The app's month count reads it behind
  `BILLING_PERIOD_COUNTERS_ENABLED`.
- **A trial converting to paid** (BP3) moves the anchor to Stripe's new period start. This read just answers the new
  window; the count's carry is the app's (`MessageMonthCountRepository.carryPreviousPeriodInto`): a new `subscription`
  period starts with the `used` of the stored period in force just before (the one counted into last) unless a full
  period has passed since that one began. An upgrade keeps the anchor.
- **`hadSubscription`** — whether the organization has any subscription row that billed a cycle: any status outside
  `NEVER_BILLED_SUBSCRIPTION_STATUSES` (`INCOMPLETE`, `INCOMPLETE_EXPIRED` — a checkout whose first payment is pending
  or never landed, D70), live or ended; an `EXISTS` in the read's own organization statement. The app's month count
  uses it with `source` to pick its carry: a `signup` window of an organization that never subscribed takes its
  pre-switch calendar month once (the switch-on cutover, D8); a subscription that ends (`CANCELED`, `PAUSED`) falls
  back to the `signup` Free window, which takes nothing (D68): it counts only its own Free messages, never the paid
  usage.

## No new trial, and the move down (feat-instagram-dm-sending § 8.B, ROUTE row R24; change-flowdm-no-limits SB5–SB9)

- **Route 102 over the local Free row** (P502): an organization whose one live row is its local Free row (no Stripe subscription, a free plan — after an unpaid trial end or a move to Free) may subscribe to a paid plan; that row ends `CANCELED` in the create commit. A Free target or a Stripe-backed live row is still `409`.
- **No new trial** (change-flowdm-no-limits SB5, SB6, D6, D13): route 102 never starts one — `is_trial` keeps its shape check and is accepted and ignored for one release; every create is a paid subscription, `INCOMPLETE` until its first payment (Stripe gets no `trial_period_days` and no trial settings), and a subscription made with Stripe switched off starts `ACTIVE` (SB7, D20 — the column default stays `TRIALING` until release 2, so the status is always set) and is audited `billing.subscription.create` (SB8). Route 102 writes no `billing.trial_accounts` row and has no trial refusal (`trial_already_used` and `plan_has_no_trial` are gone).
- **A trial started before release 1 ends as today** (SB9, until release 2): `TRIALING`, `trial_end`, `is_trial` and `trial_ends_at` in the answers, the trial notices of the plan-state check, the Stripe webhook's trial end and the move down's kept `trial_end`. `SubscriptionTrialService` is now only the app's trial port (`trial-account.{schema,repository}.ts`, prefix `tra_`; the cross-organization check is the `SECURITY DEFINER` resolver `billing.resolve_trialled_instagram_user_ids`): a pick during a running trial is checked (`409 trial_used_by_account`) and recorded in the pick's unit (CC4). The trial rows outlive their organization (`organization_id` `ON DELETE SET NULL`); release 2 drops the table (D17).
- **Change plan** (route 103, BL5, BL6, BL15; `subscription-plan-change.util.ts`): **up** (dearer, or away from a switched-off plan) — the price swaps at once, any scheduled move released; **down** (cheaper or Free) — a Stripe subscription schedule for the period end (Free: `cancel_at_period_end`), mirrored in `scheduled_plan_id` and `scheduled_change_at` — a move down keeps every account: `keep_channel_account_ids` is accepted and ignored and `downgrade_keep` is written `null` (change-flowdm-no-limits SB1, D13); the entitlement does not move until the Stripe webhook applies it at the period end (8.D — the schedule's flip moves `plan_id` and clears the three columns; a move to Free ends the Stripe row and inserts the local Free row; see the stripe-webhook overview); **the same plan** — the scheduled move is taken back. The answer's `scheduled_change` shows it. Both plans are compared, and the target priced, in the workspace's own `currency` (change-billing-and-team K2).
- **The interval switch** (change-billing-and-team SB2, D7, D8, D10): route 103 takes an optional `billing_cycle` (`monthly` | `yearly`, default the subscription's own), and a change of interval decides the direction first — **monthly → yearly is up** (the price swaps to the target's yearly price at once; Stripe restarts the period and invoices it at once, prorated; the row takes `billing_cycle` `YEARLY`), **yearly → monthly is down** (a Stripe subscription schedule at the end of the paid year at the monthly price, no proration; the row records `scheduled_billing_cycle` `MONTHLY` beside `scheduled_plan_id`, and the webhook moves `billing_cycle` when the schedule flips); on the same interval the price rule above applies, and **the current plan and interval again** takes a scheduled change back. `scheduled_billing_cycle` (`MONTHLY` | `YEARLY`) is set only with `scheduled_plan_id` and cleared with it (`chk_subs_scheduled_billing_cycle`; an expand-phase trigger clears it when only `scheduled_plan_id` is cleared by the previous release); `scheduled_change.billing_cycle` in the answers is it, or the row's own interval for a change scheduled before the column (SB4, SB5).
- **The change preview** (change-billing-and-team SB3, D9; `GET …/change-plan/preview?plan_id&billing_cycle`, `subscription:manage`, team only, no idempotency key): `previewChangePlan` runs route 103's own reads and decision (`readChangePlanSubject` — the same 404 / 422s) and writes nothing, takes no lock and makes no Stripe write. It answers the direction, `takes_effect` (`now`, or `period_end` for a move down) and its date, `recurring_amount` (the target's price for the interval in the workspace currency) and `amount_due_now`: only a monthly → yearly move on a Stripe-backed subscription asks the payment provider (`previewPriceChange` → Stripe `invoices.createPreview`, the item moved to the new price, prorated now); a move up on the same interval answers `0.00` (Stripe adds the prorated difference to the next renewal invoice), and so do a move down and a take-back.
- **The price is the workspace's currency × the interval** (change-billing-and-team SB1): route 102 charges the plan's `billing.plan_prices` row for the organization's `currency` (`INR` or `USD`, fixed at its creation — `OrganizationBillingContext.currency`) and the chosen `billing_cycle`; with Stripe configured, no provider price on that row answers `422 plan_not_available_for_billing_cycle` before any Stripe call (an INR price without its Stripe price is refused, never billed in USD).
- **The accounts port** (`BillingChannelAccountsPort`, § 8.10): billing never reads app tables — the app's `ChannelAccountService` implements `countConnectedChannelAccounts` (route 108), wired by the composition roots with `subscriptionService.wireChannelAccounts`; `listActiveChannelAccounts` left the port with the trial start (change-flowdm-no-limits SB6).

## The plan-state check (feat-instagram-dm-sending § 8.B BL17, BL24, ROUTE row R52 — WC-59)

- **Every 15 minutes** (`PLAN_STATE_CHECK_MINUTES`; queue `subscription-plan-state-check`, `workers/subscription-plan-state-check.*`) a sweep reads across organizations under the retention maintenance context (the subscriptions policy's `USING` arm — `listPlanStateCheckDue`) and adds one check per due subscription (job id per subscription and 15-minute slot). Inside its organization the job re-reads the row (`findPlanStateCheckRow`, `decidePlanStateCheckFindings` in `subscription-plan-state.util.ts`):
  - **a grace that ended** (`PAST_DUE` / `UNPAID`, `current_period_end` + `BILLING_DUNNING_GRACE_DAYS` passed within the last `PLAN_STATE_CHECK_GRACE_END_LOOKBACK_DAYS` 7) → `emitPlanStateCheckFinding` emits `plan_ended` with `change_key` = the period end, so the app's plan-change job id drops every repeat (no marker column) — the lanes stop with no Stripe event (AC-11.8);
  - **a trial ending** within 3 days, then 1 day (`TRIAL_NOTICE_DAYS`) → `billing.trial_ending` to the `subscription:manage` holders, dedupe key `trial-ending:<sub>:<days>`;
  - **a switched-off plan row** (Starter, Growth, Pro — Free's features, BL24) → one `billing.plan_choice_required` (dedupe `plan-choice:<sub>`), and only when that notice went out a `moved_down` (`change_key` = the subscription): one email and one event however often the check runs; Stripe is never called.

## Cards (feat-instagram-dm-sending § 8.C, ROUTE row R25)

- **Cards live only in Stripe** — no table. Route 104 lists the customer's cards with `is_default`; route 105 (`DELETE /billing/payment-methods/{payment_method_id}`) detaches one; route 106 (`POST …/{payment_method_id}/default`, `X-Idempotency-Key`) sets the customer's `invoice_settings.default_payment_method` and the live Stripe subscription's `default_payment_method`, then answers the cards.
- **`{payment_method_id}` is Stripe's `pm_…` id** (P78) — a non-entity path parameter, shape-checked by `paymentMethodIdParamsDto` (`PAYMENT_METHOD_ID_PATTERN`; a malformed id is `400 params.payment_method_id`) and ownership-checked against the organization's customer (`retrieveStripePaymentMethod`: no customer, no such card and another customer's card all answer the same `404`).
- **The last card stays while a paid plan is on**: with a Stripe subscription in `CARD_REQUIRED_SUBSCRIPTION_STATUSES` (`ACTIVE`, `PAST_DUE`, `UNPAID`, `TRIALING`), removing the only card is `409 default_card_in_use`.
- The two writes go through the payment-provider port (`detachPaymentMethod`, `setDefaultPaymentMethod`); team organizations only (`422` on a personal one); audit `billing.payment_method.delete` / `.set_default` (WARNING, brand and last four digits only).

## Events

- Emits `subscription.created` / `.updated` / `.cancelled` (customer webhooks, notify) and, internal only, `subscription.plan_state_changed` (BL8, `emitPlanStateChanged`) after commit whenever the entitlement moved — a move up (`upgraded`), a Free row ending a plan-ended state (`resumed`; no trial start since change-flowdm-no-limits SB6 — `trial_started` stays a valid reason until release 2); the Stripe webhook's plan-state cases (`emitPlanStateChangedAfterCommit` — `trial_ended`, `moved_down`, `plan_ended`, `resumed`, `upgraded`) and the 15-minute plan-state check (WC-59, R52) emit through the same method. Payload: the organization, `change`, previous / current `{ state, plan_public_id }`, the current `features`, `change_key` (the check's findings only, R52). The app's handler (`instagram-plan-change.event-handlers.ts`, registered by the app container in both processes) enqueues its `plan-change` task (WC-38). A change no user made also writes one `billing.plan_state.changed` audit row (owner 2026-11-26, P366): the Stripe webhook's (`metadata.source` `stripe`, `stripe_event_id`) and the plan-state check's (`source` `system`, once per `change_key`), declared actor-less (`anonymousActor`, as Meta's callbacks), with the change and previous / current `{ state, plan_public_id }` — `subscription-plan-state-audit.util.ts`, through the audit service late-wired by `wirePlanStateAudit`. A user's route is audited by its controller (BL10).

## External integrations

- **Stripe** — wrapped by [src/infrastructure/payment/stripe.client.ts](src/infrastructure/payment/stripe.client.ts) with circuit breaker + Sentry instrumentation.

## Failure modes

- **Stripe API failure on a user-initiated mutation (`create` / `cancel` / `resume`)** → the provider adapter is **fail-closed**: it logs and throws `ServiceUnavailableError` (503, `errors:paymentProviderUnavailable`) *before* any local write, so subscription state in DB is unchanged (no row created, no `cancel_at_period_end` / `status` flip). The Stripe webhook reconciles once Stripe recovers.
- **Stripe `Idempotency-Key` reuse with different payload** → Stripe returns 400; we surface as 400 to the client.
- **Webhook event timestamp older than the row** → service rejects the change (logs at info), Stripe retry will eventually pass with the latest event.

## Policy constants

- `TRIAL_NOTICE_DAYS = [3, 1]` (for a trial started before release 1), `PLAN_STATE_CHECK_MINUTES = 15`, `PLAN_STATE_CHECK_GRACE_END_LOOKBACK_DAYS = 7`, `STRIPE_SUBSCRIPTION_QUANTITY = 1` (`subscription.constants.ts`)
- `IDEMPOTENCY_RESPONSE_CACHE_TTL_SECONDS = 86 400`
