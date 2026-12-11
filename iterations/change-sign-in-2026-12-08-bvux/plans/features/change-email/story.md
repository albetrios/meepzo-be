# change-email

Status: ready
Kind: flow
Depends on: none

## Stories

- As a signed-in person I want to change the email I sign in with, proving the new address with a code, so that my account follows my new mailbox.
- As a signed-in person I want to cancel a pending email change so that a mistaken request goes nowhere.
- As a security reviewer I want an email change to need a strong re-sign-in, to tell the old address and to end every other session and trusted device so that a borrowed session cannot quietly take the account.
- As a security reviewer I want the request to answer the same whether or not the address is taken so that nobody can use it to find out who has an account.

## Rules

- Asking needs a strong re-sign-in; confirming and cancelling need only being signed in (access.email-change-strong-step-up).
- The new address is trimmed and lower-cased and must differ from the current one; a 6-digit code goes to it, lasts 15 minutes and allows 5 tries; a new request ends the earlier one; the resend wait is 60 seconds (operations.email-change-request, notifications.email-change-code).
- A pending change is one single-use code holding the new address, at most one per person (data.email-change-code).
- An address held by another account — an unverified placeholder included — gets the same answer as a free one and an "already has an account" email instead of a code (notifications.email-change-address-taken); the confirm then fails like a wrong code (quality.no-account-probing).
- Moving to or from a global-admin address is refused (access.global-admin-email-locked).
- The right code, in one unit of work, sets the address, marks it verified, ends every open email code, link and change of the person and records an audit entry; then every other session and trusted device ends and this session stays; Google and Apple sign-in keep working (operations.email-change-confirm).
- The old address receives a security notice once the change is saved (notifications.email-changed-notice).
- Cancelling ends the pending change; cancelling with nothing pending is not an error (operations.email-change-cancel).
- The emails go through the existing mail channel (integrations.mail-outbox); ended codes age out through the existing clean-up (background.token-retention).
- Every new message exists in English and Spanish (quality.i18n-en-es); asking, confirming and cancelling each write an audit entry (quality.audit-new-actions).

## Acceptance criteria

- Asking for an email change without a strong re-sign-in is refused; with one, a 6-digit code reaches the new address — intake-files/BRIEF.md:175
- Asking to move to an address that already has an account answers exactly like a free address; that address receives an "already has an account" email, and no code works — intake-files/BRIEF.md:176
- Confirming the right code changes the email, marks it verified, notifies the old address, ends every other session and trusted device, and keeps the current session — intake-files/BRIEF.md:177
- A wrong code counts a try; the 6th try or an expired code is refused; cancelling ends the pending change — intake-files/BRIEF.md:178
- Moving to or from a global-admin address is refused — intake-files/BRIEF.md:179
- Across the whole iteration, checked when this flow lands: every new message exists in English and Spanish, every new action writes an audit entry, and the route catalog and the OpenAPI document match the routes — intake-files/BRIEF.md:183

## Work items

- data.email-change-code
- access.email-change-strong-step-up
- access.global-admin-email-locked
- operations.email-change-request
- operations.email-change-confirm
- operations.email-change-cancel
- notifications.email-change-code
- notifications.email-change-address-taken
- notifications.email-changed-notice
- quality.no-account-probing
- integrations.mail-outbox
- background.token-retention
- quality.audit-new-actions
- quality.i18n-en-es
