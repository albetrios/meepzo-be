# Quality — change-sign-in

Answers: audit, privacy, retention, limits, idempotency, performance expectations.

### quality.audit-new-actions — NEW

Every new action writes an audit entry: each passkey re-sign-in attempt (success and failure), a passkey
rename, a trusted-device revoke (with its own reason: revoked by the person), replacing the recovery codes,
and asking for, confirming and cancelling an email change. Creating and rotating API keys and adding a
passkey stay audited as today. The audit catalog lists every new action.

- Source: intake-files/BRIEF.md:97 (rule 5), :105 (rule 7), :129 (rule 15), :139 (rule 18), :145 (rule 19), :159 (rule 21), :183
- Decisions: D-C13

### quality.i18n-en-es — NEW

Every new message a person can read — refusals, success messages, the four new emails — exists in English
and Spanish, and the removed password messages leave both languages together, so the two stay in step.

- Source: intake-files/BRIEF.md:159 (rule 21), :183
- Decisions: D-C13

### quality.no-account-probing — NEW

Nothing in an email-change answer tells whether another account holds an address: the request answers the
same, in the same shape and in comparable time, for a free address and a taken one, and the confirm fails
on a taken address exactly like a wrong code. The difference shows only in that address's own mailbox.

- Source: intake-files/BRIEF.md:123-126 (rule 13), :176
- Decisions: D-B5, D-C8

### quality.secrets-never-cached — NEW

The new recovery codes are shown once: never kept in the stored answers that replay a repeated request,
never logged, never in an email — like the codes shown when an authenticator app is set up and like API
key secrets today.

- Source: intake-files/BRIEF.md:30, :138 (rule 18)
- Decisions: D-B7

### quality.password-code-removed — REMOVED

Nothing that signs in with, changes or resets a password remains: no service, handler, request shape,
validation, event, constant, message, test or document that only describes passwords. The route catalog and
the OpenAPI document no longer mention them and match the routes.

- Source: intake-files/BRIEF.md:34-38, :150-152 (rule 20), :182-183
- Decisions: D-C11

### quality.argon2-removed — REMOVED

The password-hashing package `argon2` leaves the package files, the list of packages allowed to build, and
the worker-image check in continuous integration, which still passes.

- Source: intake-files/BRIEF.md:36, :154-155 (rule 20), :182
- Decisions: D-B9

### quality.env-flag-removed — REMOVED

The switch that turned the password routes on, `PASSWORD_ROUTES_ENABLED`, leaves the configuration rules,
the environment template and the test setup; no environment carries it.

- Source: intake-files/BRIEF.md:36, :182
- Decisions: none — BRIEF job 7

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.password-code-removed` | the password sign-in, change and reset code, its messages, tests and documents are present but switched off | none of it remains; the "password" kind of sign-in way stays for old revoked records | BRIEF rule 20, D-C11 |
| `quality.argon2-removed` | `argon2` is a dependency, allowed to build, and imported by the worker-image check | removed from all three; the check still passes | D-B9 |
| `quality.env-flag-removed` | `PASSWORD_ROUTES_ENABLED` exists (off by default and in every environment) and registers the four routes when on | gone | BRIEF rule 20 |
