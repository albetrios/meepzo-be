# Meepzo API — final routes for sign-in and account security, sub-domain by sub-domain

**Route review final — 2026-12-08.** Every sub-domain is confirmed; the frontend may kick off on these routes. § 5 rev 2 — 2026-12-09, at Close, after the pre-merge review (D-CL1–D-CL3): EM2, EM5–EM8 and route 14's `code`.

Started from branch `change/sign-in` at `main` commit `5a3cd47` (2026-12-08). Iteration
`change-sign-in-2026-12-08-bvux`, brief from scratch (`intake-files/BRIEF.md`). Every decision reads
**today → after**, from the code as it stands at that commit.

## Legend

Paths are under `/api/v1`. `{x_id}` is a public id. **Gate** is what the caller needs: *signed in*
means a person's access token (an API key gets 401). *Recent re-sign-in* means the 10-minute window,
any factor. *Strong re-sign-in* means the window opened with a strong factor (K1). **Idem** `req` means the
`X-Idempotency-Key` header is required. `*` means a field is required. Change marks: **NEW**,
**CHANGED** and **REMOVED** compare with `docs/routes.txt` at the start commit.

## Sub-domains (in build order)

Each sub-domain builds on the ones above it. No sub-domain has nested sub-domains, so each carries
its full detail in sections .1–.11, and its section .12 says so.

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Password code removal | `auth/sub-domains/auth-method/` + the `auth/` root + `user/` | `/auth/login`, `/auth/password/{change,forgot,reset}` | 4 (all REMOVED) | — | **final (rev 1, confirmed 2026-12-08)** |
| 2 | Passkeys | `auth/sub-domains/auth-webauthn/` | `/auth/me/webauthn/credentials`, `…/register/verify`, `…/step-up/{options,verify}` | 5 (2 CHANGED, 3 NEW) | 1 (the re-sign-in factors) | **final (rev 1, confirmed 2026-12-08)** |
| 3 | Trusted devices | `auth/sub-domains/auth-trusted-device/` | `/auth/me/trusted-devices` | 2 (NEW) | 2 (strong factor `passkey`) | **final (rev 1, confirmed 2026-12-08)** |
| 4 | Two-factor recovery codes | `auth/sub-domains/auth-mfa/` | `/auth/me/mfa/recovery-codes` | 1 (NEW) | 2 (the "not settled" rule K2) | **final (rev 1, confirmed 2026-12-08)** |
| 5 | Email change | service in `auth/sub-domains/auth-method/`; routes in `auth/auth.routes.ts` (EM1) | `/auth/me/email-change` (+ `confirm`) | 3 (NEW) | 1 (the mail the removal frees), 2, 3 (signs out the other sessions) | **final (rev 1, confirmed 2026-12-08)** |
| 6 | Organization API keys | `tenancy/sub-domains/organization/organization-api-key/` | `/tenancy/organization/api-keys` (+ `{api_key_id}/rotate`) | 2 (CHANGED) | 2 (strong factor `passkey`) | **final (rev 1, confirmed 2026-12-08)** |

**Total: 17 routes in scope** (8 NEW, 5 CHANGED, 4 REMOVED). `docs/routes.txt` goes from **253 to 257**. The four password routes are in the catalog today, because the tests turn `PASSWORD_ROUTES_ENABLED` on (`src/tests/setup.ts:169-171`). They answer 404 only in the hosted environments.
Per sub-domain against today:

- **Sub-domain 1** drops the four password routes. They have been off since `PASSWORD_ROUTES_ENABLED=false` and `20261124100000_auth_passwords_off.sql`.
- **Sub-domain 2** adds passkey names and passkey re-sign-in.
- **Sub-domain 3** gives the trusted devices their first routes.
- **Sub-domain 4** adds a self-service replacement for the recovery codes.
- **Sub-domain 5** adds email change, which has no route today.
- **Sub-domain 6** tightens the gate and makes `scopes` optional.

## Code layout and tables without routes

Every sub-domain is one existing folder. No new folder, no new table. A table that gets no new
routes here is written by its existing service:

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `auth.users` (4 password columns kept, no longer read or written) | `user/` | none after this change — dropped in a follow-up (D-B8) |
| 2 | `auth.webauthn_credentials` (CHANGED — `name`, `provisional_until`, `enrolled_on_session_public_id`) | `auth-webauthn/` | the passkey service |
| 3 | `auth.trusted_devices` (EXISTING) | `auth-trusted-device/` | the trusted-device service (revoke sets `revoked_at`) |
| 4 | `auth.mfa_recovery_codes` (EXISTING) | `auth-mfa/` | the two-factor service (replace = invalidate the old set + write 10 new codes) |
| 5 | `auth.verification_tokens` (CHANGED — kind `email_change`) | `auth-method/verification-token/` | the email-change service |
| 5 | `auth.users` (EXISTING — `email`, its hash, verified mark) | `user/` | the email-change service, through the user service, in the confirm unit of work |
| 6 | `tenancy.api_keys` (EXISTING) | `organization-api-key/` | the API key service |

## Rules for every sub-domain

- **K1 — the re-sign-in factors.** The window is 10 minutes, in Redis, per session (unchanged).

  | Factor | Strength | When it applies |
  | --- | --- | --- |
  | `email_code` | strong | only for a person without settled 2FA (as today) |
  | `mfa` | strong | |
  | `passkey` | strong | **NEW** |
  | `provisional_mfa` | weak | |
  | `provisional_passkey` | weak | **NEW** |

- **K2 — "not settled" (D-F1, confirmed).** A second factor is provisional for 72 hours, and always on the session that added it, when it was added during a re-sign-in whose factor was `email_code`, `provisional_mfa` or `provisional_passkey`. This applies to authenticator apps (CHANGED: today only `email_code` triggers it) and passkeys (NEW).
- **K3 — strong re-sign-in** is required on routes 11, 12, 13, 16 and 17. A weak or missing window gets the existing answer: 403 `errors:strongStepUpRequired`, with no `reason` field (`recent-step-up.middleware.ts:130-143`).
- **K4 — audit and languages.** Every new action is audited (string actions, catalog `docs/reference/security/audit-logs.md`). Every new message goes in `src/shared/locales/en/*.json` and `es/*.json`, and the parity test holds.
- **K5 — rate limits and plan gate,** like the neighbours:

  | Paths | Rate limit | Plan gate (writes only) |
  | --- | --- | --- |
  | `/auth/me/*` | `STRICT_AUTHED_RATE_LIMIT` | `planGate IDENTITY` |
  | tenancy API keys | keep theirs | keep theirs |

  No route in scope sits under `/users/me` any more: EM1 moves the email change to `/auth/me` (D-F2).
  The plan gate goes on POST, PUT, PATCH and DELETE only, as `plan-gate-coverage.global.test.ts:23` checks. The two new reads (routes 5 and 10) carry the rate limit and no plan gate, like the GETs beside them.

- **K6 — no account probing.** No answer reveals whether another account holds an address, or whether an address is on the global-admin list (route 13; EM3, EM4).

What each sub-domain holds that another one depends on:

| Sub-domain | Holds | Used by | On delete / revoke |
| --- | --- | --- | --- |
| 2 | the re-sign-in factor `passkey` / `provisional_passkey` | 3, 4, 5, 6 (K3 gates) | a passkey's delete keeps today's rule (last sign-in method protected) |
| 3 | the trusted devices of the person | 5 (confirm ends every other session and every trusted device; this session stays) | revoking the current device clears its cookie |
| 5 | the person's sign-in address (`auth.users.email`) | every sign-in by email code | — |

## Connections

```text
1) WHO POINTS AT WHOM                      A ──► B = a column on A points at B

   auth.users ◄── webauthn_credentials · trusted_devices · mfa_recovery_codes
                  · verification_tokens
   auth.sessions ◄── webauthn_credentials.enrolled_on_session_public_id   (NEW, by public id)
   tenancy.organizations ◄── api_keys

2) THE GRAPH — each row reads (●) or writes through its service (○)

                       re-sign-in  users  sessions  trusted  mail outbox  audit
   1 Password removal                ○                         (2 kinds stop)
   2 Passkeys          ●○                    ●                               ○
   3 Trusted devices   ●                              ●○                     ○
   4 Recovery codes    ●                                       ○             ○
   5 Email change      ●             ○      ○         ○        ○             ○
   6 API keys          ●                                                     ○

3) WHAT ONE ACTION SETS OFF (same unit of work unless marked worker)

   9  passkey re-sign-in ──► 10-minute window (passkey | provisional_passkey) · audit
   11 revoke a device ─────► revoked_at · current device: cookie cleared · audit
   12 new recovery codes ──► old set stops working · audit · notice email [mail outbox]
   13 request email change ► code to the new address, or "address taken" notice to it [mail outbox]
   14 confirm email change ► users.email · open codes and links ended · other sessions
                             and trusted devices ended (this one stays)
                             · notice to the old address                   [mail outbox]
   16/17 create / rotate ──► strong re-sign-in checked first · audit (unchanged)
```

---

## 1. Password code removal — final (rev 1, confirmed 2026-12-08)

Code: the auth domain root (`auth.routes.ts`, `auth.controller.ts`, `auth.container.ts`, `auth.dto.ts`,
`auth.validator.ts`, `handlers/`), `sub-domains/auth-method/` (service, constants, events), `src/domains/user/`
(service, repository), `src/shared/` (constants, utilities, environment schema, locales), tooling, tests and docs.

The four password routes have answered 404 in every hosted environment since 2026-11-24
(`migrations/20261124100000_auth_passwords_off.sql` emptied every `password_hash`). This sub-domain removes the
code behind them and keeps the four `auth.users` columns until a follow-up (BRIEF job 7, rule 20). Routes 1–4.

### 1.1 Decisions (whole sub-domain)

Taken on your standing answer "go with the recommendation"; the ones you chose are marked "your call".

| # | Decision |
| --- | --- |
| PW1 | **Routes 1–4 go for good.** Today they are registered only when `PASSWORD_ROUTES_ENABLED` is true (`auth.routes.ts:313-384`). The flag is off in every hosted environment, but the test harness turns it on (`src/tests/setup.ts:169-171`), so `docs/routes.txt:142,165-167`, the two route registries and the OpenAPI document still list them. After: nothing registers them; they answer 404 everywhere, tests included, and the catalog, registries and OpenAPI drop them (BRIEF rule 20). |
| PW2 | **Delete a file when it only serves passwords**: `sub-domains/auth-method/password-auth.service.ts`, `handlers/auth-password.handlers.ts`, `src/shared/utils/security/password.util.ts` and their two tests. **Edit** every file that also serves something else (PWC1–PWC10). |
| PW3 | **The four columns stay — your call, D-B8.** `password_hash`, `failed_login_count`, `account_locked_until`, `last_password_change_at`, with `chk_users_failed_login` and `idx_users_locked`, stay in the table AND in the Drizzle schema (`user.schema.ts:48-51,84-86,93`), so every `select()` stays valid while old-build and new-build servers run side by side during the rolling deploy. Only the code that reads or writes them goes: `UserService.updatePassword` / `updateLoginAttempt` / `registerFailedLoginAttempt` (`user.service.ts:434-486`) and `UserRepository.updatePassword` / `updateLoginAttempt` / `incrementFailedLoginAttempt` (`user.repository.ts:140,375,399`). A later fix/change, after this is live, drops the columns, the check and the index. |
| PW4 | **Stored values stay — your call, D-C11.** `AUTH_METHOD_TYPE.PASSWORD`, `RETIRED_AUTH_METHOD_TYPES` and `chk_auth_methods_type` keep `PASSWORD` for the revoked rows. `VERIFICATION_TOKEN_TYPE.PASSWORD_RESET` leaves the code (`auth-method.constants.ts:47-51`): `token_type` is `varchar(30)` with no CHECK (`verification-token.schema.ts:42`), so old `PASSWORD_RESET` rows still read and age out through the existing retention job (`background.token-retention`, no new background work). |
| PW5 | **`PASSWORD_ROUTES_ENABLED` removed** by the be-env-schema-add removal steps: `PASSWORD_ROUTE_VARS` and its two spreads (`env-schema.ts:319-338,1042-1043,2484`), `.env.example:1081-1085`, the harness line and its comment (`src/tests/setup.ts:161-171`), the generated `docs/reference/env-catalog.md:158` (`pnpm env:catalog`), and the GitHub Environments (`pnpm github:sync --check` clean). |
| PW6 | **`argon2` removed — your call, D-B9.** `package.json:269`; the build allow-list `pnpm-workspace.yaml:12`; the CI worker-image check (`.github/workflows/reusable-docker-build-trivy.yml:265`) keeps only its `@sentry/profiling-node` import. `pnpm-workspace.yaml:52-55` names argon2 (through `cross-env`) as the production path to `cross-spawn` 7.0.x: re-check with `pnpm why cross-spawn` and keep that override only while another path still needs it (be-dependency-security). |
| PW7 | **The password events and mails go.** `AUTH_EVENT.PASSWORD_RESET_REQUESTED` with its payload and handler (`auth.events.ts:9,25`; `auth.event-handlers.ts:262`); `ACCOUNT_SECURITY_NOTICE.PASSWORD_CHANGED` (`auth.events.ts:45`) and its mail-key row (`auth.event-handlers.ts:181-185`). There is no template file — the mails are built from locale keys. No pending outbox row can need them: nothing has sent them since 2026-11-24. |
| PW8 | **Eleven locale keys go, in en + es** (the context said ten; there are eleven): errors `validation.passwordComplexity`, `invalidEmailOrPassword`, `passwordAuthNotEnabled`, `currentPasswordIncorrect`, `invalidOrExpiredResetToken`; mail `passwordResetSubject`, `passwordResetHtml`, `securityNoticePasswordChangedSubject`, `securityNoticePasswordChangedHtml`; success `passwordResetEmailSent`; openapi `tags.Password`. Each is used only by the removed code. |
| PW9 | **Dated records stay untouched**: `docs/reviews/*`, earlier `iterations/*`, and audit rows whose `metadata.source` is `password` (history). The k6 check that the routes answer 404 (`src/tests/load/k6/scenarios/auth-security-lifecycle.js:144-148`) stays — it proves rule 20. |

