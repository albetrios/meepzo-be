# KICKOFF — change-sign-in-2026-12-08-bvux

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `change-sign-in-2026-12-08-bvux` (type `change`, topic `sign-in`, Process `full`) |
| Mode | initial |
| Baseline | none |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-08 |
| Intake hash | `b2a052deebc6` |
| Schema-routes | — (brief from scratch: no `schema-routes.md`) |
| Branch | `change/sign-in`, cut from `main` `5a3cd47` |
| Planned | 2026-12-08 |

## 2. Goal and scope

Close the sign-in and account-security gaps left after passwords were turned off.

A person can:

- see and revoke their trusted devices;
- re-sign-in with a passkey;
- change their email safely;
- replace their recovery codes;
- name their passkeys.

API keys are created and rotated only after a strong re-sign-in, and their scopes may be left out.
The dead password code goes.

**In scope** — the 8 jobs of `intake-files/BRIEF.md:15-39`. That is 17 routes (8 new, 5 changed,
4 removed: `plans/route-changes.md`), 2 changed tables (`plans/db-changes.md`) and 1 changed
background piece (`plans/worker-changes.md`).

**Out of scope:**

| Item | Decision |
| --- | --- |
| Dropping the 4 password columns (a follow-up after this is live) | [D-B8](plans/decisions.md) |
| Passkey re-sign-in counting as 2FA | [D-C5](plans/decisions.md) |
| A "codes left" count | [D-C10](plans/decisions.md) |
| IP or place on trusted devices | [D-C1](plans/decisions.md) |
| A revoke-all-devices route | [D-C3](plans/decisions.md) |
| The frontend | [D-A2](plans/decisions.md) — backend only; meepzo-fe builds from `plans/frontend-route-map.md` |
| The rest of plan v5 | [D-C14](plans/decisions.md) |

## 3. Locked decisions

Every row is RED, answered by the owner on 2026-12-08 ([plans/decisions.md](plans/decisions.md)).

| Id | Decision |
| --- | --- |
| D-A1 | `change` / `sign-in`, Baseline `none`, the README Summary as written |
| D-A2 | Backend only. The frontend route map is written at Close. |
| D-A3 | Branch `change/sign-in` from `origin/main` `5a3cd47`, not `feat/instagram-automation` |
| D-A4 | Intake mode `brief` |
| D-A5 | Commit locally after every green row. Push once, after the freeze, when the owner says. |
| D-A6 | One planning stop. The route review sub-domains become `final` with the plan's approval. |
| D-B1 | Passkey re-sign-in is for everyone with a passkey, 2FA or not |
| D-B2 | A passkey re-sign-in is strong, except for a passkey not yet settled. A passkey is not settled for 72 h after it is added under a weak or email-code window, and on the session that added it. |
| D-B3 | API key create and rotate need a strong re-sign-in |
| D-B4 | Email change: strong re-sign-in, then a code to the new address and a notice to the old one |
| D-B5 | No account probing. A taken address gets an "already has an account" email instead of a code. |
| D-B6 | Confirming an email change ends every other session and trusted device. This session stays. |
| D-B7 | New recovery codes: strong re-sign-in and a security email |
| D-B8 | The password columns stay in this iteration and are dropped in a follow-up |
| D-B9 | `argon2` goes now, with its CI worker-image line |
| D-B10 | Missing `scopes` means everything the creator may grant at that moment |
| D-C1 | Trusted-device list: browser, device, dates, `is_current`. Live devices only, newest first. |
| D-C2 | Revoking one device needs a strong re-sign-in. Revoking the current device clears its cookie. |
| D-C3 | No revoke-all route |
| D-C4 | Passkey re-sign-in takes two steps (ask for a challenge, answer it), beside the other passkey routes, and uses the person's own passkeys only |
| D-C5 | A passkey re-sign-in is not 2FA |
| D-C6 | API-key callers are still refused on create and rotate, as today |
| D-C7 | Email-change code: 6 digits, 15 min, 5 tries, 60 s resend. No move to or from a global-admin address. |
| D-C8 | An unverified placeholder account on the new address blocks the change |
| D-C9 | Passkey names: optional, default from the browser, 1–100 characters, renaming audited, newest first |
| D-C10 | Replacing recovery codes without an authenticator app is a conflict. No count. |
| D-C11 | The `PASSWORD` method type value stays. Old reset tokens are left to the retention job. |
| D-C12 | Only a missing `scopes` gets the default. An empty list is still refused. At most 50. |
| D-C13 | Every new action is audited. Every new message is in English and Spanish. |
| D-C14 | Inputs: plan v5 Developer B and the code read |

