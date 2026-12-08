# Integrations — change-sign-in

Answers: outside systems — payments, messaging, mail, storage.

### integrations.mail-outbox — EXISTING

The new emails — the email-change code, the "this address already has an account" email, the
email-changed notice and the recovery-codes-changed notice — go out through the existing mail outbox and
mail provider: recorded with the change that causes them, sent only after it commits, retried as today. No
new outside system and no new provider; Google and Apple sign-in are untouched.

- Source: intake-files/BRIEF.md:27-28, :31, :121, :124-125, :129-130, :133, :138-139
- Decisions: D-B4, D-B5, D-B7

## Before → after

none — the one requirement here is EXISTING (unchanged).
