# CSRF and session cookies

meepzo-be uses **JWT Bearer tokens** for most authenticated API calls and an **httpOnly session cookie** only for **refreshing** those tokens. This page describes how that split affects **cross-site request forgery (CSRF)** and what to do if cookie rules change.

---

## Request flow

```mermaid
flowchart LR
  subgraph client [Browser or API client]
    L[Login and related]
  end
  subgraph api [meepzo-be]
    SetCookie[Set session_id cookie]
    Refresh[POST /api/v1/auth/refresh]
    Api[JWT on other routes]
  end
  L --> SetCookie
  SetCookie --> Refresh
  Refresh --> Api
```

---

## Session cookies

### `session_id` (httpOnly)

| Attribute    | Value                | Purpose                                                                                                         |
| ------------ | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Name**     | `session_id`         | Opaque session public identifier (not signed in cookie layer).                                                  |
| **Path**     | `/api/v1/auth`       | Cookie is sent only to auth routes, not the whole API.                                                          |
| **HttpOnly** | `true`               | JavaScript cannot read the value (mitigates XSS token theft).                                                   |
| **Secure**   | `true` in production | Cookie is sent only over HTTPS in production.                                                                   |
| **SameSite** | `COOKIE_SAMESITE` (default `Strict`) | Not sent on cross-site subrequests (primary CSRF mitigation for browser-driven abuse of refresh). |

### `csrf_token` (double-submit, readable by SPA)

| Attribute    | Value                | Purpose                                                                                                         |
| ------------ | -------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Name**     | `csrf_token`         | Random token mirrored by the SPA into `X-CSRF-Token` on cookie-auth routes in production when `Origin` is absent. |
| **Path**     | `/api/v1/auth`       | Same scope as `session_id`.                                                                                     |
| **HttpOnly** | `false`              | SPA reads the value and sends it as `X-CSRF-Token` (double-submit pattern).                                     |
| **Secure**   | `true` in production | Sent only over HTTPS in production.                                                                     |
| **SameSite** | `COOKIE_SAMESITE` (default `Strict`) | Tracks the session cookie — the two must match or double-submit breaks silently.                                                                                |

Implementation: [`src/domains/auth/auth.http.util.ts`](../../../src/domains/auth/auth.http.util.ts) (`getSessionCookieOptions`, `getCsrfCookieOptions`, `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`).

Routes that set or clear the cookie include login, email verification-code verify, OAuth callback, MFA challenge completion, and logout (clear). **`POST /api/v1/auth/refresh`** reads the cookie and returns a new access token.

### `trusted_device` (httpOnly, 30 days)

"Trust this device for 30 days" (feat-instagram-dm-sending AT17): set by `POST /auth/mfa/login` with
`trust_device: true` after a right 2FA code; read by every first-factor sign-in (email login, the OAuth
callback, the passkey verify), by `DELETE /auth/me/sessions` (which keeps this browser's trusted
device) and by `POST /auth/me/email-change/confirm` (which keeps it too: the email-change routes sit
under `/auth/me`, not `/users/me`, because a browser never sends this cookie outside `/api/v1/auth` —
change-sign-in EM1); cleared when the last 2FA factor is removed.

| Property | Value | Notes |
| --- | --- | --- |
| **Name** | `trusted_device` | 32 random bytes, base64url; the server stores only its SHA-256 (`auth.trusted_devices`). |
| **Path** | `/api/v1/auth` | Same scope as `session_id`. |
| **HttpOnly** | `true` | Never readable by page scripts. |
| **Secure** | `COOKIE_SECURE` | As the session cookie. |
| **SameSite** | `lax` (`none` when `COOKIE_SAMESITE=none`) | Like the OAuth nonce cookie: a browser ignores a `lax` cookie set on a cross-site `fetch` answer. |
| **Max-Age** | 30 days | `TRUSTED_DEVICE_DAYS`; the row's `expires_at` decides, the cookie only carries the token. |

It never signs anyone in by itself: it only lets the 2FA step be skipped after a first factor, never
for a `super_admin` or a person in an organization that requires 2FA, and the session it opens has
no proved second factor.

### Refresh-secret rotation and reuse detection