## 4. Features and order

No screens; every feature is a flow. They are ordered so that what one needs is built before it.

| # | Feature | Story | Needs |
| --- | --- | --- | --- |
| 1 | password-code-removal | [story](plans/features/password-code-removal/story.md) | — |
| 2 | passkey-names | [story](plans/features/passkey-names/story.md) | the passkey table change |
| 3 | passkey-re-sign-in | [story](plans/features/passkey-re-sign-in/story.md) | passkey-names (the settle marks) |
| 4 | trusted-devices | [story](plans/features/trusted-devices/story.md) | the strong re-sign-in (exists; `passkey` joins it in 3) |
| 5 | recovery-codes | [story](plans/features/recovery-codes/story.md) | passkey-re-sign-in (K2 names `provisional_passkey`) |
| 6 | change-email | [story](plans/features/change-email/story.md) | password-code-removal (same folder and mail kinds) |
| 7 | api-key-safety | [story](plans/features/api-key-safety/story.md) | the strong re-sign-in |

## 5. ROUTE

The spec for each `sub-domain` row is its section of [plans/routes-final.md](plans/routes-final.md),
and that section's code-change ids (§ n.11) are the row's checklist. Schema first, then the
sub-domains in route-review order, then the cross-cutting flow, then acceptance.

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `auth.webauthn_credentials` CHANGED: name, "not settled" marks, default names for existing passkeys (`db-changes.md` Stage 1) | table | — | `/be-build-requirement` (CHANGE table → be-schema-complete chain) | AC-17 (existing passkeys named), AC-6 (marks stored) | Claude | open |
| R2 | Password code removal (`routes-final.md` § 1, PWC ids): routes 1–4, `PASSWORD_ROUTES_ENABLED`, `argon2`, the password mails and locale keys | sub-domain | — | `/be-build-requirement` (+ be-env-schema-add, be-dependency-security, be-route-complete) | AC-18 | Claude | open |
| R3 | Passkeys (§ 2, PKC ids): routes 5–9 — names, list order, rename, re-sign-in options and verify, factors `passkey` / `provisional_passkey` (K1), the settle rule for passkeys (K2) | sub-domain | R1 | `/be-build-requirement` (+ be-route-complete) | AC-4–AC-8, AC-17, AC-20 (passkey half) | Claude | open |
| R4 | Trusted devices (§ 3, TDC ids): routes 10–11 | sub-domain | — | `/be-build-requirement` (+ be-route-complete) | AC-1–AC-3 | Claude | open |
| R5 | Two-factor recovery codes (§ 4, MFC ids): route 12, its security email (WC-1), K2 for authenticator apps (D-F1) | sub-domain | R3 | `/be-build-requirement` (+ be-route-complete, be-worker-complete for the mail kind) | AC-16, AC-20 (authenticator-app half) | Claude | open |
| R6 | Email change (§ 5, EMC ids): routes 13–15, the `email_change` code kind (`db-changes.md` Stage 2, no migration), its 3 mails (WC-1) | sub-domain | R2 | `/be-build-requirement` (+ be-route-complete, be-worker-complete for the mail kinds) | AC-11–AC-15 | Claude | open |
| R7 | Organization API keys (§ 6, AKC ids): routes 16–17 — strong re-sign-in, optional `scopes`, `scopes` in the answer | sub-domain | — | `/be-build-requirement` (+ be-route-complete, be-idempotency-guard) | AC-9, AC-10 | Claude | open |
| R8 | Cross-cutting flow: the K3 strong-gate matrix in the security suite, the passkey re-sign-in → device revoke → email change flow, the route catalog and OpenAPI, the audit catalog, en / es parity | flow | R1–R7 | `/be-build-requirement` (+ be-routes-sync, be-i18n-message-guard) | AC-19 | Claude | open |
| R9 | Acceptance and Close: `plans/acceptance.md`, `AS-BUILT.md` summary, `plans/frontend-route-map.md`, the test report | acceptance | R8 | be-kickoff-iteration › Close | AC-1–AC-20 | Claude | open |

