import '@/shared/config/load-env-files.js';
import '@/tests/helpers/harness-provider-env.js';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_FRONTEND_URL } from '@/shared/constants/index.js';
import {
  DATABASE_MAINTENANCE_ROLE,
  PROJECT_SLUG,
  REDIS_KEY_PREFIX_STEM,
} from '@/shared/constants/project-identity.constants.js';
import {
  localTestDatabaseUrl,
  pointHarnessAtLocalTestDatabase,
  pointHarnessAtTestRedisDatabase,
  pointWorkerAtItsOwnDatabase,
  testRedisKeyPrefix,
} from '@/tests/helpers/local-test-database.js';

/**
 * The developer's `.env.local` is loaded before this file (via `load-env-files`, which defaults to
 * `.env.local` when NODE_ENV is unset). Several values that make sense for `pnpm dev` would break the
 * test harness — they MUST mirror CI's `.github/workflows/reusable-vitest-postgres-redis.yml` env, not
 * the developer's `.env.local`. These are hard-overridden (not `??=`) so local test runs are
 * deterministic regardless of what each contributor has in their `.env.local`.
 */
// NODE_ENV is `local` | `development` | `production` (`local` = a developer's machine, the unset
// default). The Vitest suite runs as `development` (there is no separate `test` runtime); test-only
// behaviour is driven by the explicit flags set below.
process.env.NODE_ENV = 'development';
// shutdown.middleware reads this raw (the frozen `env` const predates this override) to skip
// process-level shared-singleton teardown under the per-worker Vitest harness.
process.env.SHUTDOWN_SKIP_SHARED_TEARDOWN = 'true';
// redis.client / bullmq-redis.client / queue/connection read this raw from process.env (the frozen
// `env` const predates this override) to disable the ioredis ready-check under the churned test singletons.
process.env.REDIS_READY_CHECK_ENABLED = 'false';
// The per-email send-code cooldown is behaviour the auth suites assert, so pin it ON with a plain
// assignment (not `??=`): the harness runs as NODE_ENV=development, which layers a developer's
// `.env.local` on top, and a machine that opted out of the spacing locally must not silently lose
// the coverage for it.
process.env.AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED = 'true';
// The invitation accept-token echo (launch ROUTE #164) ships ON in `.env.example` for local QA, so
// pin it OFF with a plain assignment: the suite tests the production-safe answer (no token), and the
// suites that cover the echo switch it on per test.
process.env.MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED = 'false';
// Dropping reserved-domain recipients before Resend ships ON in `.env.example` for local work, so
// pin it OFF with a plain assignment: the suite tests the production answer (every recipient goes
// to Resend), and the mail processor's unit test switches it on per test.
process.env.MAIL_RESERVED_DOMAIN_SKIP_ENABLED = 'false';
// Read-only mode is ON by default (BL4) — the harness pins it OFF with a plain assignment so the suites
// that do not test billing (and build organizations with lapsed or odd subscriptions) are not turned
// into 403s. The suites that cover it switch it on.
process.env.LAPSED_PLAN_READ_ONLY_ENABLED = 'false';
// Sending (feat-instagram-dm-sending SN7) ships ON in `.env.example` (P74), so pin it OFF with a
// plain assignment: no suite sends, and the suites that cover the switch set it per test. The
// environment id is the harness's own.
process.env.SENDING_ENABLED = 'false';
// The DM engine hardening steps run on in tests, so every new path is exercised (fix-dm-engine-hardening D9).
process.env.BACKLOG_ALERTS_ENABLED = 'true';
process.env.BILLING_PERIOD_COUNTERS_ENABLED = 'true';
process.env.SEND_FENCE_ENABLED = 'true';
process.env.RESUME_SWEEPS_ENABLED = 'true';
process.env.SCALED_SWEEPS_ENABLED = 'true';
process.env.FAIR_SENDING_ENABLED = 'true';
process.env.META_CALLBACK_VERIFY_ENABLED = 'true';
process.env.SENDING_ENVIRONMENT_ID = 'test';
// `API_DOCS_BASE_URL` is optional: a developer's env files set it, CI does not, and every error body's
// `documentation_url` follows it — so the suites asserting that field passed locally and failed in CI
// (fix-dependency-security R3). Pin one value so every run sees the same error body. The unset case
// is covered by `error-handler.middleware.unit.test.ts`, which mocks the env.
process.env.API_DOCS_BASE_URL = 'https://api-docs.test/errors';
// Category-B security flags now default to their HARDENED value everywhere; the harness sets the
// relaxed values explicitly (previously implied by the non-production runtime) so e2e behaves as
// before: captcha bypass, Referer-fallback origin check, empty webhook allowlist, and unauthenticated
// metrics all stay permissive under test.
process.env.CAPTCHA_BYPASS_ALLOWED ??= 'true';
process.env.SESSION_ORIGIN_CSRF_REQUIRED ??= 'false';
process.env.WEBHOOK_ALLOWLIST_REQUIRED ??= 'false';
process.env.METRICS_AUTH_REQUIRED ??= 'false';
// Boot-time safety checks default hardened (enforce) outside a local development runtime; the e2e
// harness relaxes them so tests boot against the localhost Docker Postgres/Redis without TLS/RLS/
// budget/proxy enforcement, and permits the destructive wipe helpers + relaxed rate-limit caps.
process.env.DATABASE_TLS_ENFORCED ??= 'false';
process.env.DATABASE_RLS_SAFETY_ENFORCED ??= 'false';
process.env.DATABASE_CONNECTION_BUDGET_ENFORCED ??= 'false';
process.env.REDIS_TLS_ENFORCED ??= 'false';
process.env.TRUST_PROXY_REQUIRED ??= 'false';
// TEST_MODE marks this as a test run — the single gate the test-only affordances (destructive wipe
// helpers, send-code debug echo) require.
process.env.TEST_MODE = 'true';
process.env.RATE_LIMIT_RELAXED_CAPS ??= 'true';
// Category-A behaviour flags now have STATIC production-safe defaults (NODE_ENV no longer selects a
// default); the harness sets the development values so test captcha/shutdown/log/timing behaviour is
// unchanged. CAPTCHA_FAIL_OPEN + SHUTDOWN_DRAIN + SCHEDULER audit are the pass/fail-relevant ones.
process.env.CAPTCHA_FAIL_OPEN ??= 'true';
process.env.SCHEDULER_REGISTRY_AUDIT_STRICT ??= 'false';
process.env.SERVER_TIMING_COARSE ??= 'false';
process.env.SHUTDOWN_DRAIN_ENABLED ??= 'false';
process.env.I18N_REPORT_MISSING_KEYS ??= 'false';
process.env.LOG_PRETTY ??= 'true';
process.env.SENTRY_REDUCED_SAMPLING ??= 'false';
process.env.SENTRY_DEBUG ??= 'true';
// The hook tests spawn the real hooks against this checkout: their telemetry goes to a scratch
// file, never the real agent-os/hooks/.telemetry.log (agent-os/hooks/_be-telemetry.mjs).
process.env.HOOK_TELEMETRY_LOG ??= join(
  tmpdir(),
  `${PROJECT_SLUG}-test-telemetry-${process.pid}.log`,
);
/**
 * Re-opens the pool under test as a specific Postgres role when `TEST_DATABASE_ROLE` is set,
 * stashing the elevated URL for the harness's own use first.
 *
 * @remarks
 * Applied AFTER {@link pointHarnessAtLocalTestDatabase}, which is the point: that function
 * deliberately swaps in the elevated `meepzo_be_operator` handle, and that role carries
 * `rolbypassrls`. So by default **no test in this repo has row-level security applied to it** —
 * a path that reaches a FORCE RLS table without a database context reads rows here and returns
 * none in production. `pnpm test:rls-role` sets this to `meepzo_be_app` to close that.
 *
 * It has to be its own variable rather than a pre-rewritten `DATABASE_URL`, because the
 * machine-local env file is loaded with `override: true` and would clobber an injected URL —
 * silently putting the lane back on the bypassing role while still reporting green.
 *
 * The maintenance pool moves with it, onto {@link DATABASE_MAINTENANCE_ROLE}: the bypass policy
 * arms admit only that role, so the lane runs maintenance contexts in their production posture
 * too (a no-op where the URL already logs in as the maintenance role).
 *
 * The original URL is kept in `DATABASE_OPERATOR_URL` — the
 * harness's existing elevated connection, the same one this file and `global-setup.ts` already
 * prefer — for `src/tests/helpers/operator-database.ts`, because the harness truncates every
 * table between suites and seeds cross-tenant fixtures, neither of which the application role
 * may do. Locally it is already set; in CI (superuser, no operator URL) it is set here.
 */
