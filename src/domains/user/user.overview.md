`src/domains/user/`

# User

## Purpose

User profile, settings, notification preferences, and GDPR data export. The domain owns the canonical `users` row (the platform's identity record) and three child resources for personalization and compliance. It is deliberately separate from [auth](src/domains/auth/) — auth proves a user's identity, user holds what we know about them.

What it owns:

- The `users` table (email, status, profile fields — onboarding's `instagram_handle` and `goal` included, feat-instagram-dm-sending UN3 — `deleted_at` for soft-delete).
- The `user_settings`, `user_notification_preferences`, and `user_data_exports` resource tables.
- The GDPR export pipeline that produces a downloadable bundle of every row this user owns across the platform.
- The `GET /api/v1/users/me` and the user profile / settings / preferences APIs, and `POST /api/v1/users/me/email-confirmation` (the confirm-your-email link — the token flow is auth's `EmailConfirmationService`, injected into the user routes; the link's page posts to `POST /auth/email/confirm`).

- `GET /api/v1/users/me/organizations` — the organization chooser (feat-instagram-dm-sending UN5): tenancy's `OrganizationService.listForUser` in the caller's scope — team organizations only, a `q` name search, each with the caller's main role and the counts (members, channel accounts, live automations). The counts are the app's data and reach tenancy through a port (`OrganizationCountsPort`, UN1): the app implements it (`ChannelAccountService.listOrganizationCountsForUser` over the SECURITY DEFINER `app.list_organization_counts_for_user`), wired in the composition roots, so neither user nor tenancy imports the app.

What it does not own: credentials (lives in [auth](src/domains/auth/)), organization membership (lives in [tenancy](src/domains/tenancy/)), audit history (lives in [audit](src/domains/audit/)).

## Key invariants

- **One email = one user**: `users.email` is unique; case-insensitive lookups.
- **Soft delete preserves history**: setting `deleted_at` removes the user from API queries; foreign-key references in audit, billing, and tenancy remain intact for forensic value.
- **GDPR export caps**: `GDPR_EXPORT_MAX_ROWS_PER_TABLE = 1 000` per table per export. Exceeding the cap truncates with a metadata note rather than failing.
- **GDPR export uses cross-domain services**: `user-data-export` calls `list*ForUserDataExport` on auth, tenancy, notify, and audit services (wired post-construction). See [Dependency Rules in CLAUDE.md](CLAUDE.md).
- **Last activity (change-billing-and-team D12)**: `users.last_active_at` is written only by `UserService.recordLastActive`, which `POST /auth/refresh` calls — a guarded owner-scoped update, at most once per `LAST_ACTIVE_WRITE_INTERVAL_SECONDS` (300), best-effort. Members read it through `auth.resolve_user_summaries_by_ids` (the member list's `user.last_active_at`).
- **Settings / preferences default-on**: a missing row implies the platform default (server returns the default in serialization), not "feature disabled".

## Sub-domains

| Sub-domain | Purpose |
| --- | --- |
| [user-settings](src/domains/user/sub-domains/user-settings/) | Per-user feature toggles and presentation preferences. |
| [user-notification-preferences](src/domains/user/sub-domains/user-notification-preferences/) | A person's choices per notification kind × channel (eight kinds; email, in-app, push), read by the notify dispatch before each send. |
| [user-data-export](src/domains/user/sub-domains/user-data-export/) | GDPR export: bundle every row this user owns into an S3 object, presign a 15-minute download URL (sec-U6), deliver via email. |
| [user-bug-report](src/domains/user/sub-domains/user-bug-report/) | Bug reports from the frontend's "Report a bug" (textbox + native voice); the reporter's id, name and email are stamped from the session. |

The root `user.service.ts` is also a public service (`UserService`) consumed by other domains for canonical user lookups (`findByEmail`, `findByPublicId`, `requireUserRecordByPublicId`).

## Patterns used

This domain implements the contracts documented in [src/PATTERNS.md](src/PATTERNS.md):

- `tenant-isolation` does **not** apply to the user record itself (users are global identities). It does apply when reading user-scoped data inside an organization context (handled by other domains).
- `rls-context` — `user-data-export` runs inside `withAppDatabaseContext` (user scope) so RLS attributes the export to the right user.
- `soft-delete` — users tombstone with `deleted_at`; retention purges after the window.
- `audit-emission` — profile changes, settings changes, and export requests record audit rows.
- `transactional-outbox` — export-ready notifications flow through the mail outbox.

## Cross-domain flows

- `signup-flow` — email verification-code verify creates the `users` row (via `UserService.findOrCreate`).
- `organization-invitation-flow` — accepting an invitation requires an existing user; if none, signup-flow runs first.
- `user-data-export` is itself a flow but is single-domain (runs end-to-end inside this domain plus mail + S3 infra).

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: signup-flow creates user
  active --> active: profile / settings / preference updates
  active --> export_requested: POST /users/me/data-exports
  export_requested --> export_ready: worker bundle complete
  export_ready --> active: client downloads (15-min URL, sec-U6)
  active --> tombstoned: soft delete
  tombstoned --> [*]: retention worker purges after window
```

## Events

- Emits: nothing today (export completion is signalled via direct mail enqueue inside the worker rather than an event).
- Consumes: nothing.

## External integrations

- **S3** — GDPR export bundles are written to S3; presigned download URL TTL = `USER_DATA_EXPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS = 900` (15 minutes — sec-U6 collapsed the stolen-token replay window from the prior 24 h ceiling).
- **Resend** (via mail outbox) — export-ready email.

## Failure modes

- **Export with > GDPR_EXPORT_MAX_ROWS_PER_TABLE rows in one table** → truncated with a metadata note in the bundle; logged at `info`.
- **S3 write failure during export** → BullMQ retries the worker job; final failure → DLQ.
- **User soft-delete while an export is in flight** → export still completes (the read path is a user principal scope on the user public id; soft-delete does not revoke history reads).
- **Settings row missing** → API returns the platform default; no error.

## Policy constants

See [src/POLICIES.md](src/POLICIES.md):

- `GDPR_EXPORT_MAX_ROWS_PER_TABLE = 1 000`
- `USER_DATA_EXPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS = 900` (15 minutes — sec-U6)
- `LAST_ACTIVE_WRITE_INTERVAL_SECONDS = 300` (the last-activity write on refresh, D12)
