# Pending and deferred — change-billing-and-team

Written before the freeze (be-kickoff-iteration › Parallel lanes rule 14): nothing open is lost.
Times are IST (Asia/Kolkata).

## 1. Owner questions still open

| # | Question | What was built meanwhile | Decision |
| --- | --- | --- | --- |
| Q1 | Confirm the INR prices: Creator ₹2,499 a month / ₹1,999 a month billed yearly (₹23,988 a year); **Studio ₹6,799 / ₹5,399 a month billed yearly (₹64,788 a year)** — Studio was derived by Claude from v18's Creator rule (same ₹86.17 per dollar, same 20 % yearly discount) | The four INR rows are in the R1 migration and the reference seed, pinned together by `plan-catalog-migration.unit.test.ts`. A different price is a new migration that updates `billing.plan_prices` | D2 (AMBER) |
| Q2 | Is "the country the workspace was created from" the right signal for INR? A billing address would be stronger but needs an address flow | Built as decided: the offline IP-to-place lookup at creation; unknown → USD | D3 |
| Q3 | Do we want a support route to change a workspace's currency before its first payment? | None: the currency is fixed at creation; a wrong country is a support fix in the database | D4 (AMBER) |
| Q4 | "Last seen" stays up to ~15 min old while a user is active (refresh is the only writer, D12; access tokens live 15 min). The requirement wording says 5 min. Is 15 min fine, or should another call (for example `GET /users/me`) also write it? | Built as designed: refresh only, at most one write per 5 min (AC-11 met); a Standing deviation | R5-b |
| Q5 | A workspace that ever had a Stripe subscription stays USD, even if that subscription was cancelled before any payment (D5 "any status"; raised by the verifier). Keep it, or let such a workspace follow the owner's country? | Built as decided: USD for good | D5 |

## 2. Deploy steps (the owner's, in this order)

