# Audit logs

Meepzo-be records security-relevant mutations in `audit.logs` via `recordScopedAuditEvent` (controllers) and `recordAuditEvent` (infrastructure). Writes are **best-effort**: failures are logged and must not fail the HTTP request.

## Query API

- `GET /api/v1/tenancy/organization/audit-logs` — requires `audit-log:read`, scoped to the active organization carried by the access token's `org` claim (`withAppDatabaseContext`, organization scope).
- `GET /api/v1/audit/logs` — global `SUPER_ADMIN` only; cross-tenant listing runs under `withMaintenanceDatabaseContext(MAINTENANCE_SCOPE.GLOBAL_ADMIN)` (`app.global_admin = true`) so FORCE RLS / `meepzo_be_app` see all tenants explicitly.

## Action catalog

Actions are named `<domain>.<resource>.<verb>` (the API-key actions keep their `organization.`
prefix). This catalog and the code are one set: `audit-action-catalog.policy.unit.test.ts` fails when
a row names an action no code emits, or the code emits an action with no row.

**Severity.** `WARNING` marks a change to how an organization or account can be reached or used — a
credential minted, rotated or revoked; ownership transferred; an organization deleted or its status
changed; a security-policy change; a new webhook destination — plus every denial and break-glass use
(recovery code, `super_admin` token, admin action on a user). Everything else is `INFO`.

**Organization log.** A row carries `organization_id` — and so appears in that organization's own
`GET /tenancy/organization/audit-logs` — when the change belongs to an organization: everything under
Tenancy, Billing, Notify and App below. Auth, User and operations rows are tenantless. A deleted
organization's pending rows still land: the `audit.logs` insert policy resolves the organization
through a resolver that sees deleted organizations.

### Auth

