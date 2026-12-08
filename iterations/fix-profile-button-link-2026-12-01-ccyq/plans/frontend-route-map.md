# Frontend route map — fix-profile-button-link-2026-12-01-ccyq

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map fix-profile-button-link-2026-12-01-ccyq` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

None. No route, request or response changes: the fix is inside the follow-request DM's button
(the profile URL Meta receives), which the frontend never builds or reads.

## 2. Each design operation → its route

None. A brief from scratch with no screens and no `schema-routes.md` — no design operation.

## 3. Every available route

<!-- GENERATED:START -->

245 routes, from `docs/routes.txt`.
Paths drop `/api/v1`; the health and operations routes in the last module sit outside it.
**Gate**: a permission code, `signed in`, `public`, `platform admin` or a token. **Idem** `req`:
`X-Idempotency-Key` required. **Team** `team`: team organizations only (`422` on a personal one).
**#**: the route review number (blank where the review does not name the route). Success is `200`,
or `204` for a `DELETE`. **What it does** is the OpenAPI summary.

| Module | Routes |
| --- | --- |
| [App (the product)](#app-the-product) | 98 |
| [Session and account](#session-and-account) | 52 |
| [Organization and team](#organization-and-team) | 44 |
| [Files](#files) | 4 |
| [Notifications and webhooks](#notifications-and-webhooks) | 14 |
| [Subscription billing (the platform)](#subscription-billing-the-platform) | 19 |
| [Platform administration and operations](#platform-administration-and-operations) | 14 |

### App (the product)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/app/analytics/automations/:automation_id` | `instagram-account:read` |  | team |  | GET /api/v1/app/analytics/automations/:automation_id |
| GET | `/app/analytics/broadcasts/:broadcast_id` | `instagram-account:read` |  | team |  | GET /api/v1/app/analytics/broadcasts/:broadcast_id |
| GET | `/app/analytics/channel-accounts/:channel_account_id` | `instagram-account:read` |  | team |  | GET /api/v1/app/analytics/channel-accounts/:channel_account_id |
| GET | `/app/automations` | `automation:read` |  | team |  | GET /api/v1/app/automations |
| POST | `/app/automations` | `automation:create` | req | team |  | POST /api/v1/app/automations |
| GET | `/app/automations/:automation_id` | `automation:read` |  | team |  | GET /api/v1/app/automations/:automation_id |
| PATCH | `/app/automations/:automation_id` | `automation:update` |  | team |  | PATCH /api/v1/app/automations/:automation_id |
| DELETE | `/app/automations/:automation_id` | `automation:delete` |  | team |  | DELETE /api/v1/app/automations/:automation_id |
| POST | `/app/automations/:automation_id/backfills` | `automation:update` | req | team |  | POST /api/v1/app/automations/:automation_id/backfills |
| GET | `/app/automations/:automation_id/backfills/:automation_backfill_id` | `automation:read` |  | team |  | GET /api/v1/app/automations/:automation_id/backfills/:automation_backfill_id |
| POST | `/app/automations/:automation_id/duplicate` | `automation:create` | req | team |  | POST /api/v1/app/automations/:automation_id/duplicate |
| POST | `/app/automations/:automation_id/failed-messages/retry` | `automation:update` | req | team |  | POST /api/v1/app/automations/:automation_id/failed-messages/retry |
| GET | `/app/automations/:automation_id/failed-messages/summary` | `automation:read` |  | team |  | GET /api/v1/app/automations/:automation_id/failed-messages/summary |
| POST | `/app/automations/:automation_id/go-live` | `automation:update` |  | team |  | POST /api/v1/app/automations/:automation_id/go-live |
| POST | `/app/automations/:automation_id/keyword-test` | `automation:read` |  | team |  | POST /api/v1/app/automations/:automation_id/keyword-test |
| POST | `/app/automations/:automation_id/pause` | `automation:update` |  | team |  | POST /api/v1/app/automations/:automation_id/pause |
| GET | `/app/broadcasts` | `automation:read` |  | team |  | GET /api/v1/app/broadcasts |
| POST | `/app/broadcasts` | `automation:create` | req | team |  | POST /api/v1/app/broadcasts |
| GET | `/app/broadcasts/:broadcast_id` | `automation:read` |  | team |  | GET /api/v1/app/broadcasts/:broadcast_id |
| PATCH | `/app/broadcasts/:broadcast_id` | `automation:update` |  | team |  | PATCH /api/v1/app/broadcasts/:broadcast_id |
| DELETE | `/app/broadcasts/:broadcast_id` | `automation:delete` |  | team |  | DELETE /api/v1/app/broadcasts/:broadcast_id |
| POST | `/app/broadcasts/:broadcast_id/cancel` | `automation:update` | req | team |  | POST /api/v1/app/broadcasts/:broadcast_id/cancel |
| POST | `/app/broadcasts/:broadcast_id/send` | `automation:update` | req | team |  | POST /api/v1/app/broadcasts/:broadcast_id/send |
| GET | `/app/contact-tags` | `contact:read` |  | team |  | GET /api/v1/app/contact-tags |
| GET | `/app/contacts` | `contact:read` |  | team |  | GET /api/v1/app/contacts |
| GET | `/app/contacts/:contact_id` | `contact:read` |  | team |  | GET /api/v1/app/contacts/:contact_id |
| PATCH | `/app/contacts/:contact_id` | `contact:update` |  | team |  | PATCH /api/v1/app/contacts/:contact_id |
| DELETE | `/app/contacts/:contact_id` | `contact:delete` |  | team |  | DELETE /api/v1/app/contacts/:contact_id |
| GET | `/app/contacts/:contact_id/activity` | `contact:read` |  | team |  | GET /api/v1/app/contacts/:contact_id/activity |
| POST | `/app/contacts/:contact_id/failed-messages/retry` | `contact:update` | req | team |  | POST /api/v1/app/contacts/:contact_id/failed-messages/retry |
| GET | `/app/contacts/:contact_id/failed-messages/summary` | `contact:read` |  | team |  | GET /api/v1/app/contacts/:contact_id/failed-messages/summary |
| POST | `/app/contacts/bulk-actions` | `contact:update` | req | team |  | POST /api/v1/app/contacts/bulk-actions |
| GET | `/app/saved-replies` | `contact:read` |  | team |  | GET /api/v1/app/saved-replies |
| POST | `/app/saved-replies` | `contact:update` | req | team |  | POST /api/v1/app/saved-replies |
| GET | `/app/saved-replies/:saved_reply_id` | `contact:read` |  | team |  | GET /api/v1/app/saved-replies/:saved_reply_id |
| PATCH | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | PATCH /api/v1/app/saved-replies/:saved_reply_id |
| DELETE | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | DELETE /api/v1/app/saved-replies/:saved_reply_id |
| GET | `/app/segments` | `automation:read` |  | team |  | GET /api/v1/app/segments |
| POST | `/app/segments` | `automation:create` | req | team |  | POST /api/v1/app/segments |
| GET | `/app/segments/:segment_id` | `automation:read` |  | team |  | GET /api/v1/app/segments/:segment_id |
| PATCH | `/app/segments/:segment_id` | `automation:update` |  | team |  | PATCH /api/v1/app/segments/:segment_id |
| DELETE | `/app/segments/:segment_id` | `automation:delete` |  | team |  | DELETE /api/v1/app/segments/:segment_id |
| POST | `/app/segments/audience-count` | `automation:read` | req | team |  | POST /api/v1/app/segments/audience-count |
| GET | `/app/social/channel-accounts` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-accounts |
| GET | `/app/social/channel-accounts/:channel_account_id` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-accounts/:channel_account_id |
| DELETE | `/app/social/channel-accounts/:channel_account_id` | `channel-account:manage` |  | team |  | DELETE /api/v1/app/social/channel-accounts/:channel_account_id |
| POST | `/app/social/channel-accounts/:channel_account_id/activate` | `channel-account:manage` | req | team |  | POST /api/v1/app/social/channel-accounts/:channel_account_id/activate |
| GET | `/app/social/channel-accounts/:channel_account_id/capabilities` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-accounts/:channel_account_id/capabilities |
| POST | `/app/social/channel-accounts/:channel_account_id/pause` | `channel-account:manage` |  | team |  | POST /api/v1/app/social/channel-accounts/:channel_account_id/pause |
| POST | `/app/social/channel-accounts/:channel_account_id/resume` | `channel-account:manage` |  | team |  | POST /api/v1/app/social/channel-accounts/:channel_account_id/resume |
| GET | `/app/social/channel-connections` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections |
| GET | `/app/social/channel-connections/:channel_connection_id` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections/:channel_connection_id |
| DELETE | `/app/social/channel-connections/:channel_connection_id` | `channel-account:manage` |  | team |  | DELETE /api/v1/app/social/channel-connections/:channel_connection_id |
| POST | `/app/social/channel-connections/:channel_connection_id/accounts` | `channel-account:manage` | req | team |  | POST /api/v1/app/social/channel-connections/:channel_connection_id/accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ad-accounts` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections/:channel_connection_id/ad-accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ads` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections/:channel_connection_id/ads |
| POST | `/app/social/channel-connections/:channel_connection_id/reconnect` | `channel-account:manage` |  | team |  | POST /api/v1/app/social/channel-connections/:channel_connection_id/reconnect |
| GET | `/app/social/channel-connections/:channel_connection_id/shared-assets` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections/:channel_connection_id/shared-assets |
| POST | `/app/social/channel-connections/:provider/callback` | `channel-account:manage` | req | team |  | POST /api/v1/app/social/channel-connections/:provider/callback |
| GET | `/app/social/channel-connections/:provider/connect-options` | `channel-account:read` |  | team |  | GET /api/v1/app/social/channel-connections/:provider/connect-options |
| POST | `/app/social/channel-connections/:provider/data-deletion` | public |  |  |  | POST /api/v1/app/social/channel-connections/:provider/data-deletion |
| POST | `/app/social/channel-connections/:provider/deauthorize` | public |  |  |  | POST /api/v1/app/social/channel-connections/:provider/deauthorize |
| POST | `/app/social/channel-connections/:provider/start` | `channel-account:manage` |  | team |  | POST /api/v1/app/social/channel-connections/:provider/start |
| GET | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | GET /api/v1/app/social/channel-connections/meta/webhooks/instagram |
| POST | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | POST /api/v1/app/social/channel-connections/meta/webhooks/instagram |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/comments |
| DELETE | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id` | `instagram-comment:manage` |  | team |  | DELETE /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide` | `instagram-comment:manage` |  | team |  | POST /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies` | `instagram-comment:manage` | req | team |  | POST /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide` | `instagram-comment:manage` |  | team |  | POST /api/v1/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/insights/media |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/stories` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/insights/stories |
| GET | `/app/social/instagram/accounts/:channel_account_id/media` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/media |
| GET | `/app/social/instagram/accounts/:channel_account_id/mentions` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/mentions |
| POST | `/app/social/instagram/accounts/:channel_account_id/message-access-checks` | `instagram-account:manage` |  | team |  | POST /api/v1/app/social/instagram/accounts/:channel_account_id/message-access-checks |
| GET | `/app/social/instagram/accounts/:channel_account_id/sending-status` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/sending-status |
| PATCH | `/app/social/instagram/accounts/:channel_account_id/settings` | `instagram-account:manage` |  | team |  | PATCH /api/v1/app/social/instagram/accounts/:channel_account_id/settings |
| GET | `/app/social/instagram/accounts/:channel_account_id/stories` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/stories |
| GET | `/app/social/instagram/accounts/:channel_account_id/tagged-media` | `instagram-account:read` |  | team |  | GET /api/v1/app/social/instagram/accounts/:channel_account_id/tagged-media |
| GET | `/app/social/instagram/conversations` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations/:instagram_conversation_id |
| PATCH | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:update` |  | team |  | PATCH /api/v1/app/social/instagram/conversations/:instagram_conversation_id |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:update` | req | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions` | `contact:update` |  | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations/:instagram_conversation_id/notes |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:update` | req | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/notes |
| DELETE | `/app/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id` | `contact:update` |  | team |  | DELETE /api/v1/app/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/read` | `contact:read` |  | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/read |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/release` | `contact:update` |  | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/release |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/take` | `contact:update` |  | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/take |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/typing` | `contact:update` |  | team |  | POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/typing |
| GET | `/app/social/instagram/conversations/changes` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations/changes |
| GET | `/app/social/instagram/conversations/counts` | `contact:read` |  | team |  | GET /api/v1/app/social/instagram/conversations/counts |
| GET | `/app/social/instagram/webhook-events` | `instagram-webhook-event:read` |  | team |  | GET /api/v1/app/social/instagram/webhook-events |
| GET | `/app/usage` | `organization:read` |  | team |  | GET /api/v1/app/usage |

### Session and account

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/auth/email/confirm` | public |  |  |  | POST /api/v1/auth/email/confirm |
| POST | `/auth/email/login` | public |  |  |  | POST /api/v1/auth/email/login |
| POST | `/auth/email/send-code` | public |  |  |  | POST /api/v1/auth/email/send-code |
| POST | `/auth/login` | public |  |  |  | POST /api/v1/auth/login |
| POST | `/auth/logout` | token (access-token) |  |  |  | POST /api/v1/auth/logout |
| GET | `/auth/me/auth-methods` | signed in |  |  |  | GET /api/v1/auth/me/auth-methods |
| POST | `/auth/me/auth-methods` | signed in |  |  |  | POST /api/v1/auth/me/auth-methods |
| DELETE | `/auth/me/auth-methods/:auth_method_id` | signed in |  |  |  | DELETE /api/v1/auth/me/auth-methods/:auth_method_id |
| GET | `/auth/me/context` | signed in |  |  |  | GET /api/v1/auth/me/context |
| GET | `/auth/me/mfa` | signed in |  |  |  | GET /api/v1/auth/me/mfa |
| DELETE | `/auth/me/mfa/:mfa_method_id` | signed in |  |  |  | DELETE /api/v1/auth/me/mfa/:mfa_method_id |
| POST | `/auth/me/mfa/enroll` | signed in |  |  |  | POST /api/v1/auth/me/mfa/enroll |
| POST | `/auth/me/mfa/enroll/confirm` | signed in |  |  |  | POST /api/v1/auth/me/mfa/enroll/confirm |
| POST | `/auth/me/mfa/verify` | signed in |  |  |  | POST /api/v1/auth/me/mfa/verify |
| GET | `/auth/me/sessions` | signed in |  |  |  | GET /api/v1/auth/me/sessions |
| DELETE | `/auth/me/sessions` | signed in |  |  |  | DELETE /api/v1/auth/me/sessions |
| DELETE | `/auth/me/sessions/:session_id` | signed in |  |  |  | DELETE /api/v1/auth/me/sessions/:session_id |
| GET | `/auth/me/webauthn/credentials` | signed in |  |  |  | GET /api/v1/auth/me/webauthn/credentials |
| DELETE | `/auth/me/webauthn/credentials/:credential_id` | signed in |  |  |  | DELETE /api/v1/auth/me/webauthn/credentials/:credential_id |
| POST | `/auth/me/webauthn/register/options` | signed in |  |  |  | POST /api/v1/auth/me/webauthn/register/options |
| POST | `/auth/me/webauthn/register/verify` | signed in |  |  |  | POST /api/v1/auth/me/webauthn/register/verify |
| POST | `/auth/mfa/login` | public |  |  |  | POST /api/v1/auth/mfa/login |
| GET | `/auth/oauth/:provider` | public |  |  |  | GET /api/v1/auth/oauth/:provider |
| GET | `/auth/oauth/:provider/callback` | public |  |  |  | GET /api/v1/auth/oauth/:provider/callback |
| POST | `/auth/oauth/apple/callback` | public |  |  |  | POST /api/v1/auth/oauth/apple/callback |
| GET | `/auth/oauth/providers` | public |  |  |  | GET /api/v1/auth/oauth/providers |
| POST | `/auth/password/change` | signed in |  |  |  | POST /api/v1/auth/password/change |
| POST | `/auth/password/forgot` | public |  |  |  | POST /api/v1/auth/password/forgot |
| POST | `/auth/password/reset` | public |  |  |  | POST /api/v1/auth/password/reset |
| POST | `/auth/refresh` | token (session-cookie) |  |  |  | POST /api/v1/auth/refresh |
| POST | `/auth/step-up` | signed in |  |  |  | POST /api/v1/auth/step-up |
| POST | `/auth/switch-to-organization` | signed in |  |  |  | POST /api/v1/auth/switch-to-organization |
| POST | `/auth/switch-to-personal` | signed in |  |  |  | POST /api/v1/auth/switch-to-personal |
| POST | `/auth/webauthn/authenticate/options` | public |  |  |  | POST /api/v1/auth/webauthn/authenticate/options |
| POST | `/auth/webauthn/authenticate/verify` | public |  |  |  | POST /api/v1/auth/webauthn/authenticate/verify |
| GET | `/users/me` | signed in |  |  |  | GET /api/v1/users/me |
| PATCH | `/users/me` | signed in |  |  |  | PATCH /api/v1/users/me |
| DELETE | `/users/me` | signed in |  |  |  | DELETE /api/v1/users/me |
| PUT | `/users/me/avatar` | signed in |  |  |  | PUT /api/v1/users/me/avatar |
| DELETE | `/users/me/avatar` | signed in |  |  |  | DELETE /api/v1/users/me/avatar |
| POST | `/users/me/bug-reports` | signed in |  |  |  | POST /api/v1/users/me/bug-reports |
| POST | `/users/me/data-export` | signed in |  |  |  | POST /api/v1/users/me/data-export |
| GET | `/users/me/data-export/:data_export_id` | signed in |  |  |  | GET /api/v1/users/me/data-export/:data_export_id |
| POST | `/users/me/email-confirmation` | signed in |  |  |  | POST /api/v1/users/me/email-confirmation |
| GET | `/users/me/membership-invitations` | signed in |  |  |  | GET /api/v1/users/me/membership-invitations |
| GET | `/users/me/notification-preferences` | signed in |  |  |  | GET /api/v1/users/me/notification-preferences |
| PUT | `/users/me/notification-preferences` | signed in |  |  |  | PUT /api/v1/users/me/notification-preferences |
| POST | `/users/me/onboarding/complete` | signed in |  |  |  | POST /api/v1/users/me/onboarding/complete |
| GET | `/users/me/organizations` | signed in |  |  |  | GET /api/v1/users/me/organizations |
| PUT | `/users/me/presence` | signed in |  |  |  | PUT /api/v1/users/me/presence |
| GET | `/users/me/settings` | signed in |  |  |  | GET /api/v1/users/me/settings |
| PATCH | `/users/me/settings` | signed in |  |  |  | PATCH /api/v1/users/me/settings |