function applyRequestedDatabaseRole(): void {
  const role = process.env.TEST_DATABASE_ROLE;
  if (!role) return;
  if (!/^[a-z_][a-z0-9_]*$/.test(role)) {
    throw new Error(`TEST_DATABASE_ROLE must be a bare Postgres role name, received: ${role}`);
  }
  const current = process.env.DATABASE_URL;
  if (!current) return;

  process.env.DATABASE_OPERATOR_URL ??= current;
  process.env.DATABASE_URL = withConnectionRole(current, role);
  const maintenance = process.env.DATABASE_MAINTENANCE_URL;
  if (maintenance) {
    process.env.DATABASE_MAINTENANCE_URL = withConnectionRole(
      maintenance,
      DATABASE_MAINTENANCE_ROLE,
    );
  }
}

/** `url` with a connection-time role: libpq applies `options` when the connection opens, so the
 * role covers every statement on it — including ones inside the application's own transactions. */
function withConnectionRole(url: string, role: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set('options', `-c role=${role}`);
  return parsed.toString();
}

pointHarnessAtLocalTestDatabase();
pointWorkerAtItsOwnDatabase();
applyRequestedDatabaseRole();
process.env.DATABASE_SSL_ENABLED = 'false';
/**
 * Feature flags asserted by route registration and auth tests. `.env.development` sets
 * several of these to `'false'` for local dev ergonomics, but the test harness needs the
 * corresponding routes/handlers wired so each suite can assert its real-world behavior.
 * Individual tests that exercise the disabled path flip the flag back inside `beforeAll`
 * (e.g. `mcp-disabled.security.test.ts`, `queue-dashboard-readonly.security.test.ts`,
 * `password-routes.integration.test.ts`).
 */
