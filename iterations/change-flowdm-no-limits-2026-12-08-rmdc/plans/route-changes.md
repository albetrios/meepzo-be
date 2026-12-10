# Route changes — change-flowdm-no-limits-2026-12-08-rmdc

Iteration `change-flowdm-no-limits-2026-12-08-rmdc` · MODE initial (Baseline none) · Intake `brief`,
hash `2b4577f1a75b` · 2026-12-08 · **release 1 of 2** (D12).

Proposals: kickoff confirms each route when it builds it and records any change in `AS-BUILT.md`; the
built truth is `docs/routes.txt`. Paths are under `/api/v1`. B1 adds no route. Every change below
**removes** a limit, a trial or a seat field, refusal or check.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Billing — plans | 0 | 2 | 0 |
| Billing — entitlements | 0 | 3 | 0 |
| Billing — subscriptions | 0 | 6 | 0 |
| Billing — Stripe webhook | 0 | 1 | 0 |
| Auth — organization context | 0 | 3 | 0 |
| Tenancy — memberships | 0 | 6 | 0 |
| Tenancy — audit log | 0 | 0 (release 2) | 0 |
| App — channel connections | 0 | 4 | 0 |
| App — channel accounts | 0 | 5 | 1 |
| App — Instagram sending | 0 | 2 | 0 |
| App — automations | 0 | 2 | 0 |
| App — broadcasts | 0 | 1 | 0 |
| App — contacts | 0 | 1 | 0 |
| Users — notification preferences | 0 | 2 | 0 |
| **Total** | **0** | **38** | **1** |

## Billing — plans

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED — `features` drops `message_month_limit` and `channel_accounts_max`; Free shows the 4 switches on | GET | `/billing/plans` | public | listPlans | `BRIEF.md:12`, `:19`, `:21`; D13 | R1 part: Free's 4 switches on, `features.feature_switches.audit_log` (AS-BUILT R1); R2 part: `message_month_limit` dropped from `features` (AS-BUILT R2); R3 part: `GET /billing/plans` — `channel_accounts_max` dropped from `features` (AS-BUILT R3) |
| RC-2 | CHANGED — as RC-1 | GET | `/billing/plans/{plan_id}` | public | getPlan | `BRIEF.md:12`, `:19`, `:21`; D13 | R1 part: as RC-1 (AS-BUILT R1); R2 part: as RC-1 (AS-BUILT R2); R3 part: `GET /billing/plans/{plan_id}` — as RC-1 (AS-BUILT R3) |

## Billing — entitlements

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED — drops `features.message_month_limit`, `features.channel_accounts_max`, `limits.direct_messages.limit`, `limits.channel_accounts`, `limits.seats` and their `sources`; keeps `limits.direct_messages.used` + `resets_on`; adds the `audit_log` switch (off) | GET | `/billing/entitlements` | subscription · read | readEntitlements | `BRIEF.md:12`, `:19`, `:25`, `:29`; D9, D26 | R1 part: `features.feature_switches.audit_log`, `sources.audit_log` (AS-BUILT R1); R2 part: `message_month_limit` out of features, sources and overrides; `limits.direct_messages` = `{used, resets_on}` (AS-BUILT R2); R3 part: `GET /billing/entitlements` — `channel_accounts_max` out of features, sources and overrides; `limits.channel_accounts` = `{used}` (AS-BUILT R3); R4 part: `GET /billing/entitlements` — `limits.seats` and `sources.seats` gone (AS-BUILT R4) |
| RC-4 | CHANGED — no override listed under the two removed limit keys (soft-deleted) | GET | `/billing/entitlement-overrides` | role · super_admin | listEntitlementOverrides | D12, D23 | R1: limit-key rows soft-deleted by migration `20261208175603` (AS-BUILT R1) |
| RC-5 | CHANGED — refuses the keys `message_month_limit`, `channel_accounts_max`; accepts `audit_log` | POST | `/billing/entitlement-overrides` | role · super_admin | createEntitlementOverride | D16, D26 | R1 part: accepts `audit_log` (AS-BUILT R1); R2 part: `message_month_limit` refused 400 on `body.key` (AS-BUILT R2); R3 part: `POST /billing/entitlement-overrides` — `channel_accounts_max` refused 400 on `body.key`; `value` boolean only (AS-BUILT R3) |