### Organization and team

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/accept` | signed in | req |  |  | POST /api/v1/tenancy/membership-invitations/:membership_invitation_id/accept |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/decline` | signed in | req |  |  | POST /api/v1/tenancy/membership-invitations/:membership_invitation_id/decline |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/preview` | public |  |  |  | POST /api/v1/tenancy/membership-invitations/:membership_invitation_id/preview |
| GET | `/tenancy/organization` | signed in |  |  |  | GET /api/v1/tenancy/organization |
| PATCH | `/tenancy/organization` | `organization:update` |  |  |  | PATCH /api/v1/tenancy/organization |
| DELETE | `/tenancy/organization` | `organization:delete` |  | team |  | DELETE /api/v1/tenancy/organization |
| GET | `/tenancy/organization/api-keys` | `api-key:read` |  |  |  | GET /api/v1/tenancy/organization/api-keys |
| POST | `/tenancy/organization/api-keys` | `api-key:manage` | req |  |  | POST /api/v1/tenancy/organization/api-keys |
| GET | `/tenancy/organization/api-keys/:api_key_id` | `api-key:read` |  |  |  | GET /api/v1/tenancy/organization/api-keys/:api_key_id |
| PATCH | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | PATCH /api/v1/tenancy/organization/api-keys/:api_key_id |
| DELETE | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | DELETE /api/v1/tenancy/organization/api-keys/:api_key_id |
| POST | `/tenancy/organization/api-keys/:api_key_id/rotate` | `api-key:manage` |  |  |  | POST /api/v1/tenancy/organization/api-keys/:api_key_id/rotate |
| GET | `/tenancy/organization/audit-logs` | `audit-log:read` |  |  |  | GET /api/v1/tenancy/organization/audit-logs |
| POST | `/tenancy/organization/leave` | signed in |  |  |  | POST /api/v1/tenancy/organization/leave |
| PUT | `/tenancy/organization/logo` | `organization:update` |  |  |  | PUT /api/v1/tenancy/organization/logo |
| DELETE | `/tenancy/organization/logo` | `organization:update` |  |  |  | DELETE /api/v1/tenancy/organization/logo |
| GET | `/tenancy/organization/memberships` | `membership:read` |  |  |  | GET /api/v1/tenancy/organization/memberships |
| POST | `/tenancy/organization/memberships` | `membership:create` | req | team |  | POST /api/v1/tenancy/organization/memberships |
| GET | `/tenancy/organization/memberships/:membership_id` | `membership:read` |  |  |  | GET /api/v1/tenancy/organization/memberships/:membership_id |
| PATCH | `/tenancy/organization/memberships/:membership_id` | `membership:update` |  |  |  | PATCH /api/v1/tenancy/organization/memberships/:membership_id |
| DELETE | `/tenancy/organization/memberships/:membership_id` | `membership:delete` |  |  |  | DELETE /api/v1/tenancy/organization/memberships/:membership_id |
| DELETE | `/tenancy/organization/memberships/:membership_id/invitation` | `membership:delete` |  |  |  | DELETE /api/v1/tenancy/organization/memberships/:membership_id/invitation |
| POST | `/tenancy/organization/memberships/:membership_id/invitation/resend` | `membership:update` | req |  |  | POST /api/v1/tenancy/organization/memberships/:membership_id/invitation/resend |
| GET | `/tenancy/organization/memberships/:membership_id/permissions` | `membership:read` |  |  |  | GET /api/v1/tenancy/organization/memberships/:membership_id/permissions |
| POST | `/tenancy/organization/memberships/:membership_id/restore` | `membership:delete` | req | team |  | POST /api/v1/tenancy/organization/memberships/:membership_id/restore |
| GET | `/tenancy/organization/notification-policies` | `notification-policy:read` |  |  |  | GET /api/v1/tenancy/organization/notification-policies |
| POST | `/tenancy/organization/notification-policies` | `notification-policy:manage` | req |  |  | POST /api/v1/tenancy/organization/notification-policies |
| GET | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:read` |  |  |  | GET /api/v1/tenancy/organization/notification-policies/:notification_policy_id |
| PATCH | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | PATCH /api/v1/tenancy/organization/notification-policies/:notification_policy_id |
| DELETE | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | DELETE /api/v1/tenancy/organization/notification-policies/:notification_policy_id |
| GET | `/tenancy/organization/roles` | `role:read` |  |  |  | GET /api/v1/tenancy/organization/roles |
| POST | `/tenancy/organization/roles` | `role:create` | req | team |  | POST /api/v1/tenancy/organization/roles |
| GET | `/tenancy/organization/roles/:role_id` | `role:read` |  |  |  | GET /api/v1/tenancy/organization/roles/:role_id |
| PATCH | `/tenancy/organization/roles/:role_id` | `role:update` |  |  |  | PATCH /api/v1/tenancy/organization/roles/:role_id |
| DELETE | `/tenancy/organization/roles/:role_id` | `role:delete` |  |  |  | DELETE /api/v1/tenancy/organization/roles/:role_id |
| GET | `/tenancy/organization/roles/:role_id/permissions` | `role:read` |  |  |  | GET /api/v1/tenancy/organization/roles/:role_id/permissions |
| PUT | `/tenancy/organization/roles/:role_id/permissions` | `role:update` |  |  |  | PUT /api/v1/tenancy/organization/roles/:role_id/permissions |
| POST | `/tenancy/organization/roles/:role_id/restore` | `role:delete` | req |  |  | POST /api/v1/tenancy/organization/roles/:role_id/restore |
| GET | `/tenancy/organization/settings` | `organization:read` |  |  |  | GET /api/v1/tenancy/organization/settings |
| PATCH | `/tenancy/organization/settings` | `organization:update` |  |  |  | PATCH /api/v1/tenancy/organization/settings |
| POST | `/tenancy/organization/transfer-ownership` | signed in | req | team |  | POST /api/v1/tenancy/organization/transfer-ownership |
| POST | `/tenancy/organizations` | signed in | req |  |  | POST /api/v1/tenancy/organizations |
| GET | `/tenancy/organizations/by-slug/:slug` | signed in |  |  |  | GET /api/v1/tenancy/organizations/by-slug/:slug |
| GET | `/tenancy/permissions` | signed in |  |  |  | GET /api/v1/tenancy/permissions |

