# DB changes — change-sign-in-2026-12-08-bvux

MODE initial · Intake mode brief · Intake hash `b2a052deebc6` · 2026-12-08 · matched to the route review
(`routes-final.md`, rev 1 — confirmed with the plan's approval, D-A6)

| Change | Count |
| --- | --- |
| NEW tables | 0 |
| CHANGED tables | 2 — `auth.webauthn_credentials` (three fields), `auth.verification_tokens` (one more kind, no field) |
| REMOVED tables | 0 |
| Context (EXISTING, no change) | `auth.users` (password fields kept, D-B8), `auth.trusted_devices`, `auth.mfa_recovery_codes`, `auth.auth_methods`, `tenancy.api_keys` |

Every table here is in the `auth` schema except `tenancy.api_keys`; no new table, so no new
tenant rule — the passkey, token, device and recovery-code tables stay scoped to their person, the API
key table to its organization, exactly as today.

```mermaid
erDiagram
  user["user · EXISTING · auth.users"]
  webauthn_credential["webauthn_credential · CHANGED · auth.webauthn_credentials"]
  verification_token["verification_token · CHANGED · auth.verification_tokens"]
  trusted_device["trusted_device · EXISTING · auth.trusted_devices"]
  mfa_recovery_code["mfa_recovery_code · EXISTING · auth.mfa_recovery_codes"]
  auth_method["auth_method · EXISTING · auth.auth_methods"]
  api_key["api_key · EXISTING · tenancy.api_keys"]
  user ||--o{ webauthn_credential : "signs in and re-signs in with"
  user ||--o{ verification_token : "proves an address with"
  user ||--o{ trusted_device : "skips 2FA on"
  user ||--o{ mfa_recovery_code : "keeps for a lost authenticator"
  user ||--o{ auth_method : "signs in by"
  user ||--o{ api_key : "creates"
```

## Stage 1 — passkeys (ROUTE row R1, used by R3)

### webauthn_credential · CHANGED

- **Holds:** one passkey of one person — and now its name and whether it is settled yet.
- **Table:** `auth.webauthn_credentials` (person-scoped, as today).
- **Sources:** `intake-files/BRIEF.md:32` (names), `:87` and `:143` (rules 2 and 19), `:57`.
- **Added:** `name` (D-C9) — what the person calls it; filled for every passkey (existing ones get the plain
  default "Passkey"; new ones a default from the browser when none is given) · `provisional_until` and `enrolled_on_session_public_id` (D-B2, D-F1) — set together when the passkey
  is added during a re-sign-in that is not settled 2FA; empty for a settled passkey. The same pair the
  authenticator app already has on `auth_method`.
- **Replaced:** nothing.
- **Open:** none — the exact columns and how existing rows are filled are in `routes-final.md` § 2.3.
- **Built (R1):** as planned — the three columns and two checks; existing passkeys read "Passkey". The checks are
  added in one migration and validated in a second (the repository's pattern), not one file — `AS-BUILT.md` R1.

```mermaid
erDiagram
  webauthn_credential["webauthn_credential · CHANGED · auth.webauthn_credentials"] {
    id id PK
    id user_id FK
    text name "ADDED"
    datetime provisional_until "ADDED"
    text enrolled_on_session_public_id "ADDED"
    datetime created_at
    datetime last_used_at
    datetime revoked_at
  }
  user["user · EXISTING · auth.users"] {
    id id PK
  }
  user ||--o{ webauthn_credential : "owns"
```

## Stage 2 — the email-change code (ROUTE row R6)

### verification_token · CHANGED (one more kind)

- **Holds:** a single-use proof sent to an address — the sign-in code, the confirm-email link, and now
  the email-change code (the new address is held in the token's address field).
- **Table:** `auth.verification_tokens` (person-scoped, as today).
- **Sources:** `intake-files/BRIEF.md:26`, `:121` (rule 12), `:58`.
- **Added:** the kind `email_change` (D-B4, D-C7).
- **Replaced:** the kind `password_reset` is no longer written (D-C11 — old rows age out through the
  existing retention clean-up; no field changes).
- **Open:** none.

```mermaid
erDiagram
  verification_token["verification_token · CHANGED · auth.verification_tokens"] {
    id id PK
    id user_id FK
    choice token_type "CHANGED: adds email_change; password_reset no longer written"
    text email "the new address for an email change"
    datetime expires_at
  }
  user["user · EXISTING · auth.users"] {
    id id PK
  }
  user ||--o{ verification_token : "proves an address with"
```

## Context — read or written, no field change

### user · EXISTING

- **Holds:** the person; the email-change flow writes `email`, its hash and `is_email_verified` (D-B4).
- **Kept (D-B8):** the four password fields stay in the table and in the code's table definition so a
  rolling deploy keeps reading valid rows; nothing reads or writes them after this iteration. A later
  change drops them with what belongs to them.
- **Sources:** `intake-files/BRIEF.md:60`, `:150` (rule 20).

```mermaid
erDiagram
  user["user · EXISTING · auth.users"] {
    id id PK
    text email "written by the email change"
    boolean is_email_verified "set true by the email change"
    text password_hash "kept, no longer read or written (D-B8)"
    number failed_login_count "kept, no longer read or written (D-B8)"
    datetime account_locked_until "kept, no longer read or written (D-B8)"
    datetime last_password_change_at "kept, no longer read or written (D-B8)"
  }
```

### trusted_device · mfa_recovery_code · auth_method · api_key · EXISTING

- `trusted_device` — listed and revoked one at a time (D-C1, D-C2); no field change.
- `mfa_recovery_code` — replaced on demand (D-B7); no field change.
- `auth_method` — the authenticator app's "not settled" pair is set in more cases (D-F1); no field change.
- `api_key` — `scopes` may be filled by default (D-B10); no field change.
