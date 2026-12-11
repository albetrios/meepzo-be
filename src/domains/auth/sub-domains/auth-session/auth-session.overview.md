`src/domains/auth/sub-domains/auth-session/`

# Auth session

Parent: [auth](../../auth.overview.md)

## Purpose

Session lifecycle: create on successful authentication, validate on every authenticated request, revoke on logout / admin-revoke / expiry, and prune on retention. The sub-domain owns the `auth_sessions` table, the JWT-hash-keyed cache used by the auth middleware, and the retention worker that purges expired sessions.

## Key invariants

- **One JWT per session**: `auth_sessions.token_hash = sha256(jwt)` is unique. A second `signAccessToken` call for the same user produces a fresh row, not an alias of an existing one.
- **Revocation propagation ≤ 60 s**: the auth middleware's positive cache uses `SESSION_TOKEN_CACHE_TTL_SECONDS = 60`. A revoked session keeps working at most one minute past revocation.
- **Revoke in the unit of work, purge after the commit**: `endOtherSessionsAndTrustedDevices` ends every live session but this bearer's and every trusted device but this browser's in one user-scoped unit of work — inside a caller's open one (the email-change confirm, change-sign-in D-CL2) it joins that transaction and rolls back with it — and purges no cache; the caller then calls `purgeSessionTokenCaches` (best effort, a Redis error is logged). `revokeAllSessionsExceptCurrent` ("sign out everywhere else") is the two in a row.
- **Origin-checked refresh**: the refresh path requires the `session_id` cookie + matching `Origin` header (CSRF defence). See [docs/reference/security/csrf-and-session-cookies.md](docs/reference/security/csrf-and-session-cookies.md).
- **MFA assurance**: `auth_sessions.mfa_verified_at` is set when the session proves a second factor — created by the MFA login challenge, or marked by `markSessionMfaVerified` after an authenticated MFA verification or enrollment confirmation (only on a non-revoked, unexpired row). It is never cleared while the session lives; switch and refresh mint `amr: ['mfa']` from it.
- **The live token names the session's organization**: a switch writes `token_hash` and `organization_id` together; a refresh signs for the organization it read, then rotates. A switch committing between that read and the rotation moves the session, so `refreshToken` compares the rotated row's `organization_id` with the one it signed for and, when they differ, re-mints for the row's organization and swaps it in (`replaceRefreshedAccessToken` — only while the refreshed token is still the live one). The refresh never answers with a token for the organization the caller just left.
- **Server-side idle and absolute limits (E-2)**: `POST /auth/refresh` revokes and refuses a session whose `last_active_at` (bumped by every successful refresh) is `AUTH_SESSION_IDLE_TIMEOUT_SECONDS` old (401, `error.reason` `idle_timeout`) or that was created `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` ago (401, `error.reason` `session_expired`; the row's `expires_at` is set to the same cap at sign-in) — `session-lifetime.ts`. The `session_id` and `csrf_token` cookies are browser-session cookies (no `Max-Age`); there is no "remember this device" option.
- **The user's last activity (change-billing-and-team D12)**: a successful refresh also writes the user's `auth.users.last_active_at` — the member list's `user.last_active_at` — through `UserService.recordLastActive`: a guarded update in the user's own context that matches no row while the stored time is younger than `LAST_ACTIVE_WRITE_INTERVAL_SECONDS` (300). The write is best-effort (`AuthService.refreshToken` logs `auth.refresh.last_active_write_failed` and still answers 200). Sign-in itself does not write it; the session's own `last_active_at` is a different column.
- **The session's place** (routes-final § 10.D AT18, P86): `place_city` / `place_country` hold where `ip_address` is — the English city name and the ISO 3166-1 alpha-2 code (`chk_sessions_place_country`) — looked up in a local IP-to-place file (DB-IP "IP to City Lite", `.mmdb`, read with the `maxmind` reader) by `session-place.ts`: at session creation, and on a refresh whose IP differs from the row's (the refresh then also moves `ip_address`). The file is `SESSION_PLACE_DATABASE_PATH`, read into memory once on the first lookup; unset, missing or unreadable → both columns null, never an error. No IP leaves the process. `GET /auth/me/sessions` answers them as `place` (`{ city, country_code }` or null). The same lookup places a new team workspace (change-billing-and-team D3): `AuthSessionService.findPlace` is wired into the organization service at boot, which reads the creating address's country for the workspace `currency` — one lookup, one file read. The image build fetches the file (`Dockerfile`, build argument `SESSION_PLACE_DATABASE_URL`, refreshed with the monthly build).
- **Session retention**: rows past `expires_at + retention window` are hard-deleted by the [auth-session retention worker](src/domains/auth/sub-domains/auth-session/workers/).

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> active: signAccessToken + INSERT auth_sessions
  active --> active: refresh (Origin-checked)
  active --> revoked: explicit logout / admin revoke
  active --> revoked: refresh after idle timeout / absolute cap
  active --> expired: expires_at < NOW
  revoked --> purged: retention worker
  expired --> purged: retention worker
  purged --> [*]
```

## Events

This sub-domain neither emits nor consumes domain events. Session lifecycle is reflected in audit log writes via the broader auth flow.

## Failure modes

- **JWT verification fails** (signature, expiry, issuer/audience claims) → 401.
- **Session row not found** (revoked or pruned) → 401; the cache miss falls through to Postgres and confirms.
- **Concurrent revocation while the same JWT is in flight** → bounded by `SESSION_TOKEN_CACHE_TTL_SECONDS`; the in-flight request may succeed but the next request after the cache expires fails.

## Policy constants

- `SESSION_TOKEN_CACHE_TTL_SECONDS = 60`
- `ACCESS_TOKEN_EXPIRY_SECONDS = 900`
- `LAST_ACTIVE_WRITE_INTERVAL_SECONDS = 300` (the user's last-activity write on refresh)
- `AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS` (env-tunable; default 43200 — 12 h; the session's `expires_at`)
- `AUTH_SESSION_IDLE_TIMEOUT_SECONDS` (env-tunable; default 1800 — 30 min since the last refresh)