| # | When | Step | Why |
| --- | --- | --- | --- |
| S1 | Before the deploy | On each hosted database, check `SELECT name, currency FROM billing.plans;` — every plan row must be `USD` or `INR`, every Creator and Studio row `USD`, and Creator and Studio must exist by exactly those names (the verifier's edge case 3) | The R1 migration copies each plan's prices under the plan's own currency and then adds INR rows for Creator and Studio; a plan stored as INR would stop the migration on the plan + currency + cycle unique index |
| S2 | After the deploy | Create the INR prices in Stripe (Creator and Studio, monthly and yearly) and run the catalog sync so `billing.plan_prices.stripe_price_id` is filled for the INR rows | The INR rows ship without a provider price: until then an INR workspace's subscribe answers 422 `plan_not_available_for_billing_cycle` |
| S3 | First sandbox catalog sync | Expect new USD prices to be created once | R1 adds the currency to the Stripe lookup key, so the old keys no longer match |
| S4 | At the deploy | Production read-only for lapsed plans: set `LAPSED_PLAN_READ_ONLY_ENABLED=true` in the gitignored production env file (the GitHub Variables half), then `pnpm github:sync production --dry-run`, check the diff, then `pnpm github:sync production` | R6 wrote the runbook and the launch-checklist item; Claude does not write hosted settings (D13) |

## 3. Deferred work

| # | Item | Where it goes |
| --- | --- | --- |
| F1 | Drop the old single price columns of `billing.plans` (`price_monthly`, `price_yearly`, `stripe_price_monthly_id`, `stripe_price_yearly_id`, `currency`) — stored, no longer read since R1 | release 2, once every reader has shipped (D1) |
| F2 | The smoke tests fail in `smokeLogin`'s Redis call ("Stream isn't writeable and enableOfflineQueue options is false"); it fails the same on the branch without this iteration and in the auth smoke test | a separate `fix` iteration or a small PR on the smoke helper |
| F4 | The Stripe contract test "snapshot connection reset remains visible without an unbounded SDK retry" fails (`ERR_NOCK_NO_MATCH` where a `StripeConnectionError` is expected: a second request is made). It fails the same at 512212c (before R1) and 6992a38 (before R2) with the lockfile packages | a separate `fix` iteration on `retrieveStripeSubscriptionSnapshot` or its contract test |
| F5 | Drop R3's expand-phase trigger and its function (it clears `scheduled_billing_cycle` with `scheduled_plan_id` while the previous release still runs) — the contract phase | the release after this one ships everywhere |
| F6 | R3 follow-ups: `billing_cycle` in the audit metadata of `billing.subscription.change_plan`; refresh the captured `routes:examples`; the point-in-time `authorization-coverage-gaps.md`; the 422 wording "for your subscription's billing cycle" pinned by `subscription-refusals.integration.test.ts` | the next billing iteration |
| F7 | The subscription's top-level `billing_cycle` is upper-case (`MONTHLY`) while every other cycle on the wire is lower-case (requests, `prices[]`, `scheduled_change`, the preview) — older; changing it breaks the frontend | a coordinated change with meepzo-fe (new API major or an additive field) |
| F8 | Older risk seen in R3: after a monthly → yearly swap the local write stamps the sync watermark after the Stripe call, so a provider event from an earlier second is dropped as stale and `current_period_end` can lag until the next event | a separate `fix` iteration on the webhook watermark |
| F9 | R5 follow-ups: seeded users show `last_active_at` null until their first refresh (seed a value if the demo needs it); refresh the captured `routes:examples` for the membership routes; tell webhook consumers that `membership.*` payloads now carry `user.last_active_at` (additive) | next billing/team iteration; the webhook note in the release notes |
| F10 | Subscribe's `compensateFailedCreate` + a same-key retry may have the replay shape RV-1 fixed for change-plan (review RV-4; the reviewer did not trace it and this iteration does not change it) | a separate `fix` iteration on subscribe idempotency |
| F11 | The change-plan Redis lock lives 20 s and is never renewed, while an upgrade can make up to six Stripe calls (release, swap, and RV-1's re-apply each retrieve + update) at the client's 30 s timeout × 3 attempts: on a slow Stripe day the lock can expire mid-change (production-hardening review) | a `fix` iteration: renew the lock while held or size it from the call budget, and cap the change-plan calls (`maxNetworkRetries: 0` + an abort budget) |
| F12 | The change preview shares the mutation rate-limit preset (100 a minute per organization + member) and makes two Stripe calls; a scripted burst by many members could trip the shared Stripe circuit (production-hardening review) | a preview preset keyed by organization only, or a one-minute cache per subscription + price |
| F13 | `POST /auth/refresh` awaits the last-seen write after the rotation commits; under heavy pool or lock pressure (10 s acquire + 3 s lock) a client that gives up loses the new refresh secret, and its next refresh reads as reuse (production-hardening review) | a `fix` iteration: write it without awaiting, or under a short time cap, with tests that wait for the write |
| F14 | The sandbox catalog sync (`pnpm db:seed:stripe-catalog`) still overwrites a price row's Stripe price id when an amount changes; with RV-8 the table can keep history, so the sync could switch the old row off and add a new one instead. A production price-change flow does not exist yet | release 2, with the price-change admin flow |
| F15 | A monthly → yearly change on a card that needs 3-D Secure (likely most Indian cards for a yearly amount — RBI's extra-factor rule; unverified) is refused, changing nothing (RV-5: Stripe's `error_if_incomplete`; the exact error Stripe returns for 3-D Secure is unverified); letting the customer confirm needs `pending_if_incomplete` plus a client confirm step (a route change) | with meepzo-fe, before INR prices get Stripe prices (S2) |
| F16 | The verifier's untested edge cases: the change preview while a Stripe schedule is attached (a pending move down) — change-plan releases the schedule first, the preview asks Stripe about the subscription as it is, and how Stripe answers is unverified: check in the sandbox, then release or pass the schedule; the webhook applying a schedule that changes both plan and interval (only the same-plan case is tested end to end); two refreshes at the same moment (safe by Postgres re-checking the guarded UPDATE, not tested) | the next billing iteration; the preview check before INR goes live |
| F3 | Chaos tests were not run (Toxiproxy is not running in this environment); R1 picked 8 | the PR's CI chaos lane |

## 4. Sibling repository (meepzo-fe)

| # | Screen work | Routes |
| --- | --- | --- |
| W1 | Plans page reads `prices[]` (currency × interval) instead of the single price fields | PL1, PL2 |
| W2 | The workspace's `currency` (INR or USD) picks which prices to show | OR1 |
| W3 | Monthly ↔ yearly switch with the price preview before confirming | SB2, SB3 |
| W4 | Members: the own-role refusal reason `own_role_fixed`; "last seen" from `user.last_active_at` | MB1, MB2 |

The route details for the frontend are in `plans/frontend-route-map.md`.