## Billing — subscriptions

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED — `is_trial` accepted and ignored; never starts a trial; one Stripe seat; answer drops `seats_total`, `seats_used` and keeps `is_trial` (false for every new subscription — routes-final § 3.6) | POST | `/billing/subscriptions` | subscription · manage | createSubscription | `BRIEF.md:27`, `:29`; D6, D13, D15 | R4 part: `POST /billing/subscriptions` — Stripe quantity `STRIPE_SUBSCRIPTION_QUANTITY` (1); no `seats_total` / `seats_used`; no seat sync after (AS-BUILT R4); R6 part: `POST /billing/subscriptions` — `is_trial` accepted and ignored (shape check kept, a malformed value `400`); no Stripe trial, no trial record, no `409 trial_already_used` / `422 plan_has_no_trial`; `ACTIVE` when made without Stripe; audited `billing.subscription.create`; the answer keeps `is_trial` (false for a new row, routes-final § 3.6) (AS-BUILT R6) |
| RC-7 | CHANGED — `keep_channel_account_ids` accepted and ignored; a move down keeps every account; a scheduled change carries one seat | POST | `/billing/subscriptions/{subscription_id}/change-plan` | subscription · manage | changePlan | `BRIEF.md:19`; D13, D15 | R3 part: `POST /billing/subscriptions/{subscription_id}/change-plan` — `keep_channel_account_ids` shape-checked and ignored, no service `400`; `downgrade_keep` written `null` (AS-BUILT R3); R4 part: `POST /billing/subscriptions/{subscription_id}/change-plan` — a scheduled change's phase 2 bills quantity 1; no seat sync; no seat fields (AS-BUILT R4) |
| RC-8 | CHANGED — answer drops `seats_total`, `seats_used`, `scheduled_change.keep_channel_account_ids`; keeps `is_trial` (true only for a trial started before release 1 — routes-final § 3.6) | GET | `/billing/subscriptions` | subscription · read | listSubscriptions | D13 | R3 part: `GET /billing/subscriptions` — `scheduled_change` = `{plan_id, change_at}`, no `keep_channel_account_ids` (AS-BUILT R3); R4 part: `GET /billing/subscriptions` — no `seats_total`, `seats_used` (AS-BUILT R4) |
| RC-9 | CHANGED — as RC-8 | GET | `/billing/subscriptions/{subscription_id}` | subscription · read | getSubscription | D13 | R3 part: `GET /billing/subscriptions/{subscription_id}` — as RC-8 (AS-BUILT R3); R4 part: `GET /billing/subscriptions/{subscription_id}` — as RC-8 (AS-BUILT R4) |
| RC-10 | CHANGED — as RC-8 | POST | `/billing/subscriptions/{subscription_id}/cancel` | subscription · manage | cancelSubscription | D13 | R3 part: `POST /billing/subscriptions/{subscription_id}/cancel` — as RC-8 (AS-BUILT R3); R4 part: `POST /billing/subscriptions/{subscription_id}/cancel` — as RC-8 (AS-BUILT R4) |
| RC-11 | CHANGED — as RC-8 | POST | `/billing/subscriptions/{subscription_id}/resume` | subscription · manage | resumeSubscription | D13 | R3 part: `POST /billing/subscriptions/{subscription_id}/resume` — as RC-8 (AS-BUILT R3); R4 part: `POST /billing/subscriptions/{subscription_id}/resume` — as RC-8 (AS-BUILT R4) |