process.env.ENABLE_MCP_SERVER = 'true';
// PASSWORD-ROUTES-DISABLED: the four password routes stay catalogued in docs/routes.txt, so the
// catalog-driven suites need them registered; `password-routes.integration.test.ts` flips it off.
process.env.PASSWORD_ROUTES_ENABLED = 'true';
process.env.ENABLE_QUEUE_DASHBOARD = 'true';
process.env.ENABLE_QUEUE_DASHBOARD_MUTATIONS = 'true';
/**
 * Metrics mirror CI (`reusable-vitest-postgres-redis.yml`) and the env-schema default (`true`).
 * `.env.development` pins `METRICS_ENABLED=false` for local `pnpm dev` ergonomics, which
 * de-registers `GET /metrics`. But `docs/routes.txt` catalogues `/metrics` as a TOKEN route, so
 * `auth-enforcement.security.test.ts` (which drives every catalogued protected route) expects it
 * registered — and a full `pnpm test:coverage` run otherwise fails locally even though it is green
 * in CI. Hard-override both (the token is required when metrics are enabled — see env-schema's
 * `METRICS_ENABLED → METRICS_SCRAPE_TOKEN` refinement, min 32 chars). Tests that exercise the
 * disabled path set `METRICS_ENABLED=false` themselves inside `beforeEach`/`beforeAll` and restore it.
 */
