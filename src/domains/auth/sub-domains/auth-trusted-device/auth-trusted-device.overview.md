`src/domains/auth/sub-domains/auth-trusted-device/`

# Trusted devices

Parent: [auth](../../auth.overview.md)

## Purpose

"Trust this device for 30 days" (feat-instagram-dm-sending R32, routes-final § 10.C AT17, D56). After
a right 2FA code with `trust_device: true`, `POST /auth/mfa/login` ([auth-mfa](../auth-mfa/auth-mfa.overview.md))
stores one `auth.trusted_devices` row and sets the httpOnly `trusted_device` cookie. On the next sign-in
on that browser, `completeFirstFactorAuth` (`src/domains/auth/shared/complete-first-factor-auth.ts`)
accepts the cookie and opens the session without the 2FA code.

The person lists their devices and revokes one (change-sign-in § 3, routes 10–11). The routes are
registered in `auth.routes.ts` beside `/me/sessions`; the handlers live in
`handlers/auth-trusted-device.handlers.ts`; this folder holds the service, repository, DTO, validator
and serializer:

| Route | Gate | What it does |
| --- | --- | --- |
| `GET /auth/me/trusted-devices` | signed in · `STRICT_AUTHED_RATE_LIMIT` | The live devices (not revoked, not expired), newest first (`created_at DESC, id DESC`), at most `TRUSTED_DEVICES_MAX` — `id`, `browser` / `device` (`parseUserAgent`), `user_agent`, `is_current`, `created_at`, `last_used_at`, `expires_at` |
| `DELETE /auth/me/trusted-devices/{trusted_device_id}` | strong re-sign-in · `STRICT_AUTHED_RATE_LIMIT` · plan gate `IDENTITY` | Sets `revoked_at` on one live device of the person (`404 Trusted device` otherwise); clears the `trusted_device` cookie when it was this browser's; audits `auth.trusted_device.revoke` (`revoked_by_user`); `204` |

## Key invariants

- **Only the hash is stored**: the cookie is 32 random bytes (base64url); the row keeps its SHA-256
  (`token_hash`, unique). The row is matched by hash **and** `user_id`, so another person's cookie
  never skips anything.
- **Never a proved second factor**: a skipped sign-in opens a session whose `mfa_verified_at` stays
  empty — it never enters an organization that requires 2FA, never opens a step-up, and the skip is
  never offered to a `super_admin` (an email on `GLOBAL_ADMIN_EMAILS`) nor to a person in any
  organization that requires 2FA (`userHasOrganizationRequiringMfa`).
- **30 days from the tick** (`TRUSTED_DEVICE_DAYS`): `expires_at` never moves; use only sets
  `last_used_at`.
- **At most 10 live per person** (`TRUSTED_DEVICES_MAX`): an 11th revokes the oldest, under a per-user
  advisory lock (`RESOURCE_QUOTA_LOCK_NAMESPACE.TRUSTED_DEVICE`).
- **Ended early** (`revoked_at`): removing the last 2FA factor (in the same transaction as the
  removal), "sign out everywhere else" (all but this browser's cookie), the account deleted or
  suspended (`AuthSessionService.revokeAllSessions`), and the person revoking one
  (`TrustedDeviceService.revokeOne`). Revoking one ends the skip only: no device is linked to a
  session, so that browser stays signed in until its session is revoked. There is no revoke-all
  route; `TrustedDeviceService.revokeAllForUser` (with or without a kept cookie) serves the callers
  that end them all.
- **`is_current`, never the hash**: the list and the revoke compare each row's `token_hash` with the
  SHA-256 of this request's `trusted_device` cookie inside the service; `token_hash` never leaves it.
  No cookie → every row `false`.
- **RLS**: user-owned, FORCE RLS on `app.current_user_public_id` (`USING` and `WITH CHECK`); the
  session clean-up's maintenance arm sits in `USING` only (it deletes, never writes).

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> live: right 2FA code + trust_device
  live --> live: a sign-in skips the code (last_used_at)
  live --> revoked: 2FA off · sign out everywhere else · account deleted/suspended · an 11th trusted · revoked by the person
  live --> expired: 30 days after the tick
  revoked --> [*]: deleted 30 days later (R50)
  expired --> [*]: deleted 30 days later (R50)
```

## Failure modes

- A missing, unknown, expired, revoked or another person's cookie is simply not accepted: the 2FA
  screen shows as without it. No error is ever raised for a cookie.
- Revoking an id that is not one of the person's live devices (another person's — RLS and the
  `user_id` filter hide it —, unknown, revoked or expired) is `404` (`errors:resources.Trusted device`);
  a non-`tdv_` id is `400` on `trusted_device_id`; without a strong re-sign-in, `403`
  `errors:strongStepUpRequired`.

## Clean-up

- The hourly session clean-up (`auth-session/workers/session-cleanup.processor.ts`, ROUTE R50, WC-64,
  P92) deletes rows expired or revoked over `TRUSTED_DEVICE_ENDED_KEEP_DAYS` (30) days ago through
  `TrustedDeviceRepository.deleteEndedBefore` inside the session-retention maintenance context, within
  its time budget and cap; `readEndedOverdueSeconds` feeds its "oldest row past its keep time" gauge.

## Policy constants

- `TRUSTED_DEVICE_DAYS = 30`, `TRUSTED_DEVICES_MAX = 10`, `TRUSTED_DEVICE_TOKEN_BYTES = 32`,
  `TRUSTED_DEVICE_ENDED_KEEP_DAYS = 30` (`auth-trusted-device.constants.ts`)
- Cookie `trusted_device`: httpOnly, `Secure` per `COOKIE_SECURE`, `SameSite` lax (none when
  `COOKIE_SAMESITE=none`), path `/api/v1/auth`, `Max-Age` 30 days (`auth.http.util.ts`)