## Billing — Stripe webhook

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-37 | CHANGED — Stripe-sent; a move down passes no kept accounts and the seat quantity is no longer copied; the answer to Stripe is unchanged | POST | `/billing/webhook` | public (Stripe signature) | handleWebhook | `BRIEF.md:20`, `:29`; D13, D15 | R3 part: `POST /billing/webhook` — the plan-change event carries no kept accounts; `downgrade_keep` not read, still cleared on the flip (AS-BUILT R3); R4 part: `POST /billing/webhook` — the item quantity is not read and `seats` not written (AS-BUILT R4) |

## Auth — organization context

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-12 | CHANGED — `plan_access.features` drops the two limit keys (`trial_ends_at` stays until release 2) | GET | `/auth/me/context` | signed in | readContext | D13, D6 | R1 part: `plan_access.features.feature_switches.audit_log` (AS-BUILT R1); R2 part: `plan_access.features` without `message_month_limit` (AS-BUILT R2); R3 part: `GET /auth/me/context` — `plan_access.features` without `channel_accounts_max` (AS-BUILT R3) |
| RC-13 | CHANGED — as RC-12 | POST | `/auth/switch-to-organization` | signed in | switchToOrganization | D13 | R1 part: as RC-12 (AS-BUILT R1); R2 part: as RC-12 (AS-BUILT R2); R3 part: `POST /auth/switch-to-organization` — as RC-12 (AS-BUILT R3) |
| RC-14 | CHANGED — as RC-12 | POST | `/auth/switch-to-personal` | signed in | switchToPersonal | D13 | R1 part: as RC-12 (AS-BUILT R1); R2 part: as RC-12 (AS-BUILT R2); R3 part: `POST /auth/switch-to-personal` — as RC-12 (AS-BUILT R3) |

## Tenancy — memberships

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-15 | CHANGED — never refused for a seat count; no seat sync after; plan gate `open` | POST | `/tenancy/organization/memberships` | membership · create | inviteMember | `BRIEF.md:29`; D15 | `POST /tenancy/organization/memberships` — no seat check, no seat sync; plan gate `{ open: TEAM }` (AS-BUILT R4) |
| RC-16 | CHANGED — reactivating a member is never refused for a seat count | PATCH | `/tenancy/organization/memberships/{membership_id}` | membership · update | updateMembership | `BRIEF.md:29` | `PATCH /tenancy/organization/memberships/{membership_id}` — no seat check on `suspended → active`, no seat sync; plan gate `{ open: TEAM }` (AS-BUILT R4) |
| RC-17 | CHANGED — restoring a member is never refused for a seat count | POST | `/tenancy/organization/memberships/{membership_id}/restore` | membership · delete | restoreMembership | `BRIEF.md:29` | `POST /tenancy/organization/memberships/{membership_id}/restore` — no seat check, no seat sync; plan gate `{ open: TEAM }`; description without "no free seat" (AS-BUILT R4) |
| RC-38 | CHANGED — wording only: its plan-gate reason no longer mentions seats; nothing changes for the client | POST | `/tenancy/organization/memberships/{membership_id}/invitation/resend` | membership · update | resendInvitation | `BRIEF.md:29` | `POST /tenancy/organization/memberships/{membership_id}/invitation/resend` — open reason `PLAN_GATE_OPEN_REASON.TEAM` (AS-BUILT R4) |
| RC-39 | CHANGED — wording only: its plan-gate reason no longer mentions seats; nothing changes for the client | POST | `/tenancy/membership-invitations/{membership_invitation_id}/accept` | signed in | acceptMembershipInvitation | `BRIEF.md:29` | `POST /tenancy/membership-invitations/{membership_invitation_id}/accept` — open reason `PLAN_GATE_OPEN_REASON.TEAM` (AS-BUILT R4) |
| RC-40 | CHANGED — wording only: its description no longer says declining frees a seat; nothing changes for the client | POST | `/tenancy/membership-invitations/{membership_invitation_id}/decline` | signed in | declineMembershipInvitation | `BRIEF.md:29` | `POST /tenancy/membership-invitations/{membership_invitation_id}/decline` — description without "which frees its seat" (AS-BUILT R4) |

