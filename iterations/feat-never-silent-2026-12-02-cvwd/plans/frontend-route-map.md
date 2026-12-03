# Frontend route map — feat-never-silent-2026-12-02-cvwd

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map feat-never-silent-2026-12-02-cvwd` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

No header, auth or envelope change. New values the frontend should read where it lists reasons, kinds or steps:

| Where | New value | Meaning | Fix code (show your own copy) |
| --- | --- | --- | --- |
| A message's `reason` (skipped), the funnel's `skipped.by_reason`, the trace's `opening_dm` step | `conversation_owned_elsewhere` | Meta refused: its Business Agent or another app owns her chat | `check_conversation_routing` |
| The funnel's `failed.by_reason`, a send attempt's group | `conversation_owned_elsewhere` | the same Meta refusal, counted by result group | `check_conversation_routing` |
| Health problem `kind` (route `GET /app/health/problems`, `kind` filter too) | `conversation_routing` (subject `instagram_account`) | Instagram said another app owns the account's chats and nothing got through since | `check_conversation_routing` |
| Notification type (kind `automation_problem`) | `instagram.conversation_routing` | the problem's one notice | — |
| A comment log (the inbox's automation reply state, outcome lookups) | `nothing_matched` | a comment no live automation matched — never counted, never an `ignored` | `check_keywords` |
| Insight metrics | account: `reach`, `views`, `accounts_engaged`, `total_interactions` (no more `profile_views`, `website_clicks`); story: `reach`, `replies` documented | Meta retired the others (N-D15, N-D16, N-D20) | — |

## 2. Each design operation → its route

### Comment inbox / contact page — "why didn't this get a DM?"

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| A comment's trace | `GET /app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace` (new) | `instagram_comment_id` is the comment's `igco_…` id; steps `received → matched → allowed → started → public_reply → opening_dm → replied`, each `passed` / `stopped` / `not_reached` / `unknown`, with `reason` and `fix` |
| A contact's recent traces | `GET /app/contacts/{contact_id}/trace` (new) | newest first, at most 20; optional `automation_id` filter |

### Automation editor — "test this automation"

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Test with typed text | `POST /app/automations/{automation_id}/keyword-test` with `text` (changed) | **No new `/test` route (N-D19).** Every old field stays; new: `would_start`, `steps[]` (`live → matched → allowed → started`, `passed` / `stopped` / `not_checked` + `reason`), `checked_with` |
| Test with a stored comment | the same route with `instagram_comment_id` instead of `text` | exactly one of `text` / `instagram_comment_id`; optional `instagram_media_id`, `contact_id` (the commenter is used when no contact is given); steps without their context are `not_checked` |

### Account health / support

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Account health | `GET /app/social/instagram/accounts/{channel_account_id}/health` (changed) | new `conversation_routing`: `owned_elsewhere_since`, `last_handoff_reason`, `fix` |
| Copy diagnostics for support | `GET /app/social/instagram/accounts/{channel_account_id}/diagnostics` (new) | the health object, open problems, the funnel (today, last 7 days), optional `instagram_comment_id` trace — no text, usernames or names |
| Problem list | `GET /app/health/problems` (changed) | the new kind `conversation_routing` |

## 3. Every available route

<!-- GENERATED:START -->

253 routes, from `docs/routes.txt`.
Paths drop `/api/v1`; the health and operations routes in the last module sit outside it.
**Gate**: a permission code, `signed in`, `public`, `platform admin` or a token. **Idem** `req`:
`X-Idempotency-Key` required. **Team** `team`: team organizations only (`422` on a personal one).
**#**: the route review number (blank where the review does not name the route). Success is `200`,
or `204` for a `DELETE`. **What it does** is the OpenAPI summary.

| Module | Routes |
| --- | --- |
| [App (the product)](#app-the-product) | 106 |
| [Session and account](#session-and-account) | 52 |
| [Organization and team](#organization-and-team) | 44 |
| [Files](#files) | 4 |
| [Notifications and webhooks](#notifications-and-webhooks) | 14 |
| [Subscription billing (the platform)](#subscription-billing-the-platform) | 19 |
| [Platform administration and operations](#platform-administration-and-operations) | 14 |

### App (the product)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/app/analytics/automations/:automation_id` | `instagram-account:read` |  | team |  | Get automation analytics |
| GET | `/app/analytics/broadcasts/:broadcast_id` | `instagram-account:read` |  | team |  | Get broadcast analytics |
| GET | `/app/analytics/channel-accounts/:channel_account_id` | `instagram-account:read` |  | team |  | Get Instagram account analytics |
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
| GET | `/app/automations/:automation_id/health` | `automation:read` |  | team |  | Get an automation's health |
| POST | `/app/automations/:automation_id/keyword-test` | `automation:read` |  | team |  | Test an automation |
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
| GET | `/app/contacts/:contact_id/automation-outcomes` | `contact:read` |  | team |  | Show why a contact did or didn't get each automation's DM |
| POST | `/app/contacts/:contact_id/failed-messages/retry` | `contact:update` | req | team |  | Retry a contact's failed messages |
| GET | `/app/contacts/:contact_id/failed-messages/summary` | `contact:read` |  | team |  | Count a contact's failed messages |
| GET | `/app/contacts/:contact_id/trace` | `contact:read` |  | team | 1.2 | Trace why a contact's comments and messages did or didn't get through |
| POST | `/app/contacts/bulk-actions` | `contact:update` | req | team |  | Run a bulk action on contacts |
| GET | `/app/health/problems` | `automation:read` |  | team | 3.7 | List the organization's health problems |
| GET | `/app/saved-replies` | `contact:read` |  | team |  | List saved replies |
| POST | `/app/saved-replies` | `contact:update` | req | team |  | Create a saved reply |
| GET | `/app/saved-replies/:saved_reply_id` | `contact:read` |  | team |  | Get a saved reply |
| PATCH | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Update a saved reply |
| DELETE | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Delete a saved reply |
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
| GET | `/app/social/channel-accounts/:channel_account_id/capabilities` | `channel-account:read` |  | team |  | List what a channel account can do |
| POST | `/app/social/channel-accounts/:channel_account_id/pause` | `channel-account:manage` |  | team |  | Pause a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/resume` | `channel-account:manage` |  | team |  | Resume a channel account |
| GET | `/app/social/channel-connections` | `channel-account:read` |  | team |  | List channel connections |
| GET | `/app/social/channel-connections/:channel_connection_id` | `channel-account:read` |  | team |  | Get a channel connection |
| DELETE | `/app/social/channel-connections/:channel_connection_id` | `channel-account:manage` |  | team |  | Disconnect a business |
| POST | `/app/social/channel-connections/:channel_connection_id/accounts` | `channel-account:manage` | req | team |  | Connect picked channel accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ad-accounts` | `channel-account:read` |  | team |  | List a channel connection's ad accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ads` | `channel-account:read` |  | team |  | List one ad account's ads |
| POST | `/app/social/channel-connections/:channel_connection_id/reconnect` | `channel-account:manage` |  | team |  | Start a reconnect of a channel connection |
| GET | `/app/social/channel-connections/:channel_connection_id/shared-assets` | `channel-account:read` |  | team |  | List a channel connection's shared assets |
| POST | `/app/social/channel-connections/:provider/callback` | `channel-account:manage` | req | team |  | Finish a channel connection |
| GET | `/app/social/channel-connections/:provider/connect-options` | `channel-account:read` |  | team |  | Read the connect options |
| POST | `/app/social/channel-connections/:provider/data-deletion` | public |  |  |  | Meta: delete the person's data (data deletion) |
| POST | `/app/social/channel-connections/:provider/deauthorize` | public |  |  |  | Meta: the app was removed (deauthorize) |
| POST | `/app/social/channel-connections/:provider/start` | `channel-account:manage` |  | team |  | Start a channel connection |
| GET | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Verify the Instagram webhook subscription |
| POST | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Receive an Instagram webhook delivery |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments` | `instagram-account:read` |  | team |  | List an Instagram account’s comments |
| DELETE | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id` | `instagram-comment:manage` |  | team |  | Delete an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/automation-outcomes` | `instagram-account:read` |  | team |  | Show why automations did or didn't answer a comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide` | `instagram-comment:manage` |  | team |  | Hide an Instagram comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies` | `instagram-comment:manage` | req | team |  | Reply to an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/trace` | `instagram-account:read` |  | team | 1.1 | Trace why a comment did or didn't get a DM |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide` | `instagram-comment:manage` |  | team |  | Unhide an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/diagnostics` | `instagram-account:read` |  | team | 4.4 | Get an Instagram account's support diagnostics |
| GET | `/app/social/instagram/accounts/:channel_account_id/health` | `instagram-account:read` |  | team | 3.5 | Get an Instagram account's health |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights` | `instagram-account:read` |  | team |  | Get Instagram account insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media` | `instagram-account:read` |  | team |  | List Instagram media insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id` | `instagram-account:read` |  | team |  | Get Instagram media insight |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/stories` | `instagram-account:read` |  | team |  | List Instagram story insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/media` | `instagram-account:read` |  | team |  | List Instagram posts and reels |
| GET | `/app/social/instagram/accounts/:channel_account_id/mentions` | `instagram-account:read` |  | team |  | List Instagram mentions |
| POST | `/app/social/instagram/accounts/:channel_account_id/message-access-checks` | `instagram-account:manage` |  | team |  | Check message access now |
| GET | `/app/social/instagram/accounts/:channel_account_id/sending-status` | `instagram-account:read` |  | team |  | Get an Instagram account sending status |
| PATCH | `/app/social/instagram/accounts/:channel_account_id/settings` | `instagram-account:manage` |  | team |  | Change an Instagram account settings |
| GET | `/app/social/instagram/accounts/:channel_account_id/stories` | `instagram-account:read` |  | team |  | List live Instagram stories |
| GET | `/app/social/instagram/accounts/:channel_account_id/tagged-media` | `instagram-account:read` |  | team |  | List Instagram tagged media |
| GET | `/app/social/instagram/conversations` | `contact:read` |  | team |  | List Instagram conversations |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:read` |  | team |  | Get an Instagram conversation |
| PATCH | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:update` |  | team |  | Update an Instagram conversation |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:read` |  | team |  | List an Instagram conversation’s messages |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:update` | req | team |  | Reply in an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions` | `contact:update` |  | team |  | React to an Instagram message |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:read` |  | team |  | List an Instagram conversation’s notes |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:update` | req | team |  | Add a note to an Instagram conversation |
| DELETE | `/app/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id` | `contact:update` |  | team |  | Remove a note from an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/read` | `contact:read` |  | team |  | Mark an Instagram conversation read |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/release` | `contact:update` |  | team |  | Release an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/take` | `contact:update` |  | team |  | Take an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/typing` | `contact:update` |  | team |  | Send the typing indicator in an Instagram conversation |
| GET | `/app/social/instagram/conversations/changes` | `contact:read` |  | team |  | Poll Instagram conversation changes |
| GET | `/app/social/instagram/conversations/counts` | `contact:read` |  | team |  | Count Instagram conversations |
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

| # | Design feature | Where in the design | Decision | In the frontend |
| --- | --- | --- | --- | --- |
| 1 | A separate `POST /automations/{automation_id}/test` route | BRIEF.md:8, routes-final § 2 rev 1 | Folded into route 35 `keyword-test` (N-D19) | Call `keyword-test` with the new body fields |
| 2 | `400 automation_not_testable` | routes-final § 2 rev 1 | Dropped (N-D19): such kinds answer `allowed` / `started` `not_checked` (`kind_not_checked`) | Show "not checked for this kind" |
| 3 | The trace's `found_by` | routes-final § 1 rev 1 | Dropped (N-D18): nothing stored tells the two apart | — |
| 4 | Account metrics `profile_views`, `website_clicks`; story `impressions`, `taps_forward`, `taps_back`, `exits` | insights screens | Retired by Meta, removed with no replacement (N-D15, N-D16) | Hide those tiles; old snapshots still carry them by name |