### 1.2 Open questions

None — every decision follows the recommendation or your answer.

### 1.3 Tables and relations

No table changes in this iteration (D-B8). `auth.users` — the four columns are kept, no longer read or written:

| Column / object | Type | Null | Default | After this iteration |
| --- | --- | --- | --- | --- |
| `password_hash` | `varchar(255)` | yes | | empty on every row since 2026-11-24; kept, no longer read or written |
| `failed_login_count` | `integer` | no | `0` | kept, no longer read or written; `chk_users_failed_login` (`>= 0`) kept |
| `account_locked_until` | `timestamptz` | yes | | kept, no longer read or written; `idx_users_locked` (partial, `IS NOT NULL`) kept |
| `last_password_change_at` | `timestamptz` | yes | | kept, no longer read or written |

Also unchanged: `auth.auth_methods.method_type` keeps the `PASSWORD` value (revoked rows, D-C11);
`auth.verification_tokens` keeps its old `PASSWORD_RESET` rows until retention deletes them. RLS: unchanged on all three.
Follow-up (out of scope): drop the four columns, `chk_users_failed_login` and `idx_users_locked`.

### 1.4 Permissions

None — the routes are removed. Before: routes 1, 3, 4 public (captcha, per-email limit); route 2 signed in + recent
re-sign-in. No organization permission code was ever involved.

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth` |
| After | nothing is registered: any method on the four paths answers `404` (`{ error: { type: request_error, code: not_found, detail } }`), as every hosted environment answers today |
| Header lists | `X-Captcha-Token` is no longer documented for routes 1, 3, 4 (`tooling/openapi/emitters/header-parameters.ts:36-41`); the idempotency exclusion of `/auth/login` goes (`idempotency-fingerprint.util.ts:15-16`) |

### 1.6 Objects returned

None removed from the API. The sign-in answer (`access_token`, or `mfa_required` + `mfa_session_token`) stays: the
email code, Google / Apple and passkey sign-ins answer it.

### 1.7 Routes

| # | Change | Method | Path | Was | Gate before |
| --- | --- | --- | --- | --- | --- |
| 1 | REMOVED | POST | `/auth/login` | sign in with email and password | public |
| 2 | REMOVED | POST | `/auth/password/change` | change the password | signed in + recent re-sign-in |
| 3 | REMOVED | POST | `/auth/password/forgot` | mail a reset link | public |
| 4 | REMOVED | POST | `/auth/password/reset` | set a new password from the link, sign in | public |

### 1.8 Request details

| # | Body that goes | DTO and validator that go (`auth.dto.ts`, `auth.validator.ts`) |
| --- | --- | --- |
| 1 | `email*`, `password*` | `LoginDto`, `validateLogin` |
| 2 | `current_password*`, `new_password*` | `ChangePasswordDto`, `validateChangePassword` |
| 3 | `email*` | `ForgotPasswordDto`, `validateForgotPassword` |
| 4 | `token*`, `password*` | `ResetPasswordDto`, `validateResetPassword` |

The shared `passwordPolicy()` (`auth.dto.ts:128`) goes with them.

### 1.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 1–4 | `404` | always — nothing is registered |

Retired with the code: the keys in PW8, the per-IP failed-login `429` (`IP_FAILED_LOGIN_THRESHOLD`,
`IP_FAILED_LOGIN_WINDOW_SECONDS`) and the account lockout (`MAX_FAILED_LOGIN_ATTEMPTS`, `ACCOUNT_LOCKOUT_MINUTES`).

### 1.10 Rules worth knowing

- Sign-in ways after this: the email code, Google, Apple, a passkey — unchanged.
- Re-sign-in has had no password factor since P84 (`recent-step-up.util.ts:9`); sub-domain 2 does not depend on this one.
- meepzo-fe is not in this iteration (D-A2); any call it still makes to these paths already gets 404.

### 1.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| PWC1 | PW1: delete the `if (getEnv().PASSWORD_ROUTES_ENABLED)` block (`auth.routes.ts:313-384`), its now-unused imports (the four DTOs; `getEnv` if nothing else reads it) and the plugin comment (:52); `auth.controller.ts` drops `createAuthPasswordHandlers`; `auth.container.ts` drops `passwordAuthService` (type :34-38, build, return) |
| PWC2 | PW2: delete `password-auth.service.ts`, `handlers/auth-password.handlers.ts`, `password.util.ts`; edit `auth.dto.ts` (the four DTOs, `passwordPolicy`) and `auth.validator.ts` (their validators and types) |
| PWC3 | PW3: delete the three `UserService` and three `UserRepository` methods; fix the `user.types.ts:6` comment; `user.schema.ts` untouched |
| PWC4 | PW4, PW7: `auth-method.constants.ts` (`PASSWORD_RESET` kind and its comment); `auth.events.ts`; `auth.event-handlers.ts` (handler, registration, mail-key row); `audit-login.util.ts` (the `'password'` login source :13-17); `security.constants.ts:86-102`; `ttl.constants.ts:258-259`; `idempotency-fingerprint.util.ts:15-16` |
| PWC5 | PW5: the environment flag, by be-env-schema-add |
| PWC6 | PW6: `argon2` in `package.json`, `pnpm-workspace.yaml`, the lockfile and the CI line |
| PWC7 | PW8: the eleven keys in `src/shared/locales/{en,es}/{errors,mail,success,openapi}.json`; the en/es parity test stays green |
| PWC8 | PW1: OpenAPI and catalog — `tooling/openapi/emitters/tag-definitions.ts` (the `Password` tag), `operation-helpers.ts:61-77`, `header-parameters.ts:36-41`, `schema-map.ts:56-58,169-181`, `response-map/routes/health-auth-user.ts:121,169-181`, `route-catalog/route-success-statuses.json:163-165`, `route-catalog/route-organization-scope.json:137-139`, `tooling/ci/check-load-coverage.mjs:56-57`; `pnpm routes:catalog` (`docs/routes.txt` loses four lines), `pnpm docs:check` |
| PWC9 | Tests: delete `auth/__tests__/integration/password-routes.integration.test.ts` and `src/tests/unit/utils/security/password.util.unit.test.ts`; edit `auth.controller.unit.test.ts`, `auth-routes-rate-limit.policy.unit.test.ts` (:38, :109-158), `public-route-allowlist.global.test.ts:32-36`, `auth.event-handlers.unit.test.ts`, `auth-method/__tests__/unit/events/auth-method.event-handlers.unit.test.ts`, `verification-code.unit.test.ts:38` (uses the removed kind — switch to `EMAIL_CONFIRM`), `src/tests/setup.ts`. Keep: the retention tests that insert raw `PASSWORD_RESET` rows (`audit-retention.worker.integration.test.ts:218-226`, `user-tombstone-retention.purge.db.unit.test.ts:73`) — they prove D-C11; `sensitive-field-leakage.security.test.ts:35` (the column still exists); the k6 404 check |
| PWC10 | Docs (be-docs-maintainer, be-system-narrative-maintainer, be-overview-doc-maintainer): `src/OVERVIEW.md`, `src/FLOWS.md`, `auth.overview.md`, `auth-method.overview.md`, `docs/reference/security/authentication.md`, `audit-logs.md` (the `password` source as history), `docs/reference/api/response-codes.md`, `frontend-auth-guide.md`, `docs/getting-started/api-testing.md`, `domains-and-public-api-design.md`, `personal-vs-team-organizations.md`, `authorization-coverage-gaps.md` |

### 1.12 Nested sub-domains

None — the sub-domain is one folder.

---

## 2. Passkeys — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/auth/sub-domains/auth-webauthn/` (schema, repository, service, challenge store, DTO, validator,
serializer), `src/domains/auth/handlers/auth-webauthn.handlers.ts`, `auth.routes.ts`, the shared re-sign-in
utility `src/shared/utils/auth/recent-step-up.util.ts`, and one new auth-domain helper.

Passkeys gain a name (job 6) and become a re-sign-in for everyone who has one (job 2). Routes 5–9. Reads
BRIEF rules 1–5 and 19; K1, K2, K4, K5.

