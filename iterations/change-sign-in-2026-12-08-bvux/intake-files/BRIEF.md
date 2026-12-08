# Brief — sign-in and account security: trusted devices, passkey re-sign-in, change email, recovery codes, passkey names, safer API keys, no password code

<!--
Source: "Flowdm backend plan v5 (FINAL): Developer B", section 6 (B2 · change-sign-in), v18 items
A14–A20 and A25, plus a read of the code at main 5a3cd47 (2026-12-08). The owner's answers to the
open questions (2026-12-08) are written into the Rules below as [D-…] tags; planning records each
one in plans/decisions.md.
-->

## What changes

No new screen design arrives with this brief; the frontend builds its screens from the routes below
(backend only — answer A2). Eight jobs:

1. **Trusted devices: list and revoke one (v18 A14).** The 30-day "skip 2FA on this device" already
   exists. Add a list of my live trusted devices — browser and device read from the stored browser
   text, when it was trusted, last used and expires, and whether it is *this* device — and a route to
   revoke one of them. No IP address or place is shown: none is stored today.
2. **Re-sign-in with a passkey, for everyone (v18 A15).** Today a re-sign-in ("step-up") is the
   6-digit email code, or the authenticator-app code for people with settled 2FA. Add a passkey
   re-sign-in for every person who has a passkey, people with 2FA included: an options call that
   offers only the person's own passkeys, then a verify call that opens the same 10-minute re-sign-in
   window on the current session and answers `{ stepped_up, factor: "passkey" }`.
3. **Re-sign-in before API keys (v18 A16).** Creating and rotating an organization API key need a
   fresh **strong** re-sign-in.
4. **Change email (v18 A17).** A signed-in person, after a strong re-sign-in, asks to move to a new
   address; a 6-digit code goes to the new address; confirming the code changes the address, marks
   it verified, tells the old address, and signs out every other session and trusted device. A
   pending change can be cancelled.
5. **New recovery codes (v18 A18).** A route that replaces the 2FA recovery codes: 10 new codes are
   shown once, every old unused code stops working, and a security email says so.
6. **Passkey names (v18 A19).** Each passkey has a name: optional when the passkey is added, a
   readable default otherwise ("Chrome on Mac"), shown in the list, and changeable by a rename route.
7. **Remove the password code (v18 A20).** The password routes are already off. Remove their code:
   services, handlers, DTOs, validators, events, the password-reset email, locale keys, constants,
   the `PASSWORD_ROUTES_ENABLED` environment variable, the `argon2` package and the tests and docs
   that only describe passwords. The four password columns on `users` stay for now and are dropped
   in a follow-up once this is live.
8. **API key scopes optional (v18 A25).** When `scopes` is left out of a create, the key gets every
   permission the creator may grant; the create answer returns the key's `scopes`.

## Why

Account security for Flowdm (plan v5, Developer B, B2). People need to see and end the devices that
skip 2FA, re-sign-in with the passkey they already use, change the email they sign in with, replace
lost recovery codes and tell their passkeys apart. An API key is a long-lived credential, so minting
one must prove the person is present. The password code has been switched off since 2026-11-24
(`migrations/20261124100000_auth_passwords_off.sql` emptied every `password_hash`); keeping dead
sign-in code is attack surface and upkeep.

## Affected screens, entities and routes

- Screens: none in this drop (backend only). The frontend's account-security screens use the routes
  below — trusted devices, passkeys, two-factor, email, API keys.
- Entities:
  - `trusted_device` (auth) — read and revoke; no column change.
  - `webauthn_credential` (auth, passkey) — gains a name and the 72-hour "not settled yet" marks.
  - `verification_token` (auth) — a new kind for the email-change code; no column change.
  - `mfa_recovery_code` (auth) — replaced on demand; no column change.
  - `user` (auth) — email changes; the password columns stay until the follow-up.
  - `organization_api_key` (tenancy) — scopes may default; no column change.
