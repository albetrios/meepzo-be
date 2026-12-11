`src/domains/auth/sub-domains/auth-webauthn/`

# Auth WebAuthn

Parent: [auth](../../auth.overview.md)

## Purpose

WebAuthn / passkey enrolment and authentication ceremonies, backed by [@simplewebauthn/server](https://simplewebauthn.dev). Stores per-user credential records keyed by credential id and exposes the standard four-step flow: registration challenge, registration response, authentication challenge, authentication response — plus the passkey re-sign-in (`POST /auth/me/webauthn/step-up/options` → `POST /auth/me/webauthn/step-up/verify`, change-sign-in § 2) and owner-scoped management (`GET /auth/me/webauthn/credentials` to list, newest first; `PATCH /auth/me/webauthn/credentials/{credential_id}` to rename; `DELETE /auth/me/webauthn/credentials/{credential_id}` to revoke).

## Key invariants

- **Challenges are server-generated and short-lived**: stored in Redis with `WEBAUTHN_CHALLENGE_TTL_SECONDS = 300` (5 min). Reuse of a challenge is rejected.
- **Each challenge has a kind** — `registration`, `authentication` (sign-in) or `step_up` (re-sign-in) — and each consume checks it, so a sign-in challenge never re-signs in and a `step_up` challenge never signs in. A `step_up` challenge also carries `session_public_id` (required for that kind, absent for the other two) and is refused on any other session or for any other person.
- **Every passkey has a name** (`name`, 1–100 characters after trimming, stored trimmed; two may share one). Register verify stores the sent `name`, else a default built in the request's language from the browser text — "Chrome on Mac" (`common:passkeys.defaultName`), "Chrome" (browser only), "Passkey" (`common:passkeys.defaultNameUnknown`); passkeys from before names existed are called "Passkey" (the column default). The rename needs no step-up (a name grants nothing), touches only the person's own live passkey (else `404` naming `Passkey`), and its audit row (`auth.webauthn.rename`) carries the credential id, never the name.
- **Settle marks, internal and never shown** (K2): `provisional_until` and `enrolled_on_session_public_id`, set together (`chk_webauthn_credentials_provisional`) by register verify when the session's window factor is `email_code`, `provisional_mfa` or `provisional_passkey`, or when the session has no readable window (fail closed): `provisional_until` = now + `PROVISIONAL_FACTOR_PERIOD_SECONDS` (72 hours). Under `mfa` or `passkey` both stay NULL — settled at once, like every passkey added before the marks. The rule is shared with authenticator apps (`src/domains/auth/shared/provisional-factor.util.ts`); the `auth.webauthn.register` audit row carries `metadata.settled`. The Passkey object never shows the marks.
- **Passkey re-sign-in**: options list the person's live passkeys in `allowCredentials` (offering their own passkeys reveals nothing — they are signed in) with `userVerification: 'required'`; verify checks a sent `userHandle` against the person, finds the passkey among their live ones, verifies with required user verification, moves the counter and `last_used_at`, and the handler records a `passkey` window — `provisional_passkey` when that passkey is still provisional on this session (within its 72 hours, or on the session that added it). `passkey` is strong, `provisional_passkey` weak. **A passkey is not 2FA**: the re-sign-in sets no `mfa_verified_at` and no `amr`, and `hasSettledSecondFactor` still counts only authenticator apps.
- **The list is newest first** (`created_at DESC, id DESC`), not paginated — at most `MAX_WEBAUTHN_CREDENTIALS_PER_USER` (20) live passkeys a person.
- **Credential ids are unique per user**: enrolling the same authenticator twice replaces the row (or is rejected, depending on UX policy).
- **Counter regression detection**: WebAuthn responses include a usage counter; a counter that does not increase indicates a cloned credential and is rejected.
- **Origin + RPID checked**: the relying-party id (`WEBAUTHN_RP_ID` env) and origin must match the values registered with the authenticator.
- **Authentication options are anti-enumerating**: every email gets the same answer shape — a challenge, the relying-party id and `userVerification: 'required'`, with no `allowCredentials` — whether the account exists, has passkeys or not; an unknown email binds the challenge to a decoy owner, so verify fails later with the same error. The public options route also requires CAPTCHA and per-email rate limiting.
- **Opaque public id for management** (sec-r5-M3): each credential row carries a `wac_`-prefixed `public_id`; the list/revoke API returns and accepts that id, never the bigserial `id` or the raw WebAuthn credential blob.
- **Revoke cannot lock a passkey-only user out** (sec-r5-M3): `DELETE …/{credential_id}` requires recent step-up and refuses (`409 webauthnCannotRevokeLastCredential`) to remove a user's last passkey when they hold no other login-capable auth method (OAuth / email verification-code). The check + soft-revoke run under the shared per-user credential-mutation advisory lock so they cannot interleave with a sibling passkey/MFA delete. Revocation is soft (`revoked_at`); the partial unique index keeps the raw credential id re-registrable afterward.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> registration_challenged: POST /auth/me/webauthn/register/options
  registration_challenged --> credential_registered: POST /auth/me/webauthn/register/verify (name, settle marks)
  registration_challenged --> challenge_expired: TTL passes
  credential_registered --> credential_registered: PATCH /auth/me/webauthn/credentials/{credential_id} (rename)
  credential_registered --> auth_challenged: POST /auth/webauthn/authenticate/options
  auth_challenged --> session: POST /auth/webauthn/authenticate/verify ok
  auth_challenged --> challenge_expired: TTL passes
  credential_registered --> step_up_challenged: POST /auth/me/webauthn/step-up/options
  step_up_challenged --> step_up_window: POST /auth/me/webauthn/step-up/verify ok (passkey or provisional_passkey)
  step_up_challenged --> challenge_expired: TTL passes
  credential_registered --> revoked: DELETE /auth/me/webauthn/credentials/{credential_id}
```

## Failure modes

- **Counter regression** → 401, credential flagged.
- **Origin / RPID mismatch** → 401.
- **Request `Origin` not in `ALLOWED_ORIGINS`** → 403 (`errors:originNotAllowed`), rejected before verification.
- **Challenge expired or reused** → 401.
- **Unknown credential id** → 401 (anti-enumeration: response is identical to wrong-signature case).
- **Re-sign-in options without a live passkey** → 409 `no_passkey` (`errors:noPasskey`).
- **Re-sign-in challenge unknown, spent, expired, not `step_up`, or another person's or session's** → 401 `passkey_challenge_invalid` (`errors:webauthnInvalidChallenge`).
- **Re-sign-in assertion not from one of the person's live passkeys, a bad signature, no user verification, or a counter going back** → 401 `passkey_failed` (`errors:webauthnAuthenticationFailed`); audited `auth.webauthn.step_up_failure`. No try counter — an assertion cannot be guessed; the rate limit applies.
- **Re-sign-in with a token that carries no session** → 403 `errors:recentStepUpRequired`.
- **Rename of a passkey that is not the person's, or is revoked** → 404 naming `Passkey`; a blank or over-100-character name → 400.

## Policy constants

- `WEBAUTHN_CHALLENGE_TTL_SECONDS = 300`
- `MAX_WEBAUTHN_CREDENTIALS_PER_USER = 20`
- `PROVISIONAL_FACTOR_PERIOD_SECONDS` (72 hours) — how long a passkey added under an email-code or weak window stays provisional
- `RECENT_STEP_UP_TTL_SECONDS` (10 minutes) — the re-sign-in window a passkey step-up opens