### 2.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| PK1 | **A `name` column** (D-C9). Today a passkey has no name (`webauthn-credential.schema.ts:18-66`); the list shows only `device_type`. After: `name varchar(100) NOT NULL DEFAULT 'Passkey'` with `chk_webauthn_credentials_name` (1–100 after trimming). Added NOT NULL with a constant default in one statement: Postgres fills every existing row with `'Passkey'` without a rewrite (the existing passkeys' default, D-C9), and an old-build server still running during the rolling deploy keeps inserting (it sends no name). The app always sends a name. Other option: add nullable, backfill (inside a NO FORCE / FORCE bracket — the table is FORCE RLS), then SET NOT NULL — refused: from the SET NOT NULL on, every passkey added on an old-build server fails until the deploy ends. |
| PK2 | **Default name from the browser text** (D-C9). After: the register-verify handler reads `getUserAgent(request)` (already imported, `auth-webauthn.handlers.ts:11`) through `parseUserAgent` (`user-agent.util.ts:59`): browser and device known → "Chrome on Mac"; browser only → "Chrome"; browser unknown → "Passkey". Built in the request's language from two `common.json` keys (en "{{browser}} on {{device}}" / es "{{browser}} en {{device}}"; en "Passkey" / es "Llave de acceso"); the browser and device words are not translated. Two passkeys may share a name. |
| PK3 | **The list adds `name`, newest first** (route 5, D-C9). Today `listActiveByUserId` has no ORDER BY (`webauthn-credential.repository.ts:25-38`). After: `ORDER BY created_at DESC, id DESC` in that method (the registration options and the sign-in decoy lookup read it too — harmless). No new index: at most 20 live passkeys per person (`MAX_WEBAUTHN_CREDENTIALS_PER_USER`, `security.constants.ts:49`), read through `idx_webauthn_credentials_user_id`. Not paginated, as today. |
| PK4 | **Rename** (route 7, D-C9): `PATCH /me/webauthn/credentials/{credential_id}`, body `{ name* }` 1–100 after trimming; no re-sign-in (a name grants nothing); only the person's own live passkey, else `404` naming `Passkey` (as the revoke, `webauthn.service.ts:453`); answers the Passkey; audited `auth.webauthn.rename` with `{ credential_id }` — the name stays out of the audit log (it is the person's own text). |
| PK5 | **The "not settled" marks** (D-B2, D-F1; K2). Today only authenticator apps carry them (`auth-method.schema.ts:50-51`), set only under an `email_code` window (`auth-mfa.service.ts:727`). After: `provisional_until timestamptz NULL` and `enrolled_on_session_public_id varchar(28) NULL` on the passkey, set together (`chk_webauthn_credentials_provisional`) by register verify (route 6) when the session's window factor is `email_code`, `provisional_mfa` or `provisional_passkey`: `provisional_until` = now + 72 hours (`PROVISIONAL_FACTOR_PERIOD_SECONDS`, `security.constants.ts:60`), `enrolled_on_session_public_id` = this session. Under `mfa` or `passkey`: both NULL (settled at once). No readable window (the session has none): provisional too — fail closed; today `provisionalFieldsForEnrollment` returns `{}` there (`:727`), and the shared helper changes that for both factors (D-F1). Existing passkeys: both NULL (settled, BRIEF rule 2). One rule for both factors: `isProvisionalFactor` (`auth-mfa.service.ts:106-118`) and `provisionalFieldsForEnrollment` (:715-734), both private today, move to `src/domains/auth/shared/provisional-factor.util.ts`, the window set widened to the three factors. The authenticator-app side of that change and its tests are sub-domain 4's. |
| PK6 | **Two new re-sign-in factors** (K1, D-B2). Today `STEP_UP_FACTORS = ['mfa','email_code','provisional_mfa']`, strong `['mfa','email_code']` (`recent-step-up.util.ts:20,25`). After: `passkey` (strong) and `provisional_passkey` (weak) join the list. Both must be listed: `findRecentStepUpFactor` (:87) returns only listed values, so without them a passkey added under a `provisional_passkey` window would read as "no window" and be settled at once. Window 10 minutes, per session — unchanged. |
| PK7 | **Passkey re-sign-in options** (route 8, D-B1, D-C4). New; any signed-in person with a live passkey, 2FA or not. `generateAuthenticationOptions` with `allowCredentials` = the person's live passkeys (id + transports) and `userVerification: 'required'`. The challenge store gains a kind `step_up` and the payload gains `session_public_id` (`webauthn-challenge.ts:10,13-17`); lifetime 300 seconds and single use (GETDEL) unchanged. Answers `{ options, challenge_token }` — the shape sign-in options answer today (`webauthn.service.ts:75-78,287`). Offering the person's own passkeys reveals nothing — they are signed in; sign-in options stay without `allowCredentials`. No live passkey → `409 no_passkey`: a valid request against the current state that may succeed once it changes (`response-codes.md` decision guide), like D-C10's 409 for recovery codes without an authenticator app. Other option: `404` naming `Passkey` — refused: 404 means an id or a route that does not exist, and this route has no id. |
| PK8 | **Passkey re-sign-in verify** (route 9, D-C4). New. Consumes the challenge (kind `step_up`, this person, this session — else refused); checks that a sent `userHandle` decodes to the person (as sign-in, `webauthn.service.ts:317-323`); finds the asserted passkey among the person's live ones in the person's database context; verifies with `requireUserVerification: true`; moves the counter and `last_used_at` (`updateCounter`, repository :103); factor = `provisional_passkey` when that passkey `isProvisionalFactor` on this session, else `passkey`; records the window in the handler, as both neighbours do (`auth-auth-method.handlers.ts:91`, `auth-mfa.handlers.ts:127`); audits `auth.webauthn.step_up` with `{ factor, credential_id }`, or `auth.webauthn.step_up_failure` (INFO) on any failure, like `auth.mfa.step_up_failure`; answers `{ stepped_up: true, factor }` — the shape of `POST /auth/step-up`. |
| PK9 | **Failures answer 401 with a reason.** Sign-in verify answers a failed assertion and a bad challenge with `401` (`errors:webauthnAuthenticationFailed`, `errors:webauthnInvalidChallenge`, `webauthn.service.ts:305-362`), and the other re-sign-ins add a reason (`code_wrong`, `mfa_code_wrong`). So: `401 passkey_challenge_invalid` (unknown, spent, older than 300 seconds, not `step_up`, another person's or another session's) and `401 passkey_failed` (not one of the person's live passkeys, a bad signature, no user verification, a counter going back), with the sign-in's detail keys. No try counter: an assertion cannot be guessed; the rate limit stays. Other option: `400` — refused: the body is well-formed and sign-in answers 401. |
| PK10 | **A passkey is not 2FA** — your call, D-C5. A passkey re-sign-in sets no `mfa_verified_at` and no `amr` (it never calls `markSessionMfaVerified`, unlike `auth-mfa.handlers.ts:136`). `hasSettledSecondFactor` (`auth-mfa.service.ts:187-200`) keeps counting only authenticator apps, so the email-code re-sign-in stays strong for a person whose only extra factor is a passkey (as today). |
| PK11 | **Register verify takes `name`** (route 6, D-C9): optional `name` 1–100 trimmed in the strict DTO (today `webauthn.dto.ts:79-91` refuses it as an unknown key); the answer gains `name` (additive): `{ verified, credential_id, name }`. Re-sign-in gate unchanged (recent; a weak window is enough). The `auth.webauthn.register` audit gains `metadata.settled` (true / false). |
| PK12 | **The marks stay internal**: the Passkey object does not show them, as authenticator apps do not today. Other option: a `settles_at` field so the screen can say "fully trusted from …". |

### 2.2 Open questions

None — every decision follows the recommendation or your answer.

### 2.3 Tables and relations

```text
auth.users ──< auth.webauthn_credentials           user_id → users ON DELETE CASCADE (unchanged)
                 └─ enrolled_on_session_public_id ··> auth.sessions.public_id   a plain value, no foreign key (as auth_methods)
```

`auth.webauthn_credentials` — CHANGED: three columns, two checks.

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `name` (ADDED) | `varchar(100)` | no | `'Passkey'` | `chk_webauthn_credentials_name`: `char_length(btrim(name)) BETWEEN 1 AND 100`; stored trimmed |
| `provisional_until` (ADDED) | `timestamptz` | yes | | set with the next column (K2) |
| `enrolled_on_session_public_id` (ADDED) | `varchar(28)` | yes | | the session that added it; `chk_webauthn_credentials_provisional`: `(provisional_until IS NULL) = (enrolled_on_session_public_id IS NULL)` |

Unchanged: `id`, `public_id` (`wac_`), `user_id`, `credential_id`, `public_key`, `counter`, `device_type`, `backed_up`,
`transports`, `created_at`, `last_used_at`, `revoked_at`. Indexes unchanged (PK3). RLS: `webauthn_credentials_owner_access`
(USING + WITH CHECK on `app.current_user_public_id`), enabled and forced — unchanged; the new columns are not keys.

Migration (proposal, one file `<timestamp>_auth_webauthn_credentials_name_and_settle_marks.sql`): one `ALTER TABLE … ADD
COLUMN IF NOT EXISTS` for the three columns; each check added `NOT VALID`, then `VALIDATE CONSTRAINT` (lint rule
`add_check_without_not_valid`). No row UPDATE, so no NO FORCE / FORCE bracket. The Drizzle schema declares the three
columns and the two checks.

Redis (no table): `webauthn:challenge:<token>` kinds `registration | authentication | step_up`, payload
`{ kind, user_public_id, challenge, session_public_id }` — `session_public_id` required for `step_up`, absent for the
other two; `step-up:<user>:<session>` values gain `passkey` and `provisional_passkey`.

### 2.4 Permissions

Personal `/auth/me` routes — no organization permission code. Every route: signed in (any principal that is a real
user); API-key principals `401` (`requireAuth`).

| Route | Re-sign-in |
| --- | --- |
| 5 List | none |
| 6 Register verify | recent, a weak window is enough (unchanged) |
| 7 Rename | none (D-C9) |
| 8, 9 Passkey re-sign-in | none — they are the re-sign-in |

### 2.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth` |
| Auth | `Authorization: Bearer <access token>`; the session comes from the token. Routes 8–9 refuse a token without a session with `403 errors:recentStepUpRequired`, as `POST /auth/step-up` does (`auth-auth-method.handlers.ts:77-80`) |
| Limits | `STRICT_AUTHED_RATE_LIMIT` (10 per minute per person) on all five; `planGate: IDENTITY` on the writes 6–9; route 5 is a read and carries no plan gate (`plan-gate-coverage.global.test.ts:23` covers writes only) |
| Idempotency | no `X-Idempotency-Key` (auth routes do not use it); repeating route 8 mints a new challenge; repeating route 9 fails (the challenge is spent) |
| Success | `200` with `{ data, meta }`; the list is a plain array, no pagination |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400` invalid body or path id, `401`, `403`, `404`, `409`, `429` |
| OpenAPI tag | `WebAuthn` |

### 2.6 Objects returned

**Passkey** (5, 7): `id` (`wac_…`), `name` (new), `device_type`, `backed_up`, `transports`, `created_at`, `last_used_at`.
Never key material, the raw credential id, the counter or the marks.

**Passkey added** (6): `verified`, `credential_id` (`wac_…`), `name` (new).

**Passkey re-sign-in options** (8): `options` (WebAuthn request options: `challenge`, `rpId`, `allowCredentials[]` of
`{ id, type, transports }`, `userVerification: "required"`, `timeout`), `challenge_token`.

**Re-sign-in result** (9): `stepped_up: true`, `factor` = `passkey` | `provisional_passkey`.

### 2.7 Routes

| # | Change | Method | Path | Purpose | Re-sign-in |
| --- | --- | --- | --- | --- | --- |
| 5 | CHANGED | GET | `/auth/me/webauthn/credentials` | List my passkeys — adds `name`, newest first | |
| 6 | CHANGED | POST | `/auth/me/webauthn/register/verify` | Finish adding a passkey — optional `name`; sets the marks | recent (unchanged) |
| 7 | NEW | PATCH | `/auth/me/webauthn/credentials/{credential_id}` | Rename a passkey | |
| 8 | NEW | POST | `/auth/me/webauthn/step-up/options` | Start a passkey re-sign-in | |
| 9 | NEW | POST | `/auth/me/webauthn/step-up/verify` | Finish it | |

Unchanged neighbours: `POST /auth/me/webauthn/register/options` (recent re-sign-in) and
`DELETE /auth/me/webauthn/credentials/{credential_id}` (strong — a settled passkey re-sign-in now opens it).

### 2.8 Request details

| # | Path id | Body | Response |
| --- | --- | --- | --- |
| 5 | — | — | Passkey[] |
| 6 | — | `challenge_token*`, `response*` (unchanged); optional `name` (1–100 trimmed; default PK2) | Passkey added |
| 7 | `credential_id*` (`^wac_[a-z0-9]{21}$`, `webauthn.dto.ts:118-125`) | `name*` (1–100 trimmed) | Passkey |
| 8 | — | `{}` (strict, like register options) | Passkey re-sign-in options |
| 9 | — | `challenge_token*` (64–128), `response*` (the assertion) — the sign-in verify DTO `webauthnAuthenticateVerifyDto`, reused | Re-sign-in result |

### 2.9 Errors

| Route | Status · reason (detail) | When |
| --- | --- | --- |
| 5–9 | `401` | no token, an expired or revoked one, or an API-key principal |
| 6, 7 | `400` · `name` | blank or over 100 characters after trimming |
| 6 | `400` (`webauthnRegistrationFailed`) · `401` (`webauthnInvalidChallenge`) · `403` (`recentStepUpRequired`) · `409` (`webauthnCredentialExists`, `webauthnCredentialMaxReached`) | unchanged |
| 7 | `400` · `credential_id` | not a `wac_` id |
| 7 | `404` (`resources.Passkey`) | not the person's, or revoked |
| 8, 9 | `400` | an unknown key or a malformed body |
| 8, 9 | `403` (`recentStepUpRequired`) | the token carries no session |
| 8 | `409` · `no_passkey` (`errors:noPasskey`) | the person has no live passkey |
| 9 | `401` · `passkey_challenge_invalid` (`webauthnInvalidChallenge`) | the challenge is unknown, spent, expired, not `step_up`, another person's or another session's |
| 9 | `401` · `passkey_failed` (`webauthnAuthenticationFailed`) | not one of the person's live passkeys, a bad signature, no user verification, a counter going back |
| 6–9 | `429` | rate limit |

### 2.10 Rules worth knowing

- K2 in one line: added under `email_code`, `provisional_mfa` or `provisional_passkey` → weak for 72 hours and always on
  that session; added under `mfa` or `passkey` → strong at once; existing passkeys → strong.
- A sign-in challenge (`authentication`) never re-signs in and a `step_up` challenge never signs in: each consume checks
  the kind (`webauthn-challenge.ts:85`).
- A new re-sign-in replaces the session's window (one key per session, as today): a weak passkey window can replace a
  strong one. The frontend asks for the re-sign-in the next action needs.
- `enrolled_on_session_public_id` is a plain value: once retention deletes that session it never matches again and
  `provisional_until` alone decides.
- Rolling deploy: an old-build server reads a `passkey` window as not strong (fails closed), refuses a `step_up`
  challenge, and adds passkeys without marks — settled, like the passkeys that existed before.
- A passkey re-sign-in sends no email, like the other re-sign-ins.

### 2.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| PKC1 | PK1, PK5: the migration (2.3) and the Drizzle schema (three columns, two checks) — be-db-migration-maintainer, be-sql-design-guard; seeds set a `name` (`auth-webauthn.faker.ts`, `auth-webauthn.bulk.seed.ts:63`) — be-seed-maintainer |
| PKC2 | PK2, PK5, PK11: `createCredential` takes `name`, `provisional_until`, `enrolled_on_session_public_id`; `verifyRegistration` takes `sessionPublicId` and `defaultName`, stores `parsed.name ?? defaultName` and the marks from the shared helper; the handler builds the default (`buildPasskeyDefaultName({ userAgent, translate: request.t })`, a small function in the sub-domain using `parseUserAgent`); DTO `name`; answer and serializer `name`; audit `metadata.settled` |
| PKC3 | PK3: `ORDER BY created_at DESC, id DESC` in `listActiveByUserId`; `name` in `serializeWebauthnCredential` |
| PKC4 | PK4: `webauthnCredentialRenameDto` + validator; repository `renameByPublicId({ userId, publicId, name })` (UPDATE of a live row, RETURNING); `WebauthnService.renameCredential`; handler `webauthnRenameCredential` + audit; the `PATCH` registration (`STRICT_AUTHED_RATE_LIMIT`, `planGate` IDENTITY, schema with summary, description, tags, params, body) |
| PKC5 | PK5, PK6: new `src/domains/auth/shared/provisional-factor.util.ts` (the moved `isProvisionalFactor` and `provisionalFieldsForEnrollment`, window set `email_code`, `provisional_mfa`, `provisional_passkey`); `recent-step-up.util.ts` adds `passkey` and `provisional_passkey`, strong adds `passkey`, TSDoc updated. Sub-domain 4 switches `auth-mfa.service.ts` to the helper |
| PKC6 | PK7, PK8: `webauthn-challenge.ts` (kind `step_up`; payload `session_public_id`, required for `step_up` by `isWebauthnChallengePayload`); `WebauthnService.generateStepUpOptions({ userPublicId, sessionPublicId })` and `verifyStepUp({ userPublicId, sessionPublicId, body, requestOrigin })` → `{ factor, credential_id }`; handlers `webauthnStepUpOptions`, `webauthnStepUpVerify` (session check, `recordRecentStepUp`, the two audits); two `POST` registrations |
| PKC7 | PK7, PK9: reasons `no_passkey`, `passkey_challenge_invalid`, `passkey_failed` via `withReason`; new key `errors:noPasskey`; the reason list in `docs/reference/api/response-codes.md` |
| PKC8 | PK6: `errors:strongStepUpRequired` (en + es) names the passkey; the descriptions of the strong routes (`auth.routes.ts:500-510,533-541,557-565,641,675-683`), `POST /auth/step-up` (:398) and `POST /auth/me/mfa/verify` (:582) name the passkey re-sign-in |
| PKC9 | K4: locales en + es — `common.json` `passkeys.defaultName`, `passkeys.defaultNameUnknown`; `errors.json` `noPasskey`, `strongStepUpRequired` (changed) |
| PKC10 | K4: audit catalog `docs/reference/security/audit-logs.md` — `auth.webauthn.rename`, `auth.webauthn.step_up` (`metadata.factor`, `credential_id`), `auth.webauthn.step_up_failure`; `auth.webauthn.register` gains `metadata.settled` |
| PKC11 | Catalog and OpenAPI: `pnpm routes:catalog` (routes 7–9), `route-success-statuses.json` (200), `route-organization-scope.json` (`both`), response map, `pnpm docs:generate:multilang`, `pnpm docs:check` |
| PKC12 | Tests — unit: challenge store (`step_up` needs `session_public_id`; each kind refused by the other consume), validator (`name`, rename DTO), serializer, step-up options (`allowCredentials`, user verification required, 409), step-up verify (`passkey` vs `provisional_passkey`, another session's challenge refused, no `markSessionMfaVerified`), register marks for each window factor, default name, `provisional-factor.util.ts`, `recent-step-up.util.ts`; integration: new `auth/__tests__/integration/step-up-passkey.integration.test.ts` beside `step-up-email-code.integration.test.ts`, using `src/tests/helpers/webauthn-authenticator.helper.ts`, for the brief's acceptance rows (settled passkey → session revoke 204; a passkey added under an email-code window → strong action 403, adding a passkey allowed; sign-in challenge refused; another session's challenge refused; no `amr` after refresh; rename; newest-first list); `auth-routes-rate-limit.policy.unit.test.ts` (routes 7–9) |
| PKC13 | Docs: `auth-webauthn.overview.md`, `auth.overview.md`, `src/FLOWS.md` (the re-sign-in flow), `docs/reference/security/authentication.md` (the factor table), `frontend-auth-guide.md` |

### 2.12 Nested sub-domains

None — the sub-domain is one folder.

---

## 3. Trusted devices — final (rev 1, confirmed 2026-12-08)

Code: `src/domains/auth/sub-domains/auth-trusted-device/` (repository, service, new DTO, validator and serializer), a new
`src/domains/auth/handlers/auth-trusted-device.handlers.ts`, `auth.routes.ts`, `auth.container.ts`, `auth.controller.ts`.

The 30-day "skip 2FA on this browser" store exists (AT17) but has no routes. A person can now see their trusted devices
and revoke one (job 1). Routes 10–11. Reads BRIEF rules 6–8; K3, K4, K5.

### 3.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| TD1 | **Where the routes live.** Today the sub-domain is a store without routes (the `src/domains/CLAUDE.md` domain map), and `AuthContainer` does not expose `trustedDeviceService` (`auth.container.ts:30-46`; built at :76 and handed only to sessions and MFA). After: both routes in `auth.routes.ts` beside `/me/sessions` (`auth.routes.ts:656-689`); handlers in a new `handlers/auth-trusted-device.handlers.ts` composed in `auth.controller.ts`, like the other per-flow handler files; the sub-domain gains `auth-trusted-device.dto.ts`, `.validator.ts`, `.serializer.ts`; `AuthContainer` exposes `trustedDeviceService`, whose constructor gains `userService` to resolve the person from the token (as `WebauthnService.listCredentials`, `webauthn.service.ts:402-412`). |
| TD2 | **The list** (route 10) — your call, D-C1: live only (`revoked_at IS NULL AND expires_at > now()`, the existing `liveForUser`, repository :29), newest first (`created_at DESC, id DESC`), at most 10 (`TRUSTED_DEVICES_MAX` — a person never holds more, `trustDevice` ends the oldest; the query still limits to 10), no pagination. Fields: `browser` and `device` parsed from the stored `user_agent` with `parseUserAgent` (as the sessions list, `auth-session.serializer.ts:12-31`), the raw `user_agent`, `created_at` (when trusted), `last_used_at`, `expires_at`, `is_current`. No IP address or place: none is stored. |
| TD3 | **`is_current`**: true when the row's `token_hash` equals the SHA-256 of this request's `trusted_device` cookie (`hashTrustedDeviceToken`, service :16; `readTrustedDeviceCookie`, `auth.http.util.ts:215`). The cookie's path is `/api/v1/auth` (`auth.http.util.ts:182-199`), so both routes receive it; no cookie → every row `false`. The hash comparison stays in the service; `token_hash` never leaves it. |
| TD4 | **Revoke one** (route 11) — your call, D-C2: a strong re-sign-in (`requireStrongRecentStepUpPreHandler`, K3), then one `UPDATE … SET revoked_at = now() WHERE public_id = $1 AND <live, this person> RETURNING public_id, token_hash`; no row → `404` naming `Trusted device` (another person's — hidden by RLS —, unknown, revoked or expired); else `204`. Revoking this browser's device is allowed and clears the `trusted_device` cookie (`clearTrustedDeviceCookie`, `auth.http.util.ts:221`). Audited `auth.trusted_device.revoke` with `{ trusted_device_ids: [id], reason: 'revoked_by_user' }` through `recordTrustedDeviceAudit` (`audit-login.util.ts:192-217`); the reason joins `TrustedDeviceRevokeReason` (:182). |
| TD5 | **Revoking ends the skip, not the sessions.** Nothing links a trusted device to a session, so that browser stays signed in; its next sign-in asks for 2FA (the acceptance row). To sign it out, the person revokes its session (`DELETE /auth/me/sessions/{session_id}`). Other option: add a session link and end both — a table change the brief does not ask for. |
| TD6 | **No revoke-all route** — your call, D-C3: "sign out everywhere else" (`DELETE /auth/me/sessions`) already ends every other trusted device (`revokeAllSessionsExceptCurrent`, `auth-session.service.ts:203-227`), and removing the last 2FA factor ends all of them. |
| TD7 | **The path id** `{trusted_device_id}`: strict `^tdv_[a-z0-9]{21}$` (like `credential_id`, `webauthn.dto.ts:118-125`; stricter than `session_id`), registered as `trusted_device_id: 'trustedDevice'` in `PARAM_NAME_TO_ENTITY` (`public-id.util.ts:169`; the entity and its `tdv` prefix exist, :25). |
| TD8 | **OpenAPI tag**: a new `Trusted Device` tag, en + es. Other option: the `MFA` tag (the devices skip 2FA) or `Session`. |

### 3.2 Open questions

None — every decision follows the recommendation or your answer.

### 3.3 Tables and relations

```text
auth.users ──< auth.trusted_devices     user_id → users ON DELETE CASCADE; no link to auth.sessions (TD5)
```

`auth.trusted_devices` — no change (`auth-trusted-device.schema.ts:26-75`). How the routes use it:

| Column | Type | Null | Used for |
| --- | --- | --- | --- |
| `public_id` | `varchar(28)` | no | the external `id` (`tdv_…`); the revoke looks it up (`trusted_devices_public_id_unique`) |
| `user_id` | `bigint` | no | the person; both routes filter on it inside the person's context |
| `token_hash` | `varchar(64)` | no | `is_current`; never returned |
| `user_agent` | `varchar(512)` | yes | `browser`, `device`, `user_agent` |
| `created_at` / `expires_at` | `timestamptz` | no | shown; live means `expires_at > now()` (`chk_trusted_devices_expires`) |
| `last_used_at` | `timestamptz` | yes | shown — the last sign-in that skipped 2FA here |
| `revoked_at` | `timestamptz` | yes | live means NULL; route 11 sets it |

Indexes: `idx_trusted_devices_user_id_created_at_live` (`user_id, created_at` WHERE `revoked_at IS NULL`) serves the list —
at most 10 rows, the `id` tie-break sorts in memory; no new index. RLS: `trusted_devices_user_access` unchanged — USING +
WITH CHECK on `app.current_user_public_id` (USING also admits the clean-up's maintenance scope), enabled and forced
(`migrations/20261124110000_auth_trusted_devices.sql:47`). Both routes run in the person's own context
(`PRINCIPAL_SCOPE.VERIFIED`, as the service does today).

### 3.4 Permissions

Personal `/auth/me` routes — no organization permission code. Both: signed in (any principal that is a real user);
API-key principals `401`.

| Route | Re-sign-in |
| --- | --- |
| 10 List | none |
| 11 Revoke one | strong (K3): the 2FA code, the email code for a person without settled 2FA, or a settled passkey; a weak window → `403` |

### 3.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth` |
| Auth | `Authorization: Bearer <access token>`; the `trusted_device` cookie is read when present, never required |
| Limits | `STRICT_AUTHED_RATE_LIMIT` (10 per minute per person) on both; `planGate: IDENTITY` on route 11 only — route 10 is a read |
| Idempotency | no `X-Idempotency-Key` (auth routes do not use it); repeating route 11 answers `404` (already revoked), as the session revoke does |
| Success | `200` with `{ data, meta }` (a plain array, no pagination); `DELETE` → `204` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `404`, `429` |
| OpenAPI tag | `Trusted Device` (TD8) |

### 3.6 Objects returned

**Trusted device** (10): `id` (`tdv_…`), `browser` (or null), `device` (or null), `user_agent` (or null), `is_current`,
`created_at`, `last_used_at` (or null), `expires_at`. Mirrors the session object's shape, without `ip_address`, `place`
and `last_active_at`. Never `token_hash`.

### 3.7 Routes

| # | Change | Method | Path | Purpose | Re-sign-in |
| --- | --- | --- | --- | --- | --- |
| 10 | NEW | GET | `/auth/me/trusted-devices` | List my live trusted devices | |
| 11 | NEW | DELETE | `/auth/me/trusted-devices/{trusted_device_id}` | Revoke one | strong |

### 3.8 Request details

| # | Path id / query | Body | Response |
| --- | --- | --- | --- |
| 10 | none | — | Trusted device[] (0–10, newest first) |
| 11 | `trusted_device_id*` (`^tdv_[a-z0-9]{21}$`) | — | `204`; when it was this browser's device, a `Set-Cookie` that clears `trusted_device` |

### 3.9 Errors

| Route | Status · reason (detail) | When |
| --- | --- | --- |
| 10, 11 | `401` | no token, an expired or revoked one, or an API-key principal |
| 11 | `400` · `trusted_device_id` | not a `tdv_` id |
| 11 | `403` (`errors:strongStepUpRequired`) | no strong re-sign-in in the last 10 minutes on this session — no `reason`, like the five strong routes today (`recent-step-up.middleware.ts:130-143`) |
| 11 | `404` (`resources.Trusted device`) | not the person's, unknown, revoked or expired |
| 10, 11 | `429` | rate limit |

Route 10 takes no path id and no query, so it documents no `400` (`response-codes.md`).

### 3.10 Rules worth knowing

- A device shows until it expires (30 days, `TRUSTED_DEVICE_DAYS`) or is revoked; ended rows are deleted 30 days later
  by the existing clean-up (unchanged).
- A person without 2FA has no trusted devices — turning 2FA off ends them — so the list is empty.
- After revoking this browser's device, a right 2FA code with "trust this device" trusts it again (a new row).
- Sub-domain 5 (email change) ends every other trusted device through the existing `revokeAllForUser`, not through route 11.

### 3.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| TDC1 | TD1: `AuthContainer` exposes `trustedDeviceService`; its constructor gains `userService`; `src/domains/CLAUDE.md` domain map ("no routes" → routes 10–11); `auth-trusted-device.overview.md`, `auth.overview.md` (be-overview-doc-maintainer, be-structure-maintainer) |
| TDC2 | TD2, TD3: repository `listLiveForUser({ userId })` (`liveForUser`, ORDER BY `created_at DESC, id DESC`, LIMIT `TRUSTED_DEVICES_MAX`); service `listForUser({ userPublicId, currentToken })` → rows with `is_current`; `serializeTrustedDevices` (`parseUserAgent`, ISO dates); handler `listTrustedDevices`; the `GET` registration (`...STRICT_AUTHED_RATE_LIMIT`, schema with summary, description, tags) |
| TDC3 | TD4, TD7: repository `revokeOneByPublicId({ userId, publicId })` → `{ public_id, token_hash } \| null`; service `revokeOne({ userPublicId, trustedDevicePublicId, currentToken })` → `{ was_current }` (`NotFoundError('Trusted device')` on null); `trustedDeviceIdParamsDto` + validator; handler `revokeTrustedDevice` (clears the cookie when `was_current`, audits, `204`); the `DELETE` registration with `requireStrongRecentStepUpPreHandler`, `STRICT_AUTHED_RATE_LIMIT`, `planGate` IDENTITY; `trusted_device_id` in `PARAM_NAME_TO_ENTITY`; `'revoked_by_user'` in `TrustedDeviceRevokeReason` |
| TDC4 | K4: `errors:resources.Trusted device` (en + es); the `Trusted Device` tag in `tooling/openapi/emitters/tag-definitions.ts` and `openapi.json` (en + es) |
| TDC5 | K4: audit catalog — the `auth.trusted_device.revoke` row adds the reason `revoked_by_user` |
| TDC6 | Catalog and OpenAPI: `pnpm routes:catalog` (two lines), `route-success-statuses.json` (200, 204), `route-organization-scope.json` (`both`), response map, `pnpm docs:generate:multilang`, `pnpm docs:check`; k6: routes 10–11 added to `auth-security-lifecycle.js` (it already holds a trusted device), so `check-load-coverage.mjs` counts them |
| TDC7 | Tests — integration (extend `auth-trusted-device/__tests__/integration/auth-trusted-device.integration.test.ts`): only live devices, newest first; `is_current` with and without the cookie; another person's id, an expired and a revoked one → 404; without a strong re-sign-in and with a weak one → 403; revoking the current device clears the cookie; the revoked device's browser is asked for 2FA at the next sign-in; the audit row. Unit: service (`is_current`, `was_current`), serializer, path-id pattern; `auth.routes.session-revoke-stepup.unit.test.ts` (route 11 carries `requireStrongRecentStepUpPreHandler`); `auth-routes-rate-limit.policy.unit.test.ts` (route 11) |
| TDC8 | Docs: `docs/reference/security/authentication.md` (trusted devices), `frontend-auth-guide.md`, `src/FLOWS.md` if it describes the 2FA skip |

### 3.12 Nested sub-domains

None — the sub-domain is one folder.

---

## 4. Two-factor recovery codes — final (rev 1, confirmed 2026-12-08)

Code: the **`auth-mfa` sub-domain folder** — `src/domains/auth/sub-domains/auth-mfa/` (service, recovery-code
repository), its handler in `src/domains/auth/handlers/auth-mfa.handlers.ts`, the route in `src/domains/auth/auth.routes.ts`.

A person with an authenticator app replaces their 10 recovery codes without removing the app (job 5, rule 18,
D-B7, D-C10). The same folder takes the "not settled" rule for authenticator apps (K2, D-F1) and keeps the
"settled 2FA" test authenticator-app only (D-C5). Route 12.

### 4.1 Decisions (whole sub-domain)

Taken on your standing answer "go with the recommendation"; "your call" marks the ones you answered.

| # | Decision |
| --- | --- |
| MF1 | **New route behind a strong re-sign-in** (D-B7, K3). Today recovery codes are issued only by the enroll confirm (`auth-mfa.service.ts:651-705`): a person who lost them must remove and re-add the app. After: `POST /auth/me/mfa/recovery-codes` with `requireStrongRecentStepUpPreHandler` (`recent-step-up.middleware.ts:130`), `STRICT_AUTHED_RATE_LIMIT` + planGate IDENTITY (K5); no body (`{}` accepted, any field 400, like `POST /users/me/email-confirmation`). Strong = `mfa`, a settled `passkey`, or `email_code` for a person without settled 2FA (K1). |
| MF2 | **No authenticator app → `409 mfa_not_enabled`** (your call, D-C10). Today the key `errors:mfaNotEnabled` exists in en + es (`errors.json:205`) and is thrown as a reasonless 401 by the sign-in and re-sign-in verify (`auth-mfa.service.ts:264`, `:511`). After: route 12 throws `ConflictError('errors:mfaNotEnabled').withReason('mfa_not_enabled')` when the person has no live `MFA_TOTP` method, read under the lock (MF3); the two existing 401s stay. A passkey alone does not count (D-C5). Other option: a new key with its own wording — not needed, the text fits. |
| MF3 | **One unit of work, the enroll-confirm pattern.** In one `withAppDatabaseContext(PRINCIPAL_SCOPE.VERIFIED({ userPublicId }))` transaction: `acquireCredentialMutationLock` (serializes with enroll and delete, `auth-mfa.service.ts:661`) → `findTotpByUserId` (none → 409, nothing written) → `invalidateAllUnusedRecoveryCodesForUser` (repository `:46`) → `insertMfaRecoveryCodes` of 10 fresh hashes (`MFA_RECOVERY_CODE_COUNT`, length 12, `ttl.constants.ts:133,136`). The plaintext leaves only in this answer, once. The app, `is_mfa_enabled`, the session's 2FA mark and trusted devices are untouched. Before → after: lost codes = re-enroll → replace in place. |
| MF4 | **Never cached** (`quality.secrets-never-cached`). Today the idempotency layer neither caches nor replays a body carrying `recovery_codes`, and such a body is sent `no-store` (`idempotency-fingerprint.util.ts:48`, read at `idempotency.middleware.ts:742` and `compress.middleware.ts:113`). Route 12's answer is covered by that field rule: **no change to the util**; the route is not `idempotencyRequired` (no auth route is); a client-sent key is accepted but never replays (a retry mints a new set). A regression test pins it. |
| MF5 | **Audit and security email** (D-B7, D-C13). Today none. After: audit `auth.mfa.recovery_codes_regenerate` (resource `mfa_method`, `WARNING` like `auth.mfa.recovery_code_used`, metadata `{ mfa_method_id }`, never a code); a new `ACCOUNT_SECURITY_NOTICE.RECOVERY_CODES_CHANGED` sent by `sendAccountSecurityNotice` after the commit, best effort (`auth-method.service.ts:291-311`). |
| MF6 | **"Not settled" rule for authenticator apps** (K2, D-F1). Today `provisionalFieldsForEnrollment` marks a new app provisional only when the window's factor is `email_code` (`auth-mfa.service.ts:727`): an app enrolled under a weak `provisional_mfa` window is settled at once, and its next verify opens a strong `mfa` window — a 72-hour provisional factor turns into a settled one in minutes. After: the app enrollment (`enrollConfirm`, `:624-627`) calls the **one shared helper sub-domain 2 moves to `src/domains/auth/shared/provisional-factor.util.ts`** (PKC5 — it takes `isProvisionalFactor` `:106-118` and `provisionalFieldsForEnrollment` `:715-734`, and widens the "not settled" factors to `email_code`, `provisional_mfa`, `provisional_passkey`): an app added under any of them is provisional for `PROVISIONAL_FACTOR_PERIOD_SECONDS` (72 hours, `security.constants.ts:60`) and always on this session; under `mfa` or `passkey` it is settled. No second helper here, and `recent-step-up.util.ts` is not edited by this sub-domain. Stored factors are untouched. |
| MF7 | **`hasSettledSecondFactor` stays authenticator-app only** (D-C5). `auth-mfa.service.ts:187-200` counts only live, non-provisional `MFA_TOTP` rows (through the shared `isProvisionalFactor` once it moves): a person with only passkeys keeps the email-code re-sign-in (`POST /auth/step-up` is not refused, `email-login.service.ts:704-711`), and a passkey never satisfies an organization's 2FA rule. No behaviour change; a test pins it. |

### 4.2 Open questions

None — MF2 is your answer D-C10; the rest follow the recommendation.

### 4.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `auth.mfa_recovery_codes` | `user_id`, `code_hash` (SHA-256 of the upper-cased code), `used_at`, `created_at` | no column change; unique `(user_id, code_hash)`; index on the unused set; RLS `mfa_recovery_codes_owner_access` on `app.current_user_public_id`, FORCE; replaced codes are marked used, never deleted |
| `auth.auth_methods` | the `MFA_TOTP` row and its `provisional_until`, `enrolled_on_session_public_id` (`auth-method.schema.ts:50-51`) | no column change; MF6 changes only when the two columns are set; owner RLS |

```text
auth.users ──< auth.auth_methods (MFA_TOTP; provisional marks — MF6)
          └──< auth.mfa_recovery_codes (10 live at most after route 12)
```

No migration. Both tables are user-scoped (owner policy, FORCE); route 12 runs in the person's VERIFIED scope.

### 4.4 Permissions

A personal route: no organization permission code. Any signed-in person, for their own account; an API key → 401
(`requireAuth`).

### 4.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth/me` |
| Auth | `Authorization: Bearer <access token>` of a person; API keys 401 |
| Re-sign-in | strong, on this session, within 10 minutes (K1, K3) |
| Limits | `STRICT_AUTHED_RATE_LIMIT`, planGate IDENTITY (K5) |
| Idempotency | not required; a sent `X-Idempotency-Key` never replays this answer (MF4) |
| Success | `200` with `{ data, meta: { request_id } }`, `Cache-Control: no-store` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `409`, `429` |

### 4.6 Objects returned

**Recovery codes** (route 12): `recovery_codes` — 10 strings of 12 characters, shown this once.

### 4.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 12 | POST | `/auth/me/mfa/recovery-codes` | Replace my 2FA recovery codes **(new)** | signed in + strong re-sign-in | |

### 4.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 12 | — | none (`{}` accepted) | Recovery codes |

### 4.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 12 | `400` · the field | any body field |
| 12 | `401` | not signed in, the session ended, or an API key |
| 12 | `403` (`errors:strongStepUpRequired`, no reason) | no strong re-sign-in on this session in the last 10 minutes — a `provisional_mfa` or `provisional_passkey` window included (`recent-step-up.middleware.ts:130-143`) |
| 12 | `409` · `mfa_not_enabled` | no live authenticator app (a passkey alone does not count) |
| 12 | `429` | the strict rate limit |

### 4.10 Rules worth knowing

- Old unused codes stop working the moment the transaction commits; the lock means a concurrent enroll or remove sees
  either the old set or the new one, never both.
- Codes belong to the person, not to one app: re-adding an app (enroll confirm) replaces them too, as today.
- No "codes left" count (D-C10).
- The security email is best effort (a mail outage never fails the route); the audit row follows the commit, as for
  every auth action.
- A person whose only app is still provisional (K2) passes the strong gate with an email code — they have no settled
  2FA — as when removing that app today (AT15).

### 4.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| MFC1 | MF1, MF3: `MfaService.regenerateRecoveryCodes({ userPublicId })` in `auth-mfa.service.ts` (TSDoc with `@remarks`); the "invalidate unused, insert new" step becomes one private helper used by `enrollConfirm` and the new method (no second copy). |
| MFC2 | MF1: the route in `auth.routes.ts` beside `/me/mfa/enroll/confirm` (strong preHandler, `STRICT_AUTHED_RATE_LIMIT`, IDENTITY, schema summary/description, tags `['MFA']`); an empty `.strict()` body DTO + validator in `auth.dto.ts` / `auth.validator.ts`; handler `regenerateRecoveryCodes` in `auth-mfa.handlers.ts` wired through `auth.controller.ts`; `AuthSerializer.mfaRecoveryCodes`. |
| MFC3 | MF2: the `mfa_not_enabled` reason constant; `docs/reference/api/response-codes.md`. |
| MFC4 | MF5: audit action + catalog row in `docs/reference/security/audit-logs.md`; `RECOVERY_CODES_CHANGED` in `ACCOUNT_SECURITY_NOTICE` (`auth.events.ts:42-46`) and the mail-key map (`auth.event-handlers.ts:169-186`); `mail:securityNoticeRecoveryCodesChangedSubject` / `…Html` in `src/shared/locales/en/mail.json` and `es/mail.json`. |
| MFC5 | MF6, MF7: `enrollConfirm` calls the shared `provisionalFieldsForEnrollment` from `src/domains/auth/shared/provisional-factor.util.ts` and `hasSettledSecondFactor` imports the moved `isProvisionalFactor` — the private copies in `auth-mfa.service.ts` go (the move itself is sub-domain 2's PKC5; this row only switches the authenticator-app caller); `auth-mfa.overview.md`. Runs after PKC5. |
| MFC6 | Tests — unit `auth-mfa.service.unit.test.ts`: no app → 409 and nothing written; with an app → 10 codes, unused ones invalidated before the insert, under the lock; the authenticator-app side of D-F1 (AC-20): an app enrolled under `email_code`, `provisional_mfa` or `provisional_passkey` gets `provisional_until` and `enrolled_on_session_public_id`, under `mfa` or `passkey` neither (the helper's own factor matrix is sub-domain 2's test); MF7 (passkey only → `hasSettledSecondFactor` false). Integration `auth-mfa/__tests__/integration/auth-mfa.integration.test.ts`: no re-sign-in → 403; a `provisional_mfa` window → 403; no app → 409; success → 10 codes, an old code fails at `POST /auth/mfa/login` and a new one passes, `Cache-Control: no-store`, the same `X-Idempotency-Key` twice gives two different sets, one outbox mail, one audit row. **D-F1 regression (AC-20)**: enroll app A under `email_code` (provisional) → re-sign-in with it (`provisional_mfa`) → enroll app B → B is provisional: its verify answers `factor: provisional_mfa` and `DELETE /auth/me/sessions` answers 403. Also `auth-audit-trail.integration.test.ts`, `auth-method.event-handlers.unit.test.ts` (the new notice), the en/es locale parity test. |
| MFC7 | Docs: OpenAPI regenerated (`pnpm docs:check`), `docs/routes.txt` (`pnpm routes:catalog`), `auth-mfa.overview.md`, `docs/reference/api/frontend-auth-guide.md` (the codes screen; 409 → offer to add an app), `docs/reference/security/authentication.md` (the settle rule). |

### 4.12 Nested sub-domains

None — the sub-domain is one folder.

---

## 5. Email change — final (rev 2, 2026-12-09 — D-CL1–D-CL3; rev 1 confirmed 2026-12-08)

Code: the service `src/domains/auth/sub-domains/auth-method/email-change.service.ts` (beside
`email-confirmation.service.ts`), handlers `src/domains/auth/handlers/auth-email-change.handlers.ts`, routes in
`src/domains/auth/auth.routes.ts` (EM1), the user write in `src/domains/user/user.service.ts` / `user.repository.ts`.

A signed-in person moves their sign-in address: ask (strong re-sign-in) → a 6-digit code at the new address →
confirm → the old address is told, every other session and trusted device ends (job 4, rules 11–17; D-B4, D-B5,
D-B6, D-C7, D-C8). Routes 13–15.

### 5.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| EM1 | **Paths under `/auth/me/email-change`, not `/users/me/email-change`.** Today the `trusted_device` cookie is scoped to `/api/v1/auth` (`auth.http.util.ts:18`, `:197`): a browser never sends it to `/api/v1/users/…`, so a confirm there cannot tell this browser's trusted device and would end it too — against D-B6 ("every other … trusted device"). After: routes 13–15 at `/auth/me/email-change` and `/auth/me/email-change/confirm`, in `auth.routes.ts` beside the other strong re-sign-in routes, with K5's `/auth/me/*` line (`STRICT_AUTHED_RATE_LIMIT` + planGate IDENTITY); handlers in `src/domains/auth/handlers/`; the service in auth-method like `email-confirmation.service.ts` (the same token table and code machinery). Other option: keep the brief's `/users/me/email-change` (beside `/users/me/email-confirmation`, planGate USER) and accept that this browser's trusted device ends too — its next sign-in asks for 2FA once. Widening the cookie path to all of `/api/v1` is not offered (it would ride every request). |
| EM2 | **Asking (route 13).** Strong re-sign-in (K3, D-B4). `email` normalized by `trimmedEmail()` (trim, lower case, 255, `validation.util.ts:26`); `400 email_unchanged` when equal to the current address; `400 disposable_email` for a disposable domain (as send-code). The 60-second wait is read from the person's newest `EMAIL_CHANGE` token's `created_at` in Postgres, as the confirm link does (`email-confirmation.service.ts:188-206`) → `429 email_change_resend_too_soon` + `retry_after_seconds` + `Retry-After`, checked before any address lookup. **Rev 2 (D-CL1):** the new address also has the sign-in's per-address send limit (5 per 15 minutes, `createPerEmailRateLimitPreHandler`, keyed on the body's `email`), so one address cannot be sent a code every minute from many accounts. A new request ends the earlier one (`invalidateAllForUser(user, EMAIL_CHANGE)`, repository `:148`) (D-C7). Today: no route. |
| EM3 | **No probing** (your call, D-B5, D-C8; K6). Any live account on the new address — verified, or an unverified placeholder that never signed in (send-code creates them, `email-login.service.ts:276-352`) — is "taken" (`findByEmail` returns any live user, deleted ones excluded). Free and taken run the same steps and return the same `200` body: end the earlier change; store one `EMAIL_CHANGE` token (taken: the HMAC of a random 32-byte value, which no 6-digit code can match — so the confirm fails like a wrong code, and `code_expired` still arrives after 15 minutes, as for a free address); record one outbox mail in the same transaction (free: the code; taken: "this address already has an account"); then `enforceMinimumDuration` (300 ms floor, `anti-enumeration.util.ts:18`) as send-code does (`email-login.service.ts:283`). With mail switched off both answer `503` (both handlers throw). |
| EM4 | **Global-admin addresses** (your call, D-C7). The person's current address on `GLOBAL_ADMIN_EMAILS` (`resolveGlobalRoleForEmail`, `global-admin-role.util.ts:27-33`) → `403 email_change_not_allowed`, at the request and again at the confirm. A new address on the list is refused without saying so: handled as a taken address (the unmatchable token, no code; the "already has an account" mail only when an account exists there), so the answer never reveals who the platform admins are. Other option: `403 email_change_not_allowed` both ways — simpler, but anyone with an account could test addresses against the admin list. |
| EM5 | **The code and its token** (D-C7). New `VERIFICATION_TOKEN_TYPE.EMAIL_CHANGE` (`auth-method.constants.ts:47-51`; `token_type` is `varchar(30)` without a CHECK, `verification-token.schema.ts:42` — no migration); the new address in the token's `email` column (`:47`); 6 digits, 15 minutes, hashed by `hashVerificationCode({ tokenType: EMAIL_CHANGE, userId, code })` (`verification-code.ts`); 5 tries on its own Redis counter per person (`auth:email_change_attempts:<user_public_id>`, lifetime 15 minutes, cleared by a new request and by success — the re-sign-in's budget pattern, `email-login.service.ts:719-729`). **Rev 2 (D-CL1):** a wrong confirm also counts on the new address's day counter — the sign-in's `EMAIL_CODE_WRONG_TRIES_PER_DAY` (20), keyed by the address hash and shared with the sign-in — which a new request does not clear. Isolation: `auth.verification_tokens` is role-gated (deny-all + the application role, `migrations/20260923120000_verification_tokens_rls_deny_all.sql:23-37`), not row-gated — every new query keys on the signed-in person's `user_id`, as the existing ones do. |
| EM6 | **Confirm (route 14): a wrong code answers exactly like `POST /auth/step-up`** — `401 code_wrong` + `tries_left`; `401 code_expired` (the newest change is unused and past its 15 minutes); `401 code_used_up` (the 5th wrong try and after); ~~no day counter~~ **rev 2 (D-CL1): the new address's day counter (EM5) — at 20 wrong tries a day the confirm answers as the sign-in does at its day limit**, because this code proves a new address, not the person's own mailbox (pre-merge review: 5 guesses a minute per account otherwise) (`verifyCodeForStepUp` / `classifyStepUpNotRedeemed`, `email-login.service.ts:697-766`). No pending change (never asked, cancelled, or a taken / admin address) answers `code_wrong` too. The "not redeemed" classification becomes one shared helper, not a copy. Today: no route. |
| EM7 | **Confirm: one unit of work** (D-B4, rule 15). In one user-scope `withAppDatabaseContext` transaction: count the try → `consumeOtpForUser(user, EMAIL_CHANGE, hash)` (atomic, repository `:108`) → re-check the current and the new address against the global-admin list (403) and the new address against live accounts (`findByEmail`) → set `users.email`, `email_hash` (SHA-256 of the lower-cased address — the hash `user.repository.ts:236` already computes, pulled into one helper) and `is_email_verified = true` → `invalidateAllByUser` (every open sign-in code, confirm link and change, repository `:166`) → **rev 2 (D-CL2): end every other session and trusted device in the same transaction** (EM8 (2)); only the session cache purge runs after the commit, best effort, logged on failure. A right code whose address got an account meanwhile → `409 email_change_address_taken` and the change ends — the right code proves the caller holds that mailbox, so nothing leaks (K6); a same-instant race hits `idx_users_email_unique` (`init.sql:691`) and answers the same 409 (`isPostgresUniqueViolation`, `postgres-error.util.ts:103`). The audit row follows the commit, as every audit row here (the audit service opens its own context, `audit.service.ts:122-131`) — the one part of rule 15 outside the transaction. |
| EM8 | **After the commit** (D-B4, D-B6). (1) A security notice to the **old** address: `sendAccountSecurityNotice` gains an optional recipient address (today it reads the current address at send time, `auth-method.service.ts:304`, which would be the new one); notice `EMAIL_CHANGED`, which never names the new address (the old mailbox may be why the person moves). (2) ~~after the commit~~ **rev 2 (D-CL2): inside EM7's transaction** — the database part of `revokeAllSessionsExceptCurrent` (`auth-session.service.ts:203-227`) with this request's bearer token and this browser's `trusted_device` cookie (EM1): every other session and trusted device ends; this session and this browser's device stay. A failure rolls the address change back, so a retry with the same code still works; the session cache purge follows the commit. No second "sessions signed out" mail. |
| EM9 | **Cancel (route 15).** Ends the person's live `EMAIL_CHANGE` tokens and clears the try counter; `204` whether or not one was pending (rule 16). |
| EM10 | **Three mails, one pipeline** (`integrations.mail-outbox`). The code: the sign-in code's event, handler and `verificationCodeTemplate` gain a `purpose` (`sign_in` by default, `email_change`) choosing the subject, heading and body keys — no second code pipeline, and the test helper `captureNextVerificationCode` captures it unchanged. "Already has an account": a new `AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN` with a strict handler (throws `503` when mail is off — EM3 parity). The notice: `ACCOUNT_SECURITY_NOTICE.EMAIL_CHANGED` (best effort). |
| EM11 | **Audit** (D-C13). `user.email.change_request` (INFO), `user.email.change` (`WARNING` — the sign-in address moved), `user.email.change_cancel` (only when a pending change was ended — a no-op cancel writes nothing); resource `user`. Metadata holds no address and never whether the address was taken (as `user.email.confirm`, K6). The ended devices: one `auth.trusted_device.revoke` row with a new reason `email_changed` (`audit-login.util.ts:182`). |