process.env.METRICS_ENABLED = 'true';
process.env.METRICS_SCRAPE_TOKEN = 'test-metrics-token-min-32-characters';
// Global-admin allowlist for ROLE-guarded route tests (auth middleware re-derives
// SUPER_ADMIN from this email list per request). CI sets the same value via the
// test-env action; `??=` keeps any explicit value.
process.env.GLOBAL_ADMIN_EMAILS ??= 'ops@example.com';
// Fake OAuth client credentials so GET /auth/oauth/:provider builds its authorize
// URL (pure string work, no outbound call) deterministically on CI runners that
// have no sandbox apps configured. `??=` keeps real local sandbox values.
process.env.OAUTH_GOOGLE_CLIENT_ID ??= 'test-google-client-id';
process.env.OAUTH_GOOGLE_CLIENT_SECRET ??= 'test-google-client-secret';
// Sign in with Apple (AT11): all five or none. The private key is a fresh P-256 key per run, so the
// ES256 client secret the code swap signs is real; Apple itself is only ever reached through nock.
process.env.OAUTH_APPLE_CLIENT_ID ??= 'com.example.test.signin';
process.env.OAUTH_APPLE_TEAM_ID ??= 'TESTTEAMID';
process.env.OAUTH_APPLE_KEY_ID ??= 'TESTKEYID';
process.env.OAUTH_APPLE_PRIVATE_KEY ??= generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
// The schema requires a redirect URI wherever a client ID is set — a client ID alone is an
// invalid configuration that fails closed at boot rather than misdirecting the provider. The
// fixture must therefore model a COMPLETE provider, not a half-configured one.
process.env.OAUTH_GOOGLE_REDIRECT_URI ??= `${DEFAULT_FRONTEND_URL}/callback/google`;
process.env.OAUTH_APPLE_REDIRECT_URI ??= 'http://localhost:3000/api/v1/auth/oauth/apple/callback';
// The Instagram webhook's verify token (WH7) — Meta's subscription check compares hub.verify_token
// with it; tests read the value back through getEnv(), never hard-code it.
process.env.META_WEBHOOK_VERIFY_TOKEN ??= 'test-meta-webhook-verify-token-minimum-32-chars';
// Isolate the test Redis keyspace from a running `pnpm dev` (both are NODE_ENV=development); a hard
// set (not the developer's `.env.local` value) keeps the test prefix deterministic and isolated.
process.env.REDIS_KEY_PREFIX = testRedisKeyPrefix(REDIS_KEY_PREFIX_STEM);
// The overload guard sheds a request with 503 when the last event-loop sample's p99 delay reached
// OVERLOAD_MAX_EVENT_LOOP_DELAY_MS (default 250). The suite runs the app in-process, so the loop
// it samples also carries Vitest's own module transforms and fixture work — on a busy machine one
// such stall shed both requests of a performance test (`notify-list`) as a 503. Raised to the
// schema maximum so test-runner stalls never shed; the guard's logic keeps its unit suite
// (overload-guard.middleware.unit.test.ts, which sets its own thresholds), and the DB-pool shed
// condition (OVERLOAD_DB_POOL_SHED_RATIO) stays active.
process.env.OVERLOAD_MAX_EVENT_LOOP_DELAY_MS = '60000';
delete process.env.WEBHOOK_URL_ALLOWLIST;
// CAPTCHA mirrors CI (`reusable-vitest-postgres-redis.yml` leaves CAPTCHA_PROVIDER unset →
// schema default `disabled`). A developer `.env.local` that enables Cloudflare Turnstile
// (CAPTCHA_PROVIDER=turnstile + CAPTCHA_SECRET, e.g. from a local dashboards bring-up) would
// otherwise make `captchaPreHandler` enforce a token on every public auth form and fail the
// whole auth/e2e suite with 401 `errors:captchaRequired`. Hard-disable so local matches CI; the
// captcha route tests assert the prehandler is registered statically, not enforced at runtime.
process.env.CAPTCHA_PROVIDER = 'disabled';

/**
 * Placeholder smell — `.env.example` (and the seeded `.env.development`) use `host` as a
 * literal hostname placeholder for connection URLs (e.g. `redis://host:6379`,
 * `postgresql://user:pass@host:5432/meepzo`). When a contributor copies the template but hasn't
 * filled in real values, `host` is not resolvable and tests hang on ENOTFOUND. Drop these so
 * the `??=` fallbacks below point at the Docker Compose defaults.
 */
function clearIfPlaceholderHost(name: string): void {
  const value = process.env[name];
  /** Matches either `://host:` / `://host/` (no auth) or `@host:` / `@host/` (with auth). */
  if (value && /(?:\/\/|@)host(?:[:/]|$)/.test(value)) {
    delete process.env[name];
  }
}
clearIfPlaceholderHost('DATABASE_URL');
clearIfPlaceholderHost('DATABASE_MIGRATION_URL');
clearIfPlaceholderHost('REDIS_URL');
clearIfPlaceholderHost('REDIS_BULLMQ_URL');

