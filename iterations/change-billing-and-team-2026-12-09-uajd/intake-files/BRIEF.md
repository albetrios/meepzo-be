# Brief — Prices per currency (INR in India, USD elsewhere), the monthly ↔ yearly switch with a price preview, and team fixes

<!--
Source: 2026-12-08_flowdm-plan-v5_developer-b.md § 8 (B4 · change-billing-and-team), which cites
2026-12-08_flowdm-backend-changes_v18.md items A21, A22, A23, A24 and D12. Backend only.
Context: change-flowdm-no-limits-2026-12-08-rmdc (B1, frozen) — decision D8 (the frontend owns the
plan feature text; prices Creator $29 / $23 a month yearly, Studio $79 / $63 a month yearly) and its
Standing deviations. This iteration builds on B1's branch (feat/flowdm-no-limits).
-->

## What changes

1. **Prices per currency (A21).** A plan has one price per currency (INR, USD) and per billing
   interval (monthly, yearly), each tied to its own payment-provider price. A workspace pays in
   **INR when it is in India and USD everywhere else**. Today plans carry one USD price while
   workspaces can be pinned to INR, so the two do not match. The plan list shows each workspace the
   prices in its own currency, for both intervals.
2. **Monthly ↔ yearly switch (A22).** Changing plan also lets a workspace change its billing interval
   (monthly → yearly, yearly → monthly), on the same plan or together with a plan change. A new
   **price preview** shows, before confirming, what the workspace will pay: the amount due now (if
   any), the new recurring price, the currency and when the change takes effect.
3. **No changing your own role (A23).** A member cannot change their own role. Another member with
   the right permission can.
4. **Last seen (A24).** The member list shows when each member was last active. Activity is recorded
   when a member's sign-in is refreshed, at most once in a while (throttled), never on every request.
5. **Read-only for lapsed plans in production (D12).** The existing read-only mode for workspaces
   whose paid plan lapsed is switched on in production. Configuration only; no code change.

## Why

Indian creators see and pay prices in rupees, at prices set for India, instead of a dollar price
converted by their bank. Yearly billing gives a discount (about 20 %) and must be reachable from the
same change-plan flow, with no surprise charges: the preview says the amount first. The team fixes
close a self-promotion hole (a member raising their own role), give owners a "last seen" signal to
tidy up inactive members, and turn on the agreed lapsed-plan behaviour in production.

## Affected screens, entities and routes

- Screens: billing › plans (prices per interval, in the workspace currency) · billing › change plan
  (interval switch + preview) · settings › team (member list: last seen; role change)
- Entities: plan, plan price (per currency × interval), subscription (its interval and currency),
  billing account / organization (its currency), membership (last seen), session (activity time)
- Routes: the plan list, subscription create, subscription change-plan, a new change-plan price
  preview, the member list, the member role change

## Rules

- **Currency is fixed per workspace**: the payment provider bills one customer in one currency, so
  once a workspace has paid its currency never changes (India → INR, else USD).
- **India** is decided from the best signal the platform holds (owner decision at planning); when no
  signal exists, the workspace is USD.
- Every paid plan has all four prices (INR monthly, INR yearly, USD monthly, USD yearly). Free has no
  price. A price the provider does not know cannot be offered.
- INR prices (owner's numbers, v18 proposal): Creator ₹2,499 a month or ₹1,999 a month billed yearly;
  Studio set by the owner. USD stays Creator $29 / $23, Studio $79 / $63.
- **Interval switch**: monthly → yearly takes effect now and charges the prorated difference now;
  yearly → monthly takes effect at the end of the paid year (no refund). The preview says which.
- Choosing the current plan and the current interval again takes back a scheduled change, as today.
- The preview changes nothing and charges nothing; it is safe to call many times.
- **Own role**: refused with a clear reason; changing another member's role is unchanged, and so are
  the owner rules.
- **Last seen**: written at most once per throttle window per member; shown as a time or "never";
  only members of the same workspace see it.
- Existing workspaces keep paying what they pay today until they change plan or interval.

## Acceptance criteria

- [ ] A workspace in India sees INR prices (monthly and yearly) in the plan list; any other sees USD.
- [ ] Subscribing charges the price for the workspace's currency and the chosen interval.
- [ ] A paying workspace's currency does not change when it changes plan or interval.
- [ ] Change plan accepts the interval; monthly → yearly is immediate and prorated; yearly → monthly
      is scheduled for the end of the paid year.
- [ ] The preview returns the amount due now, the new recurring price, the currency and the
      effective date, and changes nothing.
- [ ] Choosing the current plan and interval again takes back a scheduled change, as today.
- [ ] A member trying to change their own role is refused; changing another member's role still works.
- [ ] The member list shows each member's last-seen time (or none), written on sign-in refresh at
      most once per throttle window.
- [ ] The lapsed-plan read-only switch is on for production in the environment manifest and the
      hosted environment.

## Out of scope

- Plan feature text (the frontend owns it — B1 decision D8).
- Taxes and invoices beyond what the payment provider already produces.
- Moving existing subscriptions to a new currency or interval on their own.
- Currencies other than INR and USD.
- B1's release-2 items (RL2-*): the stored limit keys, the trial leftovers, `included_seats`.
