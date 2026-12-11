# Coverage — change-sign-in-2026-12-08-bvux

MODE initial · Intake mode brief (from scratch) · Intake hash `b2a052deebc6` · 2026-12-08.
The only intake file is `intake-files/BRIEF.md`; every row below cites it. Planning is not done while
any row is `open`.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `intake-files/BRIEF.md:15` | Job 1 — trusted devices: list and revoke one | `operations.trusted-device-list`, `operations.trusted-device-revoke`, `access.trusted-device-revoke-strong` | trusted-devices | AC-1–AC-3 | covered |
| `intake-files/BRIEF.md:19` | Job 2 — passkey re-sign-in for everyone | `operations.passkey-step-up`, `access.passkey-step-up`, `access.step-up-factors`, `access.step-up-challenge-binding`, `access.passkey-not-second-factor` | passkey-re-sign-in | AC-4–AC-8 | covered |
| `intake-files/BRIEF.md:24` | Job 3 — strong re-sign-in before API key create / rotate | `access.api-key-strong-step-up`, `operations.api-key-create`, `operations.api-key-rotate` | api-key-safety | AC-9 | covered |
| `intake-files/BRIEF.md:26` | Job 4 — change email | `operations.email-change-request`, `operations.email-change-confirm`, `operations.email-change-cancel`, `access.email-change-strong-step-up`, `data.email-change-code` | change-email | AC-11–AC-15 | covered |
| `intake-files/BRIEF.md:30` | Job 5 — new recovery codes | `operations.recovery-codes-regenerate`, `access.recovery-codes-strong-step-up` | recovery-codes | AC-16 | covered |
| `intake-files/BRIEF.md:32` | Job 6 — passkey names | `data.passkey-name`, `operations.passkey-default-name`, `operations.passkey-rename`, `operations.passkey-list` | passkey-names | AC-17 | covered |
| `intake-files/BRIEF.md:34` | Job 7 — remove the password code | `operations.password-routes-removed`, `quality.password-code-removed`, `quality.argon2-removed`, `quality.env-flag-removed`, `data.password-columns-kept` | password-code-removal | AC-18 | covered |
| `intake-files/BRIEF.md:39` | Job 8 — API key scopes optional | `access.api-key-default-scopes`, `operations.api-key-create` | api-key-safety | AC-10 | covered |
| `intake-files/BRIEF.md:56` | Entity `trusted_device` — read and revoke | `operations.trusted-device-list`, `operations.trusted-device-revoke` | trusted-devices | AC-1–AC-3 | covered |
| `intake-files/BRIEF.md:57` | Entity `webauthn_credential` — name and "not settled" marks | `data.passkey-name`, `data.passkey-settle-marks` | passkey-names, passkey-re-sign-in | AC-6, AC-17 | covered |
| `intake-files/BRIEF.md:58` | Entity `verification_token` — the email-change kind | `data.email-change-code` | change-email | AC-11, AC-14 | covered |
| `intake-files/BRIEF.md:59` | Entity `mfa_recovery_code` — replaced on demand | `operations.recovery-codes-regenerate` | recovery-codes | AC-16 | covered |
| `intake-files/BRIEF.md:60` | Entity `user` — email changes; password fields kept | `operations.email-change-confirm`, `data.password-columns-kept` | change-email, password-code-removal | AC-13, AC-18 | covered |
| `intake-files/BRIEF.md:61` | Entity `organization_api_key` — default scopes | `access.api-key-default-scopes` | api-key-safety | AC-10 | covered |
| `intake-files/BRIEF.md:62` | Routes — 17 proposed (8 new, 5 changed, 4 removed) | every `operations.*` | all | AC-19 | covered — `plans/route-changes.md` RC-1–RC-17 |
| `intake-files/BRIEF.md:78` | No new background work | `background.token-retention`, `integrations.mail-outbox` | change-email, recovery-codes | — | covered — `plans/worker-changes.md` WC-1 |
| `intake-files/BRIEF.md:86` | Rule 1 — passkey re-sign-in for everyone | `access.passkey-step-up` | passkey-re-sign-in | AC-4 | covered |
| `intake-files/BRIEF.md:87` | Rule 2 — strong unless the passkey is not settled | `access.step-up-factors`, `access.second-factor-settle-rule`, `data.passkey-settle-marks` | passkey-re-sign-in | AC-5, AC-6, AC-20 | covered |
| `intake-files/BRIEF.md:92` | Rule 3 — the challenge is bound to person and session | `access.step-up-challenge-binding` | passkey-re-sign-in | AC-7 | covered |
| `intake-files/BRIEF.md:95` | Rule 4 — a passkey re-sign-in is not 2FA | `access.passkey-not-second-factor` | passkey-re-sign-in | AC-8 | covered |
| `intake-files/BRIEF.md:97` | Rule 5 — every passkey re-sign-in attempt audited | `quality.audit-new-actions` | passkey-re-sign-in | AC-19 | covered |
| `intake-files/BRIEF.md:101` | Rule 6 — the list: live, newest first, `is_current` | `operations.trusted-device-list` | trusted-devices | AC-1 | covered |
| `intake-files/BRIEF.md:103` | Rule 7 — revoke one: strong; current clears the cookie; not mine → not found | `operations.trusted-device-revoke`, `access.trusted-device-revoke-strong` | trusted-devices | AC-2, AC-3 | covered |
| `intake-files/BRIEF.md:106` | Rule 8 — no revoke-all route | — | — | — | out-of-scope — D-C3 |
| `intake-files/BRIEF.md:110` | Rule 9 — API keys: strong re-sign-in; API-key callers refused | `access.api-key-strong-step-up` | api-key-safety | AC-9 | covered |
| `intake-files/BRIEF.md:112` | Rule 10 — default scopes, `[]` refused, answer returns scopes | `access.api-key-default-scopes`, `operations.api-key-create` | api-key-safety | AC-10 | covered |
| `intake-files/BRIEF.md:119` | Rule 11 — email change: strong re-sign-in; normalized, different address | `access.email-change-strong-step-up`, `operations.email-change-request` | change-email | AC-11 | covered |
| `intake-files/BRIEF.md:121` | Rule 12 — the code: 15 minutes, 5 tries, 60-second resend | `data.email-change-code`, `notifications.email-change-code` | change-email | AC-11, AC-14 | covered |
| `intake-files/BRIEF.md:123` | Rule 13 — no account probing; a placeholder account blocks | `quality.no-account-probing`, `notifications.email-change-address-taken` | change-email | AC-12 | covered |
| `intake-files/BRIEF.md:127` | Rule 14 — no move to or from a global-admin address | `access.global-admin-email-locked` | change-email | AC-15 | covered |
| `intake-files/BRIEF.md:128` | Rule 15 — confirm: one unit of work, notice to old, sign out the rest | `operations.email-change-confirm`, `notifications.email-changed-notice` | change-email | AC-13 | covered |
| `intake-files/BRIEF.md:132` | Rule 16 — cancel; none pending is not an error | `operations.email-change-cancel` | change-email | AC-14 | covered |
| `intake-files/BRIEF.md:133` | Rule 17 — Google / Apple sign-in keeps working | `operations.email-change-confirm` | change-email | AC-13 | covered (no change needed: they match by provider account) |
| `intake-files/BRIEF.md:137` | Rule 18 — recovery codes: strong, a conflict without an app, never cached, email, audit | `operations.recovery-codes-regenerate`, `access.recovery-codes-strong-step-up`, `notifications.recovery-codes-changed`, `quality.secrets-never-cached` | recovery-codes | AC-16 | covered |
| `intake-files/BRIEF.md:143` | Rule 19 — passkey names | `data.passkey-name`, `operations.passkey-default-name`, `operations.passkey-rename`, `operations.passkey-list` | passkey-names | AC-17 | covered |
| `intake-files/BRIEF.md:150` | Rule 20 — no password code; columns kept; `argon2` removed | `quality.password-code-removed`, `quality.argon2-removed`, `quality.env-flag-removed`, `data.password-columns-kept`, `notifications.password-reset-mail-removed`, `notifications.password-changed-notice-removed` | password-code-removal | AC-18 | covered |
| `intake-files/BRIEF.md:159` | Rule 21 — English and Spanish; every action audited | `quality.i18n-en-es`, `quality.audit-new-actions` | every feature | AC-19 | covered |
| `intake-files/BRIEF.md:160` | Rule 22 — the API contract, rate limits and plan gates of the neighbours | every `operations.*` | every feature | AC-19 | covered — `plans/routes-final.md` § n.5 per sub-domain |
| `intake-files/BRIEF.md:185` | Out of scope — column drop, passkey as 2FA, codes-left count, IP or place, revoke-all, frontend, the rest of plan v5 | — | — | — | out-of-scope — D-B8, D-C5, D-C10, D-C1, D-C3, D-A2 |
| `plans/decisions.md` D-F1 | Finding — an authenticator app added during a weak re-sign-in is settled at once | `access.second-factor-settle-rule` | passkey-re-sign-in | AC-20 | covered (confirmed by the owner at approval, 2026-12-08) |
| `plans/decisions.md` D-F2 | Finding — the email-change routes move beside the sign-in routes so this browser's trusted device survives the confirm | `operations.email-change-confirm` | change-email | AC-13 | covered (confirmed by the owner at approval, 2026-12-08) |
| `plans/decisions.md` D-F3 | Finding — a move to a global-admin address is refused silently, like a taken one | `access.global-admin-email-locked`, `quality.no-account-probing` | change-email | AC-15 | covered (confirmed by the owner at approval, 2026-12-08) |

