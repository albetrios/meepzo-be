# password-code-removal

Status: ready
Kind: flow
Depends on: none

## Stories

- As a security reviewer I want no code left that signs in with, changes or resets a password so that switched-off code is no longer attack surface.
- As a platform maintainer I want the password switch, the `argon2` package and the password-only messages, emails, tests and documents gone so that nothing dead needs upkeep.
- As a platform maintainer I want the four password fields left in place for now so that the release rolls out without breaking a running copy, and a follow-up drops them once this is live.

## Rules

- Sign-in, change, forgot and reset by password are gone; the four former routes keep answering not found; sign-in stays the email code, Google, Apple or a passkey (operations.password-routes-removed).
- No service, handler, request shape, validation, event, constant, message, test or document that only describes passwords remains; the route catalog and the OpenAPI document no longer mention them (quality.password-code-removed).
- The password-reset email goes, in both languages (notifications.password-reset-mail-removed).
- The "your password was changed" notice goes, in both languages; the other security notices stay (notifications.password-changed-notice-removed).
- `argon2` leaves the package files, the list of packages allowed to build and the worker-image check, which still passes (quality.argon2-removed).
- `PASSWORD_ROUTES_ENABLED` leaves the configuration rules, the environment template and the test setup (quality.env-flag-removed).
- The four password fields stay, never read or written, until the follow-up; the "password" kind of sign-in way stays for the old revoked records (data.password-columns-kept).
- Old password-reset codes age out through the existing clean-up; none is deleted by hand (background.token-retention).

## Acceptance criteria

- No password code, password message, `PASSWORD_ROUTES_ENABLED` or `argon2` is left in the runtime code, the environment template or the package files; the four password routes answer not found; the worker-image check in continuous integration passes — intake-files/BRIEF.md:182

## Work items

- operations.password-routes-removed
- quality.password-code-removed
- notifications.password-reset-mail-removed
- notifications.password-changed-notice-removed
- quality.argon2-removed
- quality.env-flag-removed
- data.password-columns-kept
- background.token-retention
