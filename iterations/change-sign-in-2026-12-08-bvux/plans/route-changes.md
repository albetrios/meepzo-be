# Route changes — change-sign-in-2026-12-08-bvux

MODE initial · Intake mode brief · Intake hash `b2a052deebc6` · 2026-12-08 · matched to the route review
(`routes-final.md`, rev 1): RC-n = route n

| Change | Count |
| --- | --- |
| NEW | 8 |
| CHANGED | 5 |
| REMOVED | 4 |

Net effect on `docs/routes.txt`: 253 → 257 routes (+8 new, −4 removed). Unchanged neighbours named for
context only: `POST /auth/me/webauthn/register/options`, `DELETE /auth/me/webauthn/credentials/{credential_id}`,
`GET /auth/me/sessions`, `DELETE /auth/me/sessions…`, `GET|PATCH|DELETE /tenancy/organization/api-keys/{api_key_id}`.

## Password sign-in (sub-domain 1)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | REMOVED | POST | `/api/v1/auth/login` | public (off in every hosted environment) | password sign-in | `intake-files/BRIEF.md:76` | R2 — removed; 404 |
| RC-2 | REMOVED | POST | `/api/v1/auth/password/change` | signed in + recent re-sign-in (off in every hosted environment) | change password | `intake-files/BRIEF.md:76` | R2 — removed; 404 |
| RC-3 | REMOVED | POST | `/api/v1/auth/password/forgot` | public (off in every hosted environment) | request a reset link | `intake-files/BRIEF.md:77` | R2 — removed; 404 |
| RC-4 | REMOVED | POST | `/api/v1/auth/password/reset` | public (off in every hosted environment) | reset with a link | `intake-files/BRIEF.md:77` | R2 — removed; 404 |

Nothing replaces them: sign-in is the email code, Google / Apple or a passkey, as today.

## Passkeys (sub-domain 2)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-5 | CHANGED | GET | `/api/v1/auth/me/webauthn/credentials` | signed in | list my passkeys: + `name`, newest first | `intake-files/BRIEF.md:69` | R3 — as planned |
| RC-6 | CHANGED | POST | `/api/v1/auth/me/webauthn/register/verify` | signed in + recent re-sign-in (unchanged) | add a passkey: + optional `name`; sets the "not settled" marks | `intake-files/BRIEF.md:68` | R3 — as planned; the audit adds `metadata.settled` |
| RC-7 | NEW | PATCH | `/api/v1/auth/me/webauthn/credentials/{credential_id}` | signed in | rename a passkey | `intake-files/BRIEF.md:67` | R3 — as planned |
| RC-8 | NEW | POST | `/api/v1/auth/me/webauthn/step-up/options` | signed in | start a passkey re-sign-in | `intake-files/BRIEF.md:65` | R3 — as planned |
| RC-9 | NEW | POST | `/api/v1/auth/me/webauthn/step-up/verify` | signed in | finish a passkey re-sign-in | `intake-files/BRIEF.md:66` | R3 — as planned; another person's `userHandle` answers `passkey_failed` |

## Trusted devices (sub-domain 3)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-10 | NEW | GET | `/api/v1/auth/me/trusted-devices` | signed in | list my trusted devices | `intake-files/BRIEF.md:63` | R4 — as planned |
| RC-11 | NEW | DELETE | `/api/v1/auth/me/trusted-devices/{trusted_device_id}` | signed in + strong re-sign-in | revoke one trusted device | `intake-files/BRIEF.md:64` | R4 — as planned; clears this browser's cookie on its own device |

## Two-factor (sub-domain 4)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-12 | NEW | POST | `/api/v1/auth/me/mfa/recovery-codes` | signed in + strong re-sign-in | replace my recovery codes | `intake-files/BRIEF.md:70` | R5 — as planned; takes an empty `{}` body |

## Email (sub-domain 5)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-13 | NEW | POST | `/api/v1/auth/me/email-change` | signed in + strong re-sign-in | ask to move to a new address | `intake-files/BRIEF.md:71` (path moved from the brief's `/users/me/…`, D-F2) | R6 — as planned (D-F2 path) |
| RC-14 | NEW | POST | `/api/v1/auth/me/email-change/confirm` | signed in | confirm with the code | `intake-files/BRIEF.md:72` (D-F2) | R6 — as planned; `code` is exactly 6 digits after trimming, as sign-in |
| RC-15 | NEW | DELETE | `/api/v1/auth/me/email-change` | signed in | cancel the pending change | `intake-files/BRIEF.md:73` (D-F2) | R6 — as planned |

## API keys (sub-domain 6)

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-16 | CHANGED | POST | `/api/v1/tenancy/organization/api-keys` | api-key · manage + strong re-sign-in | create a key: `scopes` optional, answer returns `scopes` | `intake-files/BRIEF.md:74` | R7 — as planned; default scopes = every code the creator holds |
| RC-17 | CHANGED | POST | `/api/v1/tenancy/organization/api-keys/{api_key_id}/rotate` | api-key · manage + strong re-sign-in | rotate a key | `intake-files/BRIEF.md:75` | R7 — as planned |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1–4 | the four password routes | removed | registered only when `PASSWORD_ROUTES_ENABLED` is on: off in every hosted environment (not found there), on in the tests, so they are listed in the route catalog and the API documentation | no code, no flag; not found everywhere; gone from the route catalog and the API documentation; nothing replaces them | D-B8, D-B9, BRIEF rule 20 |
| RC-5 | `GET /auth/me/webauthn/credentials` | output, order | no name; no stated order | each passkey has `name`; newest first | D-C9 |
| RC-6 | `POST /auth/me/webauthn/register/verify` | input, behaviour | no name; a new passkey is never "not settled" | optional `name` (else a default from the browser); a passkey added during a re-sign-in that is not settled 2FA is "not settled" for 72 hours and on that session | D-C9, D-B2, D-F1 |
| RC-16 | `POST /tenancy/organization/api-keys` | access, input, output | `api-key:manage` only; `scopes` required (1–50); answer has no scopes | + a strong re-sign-in; `scopes` optional (missing → everything the creator may grant; `[]` still refused); answer returns `scopes` | D-B3, D-B10, D-C12 |
| RC-17 | `POST /tenancy/organization/api-keys/{api_key_id}/rotate` | access | `api-key:manage` only | + a strong re-sign-in | D-B3 |