- Routes (proposed; the route review confirms each):
  - NEW `GET /api/v1/auth/me/trusted-devices`
  - NEW `DELETE /api/v1/auth/me/trusted-devices/{trusted_device_id}`
  - NEW `POST /api/v1/auth/me/webauthn/step-up/options`
  - NEW `POST /api/v1/auth/me/webauthn/step-up/verify`
  - NEW `PATCH /api/v1/auth/me/webauthn/credentials/{credential_id}` (rename)
  - CHANGED `POST /api/v1/auth/me/webauthn/register/verify` (optional `name`)
  - CHANGED `GET /api/v1/auth/me/webauthn/credentials` (returns `name`)
  - NEW `POST /api/v1/auth/me/mfa/recovery-codes`
  - NEW `POST /api/v1/users/me/email-change`
  - NEW `POST /api/v1/users/me/email-change/confirm`
  - NEW `DELETE /api/v1/users/me/email-change`
  - CHANGED `POST /api/v1/tenancy/organization/api-keys` (strong re-sign-in, optional `scopes`, returns `scopes`)
  - CHANGED `POST /api/v1/tenancy/organization/api-keys/{api_key_id}/rotate` (strong re-sign-in)
  - REMOVED `POST /api/v1/auth/login`, `POST /api/v1/auth/password/change`,
    `POST /api/v1/auth/password/forgot`, `POST /api/v1/auth/password/reset` (already answering 404)
  - Workers: none new.

## Rules

Re-sign-in (step-up) — what exists stays: a 10-minute window per session; "strong" = the
authenticator code, or the email code for a person without settled 2FA; an authenticator app added
during an email-code window stays "not settled" for 72 hours, and always on the session that added it.

1. **Passkey re-sign-in is open to everyone with a passkey, 2FA or not** [D-B1].
2. **A passkey re-sign-in opens a strong window, except a passkey that is not settled yet** [D-B2]:
   a passkey added during an email-code re-sign-in is "not settled" for 72 hours after it was added,
   and always on the session that added it; its re-sign-in opens only a weak window (enough to add
   things, not to revoke or remove). A passkey added under a 2FA or settled-passkey window is
   settled at once. Passkeys that exist before this change are settled.
3. The passkey re-sign-in challenge is bound to the person **and** to the session that asked for it;
   a sign-in challenge can never be used to re-sign-in, and a re-sign-in challenge never signs in.
   User verification is required. Only the person's own live passkeys are offered.
4. A passkey re-sign-in does **not** count as 2FA for organizations that require 2FA and does not
   change the session's 2FA mark [D-C5]. A passkey is still not a second factor anywhere else.
5. Every re-sign-in attempt by passkey is audited (success and failure), like the other re-sign-ins.

Trusted devices:

6. The list shows only live devices (not revoked, not expired), newest first, at most 10 (the
   existing cap), each with `is_current` true when its token matches this browser's cookie [D-C1].
7. Revoking one needs a **strong** re-sign-in [D-C2]. Revoking the current device is allowed and
   clears this browser's trusted-device cookie. Revoking a device that is not mine, or already ended,
   answers not found. Each revoke is audited with its own reason.
8. No route to revoke all trusted devices — "sign out everywhere else" already does it [D-C3].

API keys:

9. Create and rotate need a **strong** re-sign-in on the caller's session [D-B3]. API-key callers
   still cannot create or rotate keys (401, as today) [D-C6].
10. `scopes` left out of a create → the key gets every permission the creator may grant at that
    moment (the permission catalog ∩ what the creator holds, read from the database) [D-B10]. An
    empty list `[]` is still refused (400); more than 50 is still refused [D-C12]. The existing
    grant check runs on the final scopes. The create answer includes `scopes`.

Change email:

11. Asking for a change needs a **strong** re-sign-in [D-B4]. The new address is normalized
    (trimmed, lower-case) and must differ from the current one.
12. A 6-digit code goes to the **new** address; it lasts 15 minutes and allows 5 tries, like the
    sign-in code; a new request ends the earlier one; the resend wait is 60 seconds [D-C7].
13. **No account probing** [D-B5]: when the new address already belongs to another account, the
    answer is the same as for a free address, and that address gets an "this address already has an
    account" email instead of a code; the confirm then fails like a wrong code. An unverified
    placeholder account on the new address also blocks the change (it may be a pending invite) [D-C8].
14. Moving to or from an address on the global-admin list is refused [D-C7].
15. Confirming the code, in one unit of work: sets the new address (and its hash), marks it
    verified, ends every open email code, link and change for the person, and records an audit
    entry. Then: a security notice goes to the **old** address [D-B4], and every other session and
    trusted device of the person ends — this session stays [D-B6].
16. Cancelling ends the pending change; cancelling when none is pending is not an error.
17. Linked Google / Apple sign-in keeps working (they match by provider account, not by email).

