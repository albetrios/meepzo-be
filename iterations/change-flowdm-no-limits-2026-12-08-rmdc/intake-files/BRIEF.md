# Brief — Remove the DM, account and seat limits and the free trial; set the plan features and plan text to the owner's decisions

<!--
Source: 2026-12-08_flowdm-plan-v5_developer-b.md § 5 (B1 · change-flowdm-no-limits), which cites
2026-12-08_flowdm-backend-changes_v18.md decisions D1–D5, D9–D11, #6, #2 and 2A-*. Backend only.
-->

## What changes

FlowDM stops limiting how much a workspace can do. Plans differ only by feature switches and support.

1. **No DM limit (D1).** DMs are still counted every month, but nothing ever blocks on the count:
   sending, the fast / slow / broadcast lanes, broadcasts, failed-message retries, worker jobs and
   automation go-live all stop checking a monthly DM limit. The month-limit notices and the
   `direct_message_limit` notification kind go. The usage read returns how many DMs were used, with
   no limit and no "nearly" or "reached" states. `message_month_limit` leaves plans and entitlements.
2. **Go-live and resume have no month check (#6, 2A-J6).** They no longer refuse with
   `month_limit_reached` / `resets_on`.
3. **No connected-account limit (D2).** `channel_accounts_max` (1 / 3 / 10) and the account-cap check
   on connect go, and so does the downgrade "keep these accounts" picker.
4. **Creator unlocks only three features (D3).** Creator unlocks collecting an email or a phone
   (`email_ask`, `phone_ask`) and `reply_like_person`. Every plan, Free included, gets
   `multiple_public_reply_lines`, `message_versions`, `past_comments` and `extra_delay`.
5. **Free gets reply lines and versions (#2, 2A-C2, 2A-D3, 2A-E3, 2A-J15).** Delivered by item 4.
6. **Audit log only for Studio (D4).** A new `audit_log` feature switch, on for Studio only, gates the
   organization's audit-log list.
7. **No trial (D5).** No 7-day paid trial, no `is_trial` on starting a subscription, no
   one-trial-per-account record, no trial-ending notification.
8. **No seat code (D9).** Seats are already unlimited. The `seat_limit_reached` refusal, the seat
   quantity sync to the payment provider and the seat re-check on member reactivate / restore go.
9. **Plan text and seed (D11).** Plan feature lists match the prototype: Free / Creator $29 ($23 a
   month billed yearly) / Studio $79 ($63 a month billed yearly). No limits in the feature text.

## Why

The product moves to "no limits": a creator should never be stopped mid-conversation by a DM,
account or seat count, and a trial is no longer offered. Plans are sold on features (and support)
only, which makes them simpler to explain and removes a class of refusals and notices.

## Affected screens, entities and routes

- Screens: none in this repository (backend only). The pricing, billing, usage and connect-account
  screens read the changed fields.
- Entities: plan (features, feature text), plan feature switch / entitlement (incl. overrides),
  subscription (trial, seats, change plan), trial record (one per account), channel account (cap),
  membership (seat re-check), monthly DM count (kept), notification kinds `direct_message_limit`,
  `billing.trial_ending`, `billing.plan_choice_required` (check), `billing.usage_threshold`.
- Routes: `GET /app/usage`; broadcast send; failed-message retry on contacts and automations;
  automation go-live and resume; channel connect; `POST /billing/subscriptions` (`is_trial`);
  subscription change plan (`keep_channel_account_…`); membership reactivate / restore;
  `GET /tenancy/organization/audit-logs`; the plan list (features, text).

## Rules

- Keep counting DMs every month; never block on the count.
- Remove every reader of the DM limit **before** deleting `message_month_limit` from plans.
- In Developer A's folders (automation, automation-outcome, instagram-webhook, instagram-sending,
  instagram-conversation, instagram-account, health-problem, channel-account, channel-connection,
  upload, notify, `notification.constants.ts`) only **delete** lines; add nothing. Tell Developer A
  first. Never change `automation.validator.ts`.
- Feature switches change in plan settings only, so the existing `plan_lacks_feature` refusal keeps
  working unchanged. The "at least 3 reply lines" rule stays (Developer A's).
- Keep unchanged (D10): permission names `automation:create` / `update` / `delete`; 409 for go-live
  failures and for DMs outside 24 h; account statuses `connected` / `error` / `revoked`; the token
  check job. D8: notification kinds the frontend uses stay unchanged.
- Owner decisions taken at planning: what happens to workspaces on a trial today; whether the old
  month-limit emails, notices and the DM-limit notification kind are removed; the final plan feature
  text; the period the usage read counts.

## Acceptance criteria

- [ ] No DM, account or seat limit is left: a search for `message_month_limit`, `channel_accounts_max`
      and `seat_limit` finds only history (migrations, frozen iterations).
- [ ] Sending, broadcasts, retries, worker jobs, go-live and resume never refuse because of a monthly
      DM count; DMs are still counted.
- [ ] The usage read returns the DMs used, with no limit and no "nearly" / "reached" state.
- [ ] Connecting an account is never refused for a count; changing plan takes no account picker.
- [ ] No trial: starting a subscription takes no trial, and no trial record or trial-ending
      notification is created.
- [ ] No seat refusal, no seat quantity sync, no seat re-check on reactivate / restore.
- [ ] Free and Creator switches match D3: every plan has `multiple_public_reply_lines`,
      `message_versions`, `past_comments`, `extra_delay`; only `email_ask`, `phone_ask`,
      `reply_like_person` stay behind Creator.
- [ ] The audit-log list is refused for Free and Creator and allowed for Studio.
- [ ] The dead notification kinds are removed (per the owner's decision).
- [ ] Plan feature text and seed match the prototype, with no limits in the text.
- [ ] In Developer A's files only lines were deleted.
- [ ] Tests, `docs/routes.txt` and locale keys are updated.

## Out of scope

- Prices per currency (INR / USD), the monthly ↔ yearly switch and team fixes (B4).
- The "untested" list (Developer A, A2 / A3).
- Any change to `automation.validator.ts` or the "at least 3 reply lines" rule.
- Sign-in (B2) and Audience (B3) work.
- The frontend.