### Files

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/uploads` | signed in | req |  |  | POST /api/v1/uploads |
| GET | `/uploads/:upload_id` | signed in |  |  |  | GET /api/v1/uploads/:upload_id |
| DELETE | `/uploads/:upload_id` | signed in |  |  |  | DELETE /api/v1/uploads/:upload_id |
| POST | `/uploads/:upload_id/confirm` | signed in |  |  |  | POST /api/v1/uploads/:upload_id/confirm |

### Notifications and webhooks

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/notify/notifications` | signed in |  |  |  | GET /api/v1/notify/notifications |
| GET | `/notify/notifications/:notification_id` | signed in |  |  |  | GET /api/v1/notify/notifications/:notification_id |
| DELETE | `/notify/notifications/:notification_id` | signed in |  |  |  | DELETE /api/v1/notify/notifications/:notification_id |
| PATCH | `/notify/notifications/:notification_id/read` | signed in |  |  |  | PATCH /api/v1/notify/notifications/:notification_id/read |
| POST | `/notify/notifications/mark-all-read` | signed in |  |  |  | POST /api/v1/notify/notifications/mark-all-read |
| GET | `/notify/notifications/unread-count` | signed in |  |  |  | GET /api/v1/notify/notifications/unread-count |
| GET | `/notify/webhook-events` | `webhook:read` |  |  |  | GET /api/v1/notify/webhook-events |
| GET | `/notify/webhooks` | `webhook:read` |  |  |  | GET /api/v1/notify/webhooks |
| POST | `/notify/webhooks` | `webhook:manage` | req |  |  | POST /api/v1/notify/webhooks |
| GET | `/notify/webhooks/:webhook_id` | `webhook:read` |  |  |  | GET /api/v1/notify/webhooks/:webhook_id |
| PATCH | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | PATCH /api/v1/notify/webhooks/:webhook_id |
| DELETE | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | DELETE /api/v1/notify/webhooks/:webhook_id |
| GET | `/notify/webhooks/:webhook_id/delivery-attempts` | `webhook:read` |  |  |  | GET /api/v1/notify/webhooks/:webhook_id/delivery-attempts |
| POST | `/notify/webhooks/:webhook_id/test` | `webhook:manage` |  |  |  | POST /api/v1/notify/webhooks/:webhook_id/test |