Recovery codes:

18. Replacing the codes needs a **strong** re-sign-in [D-B7]; a person with no authenticator app
    gets a conflict (409) [D-C10]. 10 new codes are returned once and never cached; every old unused
    code stops working; a "your recovery codes changed" security email goes out; the action is audited.

Passkey names:

19. `name` is optional when a passkey is added; without it the default is built from the browser
    text, e.g. "Chrome on Mac" (a plain "Passkey" when the browser is unknown). 1–100 characters
    after trimming; two passkeys may share a name; renaming needs no re-sign-in; it is audited.
    Existing passkeys get a default name. The list is sorted newest first [D-C9].

Password code:

20. Nothing that signs in, changes or resets a password remains; the four routes stay gone (404).
    The `PASSWORD` auth-method type value stays for the old revoked rows; old password-reset tokens
    are left to the retention job [D-C11]. The columns `password_hash`, `failed_login_count`,
    `account_locked_until`, `last_password_change_at` (with their check and index) stay in this
    iteration and are dropped in a follow-up after it is live [D-B8]. `argon2` is removed now,
    together with its line in the CI worker-image check [D-B9].

Everywhere:

21. Every new message has an English and a Spanish translation; every new action is audited [D-C13].
22. Every new or changed route follows the API contract (snake_case, semantic ids, 200/204, the
    documented error codes) and the rate-limit and plan-gate presets of its neighbours.

## Acceptance criteria

- [ ] `GET /auth/me/trusted-devices` lists only my live devices, newest first, with `is_current` true for this browser's device.
- [ ] Revoking one of my trusted devices without a strong re-sign-in is refused (403); with one it ends the device (204), and that device asks for 2FA at the next sign-in.
- [ ] Revoking my current trusted device clears this browser's trusted-device cookie; another person's device id answers 404.
- [ ] A person with a passkey (with or without 2FA) can re-sign-in by passkey and gets `{ stepped_up: true, factor: "passkey" }`.
- [ ] After a settled passkey re-sign-in, a strong-only action (e.g. revoking a session) succeeds.
- [ ] A passkey added during an email-code re-sign-in opens only a weak window for 72 hours (and always on the session that added it): a strong-only action is refused, adding a passkey is allowed.
- [ ] A sign-in challenge cannot be used for a passkey re-sign-in, and a re-sign-in challenge from another session is refused.
- [ ] A passkey re-sign-in does not make the session count as 2FA-verified.
- [ ] Creating or rotating an API key without a strong re-sign-in is refused (403); with one it works as before.
- [ ] Creating an API key without `scopes` stores exactly the permissions the creator may grant and returns them; `[]` answers 400; a creator never gets a scope they do not hold.
- [ ] Asking for an email change without a strong re-sign-in is refused; with one, a 6-digit code reaches the new address.
- [ ] Asking to move to an address that already has an account answers exactly like a free address; that address receives an "already has an account" email, and no code works.
- [ ] Confirming the right code changes the email, marks it verified, notifies the old address, ends every other session and trusted device, and keeps the current session.
- [ ] A wrong code counts a try; the 6th try or an expired code is refused; cancelling ends the pending change.
- [ ] Moving to or from a global-admin address is refused.
- [ ] Replacing recovery codes without a strong re-sign-in is refused; without an authenticator app answers 409; otherwise 10 new codes are returned, every old code stops working at sign-in, and a security email is sent.
- [ ] Adding a passkey without a name gives a readable default; with a name stores it; renaming changes it; the list returns `name`, newest first.
- [ ] No password code, password locale key, `PASSWORD_ROUTES_ENABLED` or `argon2` is left in the runtime code, the environment template or the package files; the four password routes answer 404; the CI worker-image check passes.
- [ ] Every new message exists in English and Spanish; every new action writes an audit entry; `docs/routes.txt` and the OpenAPI document match the routes.

## Out of scope

- Dropping the four password columns, their check and index (a follow-up after this is live) [D-B8].
- Counting a passkey as 2FA, or a passkey satisfying an organization's "2FA required" rule [D-C5].
- A "recovery codes left" count; storing IP or place for trusted devices; a revoke-all-trusted-devices route.
- Any frontend screen (meepzo-fe is not part of this iteration).
- Everything else in plan v5: B1 (no limits), B3 (audience), B4 (billing and team), and Developer A's iterations.