// nosemgrep: generic.secrets.security.detected-private-key.detected-private-key — the test harness's throwaway signing key, never a deployed one
const TEST_JWT_PRIVATE_KEY = /* gitleaks:allow */ `-----BEGIN PRIVATE KEY-----
MIIEvAIBADANBgkqhkiG9w0BAQEFAASCBKYwggSiAgEAAoIBAQDJp33Skforij0b
cb5iPkuY7IeTw+X6NuKmkadoCS7aRaQgkon9u/s1Lj05tRuZTgw0VqfYiIbud2z1
PWJtl4niSyG8cjNdglpUkNW1f7oaDC9YoGfup5telmZy5vK5IVieT0fn5ePLRdlk
bMkOf2fHcx/rRf4Vl+ff9E9BXLmYg1yqkKPxHBBwZPcqmQ2DW3An7DEUS/ZDw8AE
UIBHRurFQOYZ1xzov/w21a0l+qT911yk5TJKl+ffeeQQ5twiiDMQEQQoJDKJOXo3
UsuFycfSgkJV2KnzK9QsHrHYrM44cD08yIctf1/I3Z3xwVms8Bof6pv0q96Lueh1
D+ECdd4BAgMBAAECggEABUwGhJT8Ds+7SjDDMP506ufvqcSAEoIFkx2JWbTAC9C/
fnGK+WTKNPvpdM4akvzXWjqafxga/0GY1ZpOrxVHdG/Hy5TuX3rwl38UdgeMYmnG
hpv0DvNNI/9sYoFJh+5lzwbDG0bRJIJJsxcecuiK19Tg1kPI6FVMrHfU6yEd6PEi
d5/igyxkxxcPr96BlNkKl+7CAYqY88t5uwXbnbxAmxLIMQ6f26T+1vCCJnHpRakS
UygAQLJFXJzOTV2j1mMIyZi28DNR7+QRYzHeYTBe+e3dsaxC14+veVMjKpWS+AIX
eqoCbyZhDPtYowR9iAO/P1jGPAv9EnEKJZxDCdt65wKBgQDts2fuTmxAFNZg3umt
hpUXuxmnzKdkrU8Vtqmwet3MdETIBAUbWnP+l4LgMj1N3CB77/DGWGiSpLKyXWZf
oQFEv4XVf6ikKzl11ILouCsaiiR7y5Xqjt2Q1tm7fXZ3ntzsX4jGJ3X8H1KRet63
/JP/lPsQqcbZSi8kdrDIvX71HwKBgQDZLa6stFKU4IaEA9SiLxgRpOhBtQB4i+iB
L5l7UZkGn5fscNtQG5c9NFnZ0n6NslsNlShCgGuNAyL1mQph4iG1ozmJYeHruWFO
CA/3wyxL1alzCPdZxtIDPRZ+F+LnzPHlT4hPA/uHmIgOkQn1HPMAul7D5wEby6y7
a69f7b6o3wKBgDiAPqIcrgqFaXfZRL5kkSf052JFeTyrHXNR2gADFJm2wWqx2ezo
kU3hAdD84CmTu3z6Scc72I+S6o8POHheswh+ZfebwqBTTfM+MmfS7xv93jI28Emy
7+Ovzk2Mww4oCud8xewkER1+7Id8J1ighyVnak5JrOSVh6MpO1hcAsONAoGAerRY
0LNBRWRmHAieBtRc4PsvTpCZp4JE51ihew9rSla5W5mYD/bGyInfijZn0l9HGrF/
gbNVEOMIyYKiXxOIwDtssrZfEvQ2igP8IZxgVqhtiNU0C8FNvw6wuqV8SkN9GHaL
KTmyz7XaiYBhA+BLW8nw6PaHpdC501rQR37oDjkCgYAUYS5GwaSz9O6UQAN3/TxS
cpwfpB+Vt5zOcukuHOw0IWNjxI3DGglfjeipNJSXMAlUfoMrXuTpt2YjYs2gJH1U
caaEEWY15kCKLmEjbKIIechhSi5FUlyJ118JbioPVgXDhvxara1wGITfk6APhvCL
LjeTy3MMidIN1gyTCnBPWQ==
-----END PRIVATE KEY-----
`;

