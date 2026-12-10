# recovery-codes

Status: ready
Kind: screen
Depends on: none

## Stories

- As a signed-in person with an authenticator app I want to replace my recovery codes so that lost or used-up codes stop working and I hold 10 fresh ones.
- As a security reviewer I want replacing the codes to need a strong re-sign-in and to email the person so that nobody can silently swap someone's codes.

## Rules

- Replacing the codes needs a strong re-sign-in on the current session (access.recovery-codes-strong-step-up).
- A person without an authenticator app gets a conflict answer; otherwise 10 new codes are shown once and every earlier unused code stops working at once; no "codes left" count; audited (operations.recovery-codes-regenerate).
- The new codes are never kept in the stored answers that replay a repeated request, never logged, never emailed (quality.secrets-never-cached).
- A "your recovery codes changed" security notice goes to the person's address after the codes are saved (notifications.recovery-codes-changed), through the existing mail channel (integrations.mail-outbox).
- Every new message exists in English and Spanish (quality.i18n-en-es); the replacement writes an audit entry (quality.audit-new-actions).

## Acceptance criteria

- Replacing recovery codes without a strong re-sign-in is refused; without an authenticator app it answers a conflict; otherwise 10 new codes are returned, every old code stops working at sign-in, and a security email is sent — intake-files/BRIEF.md:180

## Work items

- access.recovery-codes-strong-step-up
- operations.recovery-codes-regenerate
- quality.secrets-never-cached
- notifications.recovery-codes-changed
- integrations.mail-outbox
- quality.audit-new-actions
- quality.i18n-en-es