### 5.2 Open questions

None blocking. EM1 is the one place this plan leaves the brief's paths — confirming the sub-domain takes it, or name the
other option.

### 5.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `auth.users` | `email` varchar(255), `email_hash`, `is_email_verified` (`user.schema.ts:37-39`) | values change, no column change; unique live email `idx_users_email_unique` (`init.sql:691`); RLS `users_self_or_admin_access` — the update runs in the person's own scope (owner `WITH CHECK`); trigger `trg_users_sync_membership_display_names` (`init.sql:928-936`) refreshes member display names |
| `auth.verification_tokens` | the pending change: `token_type = 'EMAIL_CHANGE'`, `email` = the new address, `expires_at` + 15 minutes | no migration; role-gated RLS (EM5); old rows age out through the existing retention (`background.token-retention`) |
| `auth.sessions`, `auth.trusted_devices` | ended after the change | written by the existing session and trusted-device services (EM8) |

```text
auth.users ──< auth.verification_tokens (EMAIL_CHANGE: the new address + the code's hash)
          ├──< auth.sessions          (every other one ended on confirm)
          └──< auth.trusted_devices   (every other one ended on confirm)
```

The pending change lives only in the token row — no new table, no migration.

### 5.4 Permissions

Personal routes: no organization permission code. Any signed-in person, for their own address; API keys → 401.