## Reconciliation

Brief mode from scratch: there is no `PRD.md` or `schema-routes.md`, so there are no PRD ↔
schema-routes rows. The brief was reconciled against the code instead (the code read of 2026-12-08,
`main` 5a3cd47; file and line in `routes-final.md`); each difference is a decision or a finding:

| # | Item | Brief says (file:line) | Code says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R-1 | Trusted-device detail | list shows browser, device, dates (`BRIEF.md:101`) | only the browser text is stored; no IP or place (code read; `routes-final.md` § 3) | the brief already limits the list to what is stored | D-C1 |
| R-2 | "Not settled" rule | a passkey added during an email-code re-sign-in is not settled (`BRIEF.md:87`) | an authenticator app is marked only under an `email_code` window (code read; `routes-final.md` § 4) | the brief's rule, applied literally, leaves the weak-window gap | D-F1 (confirmed) |
| R-3 | Password columns | stay until a follow-up (`BRIEF.md:150`) | already NULL for every row (code read: the 2026-11-24 passwords-off change emptied them; `routes-final.md` § 1) | no data at stake; the follow-up is a plain drop | D-B8 |
| R-4 | API-key callers | still refused (`BRIEF.md:110`) | the route catalog says "both" for create, but the code refuses an API key (code read; `routes-final.md` § 6) | the code is right; the catalog's audience column is wider than the behaviour | note for row R7 (catalog wording only if the generator allows) |
| R-5 | Recovery codes after "invalidate" | old unused codes stop working (`BRIEF.md:137`) | an invalidated code is marked used, so it cannot be told from a used one (code read; `routes-final.md` § 4) | acceptable — the brief asks only that they stop working | none |

## Delta

n/a — MODE initial (Baseline `none`).