const TEST_JWT_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAyad90pH6K4o9G3G+Yj5L
mOyHk8Pl+jbippGnaAku2kWkIJKJ/bv7NS49ObUbmU4MNFan2IiG7nds9T1ibZeJ
4kshvHIzXYJaVJDVtX+6GgwvWKBn7qebXpZmcubyuSFYnk9H5+Xjy0XZZGzJDn9n
x3Mf60X+FZfn3/RPQVy5mINcqpCj8RwQcGT3KpkNg1twJ+wxFEv2Q8PABFCAR0bq
xUDmGdcc6L/8NtWtJfqk/ddcpOUySpfn33nkEObcIogzEBEEKCQyiTl6N1LLhcnH
0oJCVdip8yvULB6x2KzOOHA9PMiHLX9fyN2d8cFZrPAaH+qb9Kvei7nodQ/hAnXe
AQIDAQAB
-----END PUBLIC KEY-----
`;

function normalizeTestPem(value: string | undefined, marker: string, fallback: string): string {
  if (!value?.includes(marker)) {
    return fallback;
  }
  return value.replaceAll('\\n', '\n');
}

process.env.JWT_PRIVATE_KEY = normalizeTestPem(
  process.env.JWT_PRIVATE_KEY,
  'BEGIN PRIVATE KEY',
  TEST_JWT_PRIVATE_KEY,
);
process.env.JWT_PUBLIC_KEY = normalizeTestPem(
  process.env.JWT_PUBLIC_KEY,
  'BEGIN PUBLIC KEY',
  TEST_JWT_PUBLIC_KEY,
);
// Suppress BullMQ Redis eviction policy warning in tests (local/CI Redis often uses volatile-lru)
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const message = typeof args[0] === 'string' ? args[0] : String(args[0]);
  if (message.includes('Eviction policy is') && message.includes('noeviction')) return;
  originalWarn.apply(console, args);
};
process.env.LOG_LEVEL ??= 'info';
process.env.PORT ??= '3000';
process.env.HTTP_BIND_HOST = '127.0.0.1';
// Local fallback — tests run against the same Docker Postgres dev uses (see docker-compose.yml).
// CI overrides DATABASE_URL to its ephemeral service-container Postgres.
process.env.DATABASE_URL ??= localTestDatabaseUrl();
process.env.DATABASE_MAINTENANCE_URL ??= localTestDatabaseUrl();
process.env.REDIS_URL ??= 'redis://localhost:6379';
// A lane's own Redis database (TEST_REDIS_DATABASE), applied after every REDIS_URL source above.
pointHarnessAtTestRedisDatabase();
process.env.RUN_REDIS_TESTS ??= '1';
process.env.SECRETS_ENCRYPTION_KEY ??= 'a'.repeat(64);
process.env.METRICS_SCRAPE_TOKEN ??= 'test-metrics-bearer-token-min-32-chars';
process.env.OPS_ADMIN_TOKEN ??= 'test-ops-admin-token-min-32-characters-x';
process.env.COOKIE_SECURE ??= 'false';
// Hard-set (not `??=`) so a developer's `.env.local` ALLOWED_ORIGINS (e.g. a dashboards / meepzo-fe
// origin) cannot break the auth origin/CSRF e2e tests, which assert against `http://localhost:3000`.
process.env.ALLOWED_ORIGINS = 'http://localhost:3000';
process.env.RATE_LIMIT_MAX ??= '1000';
process.env.RATE_LIMIT_WINDOW_MS ??= '60000';
process.env.AUDIT_RETENTION_DAYS ??= '90';
process.env.AUTH_SESSION_RETENTION_DAYS ??= '30';
process.env.ENABLE_QUEUE_DASHBOARD ??= 'true';
process.env.ENABLE_MCP_SERVER ??= 'true';
// Allow disposable emails in tests so flows using yopmail/mailinator etc. can run
process.env.BLOCK_DISPOSABLE_EMAIL = 'false';
const { resetEnvCacheForTests } = await import('@/shared/config/env.config.js');
const { resetJwtCachesForTests } = await import('@/shared/utils/security/jwt.util.js');
resetJwtCachesForTests();
resetEnvCacheForTests();