**Parallel lanes** (only under a `/goal` or the owner's go; workers never share a file):

| Lane | Rows | Area (`plans/routes-final.md`) |
| --- | --- | --- |
| A | R1 → R2 → R3 → R4 → R5 → R6, in order | sign-in and account security (§ 1–5) |
| B | R7, beside lane A | organization API keys (§ 6) |

The auth rows run one after another, not side by side. They share the auth domain's route
registration, wiring, events and audit reasons, and § 5 builds on the re-sign-in helper of § 2.

What both lanes touch stays with the coordinator, who merges it after each row:

- the English and Spanish message files
- the audit catalog
- the route catalog
- the environment template
- the package files

## 6. Requirements index

| File | Identifiers |
| --- | --- |
| [data.md](plans/requirements/data.md) | `data.passkey-name`, `data.passkey-settle-marks`, `data.email-change-code`, `data.password-columns-kept` |
| [access.md](plans/requirements/access.md) | `access.passkey-step-up`, `access.step-up-factors`, `access.second-factor-settle-rule`, `access.passkey-not-second-factor`, `access.step-up-challenge-binding`, `access.trusted-device-revoke-strong`, `access.api-key-strong-step-up`, `access.api-key-default-scopes`, `access.email-change-strong-step-up`, `access.global-admin-email-locked`, `access.recovery-codes-strong-step-up` |
| [operations.md](plans/requirements/operations.md) | `operations.password-routes-removed`, `operations.passkey-list`, `operations.passkey-default-name`, `operations.passkey-rename`, `operations.passkey-step-up`, `operations.trusted-device-list`, `operations.trusted-device-revoke`, `operations.recovery-codes-regenerate`, `operations.email-change-request`, `operations.email-change-confirm`, `operations.email-change-cancel`, `operations.api-key-create`, `operations.api-key-rotate` |
| [notifications.md](plans/requirements/notifications.md) | `notifications.email-change-code`, `notifications.email-change-address-taken`, `notifications.email-changed-notice`, `notifications.recovery-codes-changed`, `notifications.password-reset-mail-removed`, `notifications.password-changed-notice-removed` |
| [quality.md](plans/requirements/quality.md) | `quality.audit-new-actions`, `quality.i18n-en-es`, `quality.no-account-probing`, `quality.secrets-never-cached`, `quality.password-code-removed`, `quality.argon2-removed`, `quality.env-flag-removed` |
| [background.md](plans/requirements/background.md) | `background.token-retention` |
| [integrations.md](plans/requirements/integrations.md) | `integrations.mail-outbox` |
| [realtime.md](plans/requirements/realtime.md) | n/a — nothing realtime changes |
| [files.md](plans/requirements/files.md) | n/a — no file storage changes |

Which ROUTE row reaches each identifier:

| Row | Identifiers |
| --- | --- |
| R1 | `data.passkey-name`, `data.passkey-settle-marks` |
| R2 | `operations.password-routes-removed`, `quality.password-code-removed`, `quality.argon2-removed`, `quality.env-flag-removed`, `data.password-columns-kept`, `notifications.password-reset-mail-removed`, `notifications.password-changed-notice-removed`, `background.token-retention` |
| R3 | `operations.passkey-list`, `operations.passkey-default-name`, `operations.passkey-rename`, `operations.passkey-step-up`, `access.passkey-step-up`, `access.step-up-factors`, `access.step-up-challenge-binding`, `access.passkey-not-second-factor`, `access.second-factor-settle-rule` (passkeys) |
| R4 | `operations.trusted-device-list`, `operations.trusted-device-revoke`, `access.trusted-device-revoke-strong` |
| R5 | `operations.recovery-codes-regenerate`, `access.recovery-codes-strong-step-up`, `notifications.recovery-codes-changed`, `quality.secrets-never-cached`, `access.second-factor-settle-rule` (authenticator apps), `integrations.mail-outbox` |
| R6 | `operations.email-change-request`, `operations.email-change-confirm`, `operations.email-change-cancel`, `access.email-change-strong-step-up`, `access.global-admin-email-locked`, `data.email-change-code`, `notifications.email-change-code`, `notifications.email-change-address-taken`, `notifications.email-changed-notice`, `quality.no-account-probing`, `integrations.mail-outbox` |
| R7 | `operations.api-key-create`, `operations.api-key-rotate`, `access.api-key-strong-step-up`, `access.api-key-default-scopes` |
| R8 | `quality.audit-new-actions`, `quality.i18n-en-es` |

## 7. Open AMBER items

| Id | Safe default | Confirmed by |
| --- | --- | --- |
| [D-F1](plans/decisions.md) | The 72-hour "not settled" rule covers any second factor added under an `email_code`, `provisional_mfa` or `provisional_passkey` window, or when no window can be read (fail closed). That includes authenticator apps: today only `email_code` triggers it (code read; `plans/routes-final.md` § 2, PK5). | the plan's approval |
| [D-F2](plans/decisions.md) | The three email-change routes sit beside the sign-in routes, not the person's account routes, so this browser's trusted device survives the confirm (D-B6). | the plan's approval |
| [D-F3](plans/decisions.md) | A move **to** a global-admin address is refused silently, like a taken address; a move **from** one is refused out loud. | the plan's approval |

## 8. Standing deviations

n/a — Baseline `none`, so there are no inherited deviations.

## 9. Definition of done

- Every ROUTE row is `done`, or `deferred` with the owner's OK.
- `plans/acceptance.md` is filled: every AC-1–AC-20 has a result and evidence.
- `AS-BUILT.md` has a row per ROUTE row, its summary, and the Standing deviations carried forward. That includes the follow-up to drop the 4 password columns (D-B8).
- `plans/db-changes.md`, `route-changes.md` and `worker-changes.md` say what was actually built.
- `plans/frontend-route-map.md` is written: sections 1, 2 and 4 by hand, section 3 by `pnpm iteration:frontend-map`.
- The Close gates are green, and `/be-pre-merge-review` has no open critical or major finding.
- `plans/test-report.md` and its row in `docs/reference/testing/test-selection-log.md` are written.
- Status `done`, then `frozen` in the last commit. One push after the freeze, when the owner says (D-A5).

## 10. Verification

- **Acceptance (Intake mode `brief`):** the 19 criteria of `intake-files/BRIEF.md:165-183` (AC-1–AC-19), plus AC-20 for D-F1, traced in [plans/acceptance.md](plans/acceptance.md).
- **Per row:** the tests the change can reach (`pnpm test:select --run`), chosen automatically (be-kickoff-iteration › How tests are chosen), plus the row's own new tests.
- **Close:**
  - `pnpm ci:local --selected`
  - the application-role tests (`pnpm test:rls-role:changed`)
  - `pnpm sonar:scan`
  - `/be-pre-merge-review`
  - `pnpm iteration:test-report change-sign-in-2026-12-08-bvux`
- **Full suite: yes, once at Close.** This plan touches code on the escalation list:
  - `auth` — every sub-domain but 6;
  - `audit` actions;
  - `src/shared` — the message files, the re-sign-in window and the environment schema;
  - the dependencies — `argon2` is removed.

  So the selection escalates and the full suite runs once at Close. Rows in between run their selection.
- **Existing end-to-end tests for everything touched** run in the selection. These include:
  - the auth domain bundle;
  - the WebAuthn, MFA and trusted-device suites;
  - the step-up helpers;
  - the API key suites and security tests listed in `routes-final.md` § 6.11;
  - the API key load test, which gets a strong re-sign-in step.
