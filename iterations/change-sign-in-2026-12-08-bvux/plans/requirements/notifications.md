# Notifications — change-sign-in

Answers: who is told what, through which channel, when.

Every email below is in English and Spanish and goes out through the existing mail channel
(`integrations.mail-outbox`).

### notifications.email-change-code — NEW

When a person asks to move to a free address, that new address receives an email with the 6-digit code and
how long it lasts (15 minutes). A new request sends a new code and the earlier one stops working.

- Source: intake-files/BRIEF.md:27, :121-122 (rule 12)
- Decisions: D-B4, D-C7

### notifications.email-change-address-taken — NEW

When the new address already belongs to another account — an unverified placeholder account included — that
address receives a "this address already has an account" email instead of a code. The person asking sees no
difference.

- Source: intake-files/BRIEF.md:123-126 (rule 13)
- Decisions: D-B5, D-C8

### notifications.email-changed-notice — NEW

Once an email change is confirmed, the old address receives a security notice that the account's sign-in
address changed, with what to do if it was not them. It goes only after the change is saved.

- Source: intake-files/BRIEF.md:28, :129-130 (rule 15)
- Decisions: D-B4

### notifications.recovery-codes-changed — NEW

Once a person replaces their recovery codes, their address receives a "your recovery codes changed"
security notice. It goes only after the new codes are saved and never contains a code.

- Source: intake-files/BRIEF.md:30-31, :138-139 (rule 18)
- Decisions: D-B7

### notifications.password-reset-mail-removed — REMOVED

The password-reset email no longer exists, in either language.

- Source: intake-files/BRIEF.md:35, :150 (rule 20)
- Decisions: none — BRIEF job 7

### notifications.password-changed-notice-removed — REMOVED

The "your password was changed" security notice no longer exists, in either language. The other account
security notices stay.

- Source: intake-files/BRIEF.md:34-36, :150 (rule 20)
- Decisions: none — BRIEF job 7

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.password-reset-mail-removed` | a password-reset email exists in English and Spanish, sent by the forgot-password flow, which is switched off | gone | BRIEF rule 20 |
| `notifications.password-changed-notice-removed` | a "your password was changed" notice is one of the account security notices, in English and Spanish | gone; the other security notices (a sign-in way added, sessions ended) stay | BRIEF rule 20 |