## Tenancy — audit log

No change in release 1; **RC-18** is reserved for it. **Release 2** (D26): `GET /tenancy/organization/audit-logs` (audit-log · read) is
refused with `plan_lacks_feature` (`feature: audit_log`) for team workspaces on Free and Creator; Studio,
personal workspaces and a granted override keep it (D16). The design is in `routes-final.md` § 6.

## App — channel connections

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-19 | CHANGED — never refused for an account count; answer drops `plan_room`; plan gate `open` | POST | `/app/social/channel-connections/{channel_connection_id}/accounts` | channel-account · manage | pickAccounts | `BRIEF.md:19` | `POST /app/social/channel-connections/{channel_connection_id}/accounts` — no count, no `409 plan_account_limit`, no `plan_room`; plan gate `open` (AS-BUILT R3) |
| RC-20 | CHANGED — answer drops `plan_room` | POST | `/app/social/channel-connections/{provider}/callback` | channel-account · manage | completeConnection | `BRIEF.md:19`; D13 | `POST /app/social/channel-connections/{provider}/callback` — no `plan_room`; open reason reworded (AS-BUILT R3) |
| RC-21 | CHANGED — `meta.plan_room` dropped | GET | `/app/social/channel-connections/{channel_connection_id}/shared-assets` | channel-account · read | listSharedAssets | D13 | `GET /app/social/channel-connections/{channel_connection_id}/shared-assets` — `meta` = `{is_complete}` (AS-BUILT R3) |
| RC-22 | CHANGED — answer drops `plan_room` | GET | `/app/social/channel-connections/{provider}/connect-options` | channel-account · read | readConnectOptions | D13 | `GET /app/social/channel-connections/{provider}/connect-options` — no `plan_room` (AS-BUILT R3) |

## App — channel accounts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-23 | **REMOVED** — no account is held back by a count, so there is nothing to swap in | POST | `/app/social/channel-accounts/{channel_account_id}/activate` | channel-account · manage | activateAccount | `BRIEF.md:19`; D13 | removed (AS-BUILT R3) |
| RC-24 | CHANGED — answer drops `is_in_plan`; `plan_stop_reason` is never `plan_downgrade` or `plan_limit` | GET | `/app/social/channel-accounts` | channel-account · read | listAccounts | D13, D21 | R2 part: nothing writes `plan_limit`; held lanes drain at the next month wake (AS-BUILT R2); R3 part: `GET /app/social/channel-accounts` — no `is_in_plan`; nothing writes `plan_downgrade` (AS-BUILT R3); R2 part: nothing writes `plan_limit`; held lanes drain at the next month wake (AS-BUILT R2); R7 part: `GET /app/social/channel-accounts` — an account still held by `plan_downgrade` is released by `repair-plan-stops` within 15 minutes (AS-BUILT R7) |
| RC-25 | CHANGED — as RC-24 | GET | `/app/social/channel-accounts/{channel_account_id}` | channel-account · read | getAccount | D13, D21 | R2 part: as RC-24 (AS-BUILT R2); R3 part: `GET /app/social/channel-accounts/{channel_account_id}` — as RC-24 (AS-BUILT R3); R2 part: as RC-24 (AS-BUILT R2); R7 part: `GET /app/social/channel-accounts/{channel_account_id}` — as RC-24 (AS-BUILT R7) |
| RC-26 | CHANGED — as RC-24 | POST | `/app/social/channel-accounts/{channel_account_id}/pause` | channel-account · manage | pauseAccount | D13 | R2 part: as RC-24 (AS-BUILT R2); R3 part: `POST /app/social/channel-accounts/{channel_account_id}/pause` — as RC-24 (AS-BUILT R3); R2 part: as RC-24 (AS-BUILT R2); R7 part: `POST /app/social/channel-accounts/{channel_account_id}/pause` — as RC-24 (AS-BUILT R7) |
| RC-27 | CHANGED — as RC-24 | POST | `/app/social/channel-accounts/{channel_account_id}/resume` | channel-account · manage | resumeAccount | D13 | R2 part: as RC-24 (AS-BUILT R2); R3 part: `POST /app/social/channel-accounts/{channel_account_id}/resume` — as RC-24; open reason reworded (AS-BUILT R3); R2 part: as RC-24 (AS-BUILT R2); R7 part: `POST /app/social/channel-accounts/{channel_account_id}/resume` — as RC-24 (AS-BUILT R7) |
| RC-28 | CHANGED — no new `plan_limit` or `plan_downgrade` blocker arises (nothing writes them); a stored one still shows, with fix `none` (routes-final CA6, D28) | GET | `/app/social/channel-accounts/{channel_account_id}/capabilities` | channel-account · read | readCapabilities | `BRIEF.md:12`, `:19` | `GET /app/social/channel-accounts/{channel_account_id}/capabilities` — `plan_limit`, `plan_downgrade` blockers kept with fix `none` (CA6, D28) (AS-BUILT R3); R7 part: `GET /app/social/channel-accounts/{channel_account_id}/capabilities` — the `plan_downgrade` / `plan_limit` blockers leave once the two sweeps release the holds (AS-BUILT R7) (R3's part — fix `none` — goes in with R3's record) |