### Subscription billing (the platform)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/billing/entitlement-overrides` | platform admin |  |  |  | GET /api/v1/billing/entitlement-overrides |
| POST | `/billing/entitlement-overrides` | platform admin |  |  |  | POST /api/v1/billing/entitlement-overrides |
| DELETE | `/billing/entitlement-overrides/:entitlement_override_id` | platform admin |  |  |  | DELETE /api/v1/billing/entitlement-overrides/:entitlement_override_id |
| GET | `/billing/entitlements` | `subscription:read` |  |  |  | GET /api/v1/billing/entitlements |
| GET | `/billing/invoices` | `subscription:read` |  |  |  | GET /api/v1/billing/invoices |
| GET | `/billing/payment-methods` | `subscription:read` |  |  |  | GET /api/v1/billing/payment-methods |
| DELETE | `/billing/payment-methods/:payment_method_id` | `subscription:manage` |  | team |  | DELETE /api/v1/billing/payment-methods/:payment_method_id |
| POST | `/billing/payment-methods/:payment_method_id/default` | `subscription:manage` | req | team |  | POST /api/v1/billing/payment-methods/:payment_method_id/default |
| POST | `/billing/payment-methods/setup` | `subscription:manage` | req | team |  | POST /api/v1/billing/payment-methods/setup |
| GET | `/billing/plans` | public |  |  |  | GET /api/v1/billing/plans |
| GET | `/billing/plans/:plan_id` | public |  |  |  | GET /api/v1/billing/plans/:plan_id |
| GET | `/billing/subscriptions` | `subscription:read` |  |  |  | GET /api/v1/billing/subscriptions |
| POST | `/billing/subscriptions` | `subscription:manage` | req | team |  | POST /api/v1/billing/subscriptions |
| GET | `/billing/subscriptions/:subscription_id` | `subscription:read` |  |  |  | GET /api/v1/billing/subscriptions/:subscription_id |
| POST | `/billing/subscriptions/:subscription_id/cancel` | `subscription:manage` | req | team |  | POST /api/v1/billing/subscriptions/:subscription_id/cancel |
| POST | `/billing/subscriptions/:subscription_id/change-plan` | `subscription:manage` | req | team |  | POST /api/v1/billing/subscriptions/:subscription_id/change-plan |
| GET | `/billing/subscriptions/:subscription_id/payment-setup` | `subscription:read` |  |  |  | GET /api/v1/billing/subscriptions/:subscription_id/payment-setup |
| POST | `/billing/subscriptions/:subscription_id/resume` | `subscription:manage` | req | team |  | POST /api/v1/billing/subscriptions/:subscription_id/resume |
| POST | `/billing/webhook` | public |  |  |  | POST /api/v1/billing/webhook |