The `session_id` cookie value is `<session public id>.<refresh secret>`. Every refresh rotates the secret; the previous one stays accepted for a short grace window so concurrent tabs do not trip reuse detection.

Each secret is `<random>~<mac>`: 32 random bytes plus an HMAC that binds them to the session's user by public id (key derived from `SECRETS_ENCRYPTION_KEY`; `generateRefreshSecret` / `isIssuedRefreshSecret` in `auth.http.util.ts`). The stored hash of the previous secret is a second proof of issuance — it still holds after a key rotation invalidates the MACs. The MAC is what makes reuse detection safe:

- A secret the server **issued** that no longer rotates — its MAC verifies, or it is the session's stored previous secret — is a replay of a retired, possibly stolen secret. The user's whole session family is revoked (RFC 9700 reuse detection).
- A secret the server **did not issue** proves nothing: anyone who learns a session id (a stolen bearer can list them) could invent one. It gets a plain `401` — no session is revoked and no token cache is touched. Destructive session actions stay behind the strong step-up of the explicit session-revocation routes.

**Idle and absolute limits (E-2).** The server ends a session on its own: refresh revokes and
refuses (401) a session not refreshed for `AUTH_SESSION_IDLE_TIMEOUT_SECONDS` (default 30 min;
`error.reason` `idle_timeout`) or created `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` ago (default 12 h;
`error.reason` `session_expired`). Both cookies are browser-session cookies (no `Max-Age`), so closing
the browser drops them; there is no "remember this device" option.

Implementation: `AuthSessionService.refreshSessionCredentials`; end-to-end coverage: `src/domains/auth/__tests__/integration/refresh-reuse-detection.integration.test.ts`.

---

## CSRF threat model

| Credential                    | Typical CSRF risk               | Why                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Authorization: Bearer …`** | Low for classic CSRF            | Malicious sites do not automatically attach arbitrary `Authorization` headers on cross-origin requests the way they do with cookies.                                                                          |
| **`session_id` cookie**       | Mitigated for cross-site misuse | **`SameSite`** (default `Strict`) prevents the browser from including this cookie on cross-site requests in modern browsers, which blocks the usual “evil.com submits a hidden form to your API” pattern against refresh. |

```mermaid
flowchart TB
  subgraph attacker [Malicious site]
    Form[Cross-site POST idea]
  end
  subgraph browser [User browser]
    CookiePolicy[SameSite COOKIE_SAMESITE on session_id]
  end
  subgraph meepzobe [API]
    Refresh[POST /auth/refresh]
  end
  Form --> browser
  CookiePolicy -->|"Cookie not sent cross-site"| Refresh
```

**CORS:** [`src/shared/middlewares/security/cors.middleware.ts`](../../../src/shared/middlewares/security/cors.middleware.ts) uses **`credentials: true`** and an **`ALLOWED_ORIGINS`** allowlist (required in production). That aligns credentialed browser calls with known frontend origins.

**Defense in depth:** When **`ALLOWED_ORIGINS`** is non-empty, **`POST /api/v1/auth/refresh`** requires a trusted source origin:

| Client signal | Rule |
| ------------- | ---- |
| **`Origin` present** | Must match the allowlist (takes precedence over `Referer`). |
| **`Origin` absent (production)** | **`X-CSRF-Token`** header must match the **`csrf_token`** cookie (timing-safe compare). **`Referer` is not accepted** in production. |
| **`Origin` absent (non-production)** | Parse **`Referer`** as a URL; its origin must match the allowlist. Malformed `Referer` → **403**. |
| **Both absent** | **403** in all environments (not only production). |

Login and other session-establishing routes set both **`session_id`** and **`csrf_token`**. **`POST /api/v1/auth/refresh`** rotates **`csrf_token`** on success. Logout clears both cookies.

See [`src/shared/middlewares/session/cookie-session-origin.pre-handler.ts`](../../../src/shared/middlewares/session/cookie-session-origin.pre-handler.ts) (`requireAllowedSourceOriginForCookieSessionRoute`).

---

## Configuring `SameSite`

`COOKIE_SAMESITE` (`strict` | `lax` | `none`, default `strict`) drives both the session and CSRF
cookies. They always share one value — a mismatch breaks double-submit silently while login still
appears to succeed.

`strict` assumes the SPA reaches this API **same-site**: the same registrable domain
(`app.example.com` → `api.example.com`), or the API proxied through the SPA's own origin. If the SPA
is served from a different site, the browser strips the cookie from every cross-site request and the
cookie-authenticated routes under `/api/v1/auth` fail after a successful login.

`none` is the only value a browser sends cross-site. It requires `COOKIE_SECURE=true` and every
`ALLOWED_ORIGINS` entry to be absolute `https://` — both enforced in `env-schema.ts`, because at
`none` the Origin allowlist becomes the primary CSRF control on the cookie-session route.