### 5.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/auth/me` (EM1) |
| Auth | `Authorization: Bearer <access token>` of a person; API keys 401 |
| Re-sign-in | strong, on this session, within 10 minutes — route 13 only (K3) |
| Limits | `STRICT_AUTHED_RATE_LIMIT`, planGate IDENTITY (K5, `/auth/me/*`) |
| Idempotency | not required (no auth route is); a sent key may replay the `200` of 13 or 14 — neither carries a secret, and a replay sends no new mail |
| Success | `200` with `{ data, meta: { request_id } }`; `DELETE` → `204` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `409`, `429`, `503` |

### 5.6 Objects returned

**Email change request** (route 13): `email_change_requested` (always `true`), `new_email` (as normalized),
`expires_at` (now + 15 minutes), `resend_after_seconds` (60) — the same for a free, a taken or an admin address.

**Email changed** (route 14): `email` (the new address), `is_email_verified` (`true`).

### 5.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 13 | POST | `/auth/me/email-change` | Ask to move to a new address; a code goes there **(new)** | signed in + strong re-sign-in | |
| 14 | POST | `/auth/me/email-change/confirm` | Confirm with the code; the address changes **(new)** | signed in | |
| 15 | DELETE | `/auth/me/email-change` | Cancel the pending change **(new)** | signed in | |

