# Frontend route map — fix-dm-engine-hardening-2026-11-27-yqjt

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map fix-dm-engine-hardening-2026-11-27-yqjt` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

Nothing changes on every call: this is a backend-only reliability fix. **No route is added or removed and no request or
answer changes shape** (`docs/routes.txt`: 207 routes). Four routes change meaning or behaviour
([route-changes.md](route-changes.md) RC-1–RC-4; RC-5 dropped, [D47](decisions.md)), a few answers gain new values,
and route 61 (Meta-facing) answers `503` where it answered `500`. Every change below sits behind its step's env flag
(default off) unless it says otherwise — the frontend sees it only once the flag is on in that environment. Paths go
after `/api/v1`; route numbers `#n` are those of the launch / DM-sending route reviews. Source of each line: the
[AS-BUILT](../AS-BUILT.md#rows) row named.

### 1.1 Changed meaning (shape unchanged)

| Route | What the frontend sees | Flag | Row |
| --- | --- | --- | --- |
| `GET /app/social/instagram/accounts/:channel_account_id/sending-status` (RC-1) | `direct_messages.resets_on` is the end of the organization's **billing period** (rolled forward without waiting for Stripe; Free and plan-ended organizations: monthly from the creation day), as a **UTC date** — was the first day of the next calendar month in the organization's time zone ([D45](decisions.md)). `used` counts that period: a trial converting to paid starts the paid period with the trial's `used` (unless a full period has passed); after a subscription ends, the Free window starts at 0 ([D65](decisions.md), [D68](decisions.md), [D70](decisions.md)) | `BILLING_PERIOD_COUNTERS_ENABLED` | R4, Close |
| `GET /billing/entitlements` (RC-2) | `limits.direct_messages.resets_on` and `used`: the same period and date as RC-1 | `BILLING_PERIOD_COUNTERS_ENABLED` | R4 |
| `POST /app/segments/audience-count` (#82) | while one viewer recounts a segment (a 5 s lease), the others get `is_counting: true` (already a value of the answer, from the background count); the inline result is reused for 60 s. Show the existing "counting…" state; no new field. **Doc only** (Close, [D72](decisions.md)): the OpenAPI description now says so, and that each ask again needs a fresh `X-Idempotency-Key` — a repeat with the same key replays the stored answer, `is_counting: true` included, for 24 hours | `BILLING_PERIOD_COUNTERS_ENABLED` | R6, Close |
| `GET /app/social/instagram/webhook-events` (#62) | a processed event shows its **masked** `payload` for 72 h (was `null`); it is never replayed — an operator replay (an ops script, no route) sends back only skipped or failed events, which then read `received` again ([D69](decisions.md)) | `SCALED_SWEEPS_ENABLED` (the payload kept); the 72 h clean-up runs without a flag ([D72](decisions.md)) | R15, Close |

### 1.2 New values in existing fields

| Field | Where | New value | Flag | Row |
| --- | --- | --- | --- | --- |
| `cancel_reason` | broadcasts (`GET /app/broadcasts`, `GET /app/broadcasts/:broadcast_id`) | `organization_off` — the organization was deleted, suspended or is being erased | `RESUME_SWEEPS_ENABLED` (the audience resume and the end duty) | R12 ([D52](decisions.md)) |
| `event_kind` | webhook events (#62) | `unsend` — the person unsent a message | `SCALED_SWEEPS_ENABLED` | R15 ([D54](decisions.md)) |
| `skip_reason` | webhook events (#62) | `erased` (an event older than the contact's erasure), `unsent` (a message unsent before it was taken in) | `SCALED_SWEEPS_ENABLED` | R15 |
| `reason` of a message | a contact's activity (`GET /app/contacts/:contact_id/activity`, `source: message`) | `unsent` — a waiting message cancelled because the message that started its run was unsent. A run's own cancel reason `unsent` is stored but no route returns it | `SCALED_SWEEPS_ENABLED` | R15 |
| audit `action` | the organization's audit log (`GET /tenancy/organization/audit-logs`) | `app.instagram_webhook_event.replayed` (an operator's replay) | — | R15 |
| audit metadata of `app.channel_connection.deauthorize` / `.data_deletion` | the same audit log | `match` gains `provider_user`; new `queued_check_count`, `erased_person_connection_count` | `META_CALLBACK_VERIFY_ENABLED` | R20 ([D55](decisions.md)) |
| notification `data.problem` | `GET /notify/notifications` (type `instagram.reconnect_required` / `automation.stopped`) | `meta_app_removed_connection_revoked` (Meta confirmed the token invalid; the connection was disconnected), `meta_app_removed_connection_active` (someone removed the app, the connection still works); `data.channel_connection_id` names the connection; new copy keys `metaAppRemovedConnection{Revoked,Active}{Title,Message}` (en, es) | `META_CALLBACK_VERIFY_ENABLED` | R20 |

### 1.3 Behaviour the frontend never calls

| Route | Change | Flag | Row |
| --- | --- | --- | --- |
| `POST /app/social/channel-connections/:provider/deauthorize` (#16, RC-3) | queues a paced token check; revokes only a connection whose token Meta reports invalid; the answer (`{ data: null }`) unchanged | `META_CALLBACK_VERIFY_ENABLED` | R20 |
| `POST /app/social/channel-connections/:provider/data-deletion` (#17, RC-4) | erases that person's Meta id in every organization and queues checks; business data goes only on a confirmed invalid token; the answer (`{ url, confirmation_code }`) unchanged | `META_CALLBACK_VERIFY_ENABLED` | R20 |
| `POST /app/social/channel-connections/meta/webhooks/instagram` (#61) | a full store answers `503` + `Retry-After` (was a `500`); Meta delivers again | none (a pure fix, [D60](decisions.md) (4)) | R19 |
| `POST /internal/ops/circuit-breakers/:circuit_name/reset`, `GET /internal/ops/circuit-breakers`, `GET /readyz` (operations) | the circuit list gains `meta_send` and `meta_token` (`meta` is the read class) | `FAIR_SENDING_ENABLED` decides which calls use them | R18 ([D59](decisions.md)) |

Not exposed, by decision: a duplicate DM is a metric and an alert only, never on the conversation ([D10](decisions.md)).

## 2. Each design operation → its route

Brief mode: there is no `schema-routes.md` and no screen changes ([`intake-files/BRIEF.md`](../intake-files/BRIEF.md)
› Affected screens). The operations are the routes of [routes-final.md](routes-final.md), one table per sub-domain;
everything else stays as the DM-sending iteration's map says.

| Sub-domain (routes-final §) | Design operation | Route(s) today | Notes |
| --- | --- | --- | --- |
| 1 Billing period | read the organization's entitlements and the DM meter | `GET /billing/entitlements` | RC-2 — meaning only (1.1) |
| 2 Channel connection | Meta: the app was removed | `POST /app/social/channel-connections/:provider/deauthorize` | RC-3 — Meta calls it; behaviour only (1.3) |
| 2 Channel connection | Meta: a person asks for their data to be deleted | `POST /app/social/channel-connections/:provider/data-deletion` | RC-4 — Meta calls it; behaviour only |
| 3 Instagram account | — | none changed | the missed-comment due time is internal |
| 4 Contact | run a bulk action on contacts | `POST /app/contacts/bulk-actions` | unchanged answer; the action now resumes after a lost piece |
| 5 Automation | — | none changed | runs end through one path; the 7-day expiry keeps up |
| 6 Instagram sending | read an account's sending status and the DM meter | `GET /app/social/instagram/accounts/:channel_account_id/sending-status` | RC-1 — meaning only (1.1) |
| 7 Broadcast | count a segment audience | `POST /app/segments/audience-count` | unchanged shape; `is_counting` more often (1.1); RC-5 dropped |
| 7 Broadcast | list / read broadcasts | `GET /app/broadcasts`, `GET /app/broadcasts/:broadcast_id` | `cancel_reason` may be `organization_off` (1.2) |
| 8 Instagram webhook | list received webhook events | `GET /app/social/instagram/webhook-events` | masked `payload` 72 h; new kind and skip reasons (1.1, 1.2) |
| 9 App workers | — | none | background work only |

## 3. Every available route

<!-- GENERATED:START -->

207 routes, from `docs/routes.txt`.
Paths drop `/api/v1`; the health and operations routes in the last module sit outside it.
**Gate**: a permission code, `signed in`, `public`, `platform admin` or a token. **Idem** `req`:
`X-Idempotency-Key` required. **Team** `team`: team organizations only (`422` on a personal one).
**#**: the route review number (blank where the review does not name the route). Success is `200`,
or `204` for a `DELETE`. **What it does** is the OpenAPI summary.

| Module | Routes |
| --- | --- |
| [App (the product)](#app-the-product) | 60 |
| [Session and account](#session-and-account) | 52 |
| [Organization and team](#organization-and-team) | 44 |
| [Files](#files) | 4 |
| [Notifications and webhooks](#notifications-and-webhooks) | 14 |
| [Subscription billing (the platform)](#subscription-billing-the-platform) | 19 |
| [Platform administration and operations](#platform-administration-and-operations) | 14 |

### App (the product)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/app/automations` | `automation:read` |  | team |  | List automations |
| POST | `/app/automations` | `automation:create` | req | team |  | Save an automation draft |
| GET | `/app/automations/:automation_id` | `automation:read` |  | team |  | Get an automation |
| PATCH | `/app/automations/:automation_id` | `automation:update` |  | team |  | Save automation content |
| DELETE | `/app/automations/:automation_id` | `automation:delete` |  | team |  | Delete an automation |
| POST | `/app/automations/:automation_id/backfills` | `automation:update` | req | team |  | Answer past comments |
| GET | `/app/automations/:automation_id/backfills/:automation_backfill_id` | `automation:read` |  | team |  | Get a past-comments read |
| POST | `/app/automations/:automation_id/duplicate` | `automation:create` | req | team |  | Duplicate an automation |
| POST | `/app/automations/:automation_id/failed-messages/retry` | `automation:update` | req | team |  | Retry an automation's failed messages |
| GET | `/app/automations/:automation_id/failed-messages/summary` | `automation:read` |  | team |  | Count an automation's failed messages |
| POST | `/app/automations/:automation_id/go-live` | `automation:update` |  | team |  | Go live |
| POST | `/app/automations/:automation_id/keyword-test` | `automation:read` |  | team |  | Try an automation keyword |
| POST | `/app/automations/:automation_id/pause` | `automation:update` |  | team |  | Pause an automation |
| GET | `/app/broadcasts` | `automation:read` |  | team |  | List broadcasts |
| POST | `/app/broadcasts` | `automation:create` | req | team |  | Create a broadcast draft |
| GET | `/app/broadcasts/:broadcast_id` | `automation:read` |  | team |  | Get a broadcast |
| PATCH | `/app/broadcasts/:broadcast_id` | `automation:update` |  | team |  | Update a broadcast draft |
| DELETE | `/app/broadcasts/:broadcast_id` | `automation:delete` |  | team |  | Delete a broadcast |
| POST | `/app/broadcasts/:broadcast_id/cancel` | `automation:update` | req | team |  | Cancel a broadcast |
| POST | `/app/broadcasts/:broadcast_id/send` | `automation:update` | req | team |  | Send a broadcast |
| GET | `/app/contact-tags` | `contact:read` |  | team |  | List contact tags |
| GET | `/app/contacts` | `contact:read` |  | team |  | List contacts |
| GET | `/app/contacts/:contact_id` | `contact:read` |  | team |  | Get a contact |
| PATCH | `/app/contacts/:contact_id` | `contact:update` |  | team |  | Update a contact |
| DELETE | `/app/contacts/:contact_id` | `contact:delete` |  | team |  | Delete a contact |
| GET | `/app/contacts/:contact_id/activity` | `contact:read` |  | team |  | List a contact's activity |
| POST | `/app/contacts/:contact_id/failed-messages/retry` | `contact:update` | req | team |  | Retry a contact's failed messages |
| GET | `/app/contacts/:contact_id/failed-messages/summary` | `contact:read` |  | team |  | Count a contact's failed messages |
| POST | `/app/contacts/bulk-actions` | `contact:update` | req | team |  | Run a bulk action on contacts |
| GET | `/app/segments` | `automation:read` |  | team |  | List segments |
| POST | `/app/segments` | `automation:create` | req | team |  | Create a segment |
| GET | `/app/segments/:segment_id` | `automation:read` |  | team |  | Get a segment |
| PATCH | `/app/segments/:segment_id` | `automation:update` |  | team |  | Update a segment |
| DELETE | `/app/segments/:segment_id` | `automation:delete` |  | team |  | Delete a segment |
| POST | `/app/segments/audience-count` | `automation:read` | req | team |  | Count a segment audience |
| GET | `/app/social/channel-accounts` | `channel-account:read` |  | team |  | List channel accounts |
| GET | `/app/social/channel-accounts/:channel_account_id` | `channel-account:read` |  | team |  | Get a channel account |
| DELETE | `/app/social/channel-accounts/:channel_account_id` | `channel-account:manage` |  | team |  | Disconnect a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/activate` | `channel-account:manage` | req | team |  | Choose an active channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/pause` | `channel-account:manage` |  | team |  | Pause a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/resume` | `channel-account:manage` |  | team |  | Resume a channel account |
| GET | `/app/social/channel-connections` | `channel-account:read` |  | team |  | List channel connections |
| GET | `/app/social/channel-connections/:channel_connection_id` | `channel-account:read` |  | team |  | Get a channel connection |
| DELETE | `/app/social/channel-connections/:channel_connection_id` | `channel-account:manage` |  | team |  | Disconnect a business |
| POST | `/app/social/channel-connections/:channel_connection_id/accounts` | `channel-account:manage` | req | team |  | Connect picked channel accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ad-accounts` | `channel-account:read` |  | team |  | List a channel connection's ad accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ads` | `channel-account:read` |  | team |  | List one ad account's ads |
| POST | `/app/social/channel-connections/:channel_connection_id/reconnect` | `channel-account:manage` |  | team |  | Start a reconnect of a channel connection |
| POST | `/app/social/channel-connections/:provider/callback` | `channel-account:manage` | req | team |  | Finish a channel connection |
| POST | `/app/social/channel-connections/:provider/data-deletion` | public |  |  |  | Meta: delete the person's data (data deletion) |
| POST | `/app/social/channel-connections/:provider/deauthorize` | public |  |  |  | Meta: the app was removed (deauthorize) |
| POST | `/app/social/channel-connections/:provider/start` | `channel-account:manage` |  | team |  | Start a channel connection |
| GET | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Verify the Instagram webhook subscription |
| POST | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Receive an Instagram webhook delivery |
| GET | `/app/social/instagram/accounts/:channel_account_id/media` | `instagram-account:read` |  | team |  | List Instagram posts and reels |
| GET | `/app/social/instagram/accounts/:channel_account_id/sending-status` | `instagram-account:read` |  | team |  | Get an Instagram account sending status |
| PATCH | `/app/social/instagram/accounts/:channel_account_id/settings` | `instagram-account:manage` |  | team |  | Change an Instagram account settings |
| GET | `/app/social/instagram/accounts/:channel_account_id/stories` | `instagram-account:read` |  | team |  | List live Instagram stories |
| GET | `/app/social/instagram/webhook-events` | `instagram-webhook-event:read` |  | team |  | List received Instagram webhook events |
| GET | `/app/usage` | `organization:read` |  | team |  | Get the organization usage |

### Session and account

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/auth/email/confirm` | public |  |  |  | Confirm the email with the emailed link |
| POST | `/auth/email/login` | public |  |  |  | Log in with an email verification code |
| POST | `/auth/email/send-code` | public |  |  |  | Send email sign-in code |
| POST | `/auth/login` | public |  |  |  | Login with email and password |
| POST | `/auth/logout` | token (access-token) |  |  |  | Logout current session |
| GET | `/auth/me/auth-methods` | signed in |  |  |  | List my auth methods |
| POST | `/auth/me/auth-methods` | signed in |  |  |  | Add auth method |
| DELETE | `/auth/me/auth-methods/:auth_method_id` | signed in |  |  |  | Remove auth method |
| GET | `/auth/me/context` | signed in |  |  |  | Get my session context |
| GET | `/auth/me/mfa` | signed in |  |  |  | List enrolled MFA methods |
| DELETE | `/auth/me/mfa/:mfa_method_id` | signed in |  |  |  | Remove MFA method |
| POST | `/auth/me/mfa/enroll` | signed in |  |  |  | Begin MFA enrollment (phase 1 of 2) |
| POST | `/auth/me/mfa/enroll/confirm` | signed in |  |  |  | Confirm MFA enrollment (phase 2 of 2) |
| POST | `/auth/me/mfa/verify` | signed in |  |  |  | Verify MFA code |
| GET | `/auth/me/sessions` | signed in |  |  |  | List my active sessions |
| DELETE | `/auth/me/sessions` | signed in |  |  |  | Revoke all sessions |
| DELETE | `/auth/me/sessions/:session_id` | signed in |  |  |  | Revoke a specific session |
| GET | `/auth/me/webauthn/credentials` | signed in |  |  |  | List registered passkeys |
| DELETE | `/auth/me/webauthn/credentials/:credential_id` | signed in |  |  |  | Revoke a passkey |
| POST | `/auth/me/webauthn/register/options` | signed in |  |  |  | Begin passkey registration |
| POST | `/auth/me/webauthn/register/verify` | signed in |  |  |  | Complete passkey registration |
| POST | `/auth/mfa/login` | public |  |  |  | Complete MFA during login |
| GET | `/auth/oauth/:provider` | public |  |  |  | Initiate OAuth flow |
| GET | `/auth/oauth/:provider/callback` | public |  |  |  | OAuth callback |
| POST | `/auth/oauth/apple/callback` | public |  |  |  | Apple's sign-in form callback |
| GET | `/auth/oauth/providers` | public |  |  |  | List available OAuth providers |
| POST | `/auth/password/change` | signed in |  |  |  | Change current password |
| POST | `/auth/password/forgot` | public |  |  |  | Request password reset |
| POST | `/auth/password/reset` | public |  |  |  | Reset password with token |
| POST | `/auth/refresh` | token (session-cookie) |  |  |  | Refresh access token |
| POST | `/auth/step-up` | signed in |  |  |  | Step-up (re-authenticate) |
| POST | `/auth/switch-to-organization` | signed in |  |  |  | Switch active organization |
| POST | `/auth/switch-to-personal` | signed in |  |  |  | Switch to personal organization |
| POST | `/auth/webauthn/authenticate/options` | public |  |  |  | Begin passkey authentication |
| POST | `/auth/webauthn/authenticate/verify` | public |  |  |  | Complete passkey authentication |
| GET | `/users/me` | signed in |  |  |  | Get current user profile |
| PATCH | `/users/me` | signed in |  |  |  | Update current user profile |
| DELETE | `/users/me` | signed in |  |  |  | Delete my account |
| PUT | `/users/me/avatar` | signed in |  |  |  | Upload avatar |
| DELETE | `/users/me/avatar` | signed in |  |  |  | Remove avatar |
| POST | `/users/me/bug-reports` | signed in |  |  |  | Report a bug |
| POST | `/users/me/data-export` | signed in |  |  |  | Request GDPR data export |
| GET | `/users/me/data-export/:data_export_id` | signed in |  |  |  | Get GDPR data export status |
| POST | `/users/me/email-confirmation` | signed in |  |  |  | Email me a confirm link |
| GET | `/users/me/membership-invitations` | signed in |  |  |  | List my invitations |
| GET | `/users/me/notification-preferences` | signed in |  |  |  | Get my notification preferences |
| PUT | `/users/me/notification-preferences` | signed in |  |  |  | Save notification preferences |
| POST | `/users/me/onboarding/complete` | signed in |  |  |  | Mark onboarding complete |
| GET | `/users/me/organizations` | signed in |  |  |  | List my organizations |
| PUT | `/users/me/presence` | signed in |  |  |  | Set my presence |
| GET | `/users/me/settings` | signed in |  |  |  | Get my settings |
| PATCH | `/users/me/settings` | signed in |  |  |  | Update my settings |

### Organization and team

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/accept` | signed in | req |  |  | Accept invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/decline` | signed in | req |  |  | Decline invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/preview` | public |  |  |  | Preview invitation |
| GET | `/tenancy/organization` | signed in |  |  |  | Get active organization |
| PATCH | `/tenancy/organization` | `organization:update` |  |  |  | Update organization |
| DELETE | `/tenancy/organization` | `organization:delete` |  | team |  | Delete organization |
| GET | `/tenancy/organization/api-keys` | `api-key:read` |  |  |  | List API keys |
| POST | `/tenancy/organization/api-keys` | `api-key:manage` | req |  |  | Create API key |
| GET | `/tenancy/organization/api-keys/:api_key_id` | `api-key:read` |  |  |  | Get API key |
| PATCH | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Update API key |
| DELETE | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Delete API key |
| POST | `/tenancy/organization/api-keys/:api_key_id/rotate` | `api-key:manage` |  |  |  | Rotate API key |
| GET | `/tenancy/organization/audit-logs` | `audit-log:read` |  |  |  | List organization audit logs |
| POST | `/tenancy/organization/leave` | signed in |  |  |  | Leave organization |
| PUT | `/tenancy/organization/logo` | `organization:update` |  |  |  | Upload organization logo |
| DELETE | `/tenancy/organization/logo` | `organization:update` |  |  |  | Remove organization logo |
| GET | `/tenancy/organization/memberships` | `membership:read` |  |  |  | List memberships |
| POST | `/tenancy/organization/memberships` | `membership:create` | req | team |  | Invite members by email |
| GET | `/tenancy/organization/memberships/:membership_id` | `membership:read` |  |  |  | Get membership |
| PATCH | `/tenancy/organization/memberships/:membership_id` | `membership:update` |  |  |  | Update membership |
| DELETE | `/tenancy/organization/memberships/:membership_id` | `membership:delete` |  |  |  | Remove membership |
| DELETE | `/tenancy/organization/memberships/:membership_id/invitation` | `membership:delete` |  |  |  | Revoke invitation |
| POST | `/tenancy/organization/memberships/:membership_id/invitation/resend` | `membership:update` | req |  |  | Resend invitation |
| GET | `/tenancy/organization/memberships/:membership_id/permissions` | `membership:read` |  |  |  | Get membership permissions |
| POST | `/tenancy/organization/memberships/:membership_id/restore` | `membership:delete` | req | team |  | Restore membership |
| GET | `/tenancy/organization/notification-policies` | `notification-policy:read` |  |  |  | List notification policies |
| POST | `/tenancy/organization/notification-policies` | `notification-policy:manage` | req |  |  | Create notification policy |
| GET | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:read` |  |  |  | Get notification policy |
| PATCH | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Update notification policy |
| DELETE | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Delete notification policy |
| GET | `/tenancy/organization/roles` | `role:read` |  |  |  | List roles |
| POST | `/tenancy/organization/roles` | `role:create` | req | team |  | Create role |
| GET | `/tenancy/organization/roles/:role_id` | `role:read` |  |  |  | Get role |
| PATCH | `/tenancy/organization/roles/:role_id` | `role:update` |  |  |  | Update role |
| DELETE | `/tenancy/organization/roles/:role_id` | `role:delete` |  |  |  | Delete role |
| GET | `/tenancy/organization/roles/:role_id/permissions` | `role:read` |  |  |  | List role permissions |
| PUT | `/tenancy/organization/roles/:role_id/permissions` | `role:update` |  |  |  | Replace role permissions |
| POST | `/tenancy/organization/roles/:role_id/restore` | `role:delete` | req |  |  | Restore role |
| GET | `/tenancy/organization/settings` | `organization:read` |  |  |  | Get organization settings |
| PATCH | `/tenancy/organization/settings` | `organization:update` |  |  |  | Update organization settings |
| POST | `/tenancy/organization/transfer-ownership` | signed in | req | team |  | Transfer organization ownership |
| POST | `/tenancy/organizations` | signed in | req |  |  | Create organization |
| GET | `/tenancy/organizations/by-slug/:slug` | signed in |  |  |  | Get organization by slug |
| GET | `/tenancy/permissions` | signed in |  |  |  | List all permissions |

### Files

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/uploads` | signed in | req |  |  | Request pre-signed upload URL |
| GET | `/uploads/:upload_id` | signed in |  |  |  | Get upload metadata |
| DELETE | `/uploads/:upload_id` | signed in |  |  |  | Delete upload |
| POST | `/uploads/:upload_id/confirm` | signed in |  |  |  | Confirm uploaded object |

### Notifications and webhooks

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/notify/notifications` | signed in |  |  |  | List my notifications |
| GET | `/notify/notifications/:notification_id` | signed in |  |  |  | Get notification |
| DELETE | `/notify/notifications/:notification_id` | signed in |  |  |  | Delete notification |
| PATCH | `/notify/notifications/:notification_id/read` | signed in |  |  |  | Mark notification as read |
| POST | `/notify/notifications/mark-all-read` | signed in |  |  |  | Mark all notifications as read |
| GET | `/notify/notifications/unread-count` | signed in |  |  |  | Get unread notification count |
| GET | `/notify/webhook-events` | `webhook:read` |  |  |  | List dispatchable webhook event types |
| GET | `/notify/webhooks` | `webhook:read` |  |  |  | List webhooks |
| POST | `/notify/webhooks` | `webhook:manage` | req |  |  | Create webhook |
| GET | `/notify/webhooks/:webhook_id` | `webhook:read` |  |  |  | Get webhook |
| PATCH | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Update webhook |
| DELETE | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Delete webhook |
| GET | `/notify/webhooks/:webhook_id/delivery-attempts` | `webhook:read` |  |  |  | List webhook delivery attempts |
| POST | `/notify/webhooks/:webhook_id/test` | `webhook:manage` |  |  |  | Send test webhook |

### Subscription billing (the platform)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/billing/entitlement-overrides` | platform admin |  |  |  | List an organization entitlement overrides (admin) |
| POST | `/billing/entitlement-overrides` | platform admin |  |  |  | Set an organization entitlement override (admin) |
| DELETE | `/billing/entitlement-overrides/:entitlement_override_id` | platform admin |  |  |  | Remove an organization entitlement override (admin) |
| GET | `/billing/entitlements` | `subscription:read` |  |  |  | Get the organization entitlements |
| GET | `/billing/invoices` | `subscription:read` |  |  |  | List billing invoices |
| GET | `/billing/payment-methods` | `subscription:read` |  |  |  | List payment methods |
| DELETE | `/billing/payment-methods/:payment_method_id` | `subscription:manage` |  | team |  | Remove payment method |
| POST | `/billing/payment-methods/:payment_method_id/default` | `subscription:manage` | req | team |  | Set default payment method |
| POST | `/billing/payment-methods/setup` | `subscription:manage` | req | team |  | Create payment method setup |
| GET | `/billing/plans` | public |  |  |  | List available plans |
| GET | `/billing/plans/:plan_id` | public |  |  |  | Get plan details |
| GET | `/billing/subscriptions` | `subscription:read` |  |  |  | List subscriptions |
| POST | `/billing/subscriptions` | `subscription:manage` | req | team |  | Create subscription |
| GET | `/billing/subscriptions/:subscription_id` | `subscription:read` |  |  |  | Get subscription |
| POST | `/billing/subscriptions/:subscription_id/cancel` | `subscription:manage` | req | team |  | Cancel subscription |
| POST | `/billing/subscriptions/:subscription_id/change-plan` | `subscription:manage` | req | team |  | Change subscription plan |
| GET | `/billing/subscriptions/:subscription_id/payment-setup` | `subscription:read` |  |  |  | Get payment setup for incomplete subscription |
| POST | `/billing/subscriptions/:subscription_id/resume` | `subscription:manage` | req | team |  | Resume cancelled subscription |
| POST | `/billing/webhook` | public |  |  |  | Stripe webhook receiver |

### Platform administration and operations

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/audit/logs` | platform admin |  |  |  | List audit logs (admin) |
| GET | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (GET) |
| POST | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (POST) |
| GET | `/users` | platform admin |  |  |  | List all users (admin) |
| GET | `/users/:user_id` | platform admin |  |  |  | Get user by ID (admin) |
| PATCH | `/users/:user_id` | platform admin |  |  |  | Update user (admin) |
| DELETE | `/users/:user_id` | platform admin |  |  |  | Delete user (admin) |
| POST | `/users/:user_id/suspend` | platform admin |  |  |  | Suspend user (admin) |
| POST | `/users/:user_id/unsuspend` | platform admin |  |  |  | Unsuspend user (admin) |
| GET | `/internal/ops/circuit-breakers` | token (metrics) |  |  |  | List the outbound circuit breakers (operations only) |
| POST | `/internal/ops/circuit-breakers/:circuit_name/reset` | token (ops-admin) |  |  |  | Reset one circuit breaker (operations only) |
| GET | `/livez` | public |  |  |  | Liveness probe |
| GET | `/readyz` | public |  |  |  | Readiness probe |
| GET | `/metrics` | token (metrics) |  |  |  | Prometheus metrics (operations only) |

<!-- GENERATED:END -->

## 4. In the design, dropped — remove from the frontend

None. The brief has no screens; the one planned answer change the frontend would have shown, RC-5's `is_stale` on the
segment count, was dropped before it was built ([D47](decisions.md)) — use the existing `is_counting` / `counted_at`.