## App — Instagram sending

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-29 | CHANGED — `plan_stop.reason` is never `plan_limit` or `plan_downgrade` | GET | `/app/social/instagram/accounts/{channel_account_id}/sending-status` | instagram-account · read | readSendingStatus | `BRIEF.md:12`; D21 | R2 part: `plan_stop.reason` never newly `plan_limit` (AS-BUILT R2); R3 part: `GET /app/social/instagram/accounts/{channel_account_id}/sending-status` — `plan_stop.reason` never newly `plan_downgrade` (AS-BUILT R3); R2 part: `plan_stop.reason` never newly `plan_limit` (AS-BUILT R2); R7 part: `GET /app/social/instagram/accounts/{channel_account_id}/sending-status` — never `plan_downgrade` once `repair-plan-stops` released the holds (AS-BUILT R7) |
| RC-30 | CHANGED — `direct_messages` keeps `used` + `resets_on`, drops `limit` and `state`; notices drop `direct_message_limit_nearly` / `_reached`; `channel_accounts` drops `maximum` | GET | `/app/usage` | organization · read | readUsage | `BRIEF.md:12`, `:48`; D9, D13 | R2 part: `direct_messages` = `{used, resets_on}`, no limit notices; `channel_accounts.maximum` stays to R3 (AS-BUILT R2); R3 part: `GET /app/usage` — `channel_accounts` = `{used}`, `maximum` dropped (AS-BUILT R3) |

## App — automations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-31 | CHANGED — go-live (also resume) never answers the `month_limit_reached` item or `resets_on`; other go-live checks stay | POST | `/app/automations/{automation_id}/go-live` | automation · update | goLive | `BRIEF.md:17` | R2: no `month_limit_reached` item, no `resets_on` (AS-BUILT R2) |
| RC-32 | CHANGED — plan gate declaration `open` (it was only the month limit); nothing changes for the client | POST | `/app/automations/{automation_id}/failed-messages/retry` | automation · update | retryFailedMessages | `BRIEF.md:12` | R2: `{ open: PLAN_GATE_OPEN_REASON.SENDING }` (AS-BUILT R2) |

## App — broadcasts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-33 | CHANGED — never refused with `message_month_limit_reached` | POST | `/app/broadcasts/{broadcast_id}/send` | automation · update | sendBroadcast | `BRIEF.md:12` | R2: no month check at send (AS-BUILT R2) |

