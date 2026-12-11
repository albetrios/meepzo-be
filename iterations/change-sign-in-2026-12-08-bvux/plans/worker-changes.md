# Worker changes — change-sign-in-2026-12-08-bvux

MODE initial · Intake mode brief · Intake hash `b2a052deebc6` · 2026-12-08 · matched to the route review
(`routes-final.md`, rev 1)

| Change | Count |
| --- | --- |
| NEW | 0 |
| CHANGED | 1 |
| REMOVED | 0 |

No new background work (`intake-files/BRIEF.md:78`). The one change is what the existing mail delivery
carries; everything else that runs without a user is relied on as it is.

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the mail delivery from the outbox | as today: right after the request's unit of work commits | four new kinds of mail — the email-change code (to the new address), "this address already has an account" (to a taken address), "your email was changed" (to the old address), "your recovery codes changed"; two kinds no longer written — the password-reset mail and the "password changed" notice | as today: retried, never sent twice for one outbox row; a mail that cannot be stored in the outbox makes the request fail and roll back | the person, by email | `notifications.email-change-code`, `notifications.email-change-address-taken`, `notifications.email-changed-notice`, `notifications.recovery-codes-changed`, `notifications.password-reset-mail-removed`, `notifications.password-changed-notice-removed`, `integrations.mail-outbox` | `intake-files/BRIEF.md:121`, `:123`, `:128`, `:137`, `:150` | R2: the password-reset mail and the password-changed notice removed; R5: the recovery-codes notice (`RECOVERY_CODES_CHANGED`); R6: the email-change code (the code mail gains a `purpose`), `EMAIL_CHANGE_ADDRESS_TAKEN` and the `EMAIL_CHANGED` notice to the old address |

Relied on, unchanged:

- **The retention clean-up** removes expired verification tokens — old password-reset tokens (D-C11) and
  used or expired email-change codes — as it does for every kind today (`background.token-retention`).
- **The hourly session clean-up** removes ended trusted devices; a device revoked through the new route
  is just one more ended row.

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the mail delivery from the outbox | the kinds of mail it carries | sign-in code, confirm-email link, security notices (factor added, sessions ended, password changed), password reset | + email-change code, address-taken, email changed, recovery codes changed; − password reset, password changed | D-B4, D-B5, D-B7, D-B8 |