Rows written before the password routes were removed may also carry `auth.password.change` and
`auth.password.reset` (history, read only — nothing writes them now).

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `auth.login` | `session` | Successful login on any surface — email code, WebAuthn, OAuth, MFA second factor (`metadata.source`; a `password` source is history, from the removed password login) |
| `auth.login_failure` | `session` | Failed login on any surface — anonymous actor (see [Actors](#actors)) |
| `auth.logout` | `session` | Bearer logout |
| `auth.organization.switch` | `session` | Active organization switched (`metadata.target`) |
| `auth.session.revoke` | `session` | One session revoked |
| `auth.session.revoke_all` | `session` | All sessions revoked |
| `auth.step_up` | `user` | Step-up re-authentication passed (`metadata.factor`) |
| `auth.auth_method.create` | `auth_method` | Sign-in method linked |
| `auth.auth_method.delete` | `auth_method` | Sign-in method removed |
| `auth.oauth.link` | `auth_method` | A Google or Apple account linked to the signed-in person by the OAuth link mode (`WARNING`, `metadata.provider`, `metadata.auth_method_id`) |
| `auth.trusted_device.create` | `trusted_device` | "Trust this device for 30 days" ticked on a right 2FA code (`POST /auth/mfa/login`, `metadata.trusted_device_ids`) |
| `auth.trusted_device.revoke` | `trusted_device` | Trusted devices ended early, one row per action (`metadata.trusted_device_ids`, `metadata.reason`: `over_limit` — an 11th ended the oldest, `mfa_off` — the last 2FA factor removed, `sign_out_everywhere_else`, `revoked_by_user` — the person revoked one on `DELETE /auth/me/trusted-devices/{trusted_device_id}`, `email_changed` — the person moved their sign-in address and every other device ended, change-sign-in EM11) |
| `auth.mfa.enroll_init` | `mfa_method` | MFA enrollment started |
| `auth.mfa.enroll_confirm` | `mfa_method` | MFA enrollment confirmed — recovery codes issued |
| `auth.mfa.recovery_codes_regenerate` | `mfa_method` | MFA recovery codes replaced (`POST /auth/me/mfa/recovery-codes`, change-sign-in MF5): every earlier unused code stopped working and 10 new ones were issued (`WARNING`, like `auth.mfa.recovery_code_used`; `metadata.mfa_method_id`; never a code) |
| `auth.mfa.delete` | `mfa_method` | MFA method removed |
| `auth.mfa.step_up` | `mfa_method` | MFA step-up passed (`metadata.factor`: `mfa`, or `provisional_mfa` for a factor still provisional — A-1) |
| `auth.mfa.step_up_failure` | `mfa_method` | MFA step-up failed |
| `auth.mfa.recovery_code_used` | `mfa_method` | Login completed with an MFA recovery code (`WARNING`) |
| `auth.webauthn.register` | `webauthn_credential` | Passkey registered (`metadata.settled`: `true` when added under an authenticator-app or passkey re-sign-in, `false` otherwise — under an email-code or a not-yet-settled re-sign-in, or a session with no readable window — and it settles 72 hours later) |
| `auth.webauthn.rename` | `webauthn_credential` | Passkey renamed (`metadata.credential_id`; the name itself is not logged — it is the person's own text) |
| `auth.webauthn.revoke` | `webauthn_credential` | Passkey revoked |
| `auth.webauthn.step_up` | `webauthn_credential` | Passkey re-sign-in passed (`metadata.factor`: `passkey`, or `provisional_passkey` for a passkey not settled yet; `metadata.credential_id`) |
| `auth.webauthn.step_up_failure` | `webauthn_credential` | Passkey re-sign-in failed — a bad or spent challenge, or an assertion that does not verify (`INFO`, like `auth.mfa.step_up_failure`) |
| `auth.permission.denied` | `route` | A role, organization-permission, API-key-scope or organization-MFA check refused the request (`WARNING`) |
| `auth.super_admin.token_issued` | `session` | A `super_admin` access token was minted (`WARNING`) |

### Tenancy

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `tenancy.organization.create` | `organization` | Organization created — recorded in the new organization's log |
| `tenancy.organization.update` | `organization` | Name, slug or status changed (`metadata.changed_fields`; a status change at `WARNING`) |
| `tenancy.organization.delete` | `organization` | Organization deleted (`WARNING`; when the delete erased Instagram accounts (launch D54), `metadata.erased_instagram_account_public_ids` and `metadata.erased_instagram_post_count` — the one record of that erase; a delete the reconcile worker finishes writes no row) |
| `tenancy.organization_settings.update` | `organization_settings` | Settings changed (`metadata.changed_fields`; a `security_policy` change at `WARNING`) |
| `tenancy.membership.create` | `membership` | Member invited — one entry per email of an invite answered `invited`; an invitation is sent |
| `tenancy.membership.update` | `membership` | Member's role or status changed (the member in `target_user_id`) |
| `tenancy.membership.delete` | `membership` | Member removed |
| `tenancy.membership.leave` | `membership` | Member left the organization |
| `tenancy.membership.restore` | `membership` | Removed member restored |
| `tenancy.membership.transfer_ownership` | `organization` | Ownership transferred — the new owner in `target_user_id` (`WARNING`) |
| `tenancy.membership_invitation.accept` | `membership_invitation` | Invitation accepted — recorded in the joined organization's log |
| `tenancy.membership_invitation.decline` | `membership_invitation` | Invitation declined by the invitee — recorded in the inviting organization's log |
| `tenancy.membership_invitation.resend` | `membership_invitation` | Invitation resent |
| `tenancy.membership_invitation.revoke` | `membership_invitation` | Invitation revoked |
| `tenancy.role.create` | `role` | Role created |
| `tenancy.role.update` | `role` | Role renamed or redescribed |
| `tenancy.role.delete` | `role` | Role deleted |
| `tenancy.role.restore` | `role` | Deleted role restored |
| `tenancy.role_permissions.put` | `role` | Role's permission set replaced (`metadata.permission_codes`) |
| `tenancy.notification_policy.create` | `notification_policy` | Notification policy created |
| `tenancy.notification_policy.update` | `notification_policy` | Notification policy changed |
| `tenancy.notification_policy.delete` | `notification_policy` | Notification policy deleted |
| `organization.api_key.create` | `organization_api_key` | API key minted (`WARNING`; `metadata.scopes_defaulted` — `true` when `scopes` was left out and the key got everything the creator can grant) |
| `organization.api_key.update` | `organization_api_key` | API key renamed, re-scoped or re-activated |
| `organization.api_key.revoke` | `organization_api_key` | API key revoked (`WARNING`) |
| `organization.api_key.rotate` | `organization_api_key` | API key secret rotated (`WARNING`) |

### Billing

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `billing.subscription.create` | `subscription` | Subscription started (`metadata.plan_public_id`) |
| `billing.subscription.change_plan` | `subscription` | Plan changed (`metadata.plan_public_id` is the plan now; `is_scheduled` — a move down waiting for the period end; `scheduled_change_at`) |
| `billing.subscription.cancel` | `subscription` | Cancellation requested |
| `billing.subscription.resume` | `subscription` | Cancellation withdrawn |
| `billing.plan_state.changed` | `subscription` | A plan-state change no user made — Stripe's webhook or the plan-state check (grace end, trial end, a scheduled move); no actor (`metadata.source` `stripe` with `stripe_event_id`, or `system` with `change_key`; `change`, `previous` / `current` `{state, plan_public_id}`) — one row per change (P366, P367) |
| `billing.entitlement_override.set` | `entitlement_override` | A super admin set an organization's entitlement override (WARNING, in the target organization's log; `metadata.key`, `value`, `previous_value` — `null` for a new key, `expires_at`, `reason`) (P270) |
| `billing.entitlement_override.remove` | `entitlement_override` | A super admin removed an organization's entitlement override (WARNING; `metadata.key`, `value` `null`, `previous_value`) (P270) |
| `billing.payment_method.delete` | `payment_method` | A card removed from the organization's Stripe customer (WARNING; `metadata.card_brand`, `card_last_digits` — never more of the card) |
| `billing.payment_method.set_default` | `payment_method` | A card made the default for the customer and the live subscription (WARNING; `metadata.card_brand`, `card_last_digits`) |

### Notify

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `notify.webhook.create` | `webhook` | Webhook created — a new outbound destination (`WARNING`, `metadata.url_origin`) |
| `notify.webhook.update` | `webhook` | Webhook changed (`metadata.changed_fields`; a URL change at `WARNING` with its origin) |
| `notify.webhook.delete` | `webhook` | Webhook deleted |

A webhook URL is recorded as its origin only — the path and query can carry the receiver's secret.

### App

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `app.channel_connection.connect` | `channel_connection` | A channel connection's login finished — a new connection, or a reconnect of an existing one (`POST /app/social/channel-connections/{provider}/callback`) (`WARNING`, `metadata.channel_connection_public_id`, `metadata.provider`, `metadata.is_reconnect`, `metadata.reconnected_account_count`) — after the commit, best-effort; public ids only, never the token, the code or the state; replaces the launch's `app.instagram_account.connect` |
| `app.channel_account.connect` | `channel_account` | One account connected by a pick (`POST /app/social/channel-connections/{channel_connection_id}/accounts`) — one row per account the pick connected (`WARNING`, `metadata.channel_account_public_id`, `metadata.channel_connection_public_id`) — after the pick's commit, best-effort |
| `app.channel_connection.disconnect` | `channel_connection` | A channel connection disconnected (`DELETE /app/social/channel-connections/{channel_connection_id}`) — every account on it revoked and its token erased (`WARNING`, `metadata.channel_connection_public_id`, `metadata.disconnected_account_count`) — after the commit, best-effort |
| `app.channel_account.disconnect` | `channel_account` | One channel account disconnected (route 8) — revoked, its lanes stopped; the connection's token erased with its last account (`WARNING`, `metadata.channel_account_public_id`, `metadata.old_value` / `metadata.new_value` — `{ connection_status }`) — after the commit, best-effort; replaces the launch's `app.instagram_account.disconnect` |
| `app.channel_account.pause` | `channel_account` | The owner paused the account's sending (route 9) (`INFO`, `metadata.channel_account_public_id`, `metadata.old_value` / `metadata.new_value` — `{ is_paused }`) |
| `app.channel_account.resume` | `channel_account` | The owner's pause cleared (route 10) (`INFO`, as pause) |
| `app.channel_connection.deauthorize` | `channel_connection` | Meta's deauthorize callback (route 16, `…/channel-connections/meta/deauthorize`) — the app was removed; in this organization the accounts the signed id reached (the account of that id, else every account of that business's connections) were revoked, and a connection's token erased with its last account (`WARNING`, anonymous actor, `metadata.source = 'meta'`, `metadata.match` — `provider_account` or `provider_business`, `metadata.channel_account_public_ids`, `metadata.revoked_channel_connection_public_ids` — on a business match) — one row per organization changed, after its commit, best-effort; none when nothing was left to do; replaces the launch's `app.instagram_account.deauthorize`. With `META_CALLBACK_VERIFY_ENABLED` (fix-dm-engine-hardening R20, CC1) nothing is revoked at the callback: `metadata.match` may also be `provider_user` (the person who made the connection, matched first), the id lists are empty and `metadata.queued_check_count` says how many token checks wait — the paced check revokes only a connection Meta says is invalid; an unmatched id's paced checks of every live connection write no row |
| `app.channel_connection.data_deletion` | `channel_connection` | Meta's data-deletion callback (route 17) — as the deauthorize, plus the accounts' profiles and stored posts erased in this organization (`WARNING`, anonymous actor, `metadata.source = 'meta'`, `metadata.match`, `metadata.channel_account_public_ids`, `metadata.revoked_channel_connection_public_ids`, `metadata.confirmation_code` — the code Meta got, the request's only record, `metadata.erased_post_count`) — one row per organization changed, after its commit, best-effort; none when nothing was left to do; replaces the launch's `app.instagram_account.data_deletion`. With `META_CALLBACK_VERIFY_ENABLED` (R20, CC2): the checks as the deauthorize, plus `metadata.erased_person_connection_count` — the connections whose Meta person id (`provider_user_id`) the request erased; the business's profiles and posts go only when a check confirms its token invalid |
| `app.instagram_webhook_event.replayed` | `instagram_webhook_event` | The operator replay of webhook events (`pnpm ops:instagram-webhook:replay`, fix-dm-engine-hardening R15, WH4): this organization's **skipped** events (except `erased` / `unsent`) that still held their masked payload and its **failed** events sent back to intake (never a processed one) (`WARNING`, anonymous actor, `metadata.source = 'operator'`, `metadata.reason`, `metadata.channel_account_public_id`, `metadata.received_from` / `received_to`, `metadata.listed_count`, `metadata.replayed_count`) — one row per run, best-effort |
| `app.instagram_account_settings.update` | `instagram_account` | Instagram account settings changed (`PATCH /app/social/instagram/accounts/{channel_account_id}/settings`, route 12) (`INFO`, `metadata.channel_account_public_id`, `metadata.changed_fields` — the changed field names, `metadata.old_value` / `metadata.new_value` — those fields' values before and after) — recorded after the change commits, best-effort |
| `app.contact.delete` | `contact` | A contact's personal data erased at the person's request (`WARNING`, `metadata.contact_public_id` only) — recorded after the erase commits, best-effort |
| `app.contact.update` | `contact` | The team changed a contact's note or tags (`INFO`, `metadata.contact_public_id` and `changed_fields` — names only, never the note or a tag) — after commit, best-effort (feat-instagram-dm-sending CT10) |
| `app.contact.automations_pause` | `contact` | The team paused automations for one contact (`WARNING`, `metadata.contact_public_id`; D71) — after commit, best-effort |
| `app.contact.automations_resume` | `contact` | The team switched that pause off (`WARNING`, `metadata.contact_public_id`) — after commit, best-effort |
| `app.contact.bulk_action` | `contact` | A bulk tag or pause action on one account's contacts was queued (`INFO`, `metadata.channel_account_public_id`, `action`, `matched_count`) — after the job is queued (CT7) |
| `app.contact_tag.update` | `contact_tag` | A tag was renamed or recoloured (`INFO`, `metadata.contact_tag_public_id`, `target_contact_tag_public_id`, `changed_fields` — names only — and `matched_count`, the contacts the rename job touches) — after commit, best-effort (feat-notifications-links-tags-and-inbox R5) |
| `app.contact_tag.merge` | `contact_tag` | Tags were merged into one (`WARNING`, `metadata.source_contact_tag_public_ids`, `target_contact_tag_public_id`, `matched_count`) — after commit, best-effort |
| `app.contact_tag.delete` | `contact_tag` | A tag was deleted and its removal from contacts queued (`WARNING`, `metadata.contact_tag_public_id`) — after commit, best-effort |
| `app.contact.bulk_delete` | `contact` | A bulk erase of one account's contacts was queued — `POST /app/contacts/bulk-deletions` (`WARNING`, `metadata.channel_account_public_id`, `matched_count` and `selection` `ids` or `filter`) — one entry per request after the job is queued, never one per contact (feat-audience CB8) |
| `app.contact_export.create` | `contact_export` | A member started a contact CSV export — `POST /app/contact-exports` (`INFO`, `metadata.contact_export_public_id`, `channel_account_public_id` and `selection` `ids`, `filter` or `account`) — after the request commits, best-effort; none when the route answers the member's running export of that account (feat-audience CEC6) |
| `app.contact_export.url_minted` | `contact_export` | A fresh 15-minute download link to a completed export was minted on `GET /app/contact-exports/{contact_export_id}` (`INFO`, `metadata.contact_export_public_id`) — on every read that mints one, like `user.data_export.url_minted` (feat-audience CE6) |
| `app.instagram_message.retry` | `contact` · `automation` | The owner pressed "Retry failed messages" on a contact (route 26) or an automation (route 37) (`INFO`, `metadata.contact_public_id` or `automation_public_id`, `failed_count`, `retried_count`, `not_retryable`, `is_queued`) — counts only (SN18) |
| `app.automation.create` | `automation` | Automation created — also the frontend's Duplicate (`INFO`, `metadata.automation_public_id`) — recorded after the create commits, best-effort |
| `app.automation.update` | `automation` | Automation edited or turned on or off (`INFO`, `metadata.automation_public_id`, `metadata.changed_fields` — names only, never values; `expected_updated_at` is not a change) |
| `app.automation.go_live` | `automation` | Automation went live — every go-live check passed (`INFO`, `metadata.automation_public_id`) — none when it was already live (feat-instagram-dm-sending R13, route 32) |
| `app.automation.pause` | `automation` | Automation paused (`INFO`, `metadata.automation_public_id`, `metadata.mode` — `keep` or `cancel` for its open runs) — none when it was already paused (R13, route 33) |
| `app.automation.duplicate` | `automation` | Automation copied as a draft (`INFO`, `metadata.automation_public_id` — the copy, `metadata.source_automation_public_id`) (R13, route 34) |
| `app.automation.restore` | `automation` | A deleted automation restored — a draft as a draft, else paused (`INFO`, `metadata.automation_public_id`, `metadata.status`; change-automation-lifecycle AL3) |
| `app.automation.delete` | `automation` | Automation deleted with why (`WARNING`, `metadata.automation_public_id`, `metadata.delete_reason`, `metadata.cancelled_run_count` — the open runs cancelled with it) |
| `app.automation_backfill.start` | `automation_backfill` | A past-comments read started on a live comment automation (`INFO`, `metadata.automation_backfill_public_id`, `metadata.automation_public_id`, `metadata.days`) — after the start commits, best-effort (feat-instagram-dm-sending R15, route 38) |
| `app.segment.create` | `segment` | A segment saved on one channel account (`INFO`, `metadata.segment_public_id`, `channel_account_public_id`) — after the create commits, best-effort (feat-instagram-dm-sending BC6) |
| `app.segment.update` | `segment` | A segment's name or conditions changed (`INFO`, `metadata.segment_public_id`, `changed_fields` — names only); none when nothing changed |
| `app.instagram_conversation.update` | `instagram_conversation` | The team changed a conversation's state, holder or snooze (route 159, `INFO`, `metadata.instagram_conversation_public_id` and `changed_fields` — names only); none when nothing changed (feat-instagram-inbox R7) |
| `app.instagram_conversation.take` | `instagram_conversation` | A member took a conversation — the automations wait (route 160, `INFO`, `metadata.instagram_conversation_public_id`); none for a repeat by the same member |
| `app.instagram_conversation.release` | `instagram_conversation` | A conversation was released — the automations resume (route 161, `INFO`, `metadata.instagram_conversation_public_id`) |
| `app.instagram_conversation.reply` | `instagram_conversation` | A team member's reply was sent directly (route 165, `INFO`, `metadata.instagram_conversation_public_id`, `instagram_conversation_message_public_id` and `send_status` — never the text); written after the send's result is saved (feat-instagram-inbox R8) |
| `app.instagram_conversation.reply_retry` | `instagram_conversation` | A failed team reply was sent again on the same message (`INFO`, `metadata.instagram_conversation_public_id`, `instagram_conversation_message_public_id` and `send_status` — never the text) — after the send's result is saved (feat-notifications-links-tags-and-inbox R8) |
| `app.instagram_conversation.note_add` | `instagram_conversation` | A member added an internal note to a conversation (route 168, `INFO`, `metadata.instagram_conversation_public_id` and `instagram_conversation_note_public_id` — never the text) (feat-instagram-inbox R9) |
| `app.instagram_conversation.note_delete` | `instagram_conversation` | A note was removed — the author's own, or another member's with `contact:delete` (route 169, `INFO`, the conversation's and the note's public ids) |
| `app.instagram_comment.reply` | `instagram_comment` | The team replied publicly under a comment (route 176, `INFO`, `metadata.channel_account_public_id` and `instagram_comment_public_id` — never the text); none when Instagram may have taken the reply but did not answer — the reply is kept `unconfirmed` and its later settle by the replies reads writes no audit row either (feat-instagram-engage R3; change-instagram-ux-polish R4) |
| `app.instagram_comment.hide` | `instagram_comment` | A comment hidden on Instagram (route 177, `INFO`, the account's and the comment's public ids); none for a repeat |
| `app.instagram_comment.unhide` | `instagram_comment` | A hidden comment shown again (route 178, `INFO`, the account's and the comment's public ids); none for a repeat |
| `app.instagram_comment.delete` | `instagram_comment` | A comment deleted on Instagram and removed from the comment inbox (route 179, `WARNING`, the account's and the comment's public ids) |
| `app.segment.delete` | `segment` | A segment deleted (soft, `WARNING`, `metadata.segment_public_id`) |
| `app.saved_reply.create` | `saved_reply` | A saved reply added (route 171, `INFO`, `metadata.saved_reply_public_id` — never the title or text) (feat-instagram-inbox R10) |
| `app.saved_reply.update` | `saved_reply` | A saved reply's title or text changed (route 173, `INFO`, `metadata.saved_reply_public_id` and `changed_fields` — names only); none when nothing changed |
| `app.saved_reply.delete` | `saved_reply` | A saved reply deleted for good (route 174, `WARNING`, `metadata.saved_reply_public_id`) |
| `app.broadcast.create` | `broadcast` | A broadcast draft made on one channel account (`INFO`, `metadata.broadcast_public_id`, `channel_account_public_id`) — after the create commits, best-effort (feat-instagram-dm-sending BC6, ROUTE R22) |
| `app.broadcast.update` | `broadcast` | A draft's name, audience, messages or button automation changed (`INFO`, `metadata.broadcast_public_id`, `changed_fields` — names only); none when nothing changed |
| `app.broadcast.send` | `broadcast` | A draft sent — now, at a time or when her chat opens (`INFO`, `metadata.broadcast_public_id`, `mode`) |
| `app.broadcast.cancel` | `broadcast` | A broadcast cancelled by its owner (`WARNING`, `metadata.broadcast_public_id`, `previous_status`) |
| `app.broadcast.delete` | `broadcast` | A draft, done or cancelled broadcast deleted (soft, `WARNING`, `metadata.broadcast_public_id`, `status`) |

No Instagram account row ever holds the Instagram token or the authorization code; the contact row never holds an erased value (launch CT12).

### User

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `user.settings.update` | `user_settings` | User settings changed |
| `user.settings.analytics_consent.update` | `user_settings` | The person gave an analytics answer while signed in (a receipt — the browser's cookie decides what runs); `metadata` holds the decision, its policy version and when — the proof of consent (launch D85, change-cookie-consent CC2) |
| `user.self.delete` | `user` | Account deleted by its owner (`WARNING`) |
| `user.email.confirm` | `user` | The person confirmed their email with the emailed link (`POST /auth/email/confirm`, feat-instagram-dm-sending UN7); the actor is the person the token belonged to |
| `user.email.change_request` | `user` | The person asked to move their sign-in address (`POST /auth/me/email-change`, change-sign-in EM11); metadata holds no address and never whether the address was taken |
| `user.email.change` | `user` | The person confirmed the move with the code sent to the new address (`POST /auth/me/email-change/confirm`; `WARNING` — the sign-in address moved); no address in metadata |
| `user.email.change_cancel` | `user` | The person cancelled a pending move (`DELETE /auth/me/email-change`); written only when a pending change was ended — a cancel with nothing pending writes nothing |
| `user.data_export.request` | `user_data_export` | Personal-data export requested |
| `user.data_export.url_minted` | `user_data_export` | Export download link issued |
| `user.admin.update` | `user` | A super admin changed a user |
| `user.admin.delete` | `user` | A super admin deleted a user (`WARNING`) |
| `user.admin.suspend` | `user` | A super admin suspended a user (`WARNING`) |
| `user.admin.unsuspend` | `user` | A super admin unsuspended a user (`WARNING`) |

### Audit and operations

| Action | Resource type | When |
| ------ | ------------- | ---- |
| `audit.admin.read` | `audit_log` | Cross-tenant audit listing by a super admin (`WARNING`) |
| `queue.pause` | `queue` | Bull Board: one queue paused |
| `queue.resume` | `queue` | Bull Board: one queue resumed |
| `queue.pause_all` | `queue` | Bull Board: every queue paused |
| `queue.resume_all` | `queue` | Bull Board: every queue resumed |
| `queue.clean` | `queue` | Bull Board: a queue's jobs in one state removed |
| `queue.retry` | `queue` | Bull Board: a queue's jobs in one state retried |
| `queue.promote` | `queue` | Bull Board: a queue's delayed jobs promoted |
| `queue.empty` | `queue` | Bull Board: queue emptied |
| `queue.obliterate` | `queue` | Bull Board: queue obliterated |
| `queue.concurrency` | `queue` | Bull Board: worker concurrency changed |
| `queue.job.add` | `queue` | Bull Board: job added |
| `queue.job.retry` | `queue` | Bull Board: one job retried |
| `queue.job.clean` | `queue` | Bull Board: one job removed |
| `queue.job.promote` | `queue` | Bull Board: one delayed job promoted |
| `queue.job.update_data` | `queue` | Bull Board: one job's data edited |
| `queue.unknown` | `queue` | Bull Board: an unrecognised mutating request (method and URL in `metadata`) |
| `queue.dlq.replayed` | `bullmq_dead_letter_job` | A dead-lettered job replayed by an operator (`pnpm tool:dlq-replay`) |
| `queue.dlq.auto_retried` | `bullmq_dead_letter_job` | A dead-lettered job retried by the DLQ sweeper — system actor (see [Actors](#actors)) |

## Row shape

- `public_id` — the row's own public id (`aud_…`), minted by every writer; the list API returns it as `id` and the S3 export writes it as each line's `id`. The bigserial `id` never leaves the database.
- `actor_user_id` / `actor_api_key_id` — the acting user or organization API key, resolved by the drain from the public id the request carried; both NULL only for an anonymous row (see [Actors](#actors)).
- `organization_id` — set when the mutation is organization-scoped (resolved from the access token's `org` claim).
- `metadata` — public ids and non-PII context (no passwords or tokens). The list API and the export run `sanitizeAuditMetadata` (`audit.serializer.ts`): the internal-id keys `auth_method_id` / `mfa_method_id` are dropped, and a value under a credential-like key (`password`, `secret`, `token`, `api_key`, …, but never a `*public_id` key) is replaced by `[REDACTED]`.

## Actors

Every row names exactly one actor:

| Actor | Input field | Stored as |
| ----- | ----------- | --------- |
| User | `actorUserPublicId` | `actor_user_id` |
| Organization API key | `actorApiKeyPublicId` | `actor_api_key_id` |
| Anonymous — pre-authentication events (`auth.login_failure`) and Meta's signed callbacks (`app.channel_connection.deauthorize`, `.data_deletion` — `metadata.source = 'meta'`) | `anonymousActor: true` | both actor columns NULL, `metadata.actor_kind = 'anonymous'` |
| System — the DLQ sweeper's automatic retry (`queue.dlq.auto_retried`, written straight to `audit.logs`) | — | both actor columns NULL, `metadata.actor_kind = 'system'` |

`buildAuditActorFields(auth)` picks the user or key field for a request principal. An anonymous row
never names the account the caller tried (that would confirm the account exists); the IP address and
user agent are what an investigator queries on.

Three layers hold the rule. The `AuditActor` type ([`audit.types.ts`](../../../src/domains/audit/audit.types.ts))
makes an actorless call fail to compile. The outbox CHECK `chk_audit_outbox_actor_present` admits an
actorless row only when it is declared anonymous. `AuditService.record` logs `audit.record.missingActor`
at `error` and drops a value that bypassed the type. Before the actor was a type, actorless calls
compiled and were dropped at runtime — failed logins, recovery-code uses and API-key
permission denials never reached `audit.logs`.

## Storage & partitioning

`audit.logs` is created by the migrations as a **plain table** (`id bigserial PRIMARY KEY`) — this
is the committed schema, and a fresh clone or deploy reproduces it exactly.

High-volume **hosted** environments may RANGE-partition `audit.logs` by `created_at` (e.g. monthly
partitions) for cheaper retention pruning and time-windowed scans. That partitioning is applied
**out-of-band** (infra / DBA) and is intentionally **not** in the repo migrations, because it would
change the table shape everywhere: a partitioned table must include the partition key in its
primary key (`(id, created_at)` instead of `id`) and needs an ongoing partition-creation mechanism.

The application works with **either** shape:

- Reads and writes are keyed on `created_at` + `id` (the keyset-pagination indexes already cover this).
- Retention cleanup deletes by `created_at` window — equally valid against a plain table or by dropping old partitions.
- The FK migration [`20260601120000_audit_logs_actor_api_key.sql`](../../../migrations/20260601120000_audit_logs_actor_api_key.sql) adds its foreign key already-validated (not `NOT VALID`), because Postgres rejects `ADD FOREIGN KEY … NOT VALID` on a partitioned table (error 42809).

If you operate at a scale that needs partitioning, apply it in your environment's provisioning
(composite PK + initial partitions + a partition-creation job); the repo does not manage it.

## Export

Daily NDJSON export to S3 is documented in [audit-export.md](./audit-export.md).

## Tests

- `src/tests/security/infrastructure/mutation-audit.security.test.ts` — login, logout, user settings.
- `src/domains/auth/__tests__/integration/auth-audit-trail.integration.test.ts` — one entry per sign-in / step-up / removed way (AC-13.13), failed email-code login, recovery-code login and API-key permission denial, end to end into `audit.logs` (real routes, real drain).
- `src/tests/integration/queue/audit-outbox-drain.integration.test.ts` — the drain: anonymous rows, the actor CHECK, unresolvable actors, concurrent drainers, per-row savepoints.
- `src/domains/tenancy/__tests__/integration/tenancy-audit-trail.integration.test.ts`, `src/domains/billing/__tests__/integration/billing-audit-trail.integration.test.ts`, `src/domains/notify/__tests__/integration/notify-audit-trail.integration.test.ts` — every organization governance change (membership, invitation, ownership, settings, role permissions, notification policies, API keys, subscriptions, webhooks, organization create and delete) staged with its actor and organization, then drained.
- `src/domains/audit/__tests__/unit/audit-action-catalog.policy.unit.test.ts` — this catalog and the emitted actions are one set.
- `src/tests/security/infrastructure/queue-dashboard-audit.security.test.ts` — Bull Board mutations.