### 5.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 13 | — | `email*` | Email change request |
| 14 | — | `code*` (rev 2, D-CL3: exactly 6 digits after trimming, as the sign-in code — `emailVerificationCodeField`; the frontend strips spaces and hyphens) | Email changed |
| 15 | — | — | `204` |

### 5.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 13 | `400` · `email` | not an address, over 255 characters, or a Gmail address with `+` (`trimmedEmail`) |
| 13 | `400` · `email_unchanged` | the same as the current address |
| 13 | `400` · `disposable_email` | a disposable domain |
| 13 | `403` (`errors:strongStepUpRequired`, no reason) | no strong re-sign-in on this session in the last 10 minutes |
| 13 | `403` · `email_change_not_allowed` | the current address is on the global-admin list |
| 13 | `429` · `email_change_resend_too_soon` | under 60 seconds since the last request; `retry_after_seconds`, `Retry-After` |
| 13 | `503` | mail is not configured (nothing kept) |
| 14 | `400` · `code` | missing, or not 6 digits after trimming (rev 2, D-CL3) |
| 14 | `401` · `code_wrong` + `tries_left` | a wrong code, no pending change, or a taken or admin address |
| 14 | `401` · `code_expired` | the pending change is over 15 minutes old |
| 14 | `401` · `code_used_up` | 5 wrong tries — ask again |
| 14 | `403` · `email_change_not_allowed` | the current or the new address is on the global-admin list now |
| 14 | `409` · `email_change_address_taken` | the right code, but the address got an account since the request |
| 13–15 | `401` (no reason) | not signed in, the session ended, or an API key |
| 13–15 | `429` | the strict rate limit |