### Platform administration and operations

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/audit/logs` | platform admin |  |  |  | GET /api/v1/audit/logs |
| GET | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (GET) |
| POST | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (POST) |
| GET | `/users` | platform admin |  |  |  | GET /api/v1/users |
| GET | `/users/:user_id` | platform admin |  |  |  | GET /api/v1/users/:user_id |
| PATCH | `/users/:user_id` | platform admin |  |  |  | PATCH /api/v1/users/:user_id |
| DELETE | `/users/:user_id` | platform admin |  |  |  | DELETE /api/v1/users/:user_id |
| POST | `/users/:user_id/suspend` | platform admin |  |  |  | POST /api/v1/users/:user_id/suspend |
| POST | `/users/:user_id/unsuspend` | platform admin |  |  |  | POST /api/v1/users/:user_id/unsuspend |
| GET | `/internal/ops/circuit-breakers` | token (metrics) |  |  |  | List the outbound circuit breakers (operations only) |
| POST | `/internal/ops/circuit-breakers/:circuit_name/reset` | token (ops-admin) |  |  |  | Reset one circuit breaker (operations only) |
| GET | `/livez` | public |  |  |  | Liveness probe |
| GET | `/readyz` | public |  |  |  | Readiness probe |
| GET | `/metrics` | token (metrics) |  |  |  | Prometheus metrics (operations only) |

<!-- GENERATED:END -->

## 4. In the design, dropped — remove from the frontend

None.