## App — contacts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-34 | CHANGED — plan gate declaration `open`; nothing changes for the client | POST | `/app/contacts/{contact_id}/failed-messages/retry` | contact · update | retryFailedMessages | `BRIEF.md:12` | R2: `{ open: PLAN_GATE_OPEN_REASON.SENDING }` (AS-BUILT R2) |

## Users — notification preferences

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-35 | CHANGED — the kind `direct_message_limit` is no longer listed | GET | `/users/me/notification-preferences` | signed in | readPreferences | D7 | R2: kind not listed (AS-BUILT R2) |
| RC-36 | CHANGED — the kind `direct_message_limit` is accepted and ignored for one release (D32), then refused in release 2 | PUT | `/users/me/notification-preferences` | signed in | updatePreferences | D7 | R2: kind accepted and skipped in the service (D32) (AS-BUILT R2) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1, RC-2 | `GET /billing/plans`, `/billing/plans/{plan_id}` | output | features carry a DM limit (1,000 / 10,000 / 50,000) and an account limit (1 / 3 / 10); Free has 7 switches off | no limits in `features`; Free has 3 switches off (`email_ask`, `phone_ask`, `reply_like_person`) | D3 (v18), D12, D13 |
| RC-3 | `GET /billing/entitlements` | output | DM, account and seat limits with their sources | DMs used and the reset date only; an `audit_log` switch (off) | D9, D13, D26 |
| RC-5 | `POST /billing/entitlement-overrides` | input | the two limit keys accepted | refused; `audit_log` accepted | D16 |
| RC-6 | `POST /billing/subscriptions` | input, behaviour, output | `is_trial: true` starts a 7-day trial; Stripe billed one seat per member | `is_trial` ignored, no trial; one seat | D6, D13, D15 |
| RC-7 | `POST …/change-plan` | input, behaviour | a move down asks which accounts to keep; accounts over the cap stop | the field is ignored; every account keeps working | D13 |
| RC-8 – RC-11 | subscription answers | output | `is_trial`, `seats_total`, `seats_used`, kept accounts | seats and kept accounts removed; `is_trial` kept (routes-final § 3.6) | D13 |
| RC-12 – RC-14 | organization context | output | `plan_access.features` with the two limits | without them | D13 |
| RC-15 – RC-17 | memberships | behaviour | refused with `seat_limit_reached` over a seat limit (none set today) | never refused for seats | D15 |
| RC-37 | Stripe webhook | behaviour | a move down passes the kept accounts; the member count is copied as the seat quantity to the next phase | no kept accounts; one seat | D13, D15 |
| RC-38 – RC-40 | invitation resend, accept, decline | wording | plan-gate reason and description mention seats | no seat wording | `BRIEF.md:29` |
| RC-19 | account pick | behaviour, output | refused with `plan_account_limit` over the cap; `plan_room` returned | never refused for a count; no `plan_room` | D13 |
| RC-20 – RC-22 | connect answers | output | `plan_room` | removed | D13 |
| RC-23 | `POST …/channel-accounts/{channel_account_id}/activate` | removed | swaps an account into the plan | gone — replaced by nothing (no account is held back) | D13 |
| RC-24 – RC-28 | account answers | output | `is_in_plan`; stop reasons and blockers for the cap and the month | removed | D13, D21 |
| RC-30 | `GET /app/usage` | output | used, limit, state (ok / nearly / reached), limit notices, account maximum | used and the reset date; no limit, state, limit notices or maximum | D9, D13 |
| RC-31 | `POST …/go-live` | behaviour | refused with the `month_limit_reached` item and `resets_on` | never for the month | `BRIEF.md:17` |
| RC-33 | `POST …/broadcasts/{broadcast_id}/send` | behaviour | refused with `message_month_limit_reached` | never for the month | `BRIEF.md:12` |
| RC-35, RC-36 | notification preferences | input, output | kind `direct_message_limit` | gone from reads; an update still sending it is accepted and ignored for one release | D7, D32 |
