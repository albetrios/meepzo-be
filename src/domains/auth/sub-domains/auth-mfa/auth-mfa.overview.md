`src/domains/auth/sub-domains/auth-mfa/`

# Auth MFA

Parent: [auth](../../auth.overview.md)

## Purpose

TOTP-based multi-factor authentication: enrolment (generate secret, return provisioning URL + QR code data), verification (during login), backup codes (single-use one-shot codes for recovery), and disable. Backed by [otplib](https://github.com/yeojz/otplib) for TOTP arithmetic and the [auth-mfa-session](../auth-mfa-session/auth-mfa-session.overview.md) module for the in-flight challenge ticket store.

## Key invariants

- **Secret is encrypted at rest** in the `auth_mfa_secrets` table (or hashed if the secret is non-recoverable). Backup codes are stored as `sha256(raw)` and one-shot.
- **Enrolment requires a recent step-up** on this session (an email code for a person without settled 2FA, else the 2FA code or a passkey). A factor enrolled under an `email_code`, `provisional_mfa` or `provisional_passkey` window — or with no readable window (fail closed) — is **provisional** for 72 hours (`PROVISIONAL_FACTOR_PERIOD_SECONDS`), and always on the enrolling session: its own code opens only a weak step-up, and the email code stays a strong one until it settles (AT15, change-sign-in K2 / D-F1). Under an `mfa` or `passkey` window it is settled at once. The rule is the shared `src/domains/auth/shared/provisional-factor.util.ts` (`provisionalFieldsForEnrollment`, `isProvisionalFactor`), the same one passkeys follow. `hasSettledSecondFactor` counts authenticator apps only — a passkey is not 2FA.
- **Recovery codes are replaced, never deleted** (change-sign-in route 12): `POST /auth/me/mfa/recovery-codes` (strong step-up, body `{}`) — in one user-scope unit of work under the credential-mutation lock — marks every unused code used and stores 10 new hashes (`MFA_RECOVERY_CODE_COUNT`); enroll confirm runs the same step. No live authenticator app → `409 mfa_not_enabled`, nothing written. The plaintext codes leave only in that answer, once (never cached or replayed: `recovery_codes` is an idempotency secret field, sent `no-store`); audited `auth.mfa.recovery_codes_regenerate` (`WARNING`, no code) and the person is emailed (`ACCOUNT_SECURITY_NOTICE.RECOVERY_CODES_CHANGED`, best effort).
- **Two-step login**: primary credential → MFA challenge ticket (Redis, `MFA_SESSION_TTL_SECONDS = 300`) → second-factor submission → session.
- **Backup-code consumption is atomic**: same `UPDATE ... RETURNING` pattern as verification tokens.
- **The sign-in step's answers** (AT16): a wrong TOTP code → `401 mfa_code_wrong` + `tries_left`; over 10 wrong in 15 minutes → `429 mfa_locked` + `retry_after_seconds` (the counter's remaining time); recovery codes are not counted. The authenticated step-up (`POST /auth/me/mfa/verify`) keeps its own budget and its generic 401.
- **"Trust this device"** (AT17): `trust_device: true` on a right code creates a [trusted device](../auth-trusted-device/auth-trusted-device.overview.md); removing the last factor ends every one in the same transaction.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> not_enrolled
  not_enrolled --> enrolment_pending: POST /auth/me/mfa/enrol
  enrolment_pending --> enrolled: client confirms with first TOTP code
  enrolled --> challenged: login produces MFA ticket
  challenged --> session: TOTP / backup-code verified within 5 min
  challenged --> challenge_expired: ticket TTL elapsed
  enrolled --> enrolled: POST /auth/me/mfa/recovery-codes (new codes, old ones stop working)
  enrolled --> not_enrolled: user removes the last factor (trusted devices end)
```

## Failure modes

- **TOTP code outside drift window** → 401; at login the ticket is already consumed, so the client restarts login.
- **Backup code reuse** → 401 (atomic consume returned no row).
- **MFA ticket expired** (5 min) or already consumed → 401 `mfa_session_invalid`; client must restart login.
- **Remove a factor or replace the recovery codes without a strong recent step-up** → 403 `errors:strongStepUpRequired`; step up first (the 2FA code, a settled passkey, or the email code while the factor is provisional).
- **Replace the recovery codes without an authenticator app** → 409 `mfa_not_enabled` (a passkey alone does not count).

## Policy constants

- `MFA_SESSION_TTL_SECONDS = 300`
- `MAX_MFA_VERIFICATION_ATTEMPTS = 10`, `MFA_VERIFICATION_LOCKOUT_TTL_SECONDS = 900`