> **`none` is a stopgap, not a destination.** Safari's ITP blocks third-party cookie *setting* by
> default and Chrome is restricting third-party cookies, so a cross-site SPA will still lose its
> session for some users regardless of this setting. The durable fix is same-site hosting
> (`app.example.com` + `api.example.com`) or proxying `/api` through the SPA origin. Prefer those;
> reach for `none` only to unblock a deployment you cannot yet move.

## When SameSite-only mitigation is not enough

You **must** add an explicit **anti-CSRF mechanism** (for example **double-submit cookie** or **synchronizer token**) on any state-changing route that relies on cookies if you:

- Set **`SameSite=None`** (cross-site or embedded flows that must send the session cookie across sites), or
- Support user agents or modes where `SameSite` behavior is weaker than expected.

Document the new mechanism here and in release notes when that happens.

---

## Local development notes

`SameSite=Strict`, **path scoping**, and **Secure** interact with how you run the SPA and API (different `localhost` ports, HTTP vs HTTPS). If the refresh cookie does not appear or `refresh` returns **401**, verify the browser is sending the cookie to the correct host/path and that **`ALLOWED_ORIGINS`** includes your frontend origin (see [`src/tests/setup.ts`](../../../src/tests/setup.ts) for tests).

---

## What the server guarantees vs what the browser enforces

The API's part is the headers; the browser decides from them whether to send a cookie, let a page
script read one, or hand a cross-origin response to the page. The suites pin the server's part on
the wire, through real routes:

- **Cookies** — [`auth.integration.test.ts`](../../../src/domains/auth/__tests__/integration/auth.integration.test.ts)
  reads the login `Set-Cookie` headers: both cookies carry `Path=/api/v1/auth`, the configured
  `SameSite`, no `Max-Age`/`Expires` (browser-session cookies — E-2) and `Secure` exactly when `COOKIE_SECURE` is on; `session_id`
  is `HttpOnly` and `csrf_token` is not. The option builders have their own unit suite
  (`auth.http.util.unit.test.ts`).
- **CORS** — [`cors.security.test.ts`](../../../src/tests/security/headers/cors.security.test.ts):
  an allowlisted origin gets an exact `Access-Control-Allow-Origin`, `Allow-Credentials: true`,
  `Vary: Origin`, the request headers the SPA sends (`Authorization`, `X-CSRF-Token`,
  `X-Idempotency-Key`, `X-Captcha-Token`) and the response headers it reads; a foreign origin is
  never reflected — no `Access-Control-Allow-Origin` on the real response, and never its own
  origin on the preflight.
- **Origin / Referer** on refresh — the allowlist matrix in the same integration file.

Whether a given browser honours those headers (third-party cookie blocking, `SameSite` defaults) is
outside the API and is not asserted here.

---

## Related code

- Frontend integration: [frontend-auth-guide.md](../api/frontend-auth-guide.md) — how a SPA handles refresh + CSRF in practice
- Cookie plugin: [`src/shared/middlewares/session/cookie.middleware.ts`](../../../src/shared/middlewares/session/cookie.middleware.ts)
- CORS: [`src/shared/middlewares/security/cors.middleware.ts`](../../../src/shared/middlewares/security/cors.middleware.ts)
- Refresh route: [`src/domains/auth/auth.routes.ts`](../../../src/domains/auth/auth.routes.ts)
- [`src/domains/auth/sub-domains/auth-session/auth-session.overview.md`](../../../src/domains/auth/sub-domains/auth-session/auth-session.overview.md) — session lifecycle invariants, JWT-per-session rule, retention
- [`src/POLICIES.md`](../../../src/POLICIES.md) — `JWT_*`, `SESSION_*` policy constants