### 5.10 Rules worth knowing

- One pending change per person; a new request replaces it. There is no read of it — the frontend keeps route 13's
  answer, and a stale "pending" screen is harmless (cancel always answers `204`).
- Any of the person's sessions can confirm: the code at the new address is the proof; the strong re-sign-in is asked
  only to start.
- The wrong-code `401`s carry a `reason`; a missing or ended session is a `401` without one — the frontend tells them
  apart as it does for `POST /auth/step-up` today.
- Linked Google / Apple keep working (provider account first, `oauth-user-session.ts:196-205`); the sign-in code and
  passkey sign-in use the new address at once; the old address then belongs to nobody (a sign-in code there would
  create a new account).
- Invitations are matched to the live verified address when accepted: ones sent to the old address can no longer be
  accepted by this person; ones to the new address can.
- A placeholder account at the new address (someone typed it at sign-in) blocks the move (D-C8); whoever holds that
  mailbox can sign in there and delete it.
- `GET /users/me` shows the new address at once (no cache; the access token carries no email, `jwt.util.ts:112`).

### 5.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| EMC1 | EM1, EM2, EM9: three routes in `auth.routes.ts` (schema summary/description, tags `['Auth']`); DTOs `EmailChangeRequestDto` (`email: trimmedEmail()`) and `EmailChangeConfirmDto` (`code: emailVerificationCodeField()`) in `auth.dto.ts` + validators; handlers `auth-email-change.handlers.ts` wired through `auth.controller.ts`; `EmailChangeService` built in `auth.container.ts` (user service, verification-token repository, Redis) like `EmailConfirmationService`. Why auth-method: the change is a verification-token flow on the sign-in code's machinery, exactly like `email-confirmation.service.ts`. |
| EMC2 | EM2–EM7: `EmailChangeService.request` / `confirm` / `cancel` (TSDoc + `@remarks`); `VERIFICATION_TOKEN_TYPE.EMAIL_CHANGE`; `EMAIL_CHANGE_FAILURE_REASON` (`email_unchanged`, `email_change_not_allowed`, `email_change_resend_too_soon`, `email_change_address_taken`) beside `EMAIL_CONFIRMATION_FAILURE_REASON`; the step-up's "not redeemed" classification extracted into one helper used by `verifyCodeForStepUp` and the confirm; `UserService.updateEmail` + `UserRepository.updateEmail` (email, `email_hash` through one `hashUserEmail` shared with `insertOAuthUser`, `is_email_verified`, `updated_at`). |
| EMC3 | EM8: optional recipient address on `sendAccountSecurityNotice`; `ACCOUNT_SECURITY_NOTICE.EMAIL_CHANGED`; the confirm handler calls `revokeAllSessionsExceptCurrent` with `readTrustedDeviceCookie(request)`; `TrustedDeviceRevokeReason` gains `email_changed`. |
| EMC4 | EM10: `purpose` on `EmailVerificationCodePayload` and `verificationCodeTemplate`; `AUTH_EVENT.EMAIL_CHANGE_ADDRESS_TAKEN` + payload + strict handler, registered in `registerAuthMethodEmailEventHandlers`; mail keys en + es: `emailChangeCodeSubject` / `Heading` / `Preheader` / `Body`, `emailChangeAddressTakenSubject` / `Html`, `securityNoticeEmailChangedSubject` / `Html`; error keys en + es: `emailUnchanged`, `emailChangeNotAllowed`, `emailChangeResendTooSoon`, `emailChangeAddressTaken` (the wrong-code keys are reused). |
| EMC5 | EM11: three audit actions + catalog rows (`docs/reference/security/audit-logs.md`), the `email_changed` reason in the `auth.trusted_device.revoke` row; the new reasons in `docs/reference/api/response-codes.md`. |
| EMC6 | Tests — unit `auth-method/__tests__/unit/email-change.service.unit.test.ts` (free, taken, placeholder and admin new addresses give the same answer and the same writes; the wait; same address 400; admin current address 403; the confirm's classification; race → 409; no-op cancel). Integration `src/domains/auth/__tests__/integration/email-change.integration.test.ts` — the acceptance lines: 403 without a strong re-sign-in; the code reaches the new address; the right code changes `email` / `email_hash`, marks it verified, ends the person's other tokens, mails the old address, ends every other session and trusted device but keeps this session and this browser's device; a wrong code counts a try; the 6th → `code_used_up`; an expired one → `code_expired`; cancel ends it. Security: `auth-enumeration-parity.security.test.ts` (free vs taken vs placeholder vs admin — same status, body keys and duration floor), `email-code-brute-force.security.test.ts` (5 tries on the confirm). Also `event-wiring-parity.global.test.ts`, `auth-method.event-handlers.unit.test.ts` (the three mails, the 503 parity), the en/es locale parity test, `auth-audit-trail.integration.test.ts`, `auth-route-smoke.integration.test.ts`. |
| EMC7 | Docs: OpenAPI regenerated, `docs/routes.txt`, `auth-method.overview.md`, `verification-token.overview.md` (the new kind), `src/FLOWS.md` (the email-change flow), `docs/reference/api/frontend-auth-guide.md`, `docs/reference/security/csrf-and-session-cookies.md` (why the routes sit under `/auth`), `docs/reference/security/authentication.md`. |

### 5.12 Nested sub-domains

None — the sub-domain is one folder.

---

## 6. Organization API keys — final (rev 1, confirmed 2026-12-08)

Code: the **`organization-api-key` folder** — `src/domains/tenancy/sub-domains/organization/organization-api-key/`
(routes in `organization.routes.ts`), and the grant helper
`src/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.ts`.

Minting an organization API key needs a fresh strong re-sign-in, and a create without `scopes` grants everything
the creator may grant (jobs 3 and 8, rules 9–10; D-B3, D-B10, D-C6, D-C12). Routes 16–17.

### 6.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| AK1 | **Strong re-sign-in on create and rotate** (D-B3, K3). Today both routes carry only `requireOrganizationPermission(API_KEY_MANAGE)` (`organization.routes.ts:336`, `:384`). After: `preHandler: [requireOrganizationPermission(API_KEY_MANAGE), requireStrongRecentStepUpPreHandler]`. **Permission first**, as `DELETE /organization` orders them (`organization.routes.ts:182-184`): a member without `api-key:manage` hears `403 missing_permission` instead of being sent to re-sign-in for something they can never do. The idempotency claim is appended after every route preHandler (`idempotency.middleware.ts:828-837`), so a re-sign-in refusal never touches the `X-Idempotency-Key` — the same key works after the re-sign-in. A malformed body is still `400` before both (Fastify validates before preHandlers, as today). Other option: re-sign-in first. |
| AK2 | **API-key callers stay `401`** (D-C6). A key lacking `api-key:manage` → `403 missing_permission`, as today; a key holding it now stops at the re-sign-in preHandler's `requireAuth` (`recent-step-up.middleware.ts:134`) → `401`, where today the controller's `requireAuth` answers the same `401` (`organization-api-key.controller.ts:67`, `:138`). |
| AK3 | **The strong refusal stays as every strong route answers it today**: `403` with the detail `errors:strongStepUpRequired` and **no reason** (`recent-step-up.middleware.ts:130-143`; only the query variant sets `recent_step_up_required`, `:84`). On these routes the frontend tells it from `403 missing_permission` by the missing `reason` (and the detail key). No middleware change. Other option (file-wide, K3, not taken): add `.withReason('strong_step_up_required')` to both strong preHandlers — additive on every strong route. |
| AK4 | **`scopes` optional** (your call, D-B10, D-C12). Today required, 1–50 (`organization-api-key.dto.ts:20-23`). After: omitted → `resolveGrantablePermissionCodes` — the permission catalog ∩ the codes the creator holds, read from the database (never the 5-minute cache) — the lines `assert-grantable-permissions.util.ts:41-52` pulled out into one exported function that `assertCallerCanGrantPermissionCodes` then calls (no second copy); sorted. `[]` stays `400` (`.min(1)`); `null` is `400` (only an omitted field gets the default); over 50 stays `400` — the cap is on what is sent, the default holds what the catalog allows (34 codes today). The grant check still runs on the final list. A default that comes out empty (every code lost since the permission gate) → `403 cannotGrantPermissionNotHeld`, never a key without scopes (the check's empty-list early return, `:25-31`, would let one through). The create audit row gains `metadata.scopes_defaulted`. |
| AK5 | **Answers carry `scopes`** (D-B10). Today the serializer drops them on purpose (`organization-api-key.serializer.ts:6-11`). After: `scopes` (the stored codes) in the one API-key serializer, so create, rotate, update, list and get return the same object — one shape in OpenAPI, and the key screen can show what each key may do; permission codes are not secrets. Other option: only create and rotate (a second shape). |
| AK6 | **Rotate otherwise unchanged** (D-C12). It copies the old key's name, scopes and expiry and re-runs the grant check on the copied scopes (`organization-api-key.service.ts:396-440`); no `X-Idempotency-Key` requirement, as today. |

### 6.2 Open questions

None — AK4 is your answer D-B10 / D-C12; the rest follow the recommendation.

### 6.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `tenancy.api_keys` | one key: `key_hash`, `key_prefix`, `scopes` jsonb, `status`, `expires_at`, `created_by_user_id` | no column change; RLS `api_keys_tenant_isolation` (organization, FORCE); the per-organization cap under an advisory lock (unchanged) |
| `tenancy.permissions` + the creator's roles | the catalog and the codes the creator holds | read for the default and the grant check (unchanged reads) |

```text
tenancy.organizations ──< tenancy.api_keys ──> auth.users (created_by_user_id)
                                 scopes ⊆ tenancy.permissions ∩ what the creator holds (AK4)
```

No migration. Stored scopes are still trimmed at sign-in to what the creator holds then
(`migrations/20261010143106_api_key_scopes_bounded_by_creator_permissions.sql`).

### 6.4 Permissions

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `api-key:manage` | API keys · Manage | create, rotate (and update, delete — unchanged) | 16, 17 | Owner, Admin (unchanged) |

The strong re-sign-in comes on top, for people only (API keys `401`, AK2).

### 6.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/tenancy` |
| Auth | `Authorization: Bearer <access token>` of a person; the active organization comes from the token |
| Re-sign-in | strong, on this session, within 10 minutes (K1, K3) |
| Writes | route 16 needs `X-Idempotency-Key` (unchanged): presence is checked, but the answer is never cached or replayed (the route is excluded, `idempotency-fingerprint.util.ts:22`; `raw_key` is a secret field, `:40`); route 17 takes none, and its `raw_key` answer is never cached |
| Limits | 16 `ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`, 17 `STRICT_AUTHED_RATE_LIMIT`; planGate TEAM (unchanged, K5) |
| Success | `200` with `{ data, meta: { request_id } }`, `Cache-Control: no-store` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `404`, `409`, `422`, `429` |

### 6.6 Objects returned

**API key** (every API-key answer): `id` (`key_…`), `organization_id`, `name`, `key_prefix`, **`scopes` (new)**,
`last_used_at`, `expires_at`, `status`, `created_at`, `updated_at`.

**API key with secret** (routes 16, 17): `api_key` (an API key), `raw_key` (shown this once).

### 6.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 16 | POST | `/organization/api-keys` | Create a key **(changed: strong re-sign-in, optional `scopes`, answer has `scopes`)** | `api-key:manage` + strong re-sign-in | req |
| 17 | POST | `/organization/api-keys/{api_key_id}/rotate` | Replace its secret **(changed: strong re-sign-in)** | `api-key:manage` + strong re-sign-in | |

### 6.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 16 | — | `name*` (1–255); optional: `scopes` (1–50 codes; left out → everything you may grant now), `expires_in_days` (1–365 or `null`) | API key with secret |
| 17 | — | — | API key with secret |

### 6.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 16 | `400` · `name` / `scopes` / `expires_in_days` | out of range; `scopes` sent as `[]`, `null`, over 50, or with a blank code; any other field |
| 16, 17 | `401` | not signed in, the session ended, or an API key (D-C6) |
| 16, 17 | `403` · `missing_permission` | no `api-key:manage` |
| 16, 17 | `403` (`errors:strongStepUpRequired`, no reason) **(new)** | no strong re-sign-in on this session in the last 10 minutes — a `provisional_mfa` or `provisional_passkey` window included |
| 16, 17 | `403` (`errors:cannotGrantPermissionNotHeld`) | a scope you do not hold or not in the catalog; the default came out empty; on rotate, a copied scope you no longer hold |
| 17 | `403` (`errors:cannotManageMemberWithPermissionsNotHeld`) | the key's creator holds a code you do not |
| 17 | `404` | no such live key in this organization |
| 16 | `409` (`errors:organizationApiKeyMaxReached`) | the organization's live keys are at `ORGANIZATION_API_KEY_MAX_PER_ORG` |
| 17 | `409` (`errors:apiKeyRotationConflict`) | a concurrent rotate or revoke won |
| 16 | `422` | `X-Idempotency-Key` missing or malformed (a refused re-sign-in comes first and keeps the key usable) |
| 16, 17 | `429` | the route's rate limit |

### 6.10 Rules worth knowing

- The default is broad: everything the creator may grant at that moment, `api-key:manage` included. The answer lists
  it; the frontend shows the list and leaves `scopes` out only on purpose.
- `scopes` shows what was granted; a key acts with at most what its creator still holds (trimmed at sign-in, unchanged).
- A refused re-sign-in happens before the idempotency key is checked; retry with the same key after re-signing in.
- `PATCH` re-activation (REVOKED → ACTIVE) keeps its own grant check and needs no re-sign-in — out of this brief; a
  later iteration may add it.

### 6.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| AKC1 | AK1, AK2: the two preHandler lists in `organization.routes.ts`; OpenAPI descriptions (strong re-sign-in, the default scopes, the new 403); `organization/__tests__/unit/organization.routes.unit.test.ts` asserts the order (permission, then re-sign-in) on both routes. |
| AKC2 | AK3: no change to `recent-step-up.middleware.ts`; the new tests assert the refusal by its detail key `errors:strongStepUpRequired` and the absence of `reason`, apart from `missing_permission`. |
| AKC3 | AK4: `resolveGrantablePermissionCodes` exported from `assert-grantable-permissions.util.ts` (TSDoc + `@remarks`) and called by the assert; `scopes` `.optional()` in `createOrganizationApiKeyDto` (route schema and validator); `OrganizationApiKeyService.create` resolves the default before the grant check, refuses an empty default, and returns whether it defaulted for the audit metadata. |
| AKC4 | AK5: `scopes: string[]` in `OrganizationApiKeyOutput` and `serializeOrganizationApiKey` (its TSDoc no longer says scopes are dropped); the OpenAPI response schema; `organization-api-key.serializer.no-secret.unit.test.ts` (scopes present, still no secret). |
| AKC5 | Tests that now need a strong re-sign-in (`generateTestToken({ stepUp: true })` seeds an `mfa` window, `test-auth.ts:117-140`; k6 `stepUpByEmailCode`, `src/tests/load/k6/helpers/auth.js:39`): `organization-api-key/__tests__/organization-api-key.test.ts`, `src/tests/security/auth/api-key-auth.security.test.ts`, `src/tests/security/authz/tenancy-grant-escalation.security.test.ts`, `src/tests/security/authz/cross-organization-mutation.security.test.ts` (rotate `:179` — without it a 403 hides the 404 it proves), `tenancy/__tests__/integration/tenancy-idempotency.integration.test.ts`, `tenancy/__tests__/integration/tenancy-audit-trail.integration.test.ts`, and k6 `organization-api-key-lifecycle.js`, `comprehensive-journey.js` (`:372`), `fe-full-surface.js` (`:160`). |
| AKC6 | New tests in `organization-api-key.test.ts`: create and rotate without a re-sign-in → `403 errors:strongStepUpRequired`, with a weak `provisional_mfa` window → 403, with a strong one → `200` as before; a refused create leaves the same idempotency key usable; omitted `scopes` stores exactly catalog ∩ held and returns them (Admin and a narrower role); `[]` and `null` → 400; an API-key caller → 401 on both. Grant-escalation suite: a defaulted key never holds a code its creator lacks. Unit: `organization-api-key.validator.scopes.unit.test.ts`, `organization-api-key.service.lifecycle.unit.test.ts` (empty default → 403). |
| AKC7 | Docs: OpenAPI regenerated, `docs/routes.txt` (`pnpm routes:catalog`), `organization-api-key.overview.md`, `docs/reference/api/frontend-auth-guide.md` (re-sign-in before minting a key; the default scopes), the `organization.api_key.create` catalog row notes `scopes_defaulted`. |

### 6.12 Nested sub-domains

None — the sub-domain is one folder.
