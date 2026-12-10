/**
 * Env Zod schema and key list only. Safe to import from scripts that must not run getEnv()
 * (e.g. sync-env-example). Application code should use env.config.ts for getEnv() and env.
 *
 * @remarks
 * `.env.example` is the documented template. Keys whose empty state is intentional
 * (disabled providers, optional features, deploy-time placeholders) carry a
 * `# OPTIONAL — <condition>` marker in `.env.example`. `pnpm github:sync` correctly
 * skips empty OPTIONAL keys rather than pushing `KEY=""` to GitHub Environments.
 * When you add a new env key that's conditionally required, mark it OPTIONAL in
 * `.env.example` and pair it with a corresponding `.optional()` / refinement here.
 */
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { isIP } from 'node:net';
import { validateProductionRedisTopology } from '@/infrastructure/cache/redis-url.parse.util.js';
import { type EnvVarSpec, envVar, toSchemaShape } from '@/shared/config/env-var-registry.js';
import { PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';
import { TURNSTILE_TEST_SECRET_PATTERN } from '@/shared/constants/security.constants.js';
import { z } from 'zod';

/** Minimum accepted RSA modulus (bits) for the RS256 signing keys (audit #8). */
const MIN_JWT_RSA_MODULUS_BITS = 2048;

/**
 * Returns true when `pem` parses as an RSA key (of `kind`) whose modulus is at
 * least {@link MIN_JWT_RSA_MODULUS_BITS} bits. Used by the boot-time refine so a
 * truncated PEM or an accidental sub-2048-bit / non-RSA key fails fast instead of
 * issuing forgeable tokens or failing opaquely at first sign/verify (audit #8).
 */
const isStrongRsaPem = ({ pem, kind }: { pem: string; kind: 'private' | 'public' }): boolean => {
  try {
    const key = kind === 'private' ? createPrivateKey(pem) : createPublicKey(pem);
    return (
      key.asymmetricKeyType === 'rsa' &&
      (key.asymmetricKeyDetails?.modulusLength ?? 0) >= MIN_JWT_RSA_MODULUS_BITS
    );
  } catch {
    return false;
  }
};

/**
 * SHA-256 fingerprints of the committed test RSA keypair's base64 bodies (`src/tests/setup.ts`),
 * used by the production refine so the well-known test key can never sign or verify real tokens
 * (audit-#L1). Recompute with the snippet in that refine's message if the test key is ever rotated.
 */
const FORBIDDEN_TEST_JWT_KEY_FINGERPRINTS = new Set<string>([
  '68cfe10636b1315e7c1eb340d593f2b46408cf0a56263adc816c119e9c05a854', // test JWT_PRIVATE_KEY
  'c3289b311fdd666237778b2d1d186832b7fb9acdb97aadd3d167600808ec8dd4', // test JWT_PUBLIC_KEY
]);

/** SHA-256 of a PEM block's base64 body (headers + all whitespace stripped) — stable across newline encodings. */
const pemBodyFingerprint = (pemBlock: string): string =>
  createHash('sha256')
    .update(pemBlock.replace(/-----(?:BEGIN|END)[^-]*-----/g, '').replace(/[^A-Za-z0-9+/=]/g, ''))
    .digest('hex');

/**
 * True when `value` contains a PEM block whose body matches a forbidden test-key fingerprint.
 * Checks `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` so the committed test keypair can never sign or verify
 * production tokens.
 */
const containsForbiddenTestJwtKey = (value: string | undefined): boolean => {
  if (!value) return false;
  const pemBlocks = value.match(/-----BEGIN[\s\S]*?-----END[^-]*-----/g) ?? [value];
  return pemBlocks.some((block) =>
    FORBIDDEN_TEST_JWT_KEY_FINGERPRINTS.has(pemBodyFingerprint(block)),
  );
};

// Runtime environment name — `local | development | production`. `local` is the developer's
// machine (primary file `.env.local`); `development` / `production` are the two DEPLOY targets
// (deploy-target enums in `tooling/setup/` stay `development | production` — you never deploy to
// `local`). Default is `local` — an unset NODE_ENV is a developer's machine (a stock `pnpm dev`, a
// local `pnpm db:*`); every DEPLOY and CI context sets NODE_ENV explicitly (workflows, both Docker
// stages, the Vitest harness pin it), so the default never reaches a deployed or CI runtime. An
// out-of-enum value (e.g. `staging`) makes `envSchema.parse` fail loudly at boot (env.config.ts).
const nodeEnvSchema = z.enum(['local', 'development', 'production']).default('local');

// Every policy flag below has a STATIC default (a hardcoded 'true'/'false'). NODE_ENV is NOT read to
// choose a default — the module never branches on it. Each flag defaults to its PRODUCTION-safe value;
// development and the test harness set the relaxed values explicitly in `.env` (see `.env.example`).
// NODE_ENV appears only in the enum above and in the `.refine()` constraints below (parsed `data`),
// which forbid an unsafe flag value when `data.NODE_ENV === 'production'`. Every switch lives in env.

// DATABASE_URL / REDIS_URL / ALLOWED_ORIGINS are required in every runtime (no NODE_ENV-derived
// localhost default): each environment sets them in its own `.env` (`pnpm setup:local` scaffolds a
// local `.env.local` with localhost values). This keeps the required-vars contract independent of
// the module-load NODE_ENV, so an explicit `production` parse fails loudly when they are missing.

const booleanString = (defaultValue: 'true' | 'false') =>
  z
    .string()
    .optional()
    .default(defaultValue)
    .transform((value) => value === 'true' || value === '1');

const MAX_TRUST_PROXY_HOPS = 10;

/** The named ranges `proxy-addr` (Fastify's trust-proxy compiler) accepts besides addresses. */
const TRUST_PROXY_NAMED_RANGES: ReadonlySet<string> = new Set([
  'loopback',
  'linklocal',
  'uniquelocal',
]);

/** One trusted-proxy entry: an IPv4/IPv6 address, a CIDR (`/0`–`/32`, `/0`–`/128`), or a named range. */
function isTrustProxyAddressEntry(entry: string): boolean {
  if (TRUST_PROXY_NAMED_RANGES.has(entry)) return true;
  const [address = '', prefix, extra] = entry.split('/');
  if (extra !== undefined) return false;
  const family = isIP(address);
  if (family === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

/**
 * Whether a parsed `TRUST_PROXY` trusts every peer — an address list holding a `/0` CIDR, which
 * is the bare `true` the schema refuses. Read by the Category-B refine.
 */
function trustProxyTrustsEveryAddress(trustProxy: false | number | readonly string[]): boolean {
  return Array.isArray(trustProxy) && trustProxy.some((entry) => /\/0+$/.test(entry));
}

/**
 * `TRUST_PROXY`: which reverse proxies Fastify trusts for `X-Forwarded-*` (D-6). One variable,
 * two forms: a hop count (`1`–`10`, trust that many hops whatever their address) or a
 * comma-separated address list (trust a hop only when the peer is in it — a client that reaches
 * the app around the proxy cannot spoof its IP). Unset, `false` or `0` trusts nothing.
 */
const trustProxySchema = z
  .string()
  .optional()
  .transform((value, context): false | number | string[] => {
    const normalizedValue = value?.trim().toLowerCase();
    if (!normalizedValue || normalizedValue === 'false' || normalizedValue === '0') {
      return false;
    }

    const hopCount = Number(normalizedValue);
    if (Number.isInteger(hopCount) && hopCount >= 1 && hopCount <= MAX_TRUST_PROXY_HOPS) {
      return hopCount;
    }

    const entries = normalizedValue
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    if (entries.length > 0 && entries.every(isTrustProxyAddressEntry)) {
      return entries;
    }

    context.addIssue({
      code: 'custom',
      message:
        'TRUST_PROXY must be false/0, an integer proxy hop count from 1 to 10, or a comma-separated list of proxy IPs/CIDRs (or loopback, linklocal, uniquelocal); do not use bare true',
    });
    return z.NEVER;
  });

/**
 * Server & process variables — the first section migrated to the {@link EnvVarSpec} registry.
 * Each entry pairs its inline Zod field (validation unchanged) with an allowed-values summary and a
 * one-line description; {@link toSchemaShape} spreads them into {@link envSchemaBase}, and the same
 * registry drives `pnpm env:catalog`. Migrating a field is a mechanical wrap — the Zod is untouched.
 */
const SERVER_VARS = {
  PORT: envVar({
    schema: z.coerce.number().int().min(1).max(65535).default(3000),
    meta: {
      allowed: 'integer 1–65535',
      description: 'HTTP port the API server binds to.',
    },
  }),
  HTTP_BIND_HOST: envVar({
    schema: z.string().min(1).default('0.0.0.0'),
    meta: {
      allowed: 'non-empty string (host or IP)',
      description: 'Fastify HTTP bind address (the worker health server also binds here).',
    },
  }),
  NODE_ENV: envVar({
    schema: nodeEnvSchema,
    meta: {
      allowed: 'local | development | production',
      description:
        'Runtime environment name; names the .env file and gates the production-only refines.',
    },
  }),
  // sec-C9: enum-constrained so a typo (`info ` with trailing whitespace, `dbug`) fails at boot
  // instead of silently degrading pino. Default `info`; a `debug` template value would 10–100x log
  // volume in any environment scaffolded from it — including production.
  LOG_LEVEL: envVar({
    schema: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    meta: {
      allowed: 'fatal | error | warn | info | debug | trace | silent',
      description:
        'Pino log level. Enum-constrained so a typo fails at boot instead of silently degrading.',
    },
  }),
  TRUST_PROXY: envVar({
    schema: trustProxySchema,
    meta: {
      allowed: 'false | 0, integer 1–10, or comma-separated IP/CIDR list',
      description:
        'Reverse proxies Fastify trusts for X-Forwarded-* headers: a hop count, or the proxy addresses (CIDR list).',
    },
  }),
  FASTIFY_KEEP_ALIVE_TIMEOUT_MS: envVar({
    schema: z.coerce.number().int().min(1_000).max(600_000).optional(),
    meta: {
      allowed: 'integer 1000–600000 (optional)',
      description: 'Fastify keep-alive timeout in milliseconds.',
    },
  }),
  FASTIFY_HEADERS_TIMEOUT_MS: envVar({
    schema: z.coerce.number().int().min(1_000).max(600_000).optional(),
    meta: {
      allowed: 'integer 1000–600000 (optional)',
      description: 'Fastify headers timeout in milliseconds.',
    },
  }),
  FASTIFY_REQUEST_TIMEOUT_MS: envVar({
    schema: z.coerce.number().int().min(1_000).max(600_000).optional(),
    meta: {
      allowed: 'integer 1000–600000 (optional)',
      description: 'Fastify request timeout in milliseconds.',
    },
  }),
  // Node's socket INACTIVITY timeout (`server.timeout`), not an accept timeout: a socket with no
  // bytes in or out for this long is destroyed — a handler waiting on the database or Stripe
  // included, so its 503 + Retry-After never arrives. Off by default (Fastify's own default):
  // requestTimeout / headersTimeout bound slow clients and keepAliveTimeout reaps idle sockets.
  FASTIFY_CONNECTION_TIMEOUT_MS: envVar({
    schema: z.coerce.number().int().min(0).max(600_000).optional(),
    meta: {
      allowed: 'integer 0–600000 (optional; unset or 0 disables)',
      description:
        'Socket inactivity timeout in milliseconds; when set, at least DATABASE_POOL_ACQUIRE_TIMEOUT_MS + STRIPE_HTTP_TIMEOUT_MS.',
    },
  }),
  // Network-independent latency for load tools (k6, curl) and browser devtools without scraping
  // /metrics. Default on; set false to suppress the header (it is coarsened in production).
  HTTP_SERVER_TIMING_ENABLED: envVar({
    schema: booleanString('true'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Emit a Server-Timing response header carrying total server-side processing time.',
    },
  }),
  // Dormant until the loop truly stalls (a long sync op / GC pause), since 250 ms is well above the
  // tens-of-ms of normal load. Lower to shed sooner; raise to tolerate longer stalls.
  OVERLOAD_MAX_EVENT_LOOP_DELAY_MS: envVar({
    schema: z.coerce.number().int().min(1).max(60_000).default(250),
    meta: {
      allowed: 'integer 1–60000',
      description:
        'Overload-guard shed threshold: p99 event-loop delay (ms) above which requests get a 503.',
    },
  }),
  // DB-pool exhaustion shows as awaiting-promise time (the loop stays idle), so the event-loop valve
  // never trips on it; shedding at pool saturation bounds that tail. The gauge counts units of work
  // still waiting for a connection too, so a ratio above 1 lets a bounded queue form first: 10 sheds at
  // ten times the pool (the pool busy plus a queue nine times its size — a synchronized 640-user burst
  // on the default pool of 80 queues, bounded by DATABASE_POOL_ACQUIRE_TIMEOUT_MS, instead of failing
  // fast). Set 0 to disable (loop valve stays on).
  OVERLOAD_DB_POOL_SHED_RATIO: envVar({
    schema: z.coerce.number().min(0).max(10).default(10),
    meta: {
      allowed: 'number 0–10',
      description:
        'Multiple of DATABASE_POOL_MAX in-flight units of work (running plus waiting for a connection) at which the overload guard sheds requests; above 1 lets a bounded queue form.',
    },
  }),
  // A slow database keeps the queue short but undrained, so the ratio above never trips while every
  // waiter runs into DATABASE_POOL_ACQUIRE_TIMEOUT_MS: shed new requests once the oldest unit of work
  // has waited this long. A burst the pool drains is served — its waiters are milliseconds old.
  OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS: envVar({
    schema: z.coerce.number().int().min(0).max(60_000).default(2_000),
    meta: {
      allowed: 'integer 0–60000 (ms; 0 disables)',
      description:
        'Overload-guard shed threshold: how long the oldest unit of work may wait for a pooled connection before new requests get a 503.',
    },
  }),
  DATABASE_POOL_ACQUIRE_TIMEOUT_MS: envVar({
    schema: z.coerce.number().int().min(0).max(60_000).default(10_000),
    meta: {
      allowed: 'integer 0–60000 (ms; 0 disables)',
      description:
        'Deadline for a unit of work to get a pooled connection. Past it the caller gets 503 + Retry-After, and a connection that arrives later rolls the transaction back unrun.',
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * Billing behaviour switches. `LAPSED_PLAN_READ_ONLY_ENABLED` turns on read-only mode (owner decision D3,
 * 2026-10-17; routes-final BL3, BL4): an organization whose PAID plan lapsed keeps writing through
 * its dunning grace, then reports `plan_access` `read_only`; a cancelled paid plan reads `read_only`
 * from its period end. Free never ends, so an organization that never paid is always `active`.
 * Category-A: billing policy, not a security guard, so no refine pins it. The static default is `false`
 * (change-plan-gates P5, the product-first launch): a lapsed paid plan keeps writing until a deploy turns
 * read-only on with an explicit `true`.
 */
const BILLING_POLICY_VARS = {
  LAPSED_PLAN_READ_ONLY_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Read-only mode for lapsed paid plans: a TEAM organization whose paid plan lapsed reports plan_access read_only once its grace ends (BILLING_DUNNING_GRACE_DAYS after the period end), and a cancelled paid plan from its period end. Free never ends. While read-only, only POST /app/automations/{automation_id}/go-live and POST /app/broadcasts/{broadcast_id}/send answer 403 organization_read_only (P10); drafts, edits, pause and delete stay open, as do billing, auth, team management and data export, so the owner can always pay. Off, every organization reports plan_access active.',
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * PASSWORD-ROUTES-DISABLED — the switch of the four password routes (owner instruction 2026-11-25,
 * feat-instagram-dm-sending P251, superseding P84's "remove"): `POST /auth/login`,
 * `/auth/password/forgot`, `/auth/password/reset` and `/auth/password/change` are registered only
 * when `PASSWORD_ROUTES_ENABLED` is true; off, they are not registered and answer `404`.
 * Category-A: the static default `false` is the production-safe value and the development value
 * (`false` too — the owner keeps them disabled). Turning it on loosens no other guard: the password
 * routes carry their own (argon2id, the lockout, the per-IP failed-login throttle, captcha and the
 * per-email limit), so no refine pins it. Runtime code reads `env.PASSWORD_ROUTES_ENABLED` alone.
 */
const PASSWORD_ROUTE_VARS = {
  PASSWORD_ROUTES_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Registers the four password routes (POST /auth/login, /auth/password/forgot, /auth/password/reset, /auth/password/change). Off (the default), they are not registered and answer 404; sign-in is the email code, Google, Apple or a passkey.',
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * The DM engine hardening steps (fix-dm-engine-hardening D9, D22): one switch per build step, each
 * turning on exactly one step's behaviour. Category-A: the static default `false` keeps today's
 * behaviour, the production-safe value; the development value ships active in `.env.example` and the
 * test harness. A step is turned on in production after its gauges look right. Runtime code reads one
 * flag alone, never combined with another (CLAUDE.md env rule 2).
 */
const DIRECT_MESSAGE_ENGINE_STEP_VARS = {
  BACKLOG_ALERTS_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 0 of the DM engine hardening: the backlog alert duties (repair-duty age reporting beyond the metrics, the canary). Off keeps the previous behaviour.',
    },
  }),
  BILLING_PERIOD_COUNTERS_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 1 of the DM engine hardening: counting the DM quota by billing period, delta counters, the in-memory Meta usage meter and the write-through caches. Off keeps the previous behaviour.',
    },
  }),
  SEND_FENCE_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 2 of the DM engine hardening: the fenced send (the claim as the fence, Meta ids saved first, the three duplicate nets, the deploy drain, and settings version 2 so servers without the fence take no tickets). Off keeps the previous behaviour.',
    },
  }),
  RESUME_SWEEPS_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 3 of the DM engine hardening: resuming broadcasts and bulk contact actions from their row. Off keeps the previous behaviour.',
    },
  }),
  SCALED_SWEEPS_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 4 of the DM engine hardening: the budgeted 7-day expiry, the due-date comment sweep, webhook hygiene and the partition safety changes. Off keeps the previous behaviour.',
    },
  }),
  FAIR_SENDING_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 5 of the DM engine hardening: admission before enqueue, jittered backoff, the organization-scoped app-limit stop, per-conversation intake and the fair webhook store. Off keeps the previous behaviour.',
    },
  }),
  META_CALLBACK_VERIFY_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Step 6 of the DM engine hardening: verifying a Meta deauthorize or data-deletion callback with a token check before revoking anything. Off keeps the previous behaviour.',
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * The synthetic canary's organization (fix-dm-engine-hardening D36, ROUTE row R8b): the `org_…`
 * public id of an ordinary organization whose one Instagram account sends through the dry-run
 * sender — no Meta call, a synthetic `mid.canary.<uuid>` id — and which the canary duty drives every
 * 10 minutes while `BACKLOG_ALERTS_ENABLED` is on. Configuration, not a behaviour flag: unset (the
 * production-safe static default) means no organization is the canary and the duty does nothing.
 * Category-A: naming an organization loosens no guard — its messages only stop reaching Meta.
 */
const INSTAGRAM_CANARY_VARS = {
  INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID: envVar({
    schema: z
      .string()
      .regex(/^org_[a-z0-9]{21}$/)
      .optional(),
    meta: {
      allowed:
        'an organization public id (`org_` + 21 lower-case letters or digits); unset by default',
      description:
        "The synthetic canary's organization (fix-dm-engine-hardening R8b): its Instagram messages go through the dry-run sender (no Meta call, a `mid.canary.<uuid>` id), and the canary duty sends one message every 10 minutes through it while BACKLOG_ALERTS_ENABLED is on, setting instagram_canary_last_pass_timestamp_seconds on each full pass. Unset, no organization is the canary.",
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * The sending switch and the environment id (feat-instagram-dm-sending routes-final § 6 SN7, D20, P4,
 * P74). `SENDING_ENABLED` is the one flag for "this deployment may send": off, the send workers, the
 * tasks that call Meta and the repair duties are not registered and nothing is sent (the webhook
 * still saves). Category-A: the static default `false` is the production-safe value; the
 * development value ships active in `.env.example` (P74). `SENDING_ENVIRONMENT_ID` must equal
 * `app.sending_states.environment_id` — a restored or copied database (which carries production's
 * id) never sends from another server; `prepareDatabase` writes it into a database that has no
 * row yet. A production refine requires it, and `REDIS_BULLMQ_URL` (S18, P97), while sending is on.
 * Runtime code reads `env.SENDING_ENABLED` alone, never combined with another flag.
 */
const SENDING_VARS = {
  SENDING_ENABLED: envVar({
    schema: booleanString('false'),
    meta: {
      allowed: 'true | false (or 1 | 0)',
      description:
        'Whether this deployment may send Instagram messages: off, no send worker, Meta-calling task or repair duty runs (webhooks are still saved). Also needs SENDING_ENVIRONMENT_ID to match the database.',
    },
  }),
  SENDING_ENVIRONMENT_ID: envVar({
    schema: z.string().min(1).max(64).optional(),
    meta: {
      allowed: 'string, 1–64 characters (e.g. production, development, local)',
      description:
        "This deployment's sending environment id: must equal the database's app.sending_states.environment_id, which prepareDatabase writes when the row is missing — so a restored or copied database never sends from another server. Required in production while SENDING_ENABLED is on.",
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * The test harness's lane isolation (owner-approved 2026-11-25, feat-instagram-dm-sending decision
 * P139): several checkouts of this repository on one machine run their Vitest suites at the same
 * time, each on its own test databases and Redis namespace. Read only by the harness
 * (`src/tests/helpers/local-test-database.ts`, before the schema parses); runtime code never reads
 * them. Category-A: unset — the production-safe static default — is one test stack per machine,
 * the behaviour before lanes, and a deployed runtime has no harness to change.
 */
const TEST_HARNESS_VARS = {
  TEST_DATABASE_NAME_SUFFIX: envVar({
    schema: z
      .string()
      .regex(/^[a-z0-9_]{1,32}$/)
      .optional(),
    meta: {
      allowed: '1–32 lower-case letters, digits or underscores (e.g. `lane_b`); unset by default',
      description:
        "Test harness only: isolates this checkout's test run to a lane — the test databases become `<project>_test_<suffix>` and `<project>_test_<suffix>_worker_<n>`, the wipe guard accepts only those, the database-suite lock follows them, and the Redis test namespace (and with it the BullMQ prefix) becomes `<stem>:<suffix>:worker-<n>:test:`. Unset, the unsuffixed names.",
    },
  }),
  TEST_REDIS_DATABASE: envVar({
    schema: z.coerce.number().int().min(0).max(15).optional(),
    meta: {
      allowed: 'integer 0–15; unset by default',
      description:
        "Test harness only: the Redis logical database the harness points `REDIS_URL` at, so a lane keeps its keys out of the dev stack's database 0. Unset, the database of `REDIS_URL` itself.",
    },
  }),
} satisfies Record<string, EnvVarSpec>;

/**
 * The Meta app's settings (Unified Login, routes-final § 1 MC3, D24; full names and one app secret,
 * D20). Only the Meta adapter (`src/domains/app/sub-domains/channel-connection/channel-connection-meta/`)
 * and Meta's signature checks read them. The four app settings are optional everywhere, production
 * included: unset, every route that needs one answers 503 (`instagram_not_configured` — the reason
 * names the product, not the vendor) — it fails closed, as the Stripe webhook does without its
 * secret — so no refine pins them. The webhook's verify token (WH7) is optional the same way,
 * production included (launch D39): unset, Meta's subscription check answers 503
 * `instagram_webhook_not_configured`. Set, the app secret and the verify token must each be at least
 * 32 characters, like `OPS_ADMIN_TOKEN` — the secret is the HMAC key of every Meta signature and of
 * `appsecret_proof`, so a placeholder or guessable one would let anyone sign a delivery (launch D53;
 * Meta's own are 32), and a guessable token lets anyone subscribe the endpoint. The app id, the
 * login configuration id and the redirect URI are GitHub Variables, the secret and the verify token
 * GitHub Secrets (`classifyKey`).
 */
const META_VARS = {
  META_APP_ID: envVar({
    schema: z.string().min(1).optional(),
    meta: {
      allowed: 'non-empty string (the app ID from the Meta App Dashboard)',
      description:
        'The Meta app id: the client_id of the Unified Login address and its code exchange (public — the login address carries it). Unset, the Instagram routes answer 503 instagram_not_configured.',
    },
  }),
  // Optional and fail closed (launch D53): unset, the routes answer 503; set, at least 32 characters.
  META_APP_SECRET: envVar({
    schema: z.string().min(32).optional(),
    meta: {
      allowed: 'string of at least 32 characters (the Meta app secret; a GitHub Secret), or unset',
      description:
        "The Meta app's one secret: the client_secret of the code exchange, the key of every call's appsecret_proof, and the HMAC-SHA256 key that checks Meta's signed requests and the webhook's X-Hub-Signature-256. Unset, every route that needs it answers 503.",
    },
  }),
  META_CONFIG_ID: envVar({
    schema: z.string().min(1).optional(),
    meta: {
      allowed: 'non-empty string (the Facebook Login for Business configuration ID), or unset',
      description:
        'The Unified Login configuration id (config_id of the login address): which permissions and assets the login asks for. Not secret. Unset, the Instagram routes answer 503 instagram_not_configured.',
    },
  }),
  // Optional (default unset): the second login configuration for an account shared without its
  // Facebook Page (Meta's Unified Login messaging-webhook limit, P358). Routes 1 and 40 use it only
  // when asked (`with_page: true`); asked while unset → 400 instagram_page_login_not_configured.
  META_PAGE_CONFIG_ID: envVar({
    schema: z.string().min(1).optional(),
    meta: {
      allowed:
        'non-empty string (a second Facebook Login for Business configuration ID — the one that also requests the linked Facebook Page and pages_show_list), or unset',
      description:
        "The second Unified Login configuration id, for an Instagram account shared without its linked Facebook Page (Meta's temporary limit: such an account may receive no messages webhooks). It asks for the Page and pages_show_list, so the login goes through Facebook. Not secret. Routes 1 and 40 use it only when their body says with_page: true; unset, that answers 400 instagram_page_login_not_configured and the default login (META_CONFIG_ID) is unaffected.",
    },
  }),
  META_REDIRECT_URI: envVar({
    schema: z.url().optional(),
    meta: {
      allowed: 'absolute URL',
      description:
        "The frontend's return page of the Meta login. It must equal one of the Meta app's valid OAuth redirect URIs exactly — the code exchange sends it again. Unset, the Instagram routes answer 503 instagram_not_configured.",
    },
  }),
  // Optional and fail closed in every environment (WH7, launch D39): unset, the subscription check
  // answers 503; set, at least 32 characters.
  META_WEBHOOK_VERIFY_TOKEN: envVar({
    schema: z.string().min(32).optional(),
    meta: {
      allowed: 'string of at least 32 characters (a GitHub Secret), or unset',
      description:
        "The Meta webhook's verify token: the value typed into the Meta App Dashboard's webhook setup, which Meta sends back as hub.verify_token when it checks the subscription (GET /api/v1/app/social/channel-connections/meta/webhooks/instagram). Unset, that check answers 503 instagram_webhook_not_configured — in production too, which still boots.",
    },
  }),
} satisfies Record<string, EnvVarSpec>;

const envSchemaBase = z.object({
  // Server & process — declared in the SERVER_VARS registry above (allowed values + description).
  ...toSchemaShape(SERVER_VARS),

  // Database (managed service)
  DATABASE_URL: z.string().min(1),
  DATABASE_MIGRATION_URL: z.string().min(1).optional(), // elevated-privilege user for migrations
  /**
   * Connection string for maintenance (RLS-bypass) database contexts, connecting as the
   * `meepzo_be_maintenance` role — the only role the bypass policy arms admit, so a bypass GUC
   * armed on any other connection grants nothing. Provisioning:
   * docs/deployment/runbooks/maintenance-database-role.md.
   */
  DATABASE_MAINTENANCE_URL: z.string().min(1),
  /**
   * Elevated LOCAL/CI connection for the test harness, full/bulk seeds, and fixture
   * tooling, connecting as `meepzo_be_operator` (member of `meepzo_be_owner`; local
   * provisioning grants LOGIN + BYPASSRLS so cross-tenant fixtures work). Unset in
   * hosted environments — the operator role is never provisioned there. When set,
   * the Vitest harness and seed entrypoints run on it so DATABASE_URL can stay the
   * production-parity `meepzo_be_app` login.
   */
  DATABASE_OPERATOR_URL: z.string().min(1).optional(),

  // Redis (managed service)
  REDIS_URL: z.string().min(1),
  /**
   * Dedicated Redis endpoint for BullMQ queues. Recommended in production so a queue
   * backlog (e.g. during a worker outage) cannot exhaust the write-critical cache /
   * idempotency / rate-limit store on REDIS_URL. Defaults to REDIS_URL when unset
   * (single-instance local development).
   */
  REDIS_BULLMQ_URL: z.string().min(1).optional(),
  /**
   * Redis key prefix for cache, idempotency, rate limits, and BullMQ (default `<product>:<NODE_ENV>:`).
   * Override to isolate environments on a shared Redis cluster.
   */
  REDIS_KEY_PREFIX: z
    .string()
    .max(64)
    .regex(/^[a-zA-Z0-9:_-]+$/)
    .optional(),

  // Auth
  /** RS256 PEM private key. Required in every runtime; NODE_ENV is metadata only. */
  JWT_PRIVATE_KEY: z.string().min(1),
  /** RS256 PEM public key. Required in every runtime; NODE_ENV is metadata only. */
  JWT_PUBLIC_KEY: z.string().min(1),
  /** Key id stamped in the JWT header when signing with RS256 (default: `default`). Informational — single-key model, not used to select a verification key. */
  JWT_SIGNING_KID: z.string().min(1).optional().default('default'),
  /** Comma-separated emails that receive super_admin in JWT on login/refresh (platform ops). */
  GLOBAL_ADMIN_EMAILS: z.string().optional(),
  /** Shorter access-token TTL (seconds) for GLOBAL_ADMIN_EMAILS super_admin JWTs. Default 300 (5 min). */
  GLOBAL_ADMIN_ACCESS_TOKEN_EXPIRY_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),

  // Session
  /**
   * Absolute session lifetime (seconds): a session expires this long after it was created, however
   * active it is — `POST /auth/refresh` then answers 401 `session_expired` and revokes it, and the
   * session row's `expires_at` is set to it at sign-in. Default 43200 (12 h, E-2).
   *
   * @remarks
   * sec-r4-C4: bounded at one year so an operator typo cannot produce sessions that effectively
   * never expire (the breach window of a stolen refresh token stays a known interval). The
   * production-safe default is the short one; a longer value is a deliberate operator choice.
   */
  AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS: z.coerce
    .number()
    .int()
    .min(300)
    .max(31_536_000)
    .default(43_200),
  /**
   * Idle session timeout (seconds): a session whose last refresh (`last_active_at`) is older than
   * this is refused by `POST /auth/refresh` with 401 `idle_timeout` and revoked. Default 1800
   * (30 min, E-2) — twice the 15-minute access-token lifetime, so an open tab that refreshes on
   * schedule never trips it. Bounded at one day.
   */
  AUTH_SESSION_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().min(60).max(86_400).default(1800),
  /** Secure flag for session + CSRF cookies. Set false only for plaintext local loops. */
  COOKIE_SECURE: booleanString('true'),
  /**
   * `SameSite` for the session + CSRF cookies. Defaults `strict`, which assumes the SPA reaches
   * this API same-site — same registrable domain, or proxied through the SPA's own origin.
   *
   * When the SPA is served from a DIFFERENT site than the API (e.g. `*.netlify.app` calling
   * `*.railway.app`) the browser strips a `strict` cookie from every cross-site request, so the
   * cookie-authenticated routes under `/api/v1/auth` — refresh, logout, switch-to-organization —
   * return 401 even though login succeeded. `none` is the only value a browser sends cross-site,
   * and it requires `COOKIE_SECURE=true` (enforced by a refine below).
   *
   * Prefer same-site hosting and leave this `strict`: `none` widens CSRF exposure to whatever the
   * double-submit CSRF token catches on its own.
   */
  COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),

  // ── Policy flags (replace former `NODE_ENV === …` comparisons in runtime code) ──────────────
  // Runtime modules read one of these flags, never NODE_ENV. Two kinds:
  //  • Category-A (behaviour): default selected per environment above; freely overridable.
  //  • Category-B (security): default to the HARDENED value everywhere; a `.refine()` below rejects
  //    an unsafe override in production. Relaxed dev/test values are set explicitly (env
  //    file / test harness) so nothing silently weakens on a deployed environment.
  /**
   * Category-B (security). Safety valve for the TURNSTILE path only: when CAPTCHA_PROVIDER=turnstile
   * but Cloudflare cannot answer (the verify call fails or its circuit is open), fail OPEN (skip the
   * check) instead of answering 503. Defaults false (fail closed); the refine rejects `true` in
   * production, where an outage must never switch off the credential-stuffing control. Development
   * and the test harness set it true. `CAPTCHA_PROVIDER=disabled` turns captcha off on its own and
   * does NOT require this flag (one behaviour, one variable).
   */
  CAPTCHA_FAIL_OPEN: booleanString('false'),
  /**
   * Category-B. Permits the `CAPTCHA_BYPASS_HEADER` dev affordance. Defaults false (bypass off);
   * the refine rejects `true` in production. Dev/test opt in explicitly.
   */
  CAPTCHA_BYPASS_ALLOWED: booleanString('false'),
  /**
   * Category-B. Require CSRF double-submit on cookie-session routes when the Origin header is
   * absent (else fall back to Referer). Defaults true (hardened); the refine keeps it true in
   * production. Dev may set false for Referer-fallback tooling.
   */
  SESSION_ORIGIN_CSRF_REQUIRED: booleanString('true'),
  /**
   * Category-B. Reject outbound webhook targets when `WEBHOOK_URL_ALLOWLIST` is empty (SSRF guard).
   * Defaults true (hardened); the refine keeps it true in production. Dev may set false for testing.
   */
  WEBHOOK_ALLOWLIST_REQUIRED: booleanString('true'),
  /**
   * Category-B. Require a valid bearer token on the worker `/metrics` endpoint when metrics are
   * enabled. Defaults true (hardened); the refine keeps it true in production.
   */
  METRICS_AUTH_REQUIRED: booleanString('true'),
  /**
   * Category-A. Fail boot on scheduler/worker registry drift instead of warning. Defaults true
   * (fail fast, production-safe); development sets it false in `.env` so split-worker dev/test does
   * not trip on drift.
   */
  SCHEDULER_REGISTRY_AUDIT_STRICT: booleanString('true'),
  /** Category-A. Coarsen the `Server-Timing` header to 5 ms (timing side-channel guard). Defaults true; development sets false in `.env`. */
  SERVER_TIMING_COARSE: booleanString('true'),
  /** Category-A. Apply the pre-close drain pause (for runtimes behind a load balancer). Defaults true; development sets false in `.env`. */
  SHUTDOWN_DRAIN_ENABLED: booleanString('true'),
  /** Category-A. Skip process-level shared-singleton teardown on app close (per-worker Vitest harness). */
  SHUTDOWN_SKIP_SHARED_TEARDOWN: booleanString('false'),
  /** Category-A. Report missing i18n keys for non-default locales to Sentry (else debug-log). Defaults true; development sets false in `.env`. */
  I18N_REPORT_MISSING_KEYS: booleanString('true'),
  /** Category-A. Pretty-print logs via pino-pretty. Defaults false (JSON, production-safe); only a local `.env.local` sets true, because a deployed image prunes the devDependency. */
  LOG_PRETTY: booleanString('false'),
  /** Category-A. Reduced Sentry sampling defaults (production volume) when SENTRY_*_SAMPLE_RATE unset. Defaults true; development sets false in `.env`. */
  SENTRY_REDUCED_SAMPLING: booleanString('true'),
  /** Category-A. Enable Sentry SDK debug logging. Defaults false (production-safe); development sets true in `.env`. */
  SENTRY_DEBUG: booleanString('false'),

  // ── Boot-time safety checks (former isHostedDeployment() gate → explicit per-check flags) ──────
  // Each flag replaces the single auto-detected HOSTED_DEPLOYMENT signal. Defaults are HARDENED
  // (enforced) everywhere, and a refine below locks each ENFORCED flag on in production so an explicit
  // production PARSE always satisfies it by default. Development relaxes them via `.env` (see the
  // Policy-flags section of `.env.example`); the test harness (src/tests/setup.ts) sets the relaxed
  // values explicitly. A deployed environment keeps the hardened defaults unless it opts out in `.env`.
  /** Category-B. Fail boot when the Postgres server TLS certificate is not verified. */
  DATABASE_TLS_ENFORCED: booleanString('true'),
  /** Category-B. Fail boot when DATABASE_URL connects as a superuser / BYPASSRLS role (collapses RLS). */
  DATABASE_RLS_SAFETY_ENFORCED: booleanString('true'),
  /** Category-B. Require explicit deployment replica counts to validate the Postgres connection budget. */
  DATABASE_CONNECTION_BUDGET_ENFORCED: booleanString('true'),
  /** Category-B. Fail boot on plaintext redis:// to a public host (private/internal hosts stay allowed). */
  REDIS_TLS_ENFORCED: booleanString('true'),
  /** Category-B. Fail boot when TRUST_PROXY is unset/false (behind a load balancer the client IP collapses). */
  TRUST_PROXY_REQUIRED: booleanString('true'),
  /**
   * A-4: the hosted-deploy marker. `.github/workflows/reusable-railway-deploy.yml` sets it `true`
   * for every Railway service it deploys (both environments) and for the runner steps that act on
   * them; no env file, image or other workflow sets it — so CI runners (which run the image with
   * TEST_MODE for meepzo-fe's e2e, the restore drills and k6) and developer machines keep `false`.
   *
   * @remarks
   * When `true`, refines refuse every test-only switch — TEST_MODE, CAPTCHA_BYPASS_ALLOWED, the
   * Turnstile requirement and its always-pass test secrets, RATE_LIMIT_RELAXED_CAPS,
   * RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED, the invitation-token echo, the send-code cooldown switch
   * and the committed CI JWT keypair (H-10) — on the hosted `development` deploy too, not only in
   * production. It changes no runtime behaviour itself; runtime code never reads it.
   */
  HOSTED_DEPLOYMENT: booleanString('false'),
  /**
   * Category-B. Marks a test run or a dev box — the master gate for test-only affordances: the
   * send-code `debug_verification_code` echo and the harness's DB/Redis wipe helpers. Defaults false;
   * a refine forbids `true` in production and on any hosted deploy (`HOSTED_DEPLOYMENT`); the test harness and `pnpm setup:local` (in `.env.local`)
   * set it true. A test-only capability must additionally check `env.TEST_MODE`.
   */
  TEST_MODE: booleanString('false'),
  /**
   * Category-B (security). The per-email resend cooldown on `POST /auth/email/send-code` — the
   * anti-mail-bomb spacing that lets only the FIRST send for an address in
   * `VERIFICATION_CODE_RESEND_COOLDOWN_SECONDS` issue a code.
   *
   * Defaults true (the protection is on). Turned off, every send issues a fresh code, so local work
   * gets the `debug_verification_code` echo on every attempt instead of a blank field for a minute
   * after each send — the cooldown's uniform no-op response is indistinguishable from a real send,
   * which reads as flaky rather than as a rate limit.
   *
   * A refine permits `false` ONLY on the `local` and `development` targets — an allowlist rather
   * than a not-production test, so a target added to the enum later is refused by default instead of
   * silently inheriting an unthrottled mail path. It changes ONLY the spacing: the per-IP and
   * per-email rate limits, the 300 ms anti-enumeration floor, and the uniform success response are
   * all untouched.
   */
  AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED: booleanString('true'),
  /**
   * Category-B (security). Makes the add-member (`POST /tenancy/organization/memberships`) and
   * resend-invitation answers carry the raw accept token as `debug_invitation_token` (on the
   * invitation), so a test member accepts through the real
   * `POST /tenancy/membership-invitations/{membership_invitation_id}/accept` (launch ROUTE #164, D82).
   *
   * Exists because the invitation email never arrives on a developer's machine, so its token —
   * which the database stores only as a hash — is otherwise lost: local QA and the frontend's role
   * journeys need real members. The echo mirrors the sign-in code's `debug_verification_code`.
   *
   * Defaults false, so the token leaves only through the email unless a developer opts in. A refine
   * permits `true` ONLY on the `local` and `development` targets — an allowlist rather than a
   * not-production test, so a target added to the enum later is refused by default instead of
   * silently handing out accept tokens. It changes only the answer: the token, its hash, the email
   * and the accept checks (the invitee's verified email must match) are untouched.
   */
  MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED: booleanString('false'),
  /**
   * Category-B. The mail worker drops recipients on a reserved domain (`example.com`, `*.test`,
   * `*.invalid`, … — see `isReservedEmailDomain`) instead of handing them to Resend, and fails a
   * row left with none without calling Resend.
   *
   * Exists because every seeded and test account uses `example.com`, which can never receive
   * mail: Resend refuses each such email with a 422 `validation_error`, so a developer's sign-ins
   * and invitations filled the worker log with errors for mail nobody could read (the code reaches
   * them through `debug_verification_code` instead).
   *
   * Defaults false, so every recipient goes to Resend. A refine permits `true` ONLY on the `local`
   * and `development` targets — an allowlist rather than a not-production test, so a target added
   * to the enum later is refused by default and production mail is never filtered.
   */
  MAIL_RESERVED_DOMAIN_SKIP_ENABLED: booleanString('false'),
  /**
   * Category-B. ioredis ready-check on the cache / BullMQ connections. Defaults true (on); the test
   * harness sets `REDIS_READY_CHECK_ENABLED=false` (the per-worker singletons churn across
   * createTestApp instances and a reconnect ready-check rejects against a closing stream). Read via
   * raw `process.env` in the clients for load-order safety; a refine keeps it enabled in production.
   */
  REDIS_READY_CHECK_ENABLED: booleanString('true'),
  /**
   * Category-B. Lift the strict public/authenticated and token-refresh rate-limit caps to 5000 so
   * loopback E2E and dev UX are not throttled. Defaults false (hardened); development sets it true
   * in `.env` and the test harness sets it true; a refine forbids `true` in production where
   * credential-stuffing protection must stay on.
   */
  RATE_LIMIT_RELAXED_CAPS: booleanString('false'),
  /**
   * Category-B. Allow the chaos suite's `RUN_REDIS_TESTS=0` to force the in-memory rate-limit store.
   * Defaults false (hardened); the chaos harness sets it true; a refine forbids `true` in production
   * so a stray RUN_REDIS_TESTS=0 can never silently downgrade the cluster-wide Redis limiter to
   * per-process counting.
   */
  RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED: booleanString('false'),
  /**
   * sec-M5: HSTS `preload` is operationally irreversible (weeks to remove
   * from the preload list). Default false so we never advertise preload
   * without operator opt-in confirming registration at
   * https://hstspreload.org has been completed.
   */
  HSTS_PRELOAD_REGISTERED: booleanString('false'),
  /**
   * sec-M5: HSTS `includeSubDomains` locks every subdomain to HTTPS for the
   * full max-age — destructive if the apex hosts non-HTTPS subdomains.
   * Default false; operator opts in once subdomain inventory is audited.
   */
  HSTS_INCLUDE_SUBDOMAINS: booleanString('false'),
  /**
   * sec-C4: when true, `/readyz` returns the verbose operational body
   * (`migration_version`, `mail_outbox_pending`, `dlq_depth`,
   * `worker_queue_manifest`). Default false — unauthenticated callers see
   * only dependency status, not topology / patch level / queue depth.
   * Enable only for trusted internal ingress (LB-internal probes behind ACLs).
   */
  HEALTH_VERBOSE_BODY_ENABLED: booleanString('false'),
  /**
   * Opt-in (default off): when true, `/readyz` returns 503 if any managed external circuit breaker
   * (Stripe/S3/Resend/Turnstile/Instagram) is OPEN. Off by default so an external-dependency blip is reported
   * as `degraded` in the body without pulling the API out of load-balancer rotation.
   */
  READYZ_503_ON_OPEN_CIRCUIT: booleanString('false'),
  /**
   * Opt-in (default 0 = disabled): when > 0, `/readyz` returns 503 if any throughput queue's
   * `waiting` depth exceeds this value. Off by default — queue depth is reported as `degraded`
   * without affecting load-balancer routing.
   */
  READYZ_QUEUE_DEPTH_503_THRESHOLD: z.coerce.number().int().min(0).default(0),
  /**
   * RSS (resident memory) warning threshold in MB for both the API and worker processes. When a
   * process exceeds it, a `process.rss.exceeds.threshold` warning is logged (sampled every 30s) —
   * an early leak signal alongside the Prometheus `process_resident_memory_bytes` gauge.
   */
  PROCESS_RSS_WARN_THRESHOLD_MB: z.coerce.number().int().min(64).default(512),

  // CORS (comma-separated origins; required in every runtime)
  ALLOWED_ORIGINS: z.string().min(1),

  /**
   * WebAuthn RP ID (hostname). Optional: defaults to the first ALLOWED_ORIGINS hostname, then
   * localhost. When production sets it, the WebAuthn refine below checks it against FRONTEND_URL.
   */
  WEBAUTHN_RP_ID: z.string().min(1).optional(),
  /** WebAuthn relying party display name shown in passkey prompts. */
  WEBAUTHN_RP_NAME: z.string().min(1).optional(),

  /**
   * Local IP-to-place file (`.mmdb`, DB-IP "IP to City Lite") that gives each session its city and
   * country (GET /auth/me/sessions). Optional: unset → every session's place stays empty, never an
   * error. The image build puts the file at `/app/data/session-place.mmdb` when it is built with
   * `SESSION_PLACE_DATABASE_URL`; no address ever leaves the process.
   */
  SESSION_PLACE_DATABASE_PATH: z.string().min(1).optional(),

  // App URLs
  // Required (https) in production — see the FRONTEND_URL production refine below.
  FRONTEND_URL: z.url().optional(),
  API_DOCS_BASE_URL: z.url().optional(),
  /**
   * Public base of the tracked-link redirect `GET /l/{tracked_link_code}` (feat-notifications-links-
   * tags-and-inbox TL3, TL11) — e.g. `https://l.example.com`. Set, every owner-typed http(s) URL an
   * automation or broadcast sends goes out as `<base>/l/<code>`; unset, messages send exactly as
   * before (K2). Production requires https (refine below).
   */
  LINK_REDIRECT_BASE_URL: z.url().optional(),

  // Rate limiting
  // Upper bound (audit #34) catches a fat-fingered value that would silently disable global
  // throttling. NOTE: during a Redis failover the fallback store counts PER PROCESS, so the
  // effective cluster-wide ceiling while degraded is RATE_LIMIT_MAX × instance count.
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).default(100),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1).default(60_000),
  /** Comma-separated hostnames allowed for outbound webhooks (optional; empty = no extra restriction). */
  WEBHOOK_URL_ALLOWLIST: z
    .string()
    .optional()
    .refine(
      (value) => {
        if (value === undefined) return true;
        // audit #32: reject an over-broad wildcard (`*.com`, `*.io`) that whitelists nearly the
        // entire internet and silently neutralizes the production allowlist. Require at least a
        // registrable domain (>= 2 labels) after `*.`.
        return value
          .split(',')
          .map((entry) => entry.trim().toLowerCase())
          .filter(Boolean)
          .every((entry) => !entry.startsWith('*.') || entry.slice(2).split('.').length >= 2);
      },
      {
        message:
          'WEBHOOK_URL_ALLOWLIST wildcard entries must target at least a registrable domain (e.g. `*.example.com`, not `*.com`).',
      },
    ),
  /**
   * Per-organization cap on active webhook subscribers (sec-N4). The service
   * rejects further creates beyond this number with a 409. The fan-out loop
   * uses the same value as a defense-in-depth backstop so a drift between
   * create-cap and runtime list cannot turn one event into an unbounded
   * signed-POST amplifier.
   */
  WEBHOOK_MAX_PER_ORG: z.coerce.number().int().min(1).max(1000).default(25),
  /**
   * Max number of active (not revoked) API keys allowed per organization
   * (sec-r5-followup-ratelimit-dos-1). Parity with `WEBHOOK_MAX_PER_ORG`. The
   * route already has `ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT` to bound the
   * RATE at which mutations are accepted; this caps the COUNT so a long-running
   * Admin role-holder cannot accumulate unbounded auth-amplifying credentials
   * over time. Default 25 matches realistic CI / service-account needs; raise
   * deliberately for tenants with many micro-service callers.
   */
  ORGANIZATION_API_KEY_MAX_PER_ORG: z.coerce.number().int().min(1).max(1000).default(25),
  /**
   * Max number of active (not deleted) custom roles allowed per organization
   * (sec-r5-followup-ratelimit-dos-2). Parity with `WEBHOOK_MAX_PER_ORG`. The
   * sec-r4-D4 `.limit(256)` on `findByRoleId` already caps the per-role
   * permission read; this caps the per-organization role count so a churning Admin
   * cannot unbound the role table itself. Default 50 fits realistic RBAC
   * granularity (admin/editor/viewer + a few custom flavours).
   */
  MEMBER_ROLE_MAX_PER_ORG: z.coerce.number().int().min(1).max(500).default(50),
  /**
   * Max number of active notification policies allowed per organization
   * (sec-r5-followup-ratelimit-dos-3). Parity with `WEBHOOK_MAX_PER_ORG`. The
   * `notification_type` column is free-form varchar(50) with no enum, so
   * without a cap an Admin could churn policies and flap downstream routing.
   * Default 100 — enough for a fine-grained notification matrix (≈ 25 event
   * types × 4 channels) but bounded.
   */
  ORGANIZATION_NOTIFICATION_POLICY_MAX_PER_ORG: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(100),
  /**
   * Max number of live pending (not accepted, not revoked, not expired) membership invitations allowed
   * per organization. Parity with `WEBHOOK_MAX_PER_ORG`. Invitations are otherwise only seat-bounded,
   * and a PERSONAL / free-tier organization has no seat ceiling (null), so without this cap an Admin could
   * enqueue an unbounded backlog of outstanding invites — each sending an email (amplification) and
   * growing the table. Default 100 is a generous ceiling for real onboarding while bounding abuse;
   * raise it deliberately for large organizations bulk-inviting more than 100 people at once.
   */
  INVITATION_MAX_PENDING_PER_ORG: z.coerce.number().int().min(1).max(1000).default(100),
  /**
   * Window (hours) during which outbound webhook deliveries dual-sign with
   * the previous secret too (sec-N8). After this window the worker stops
   * sending `X-Webhook-Signature-Previous`. Default 24h covers a one-day
   * verifier rollout for most customers.
   */
  WEBHOOK_SECRET_ROTATION_OVERLAP_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  // Email (Resend)
  // Required in production — see the Resend refine below.
  RESEND_API_KEY: z.string().min(1).optional(),
  /** Outbound Resend API request timeout (ms). Forwarded to fetch via AbortSignal. */
  RESEND_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180_000).default(30_000),
  /**
   * Most Resend requests per second the mail worker makes, across every replica (BullMQ's queue
   * limiter). Resend allows 10 per second per team by default; set it to the team's limit, lower
   * when other environments send through the same team.
   */
  RESEND_MAX_REQUESTS_PER_SECOND: z.coerce.number().int().min(1).max(1000).default(10),
  EMAIL_FROM_ADDRESS: z.email().optional(),
  EMAIL_FROM_NAME: z.string().min(1).optional(),
  // Category-B (security). Block disposable/temporary email domains. Defaults to the HARDENED value
  // (true) everywhere; the `.refine()` below rejects `false` in production. The relaxed `false` is a
  // dev/test affordance only (set explicitly in the env file / test harness).
  BLOCK_DISPOSABLE_EMAIL: z
    .string()
    .optional()
    .default('true')
    .transform((value) => value !== 'false' && value !== '0'),

  // OAuth
  OAUTH_GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  OAUTH_GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  OAUTH_GOOGLE_REDIRECT_URI: z.url().optional(),
  // Sign in with Apple (feat-instagram-dm-sending AT11) — optional, like Google's: unset, Apple is
  // absent from GET /auth/oauth/providers and its start answers 404. All five together (refine below).
  OAUTH_APPLE_CLIENT_ID: z.string().min(1).optional(),
  OAUTH_APPLE_TEAM_ID: z.string().min(1).optional(),
  OAUTH_APPLE_KEY_ID: z.string().min(1).optional(),
  OAUTH_APPLE_PRIVATE_KEY: z.string().min(1).optional(),
  OAUTH_APPLE_REDIRECT_URI: z.url().optional(),

  // Meta — declared in the META_VARS registry above (allowed values + description).
  ...toSchemaShape(META_VARS),

  // Instagram sending — the SENDING_VARS registry (the switch and the environment id).
  ...toSchemaShape(SENDING_VARS),
  // DM engine hardening — one switch per build step (fix-dm-engine-hardening D22).
  ...toSchemaShape(DIRECT_MESSAGE_ENGINE_STEP_VARS),
  ...toSchemaShape(INSTAGRAM_CANARY_VARS),

  // Test harness lanes — the TEST_HARNESS_VARS registry (database suffix and Redis database).
  ...toSchemaShape(TEST_HARNESS_VARS),

  // Stripe
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  // The Stripe publishable key is meepzo-fe's (`VITE_STRIPE_PUBLISHABLE_KEY`); the backend has none.
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Stripe Node client per-request HTTP timeout (ms). */
  STRIPE_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180_000).default(30_000),
  /**
   * Tolerance (seconds) for the Stripe webhook signature timestamp check. A wider window lets
   * Stripe's retries — which carry the original event timestamp — still verify after a short API
   * outage instead of being rejected as stale. Stripe's SDK default is 300s; bounded to [150, 600].
   * audit #22: default to 150 (half the Stripe default) to halve the signature-replay window — the
   * `stripe_webhook_events` ledger dedup is the primary replay defense, this is defense-in-depth and
   * now matches the documented posture in `constructStripeWebhookEvent`.
   */
  STRIPE_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(150).max(600).default(150),
  /**
   * Grace window (days) after a subscription enters a dunning status (PAST_DUE / UNPAID /
   * INCOMPLETE) during which it retains its full plan seat ceiling. Anchored at
   * `current_period_end`; once `now > current_period_end + this`, the org's entitlement lapses to
   * the Free-tier ceiling (F4). Keeps the standard dunning UX (a failed payment does not instantly
   * revoke collaborators) while preventing indefinite premium headcount on an unpaid subscription.
   */
  BILLING_DUNNING_GRACE_DAYS: z.coerce.number().int().min(0).max(120).default(14),
  // Read-only mode for unpaid organizations — the BILLING_POLICY_VARS registry.
  ...toSchemaShape(BILLING_POLICY_VARS),
  // The password routes' switch (PASSWORD-ROUTES-DISABLED) — the PASSWORD_ROUTE_VARS registry.
  ...toSchemaShape(PASSWORD_ROUTE_VARS),

  // Sentry
  SENTRY_DSN: z.url().optional(),
  // The frontend Sentry DSN is meepzo-fe's (`VITE_SENTRY_DSN`); the backend has none.
  SENTRY_ENVIRONMENT: z.string().min(1).optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  SENTRY_PROFILE_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional(),
  /** Always trace transactions at or above this duration (ms); head + tail sampling. */
  SENTRY_SLOW_TRANSACTION_MS: z.coerce.number().int().min(100).max(300_000).default(3000),
  RAILWAY_GIT_COMMIT_SHA: z.string().min(1).optional(),

  // PostHog (product analytics)
  /** PostHog project API key (`phc_…`). When unset, server-side PostHog capture is disabled (no-op). */
  POSTHOG_KEY: z.string().min(1).optional(),
  /**
   * PostHog ingestion host (e.g. https://us.i.posthog.com — or https://eu.i.posthog.com for EU).
   * Defaults to US cloud when POSTHOG_KEY is set but this is omitted.
   */
  POSTHOG_HOST: z.url().optional(),

  /**
   * When true, exposes GET /metrics (Prometheus text format).
   * NODE_ENV is metadata only; disable explicitly with METRICS_ENABLED=false.
   */
  METRICS_ENABLED: booleanString('true'),
  /** Bearer token a Prometheus scraper sends when scraping /metrics. Required when METRICS_ENABLED=true (min 32 chars). */
  METRICS_SCRAPE_TOKEN: z.string().min(32).optional(),
  /**
   * Category-B (security). Bearer token for the operator-only write on the internal ops routes
   * (`POST /internal/ops/circuit-breakers/:circuit_name/reset`). Separate from
   * `METRICS_SCRAPE_TOKEN` — that one is handed to scrapers and dashboards, and a read token must
   * not be able to force a breaker closed. Unset, the reset route refuses every request. Min 32
   * chars, and a refine refuses the scrape token's value.
   */
  OPS_ADMIN_TOKEN: z.string().min(32).optional(),

  // S3 / Object Storage
  /** Allow image/svg+xml uploads; sanitized with DOMPurify on confirm (default false). */
  UPLOAD_ALLOW_SVG: z
    .string()
    .optional()
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  /**
   * Use presigned POST (with an S3-enforced content-length-range) instead of presigned PUT
   * for direct client uploads. On by default; the response carries `upload_method` and,
   * for POST, the policy `fields` clients must submit with the file.
   */
  UPLOAD_USE_PRESIGNED_POST: booleanString('true'),
  /**
   * Per-user cap on concurrent PENDING uploads (rows awaiting confirm). Stops a single
   * authenticated user from exhausting storage by repeatedly requesting presigned URLs
   * and never calling confirm. Reconciled lazily by the PENDING sweeper worker. Default 100.
   */
  UPLOAD_MAX_PENDING_PER_USER: z.coerce.number().int().min(1).default(100),
  /**
   * Per-organization cap on concurrent PENDING uploads across ALL members
   * (sec-UP4). Without this, a 200-member organization sitting at the per-user cap
   * could mint 20,000 in-flight uploads — ~200 GB per organization at the 10 MB
   * default limit. Default 2000 (4× expected 500-member organization × 4 in-flight).
   * The PENDING sweeper reconciles eventually.
   */
  UPLOAD_MAX_PENDING_PER_ORGANIZATION: z.coerce.number().int().min(1).max(100_000).default(2_000),
  /**
   * Per-statement timeout (ms) for worker context wrappers (retention,
   * GDPR export, DLQ scans, etc.) — separate from the HTTP timeout so
   * background jobs scanning large tables are not killed at the 5 s cap
   * the HTTP path uses (sec-D2). Default 5 minutes — large enough for
   * cascading FK deletes / audit scans, small enough to prevent runaway
   * queries holding pool checkouts indefinitely.
   */
  DATABASE_WORKER_STATEMENT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(3_600_000)
    .default(300_000),
  // Required in production — see the object-storage refine below.
  S3_BUCKET: z.string().min(1).optional(),
  S3_REGION: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  /** AWS SDK maxAttempts for S3 (each attempt bounded by service/client timeouts). */
  S3_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  /**
   * Per-attempt socket-inactivity timeout (ms) for S3 requests, so a stalled S3 call can't hang a
   * worker or request indefinitely. Bounds each of the `S3_MAX_ATTEMPTS` attempts.
   */
  S3_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(15000),
  /** TCP connection-establishment timeout (ms) for S3 requests. */
  S3_CONNECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  /**
   * Custom S3-compatible endpoint (MinIO / Cloudflare R2 / LocalStack) for local dev or non-AWS
   * storage. Unset in production → the AWS SDK targets the standard AWS S3 endpoint for `S3_REGION`.
   * Both API calls and presigned URLs sign against this endpoint automatically when set.
   */
  S3_ENDPOINT: z.url().optional(),
  /**
   * Force path-style S3 addressing (`<endpoint>/<bucket>/<key>` instead of virtual-hosted
   * `<bucket>.<endpoint>/<key>`). Most S3-compatible endpoints (MinIO, LocalStack) require it;
   * ignored unless `S3_ENDPOINT` is set.
   */
  S3_FORCE_PATH_STYLE: booleanString('false'),

  // Ops knobs
  /** BullMQ worker concurrency fallback when per-queue overrides are unset (default 4). */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(4),
  WORKER_CONCURRENCY_MAIL: z.coerce.number().int().min(1).max(20).optional(),
  WORKER_CONCURRENCY_NOTIFY: z.coerce.number().int().min(1).max(20).optional(),
  WORKER_CONCURRENCY_WEBHOOK: z.coerce.number().int().min(1).max(20).optional(),
  WORKER_CONCURRENCY_STRIPE: z.coerce.number().int().min(1).max(20).optional(),
  /** Instagram event processing: accounts one worker process handles side by side (WH5). */
  WORKER_CONCURRENCY_INSTAGRAM: z.coerce.number().int().min(1).max(20).optional(),
  /**
   * Instagram sending (feat-instagram-dm-sending SN2, P91): job places of the slow-lane queue
   * (`instagram-send-slow` — the slow, reply and broadcast lane turns) per process. Their own maximum
   * (200), not the 20 of the other places: a place waits on Meta, not on Postgres — the database
   * is reached only through `WORKER_INSTAGRAM_DATABASE_SLOTS`.
   */
  WORKER_CONCURRENCY_INSTAGRAM_SEND_SLOW: z.coerce.number().int().min(1).max(200).default(50),
  /** Job places of the fast-message queue (`instagram-send-fast`) per process (SN2, P91). */
  WORKER_CONCURRENCY_INSTAGRAM_SEND_FAST: z.coerce.number().int().min(1).max(200).default(100),
  /** Job places of the Instagram task queue (`instagram-tasks`) per process (SN2, P91). */
  WORKER_CONCURRENCY_INSTAGRAM_TASKS: z.coerce.number().int().min(1).max(200).default(20),
  /**
   * Job places of the database-heavy Instagram task queue (`instagram-database-tasks` — bulk contact
   * changes, segment counts, broadcast audiences, the failed-message retry) per process (scale
   * review S19, P97). Small on purpose: each place works a unit of work in a slot of
   * `WORKER_INSTAGRAM_DATABASE_SLOTS`, and one organization holds at most 2 of them.
   */
  WORKER_CONCURRENCY_INSTAGRAM_DATABASE_TASKS: z.coerce.number().int().min(1).max(50).default(4),
  /**
   * The in-process database limiter of the Instagram send, intake and task workers (SN24, P91): how
   * many units of work of one process hold a Postgres connection at once. The worker connection
   * budget counts these slots once per process, not the job places above. A unit of work that waits
   * 2 s for a slot puts its ticket back with no try used. Default 3 (P140): every queue runs in the
   * one `worker` service, and its demand (60 + the slots) must fit the default pool of 80 with 25 %
   * burst headroom; a deployment that raises the slots raises `DATABASE_POOL_MAX` with them
   * (`docs/deployment/runbooks/resource-limits.md`).
   */
  WORKER_INSTAGRAM_DATABASE_SLOTS: z.coerce.number().int().min(1).max(64).default(3),
  /** HTTP port for worker GET /livez, /readyz, and optional /metrics (default 9090). */
  WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).default(9090),
  /** Max age of throughput queue heartbeats before /readyz returns 503 (default 5 min). */
  WORKER_HEALTH_STALL_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(60_000)
    .max(3_600_000)
    .default(300_000),
  /**
   * Comma-separated BullMQ queue families this worker process runs: `mail`, `notify`,
   * `webhook`, `stripe`, `instagram`, `retention`, `observability`, or `all` (default monolithic
   * worker). The Instagram send queues are family `instagram`: they run in the existing `worker`
   * service, with no service of their own (P140).
   * Use split services in production so each process pool budget matches its registered workers.
   */
  WORKER_QUEUE_FAMILIES: z.string().min(1).default('all'),
  /**
   * Postgres pool size per Node process (node-postgres `max`). Not the cluster-wide total. Default 70.
   *
   * Each HTTP request runs in its own RLS transaction holding one pooled connection for its
   * duration, so the pool size is the per-process in-flight DB concurrency ceiling. The default
   * is the monolithic worker's demand with burst headroom: with every optional queue on, the
   * Postgres-using queues peak at 58 connections at the template's concurrency (55, plus the
   * template's 3 Instagram database slots — SN24), 73 with the 25%
   * burst margin (within the default 80) (it was 70 until the Instagram automation workers; CI's API boots share a
   * 100-connection Postgres and accept no default above 80 — `ci-boot-connection-budget.policy`),
   * and `assertPostgresConnectionBudget` refuses to boot a worker whose pool is
   * below its demand. The default used to be 30 (sized for a 100-connection Postgres), below
   * that demand — a production worker configured at the old value restart-looped on 2026-10-13
   * — so it now equals the committed template value (`.env.example`), and
   * `worker-pool-budget.policy.unit.test.ts` fails when the registry outgrows it. The
   * cluster-wide budget `(api + worker replicas) × (DATABASE_POOL_MAX +
   * DATABASE_MAINTENANCE_POOL_MAX) ≤ max_connections − reserved` is still enforced fail-closed at
   * boot (3 processes × 90 = 270 against Neon's 450); see
   * docs/deployment/runbooks/resource-limits.md.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(80),
  /**
   * Pool size per process for the maintenance role's pool (`DATABASE_MAINTENANCE_URL`) — mail
   * outbox and ledger workers, retention purges, system audit inserts. Its checkouts are short, so
   * it is much smaller than `DATABASE_POOL_MAX`; both count against Postgres `max_connections`.
   */
  DATABASE_MAINTENANCE_POOL_MAX: z.coerce.number().int().min(1).max(500).default(10),
  /** Connections reserved for admin, migrations, and monitoring (subtracted from Postgres max_connections). */
  POSTGRES_RESERVED_CONNECTIONS: z.coerce.number().int().min(1).default(10),
  /** Override when SHOW max_connections is unavailable or wrong (e.g. behind pooler). */
  POSTGRES_MAX_CONNECTIONS: z.coerce.number().int().min(1).optional(),
  /** Shorthand: api_replicas + worker_replicas. Used when split counts (API/WORKER) are not set. */
  DEPLOYMENT_TOTAL_REPLICA_COUNT: z.coerce.number().int().min(1).optional(),
  /** API service replica count for the Postgres connection budget. */
  DEPLOYMENT_API_REPLICA_COUNT: z.coerce.number().int().min(1).optional(),
  /** Worker service replica count for the Postgres connection budget. */
  DEPLOYMENT_WORKER_REPLICA_COUNT: z.coerce.number().int().min(1).optional(),
  /** How long an idle pooled connection stays open (seconds; node-postgres `idleTimeoutMillis`). */
  DATABASE_POOL_IDLE_TIMEOUT_SECONDS: z.coerce.number().int().min(1).optional(),
  /**
   * How long opening a connection, or waiting for a free pooled one, may take (seconds;
   * node-postgres `connectionTimeoutMillis`). Either failure answers 503 with `Retry-After`.
   */
  DATABASE_POOL_CONNECT_TIMEOUT_SECONDS: z.coerce.number().int().min(1).optional(),
  /** How long a pooled connection lives before it is replaced (seconds; node-postgres `maxLifetimeSeconds`). */
  DATABASE_POOL_MAX_LIFETIME_SECONDS: z.coerce.number().int().min(60).optional(),
  /** Per-connection statement_timeout (ms). Caps runaway queries; 0 disables. Default: 30000. */
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).optional(),
  /**
   * Connection-level statement_timeout (ms) for HTTP handlers. Scoped RLS contexts hold
   * checkouts only for the unit-of-work, so this caps runaway autocommit queries. Default: 5000.
   * 0 falls back to `DATABASE_STATEMENT_TIMEOUT_MS`.
   */
  DATABASE_HTTP_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(5_000),
  /**
   * Per-connection idle_in_transaction_session_timeout (ms). Caps a transaction that opened,
   * stalled, and still holds its pooled connection. Default: 30000.
   *
   * Minimum 1000 — unlike the statement timeouts, 0 is NOT accepted here. Postgres reads 0 as
   * "no bound", so a single misconfiguration would silently remove the only ceiling on an
   * abandoned transaction, with nothing failing at boot to say so.
   */
  DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: z.coerce.number().int().min(1_000).optional(),
  /**
   * Per-connection lock_timeout (ms). Caps how long a statement waits for someone else's lock
   * before failing. Default: 3000.
   *
   * Distinct from the other two timeouts and NOT substitutable: a statement blocked on a lock is
   * neither idle (so `idle_in_transaction_session_timeout` never fires) nor executing (so
   * `statement_timeout` has nothing to cut short) — yet it holds its pooled connection for the
   * whole wait. Without a bound, concurrent waiters on one row convert lock contention directly
   * into pool exhaustion. Minimum 1000; 0 ("wait forever") is deliberately not accepted.
   */
  DATABASE_LOCK_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(30_000).default(3_000),
  /**
   * Per-transaction lock_timeout (ms) for WORKER contexts. Default: 30000.
   *
   * The connection-level `DATABASE_LOCK_TIMEOUT_MS` is tuned for HTTP, where a caller is waiting
   * and the statement budget is 5s anyway. Background work has a 5-minute statement budget
   * (`DATABASE_WORKER_STATEMENT_TIMEOUT_MS`) and retries safely, so giving up on a lock after 3s
   * is needlessly impatient — it converts contention into DLQ churn. Applied with `SET LOCAL`
   * alongside the worker statement timeout, so it lifts the HTTP-tuned cap for that transaction
   * only. Mirrors the `HTTP vs WORKER` split already used for `statement_timeout`.
   */
  DATABASE_WORKER_LOCK_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
  /** Warn when in-process organization RLS checkouts reach this fraction of DATABASE_POOL_MAX (default 0.8). */
  DATABASE_POOL_ACTIVE_WARN_RATIO: z.coerce.number().min(0).max(1).default(0.8),
  /** Critical alert when in-process organization RLS checkouts reach this fraction of DATABASE_POOL_MAX (default 0.95). */
  DATABASE_POOL_ACTIVE_CRITICAL_RATIO: z.coerce.number().min(0).max(1).default(0.95),
  /** Warn when cluster-wide active connections (pg_stat_activity) reach this fraction of allowed budget. */
  DATABASE_POOL_CLUSTER_WARN_RATIO: z.coerce.number().min(0).max(1).default(0.8),
  /** Critical cluster pool pressure ratio (default 0.95). */
  DATABASE_POOL_CLUSTER_CRITICAL_RATIO: z.coerce.number().min(0).max(1).default(0.95),
  /** Poll interval for pool exhaustion sampling and optional Prometheus gauges (ms). Default: 5000. */
  DATABASE_POOL_ALERT_POLL_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(1_000)
    .max(60_000)
    .default(5_000),
  /** Consecutive over-threshold polls before emitting pool exhaustion alerts (default 2). */
  DATABASE_POOL_ALERT_CONSECUTIVE_POLLS: z.coerce.number().int().min(1).max(10).default(2),
  /** Enable Postgres TLS by default. Set false only for plaintext local Docker/test databases. */
  DATABASE_SSL_ENABLED: booleanString('true'),
  /**
   * When true, Postgres client verifies server TLS certificate (strict). Ignored when
   * `DATABASE_URL` uses `sslmode=verify-ca|verify-full` (always strict).
   *
   * @remarks Parses `"true"`/`"1"` as `true` and everything else as `false`. Uses an explicit
   * transform — NOT `z.coerce.boolean()`, which is `Boolean(String)` and silently treats
   * `"false"`/`"0"` as `true` (the same foot-gun as DLQ_AUTO_RETRY_ENABLED — sec-C1).
   */
  DATABASE_SSL_REJECT_UNAUTHORIZED: z
    .string()
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true' || value === '1')),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1).optional(),

  // Data retention (days to keep audit logs / revoked sessions before cleanup)
  /**
   * sec-U10: a bounded retention, default 1 year. The previous `min(1)` with no max + no default
   * meant a typo (365 → 36500) silently disabled retention; once audit.logs is unbounded the table
   * becomes the largest in the DB and trips autovacuum / search-path bloat thresholds. G2-3: the
   * cap is 7 years (2557 days) — a record of who read or exported a customer's data may have to
   * outlive a regulated record-retention period (often 6 years); the daily S3 export is the archive either
   * way (docs/reference/security/audit-export.md).
   */
  AUDIT_RETENTION_DAYS: z.coerce.number().int().min(1).max(2557).default(365),
  /**
   * audit-#14: every retention knob carries a defensible MAX as well as a min. Without an
   * upper bound a deployment typo (e.g. `90` → `90000`) silently disables cleanup, so the
   * high-volume tables (notifications, sessions, tombstones, Stripe ledger, webhook attempts)
   * grow unbounded, retain PII far beyond policy, and eventually degrade autovacuum + query
   * performance. Exceptional longer retention must be a reviewed policy/migration change, not
   * an arbitrary env value.
   */
  NOTIFICATION_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  AUTH_SESSION_RETENTION_DAYS: z.coerce.number().int().min(1).max(730).default(30),
  /** Tombstoned-row TTL before purge workers hard-delete (default avoids mandatory deploy secret). */
  TOMBSTONE_RETENTION_DAYS: z.coerce.number().int().min(1).max(730).default(90),
  /** Terminal Stripe webhook ledger rows older than this are purged (failed rows kept for replay). */
  STRIPE_WEBHOOK_EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(730).default(90),
  /**
   * Webhook delivery-attempt rows older than this are purged (audit-#3). These rows retain the
   * full event payload + response body, so a shorter default than tombstone retention bounds both
   * storage growth and PII retention for long-lived active webhooks. Capped at 180 days
   * (audit-#14) so a misconfiguration cannot retain payloads/response bodies indefinitely.
   */
  WEBHOOK_DELIVERY_ATTEMPT_RETENTION_DAYS: z.coerce.number().int().min(1).max(180).default(30),

  // BullMQ repeatable jobs (retention / cleanup schedules)
  SCHEDULER_ENABLED: z
    .string()
    .optional()
    .default('true')
    .transform((value) => value !== 'false' && value !== '0'),
  /** Interpret cron patterns in this IANA time zone; defaults to UTC so a schedule never follows the host's zone. */
  SCHEDULER_TIMEZONE: z.string().min(1).default('UTC'),
  AUDIT_RETENTION_CRON: z.string().min(1).optional(),
  NOTIFICATION_RETENTION_CRON: z.string().min(1).optional(),
  AUTH_SESSION_CLEANUP_CRON: z.string().min(1).optional(),
  STRIPE_WEBHOOK_EVENT_RETENTION_CRON: z.string().min(1).optional(),
  /** Cron for the webhook delivery-attempt retention sweep (audit-#3); omit to use the default. */
  WEBHOOK_DELIVERY_ATTEMPT_RETENTION_CRON: z.string().min(1).optional(),
  STRIPE_WEBHOOK_EVENT_RECLAIM_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(100),
  STRIPE_WEBHOOK_EVENT_RECLAIM_CRON: z.string().min(1).optional(),
  /** Lookback window (minutes) for the Stripe catch-up worker's `events.list` poll. */
  STRIPE_WEBHOOK_EVENT_CATCHUP_WINDOW_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
  /** Max events fetched per Stripe catch-up `events.list` page (Stripe caps at 100). */
  STRIPE_WEBHOOK_EVENT_CATCHUP_PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(100),
  /** Cron for the Stripe catch-up sweep; omit to use the default (every 15 min). */
  STRIPE_WEBHOOK_EVENT_CATCHUP_CRON: z.string().min(1).optional(),
  /** Daily audit cold export to S3 (disabled when S3_BUCKET unset). */
  AUDIT_EXPORT_ENABLED: z
    .string()
    .optional()
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  AUDIT_EXPORT_S3_PREFIX: z.string().min(1).default('audit/export'),
  AUDIT_EXPORT_BATCH_SIZE: z.coerce.number().int().min(100).max(50_000).default(5_000),
  AUDIT_EXPORT_CRON: z.string().min(1).optional(),
  /**
   * Minimum age (minutes) before the outbox sweeper re-enqueues a `pending` row — the recovery for
   * an email whose post-commit enqueue was lost. Short on purpose: a sign-in code lives 15 minutes,
   * and re-enqueueing a row whose job is still live is a no-op (the enqueue deduplicates on its
   * token).
   */
  MAIL_OUTBOX_SWEEP_PENDING_MINUTES: z.coerce.number().int().min(1).default(3),
  /**
   * Minimum age (minutes) before a row stuck in `sending` is reclaimed to
   * `pending`. Must sit comfortably above worst-case Resend delivery time
   * (BullMQ retry/backoff + circuit cooldown) so a still-in-flight send is not
   * reclaimed prematurely; Resend idempotency keys de-duplicate any overlap.
   */
  MAIL_OUTBOX_RECLAIM_SENDING_MINUTES: z.coerce.number().int().min(1).default(30),
  MAIL_OUTBOX_SWEEP_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(100),
  MAIL_OUTBOX_SWEEPER_CRON: z.string().min(1).optional(),
  WEBHOOK_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  ORGANIZATION_NOTIFICATION_POLICY_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  USER_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  ORGANIZATION_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  MEMBERSHIP_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  MEMBER_ROLE_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  ORGANIZATION_API_KEY_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  UPLOAD_TOMBSTONE_RETENTION_CRON: z.string().min(1).optional(),
  /** sec-new-Q1: cron override for GDPR export artifact purge. */
  USER_DATA_EXPORT_RETENTION_CRON: z.string().min(1).optional(),
  /** Cron for the PENDING upload sweeper (auto-confirm matches, hard-delete orphans). */
  UPLOAD_PENDING_SWEEP_CRON: z.string().min(1).optional(),
  /**
   * Extra grace beyond `PRESIGNED_URL_EXPIRY_SECONDS` before a PENDING upload row becomes
   * eligible for sweeping. Prevents reconciling rows whose presigned URL has only just
   * expired and whose client confirm call is still in flight. Default 1 hour.
   */
  UPLOAD_PENDING_SWEEP_GRACE_SECONDS: z.coerce.number().int().min(60).default(3600),

  /**
   * P0-#2 audit outbox drain — rows claimed per drain pass. Higher values amortise
   * resolution lookups but increase per-pass duration; the worker's `lockDuration`
   * (default 30s) is the hard upper bound. Default 500 keeps a typical pass under
   * a second on a small DB and well under the lock window.
   */
  AUDIT_OUTBOX_DRAIN_BATCH_SIZE: z.coerce.number().int().min(1).max(10_000).optional(),
  /**
   * P0-#2 audit outbox drain — per-row attempt cap. After this many failed drain
   * attempts the row is marked `FAILED` for operator triage. Default 5 mirrors
   * BullMQ default attempts on side-effecting jobs.
   */
  AUDIT_OUTBOX_DRAIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).optional(),
  /** Cron pattern for the audit-outbox drain. Default every 30 seconds. */
  AUDIT_OUTBOX_DRAIN_CRON: z.string().min(1).optional(),

  /** Bounded SCAN cap for idempotency Redis key cardinality sampling (worker). */
  IDEMPOTENCY_CARDINALITY_SCAN_MAX: z.coerce.number().int().min(1).default(200_000),
  IDEMPOTENCY_CARDINALITY_WARN_THRESHOLD: z.coerce.number().int().min(1).default(50_000),
  IDEMPOTENCY_CARDINALITY_CRITICAL_THRESHOLD: z.coerce.number().int().min(1).default(200_000),
  IDEMPOTENCY_CARDINALITY_CRON: z.string().min(1).optional(),

  /**
   * P0-#4: per-actor (user / API key) idempotency-key claim cap over
   * {@link IDEMPOTENCY_PER_ACTOR_CAP_WINDOW_SECONDS}. A single misbehaving client sending
   * unique keys per request would otherwise fill Redis with ~24h-lived entries. When an
   * actor exceeds this cap inside the window, new claims respond 429 with `Retry-After`;
   * cached replays of already-completed work are unaffected (they hit before this check).
   * Default 1_000/hour leaves headroom for legitimate retry storms while bounding the
   * worst-case memory footprint per actor to ~10 MB / hour.
   */
  IDEMPOTENCY_PER_ACTOR_CAP: z.coerce.number().int().min(1).default(1_000),
  IDEMPOTENCY_PER_ACTOR_CAP_WINDOW_SECONDS: z.coerce.number().int().min(60).default(3_600),

  /** Alert when a dead-letter queue has at least this many waiting + failed jobs. */
  DLQ_DEPTH_WARN_THRESHOLD: z.coerce.number().int().min(1).default(10),
  DLQ_DEPTH_CRON: z.string().min(1).optional(),

  /**
   * When true, the `dlq-auto-retry` sweeper re-enqueues replayable ledger rows after cooldown.
   *
   * @remarks Uses the shared `booleanString('true')` helper so operator-facing kill-switches
   * actually work: `"false"`/`"0"` parses to `false`. Previously used `z.coerce.boolean()`
   * which is `Boolean(String)` and turns every non-empty string (including `"false"`) into
   * `true` — operators trying to disable the sweeper during an incident found it kept firing
   * (sec-C1).
   */
  DLQ_AUTO_RETRY_ENABLED: booleanString('true'),
  /**
   * How deep a replay lineage may go: the sweeper replays a dead-letter row only while its
   * `replay_depth` (replays that led to it) is below this. Each row is replayed at most once; a
   * replay that fails for good is a new row one level deeper. `0` disables automated replay.
   */
  DLQ_AUTO_RETRY_MAX_COUNT: z.coerce.number().int().min(0).default(3),
  /** Minimum minutes between a final failure and its automated replay. */
  DLQ_AUTO_RETRY_COOLDOWN_MINUTES: z.coerce.number().int().min(1).default(30),
  /** Maximum ledger rows inspected per sweeper tick. */
  DLQ_AUTO_RETRY_BATCH_SIZE: z.coerce.number().int().min(1).default(20),
  DLQ_AUTO_RETRY_CRON: z.string().min(1).optional(),
  /** sec-new-Q1: cron override for the commit-dispatch recovery sweep. */
  COMMIT_DISPATCH_RECOVERY_CRON: z.string().min(1).optional(),

  /**
   * Alert when a single BullMQ source queue's waiting + delayed backlog reaches this many
   * jobs. A growing backlog (e.g. a worker outage) on a shared Redis can fill memory and,
   * with `maxmemory-policy=noeviction`, reject the write-critical store — so the backlog is
   * sampled alongside DLQ depth. See docs/deployment/runbooks/redis-topology.md.
   */
  QUEUE_WAITING_DEPTH_WARN_THRESHOLD: z.coerce.number().int().min(1).default(1000),
  /**
   * Warn / critical `used_memory / maxmemory` ratios for the cache Redis (0–1). The
   * observability tick samples `INFO memory` + `CONFIG GET maxmemory`; a high ratio under
   * `noeviction` means writes (idempotency/rate-limit) are about to start failing.
   * Skipped when Redis reports `maxmemory=0` (unbounded).
   */
  REDIS_MEMORY_WARN_RATIO: z.coerce.number().min(0).max(1).default(0.85),
  REDIS_MEMORY_CRITICAL_RATIO: z.coerce.number().min(0).max(1).default(0.95),
  ENABLE_QUEUE_DASHBOARD: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /**
   * When false, Bull Board mutation APIs return 403; GET remains available.
   * Enable explicitly for trusted local/admin-only environments.
   */
  ENABLE_QUEUE_DASHBOARD_MUTATIONS: booleanString('false'),

  // CAPTCHA (Cloudflare Turnstile on public auth routes)
  /** `turnstile` enforces X-Captcha-Token; `disabled` skips verification. */
  CAPTCHA_PROVIDER: z.enum(['turnstile', 'disabled']).default('disabled'),
  /** Turnstile secret key — required when CAPTCHA_PROVIDER=turnstile. */
  CAPTCHA_SECRET: z.string().min(1).optional(),
  // The public Turnstile site key is meepzo-fe's (`VITE_TURNSTILE_SITE_KEY`); the backend has none.
  /**
   * Dev/test only: request header name that bypasses CAPTCHA when value is true/1.
   * Ignored in production.
   */
  CAPTCHA_BYPASS_HEADER: z.string().min(1).optional(),

  // MCP server (Model Context Protocol) at POST /api/v1/mcp — exposes APIs as tools for frontends/agents
  ENABLE_MCP_SERVER: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  // R14: the `call_api` MCP tool is an admin-authority in-process API proxy. It defaults to
  // READ-ONLY (GET); set this to allow mutating methods (POST/PATCH/PUT/DELETE). Off by default
  // so enabling MCP cannot, on its own, expose destructive admin mutations through the tool.
  MCP_CALL_API_ALLOW_MUTATIONS: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  // R14: optional operator allowlist of path prefixes the `call_api` tool may target (CSV). When
  // unset/empty the existing `/api/v1/` (+ /livez, /readyz) gate applies; when set, the path must
  // ALSO match one of these prefixes — a defense-in-depth narrowing of the admin proxy's reach.
  MCP_CALL_API_ALLOWED_PATH_PREFIXES: z
    .string()
    .optional()
    .transform((v) =>
      v
        ? v
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
        : [],
    ),
  ENABLE_API_REFERENCE: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /**
   * Deliberate override (audit #7) allowing the unauthenticated `/reference` UI in production.
   * Off by default; the cross-field refine on {@link envSchema} rejects
   * `ENABLE_API_REFERENCE=true` in production unless this is also set.
   */
  API_REFERENCE_ALLOW_PRODUCTION: booleanString('false'),
  /**
   * Deliberate override (re-audit A1) allowing the Bull-Board queue dashboard (`/admin/queues`)
   * in production. Off by default; the cross-field refine on {@link envSchema} rejects
   * `ENABLE_QUEUE_DASHBOARD=true` in production unless this is also set. The dashboard is still
   * SUPER_ADMIN-gated at runtime — this is a boot-time safety net so the protection does not rest
   * solely on a single preHandler wiring.
   */
  QUEUE_DASHBOARD_ALLOW_PRODUCTION: booleanString('false'),
  OPENAPI_SPEC_PATH: z.string().min(1).optional(),

  // Organization capability flags — toggle the two organization kinds independently so one
  // codebase serves a B2C (personal-only), B2B (team-only), or hybrid product. At least one
  // MUST be enabled (enforced in the cross-field refine on envSchema). They gate route
  // registration, signup auto-provisioning, and the organization switcher — never the core
  // scoping path (token claim → RLS), which is identical in every mode.
  PERSONAL_ORGANIZATION_ENABLED: booleanString('true'),
  TEAM_ORGANIZATION_ENABLED: booleanString('true'),
  /** Per-owner cap on TEAM organizations a single user may create (anti-abuse). Personal exempt. */
  MAX_TEAM_ORGANIZATIONS_PER_OWNER: z.coerce.number().int().min(1).max(1000).default(20),

  // Response encryption (obfuscation layer — AES-256-GCM; hides JSON from DevTools Network tab)
  ENABLE_RESPONSE_ENCRYPTION: z
    .string()
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  RESPONSE_ENCRYPTION_KEY: z.string().length(64).optional(), // 64 hex chars = 32 bytes for AES-256
  /**
   * Optional version→hex keyring (JSON object, e.g. `{"v1":"<hex>","v2":"<hex>"}`) enabling
   * zero-downtime rotation of the response-encryption key. Each envelope carries its `kid`, so the
   * client decrypts with the matching key; unset preserves the single `RESPONSE_ENCRYPTION_KEY`
   * (`v1`) path exactly.
   */
  RESPONSE_ENCRYPTION_KEYS: z.string().min(1).optional(),
  /**
   * Response-encryption version used when ENCRYPTING responses (default `v1`). Decryption is keyed by
   * the envelope's own `kid`, so this only selects the write key during a keyring rotation.
   */
  RESPONSE_ENCRYPTION_CURRENT_VERSION: z.enum(['v1', 'v2']).optional().default('v1'),
  /** AES-256-GCM key for MFA/webhook secrets at rest (64 hex chars). Required in every runtime. */
  SECRETS_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, 'SECRETS_ENCRYPTION_KEY must be 64 hex characters (32 bytes)'),
  /**
   * Optional version→hex keyring (JSON object, e.g. `{"v1":"<hex>","v2":"<hex>"}`) enabling
   * zero-downtime rotation of field-secret encryption keys. Stored values decrypt by their own
   * version prefix; unset preserves the single `SECRETS_ENCRYPTION_KEY` (`v1`) path exactly.
   */
  SECRETS_ENCRYPTION_KEYS: z.string().min(1).optional(),
  /**
   * Field-secret version used when ENCRYPTING new secrets (default `v1`). Decryption always uses
   * the stored value's own version prefix, so this only selects the write key during rotation.
   */
  SECRETS_ENCRYPTION_CURRENT_VERSION: z.enum(['v1', 'v2']).optional().default('v1'),

  // Monthly database restore drill (GitHub Actions only — not loaded by API/worker at runtime)
  /** Neon API key for scheduled monthly PITR restore drill. GitHub Environment secret via `pnpm github:sync`. */
  MONTHLY_DATABASE_RESTORE_DRILL_NEON_API_KEY: z.string().min(1).optional(),

  // Railway deploy (GitHub Actions only — consumed by .github/workflows/reusable-railway-deploy.yml)
  /** Railway project token used by the deploy job to call `railway redeploy`. GitHub Environment secret via `pnpm github:sync`. */
  RAILWAY_TOKEN: z.string().min(1).optional(),
  /** Railway API service ID for the API service (target of `railway redeploy --service`). */
  RAILWAY_SERVICE_ID: z.string().min(1).optional(),
  /** Railway worker service ID for the worker service (target of `railway redeploy --service`). */
  RAILWAY_WORKER_SERVICE_ID: z.string().min(1).optional(),

  // Postman API documentation publishing (GitHub Actions only — consumed by .github/workflows/reusable-openapi-postman-publish.yml and `pnpm docs:upload`)
  /** Postman API key used by `pnpm docs:upload` to push the generated collection. GitHub Environment secret via `pnpm github:sync`. */
  POSTMAN_API_KEY: z.string().min(1).optional(),
  /** Postman workspace ID where the API documentation collection is published. GitHub Environment secret via `pnpm github:sync`. */
  POSTMAN_WORKSPACE_ID: z.string().min(1).optional(),

  // Scalar Registry API documentation publishing (GitHub Actions only — consumed by
  // .github/workflows/reusable-openapi-postman-publish.yml and `pnpm docs:upload:scalar`).
  // Secret vs Variable follows github:sync `classifyKey`: only the API key is sensitive
  // (Secret, read via `secrets.SCALAR_API_KEY`); the namespace/slug are public registry
  // identifiers (Variables, read via `vars.SCALAR_NAMESPACE` / `vars.SCALAR_SLUG`). The
  // workflow's `secrets.*` vs `vars.*` access MUST match this split.
  /** Scalar API key used by `pnpm docs:upload:scalar` to publish the OpenAPI document to the Scalar Registry. Sensitive → GitHub Environment Secret (read via `secrets.SCALAR_API_KEY`); pushed by `pnpm github:sync`. */
  SCALAR_API_KEY: z.string().min(1).optional(),
  /** Scalar team namespace the OpenAPI document is published under (registry URL `@<namespace>/apis/<slug>`). Non-sensitive → GitHub Environment Variable (read via `vars.SCALAR_NAMESPACE`); pushed by `pnpm github:sync`. */
  SCALAR_NAMESPACE: z.string().min(1).optional(),
  /** Scalar Registry slug for the published OpenAPI document; the upload script defaults to the project slug when unset. Non-sensitive → GitHub Environment Variable (read via `vars.SCALAR_SLUG`); pushed by `pnpm github:sync`. */
  SCALAR_SLUG: z.string().min(1).optional(),

  // Release automation (GitHub Actions only — consumed by .github/workflows/post-merge-ci.yml)
  /** PAT (classic `repo` + `workflow` scopes) release-please uses to create the dev/main GitHub Releases; the default GITHUB_TOKEN cannot — the create-a-release API path requires the `workflow` scope. GitHub Environment secret via `pnpm github:sync`. */
  RELEASE_PLEASE_TOKEN: z.string().min(1).optional(),

  // Local code-quality gate (SonarQube) — local tooling only, never read by the API/worker
  // runtime. Consumed solely by the `pnpm sonar:*` scripts that drive the local SonarQube
  // container for the pre-commit / pre-push quality gate. Declared here (always `.optional()`)
  // so the schema ↔ `.env.example` invariant holds and these keys validate as known config
  // rather than tripping the "extra key" check; they carry no per-environment requirement.
  /** Local SonarQube user token for `pnpm sonar:scan`. Local tooling only — leave empty in hosted environments. */
  SONAR_TOKEN: z.string().min(1).optional(),
  /** Local SonarQube container admin password for `pnpm sonar:*`. Local tooling only — leave empty in hosted environments. */
  SONAR_ADMIN_PASSWORD: z.string().min(1).optional(),
});

/** A bare DNS hostname — no scheme, port, path or trailing dot. */
const BARE_HOSTNAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;

/**
 * `WEBAUTHN_RP_ID` is optional (unset, it falls back to the first `ALLOWED_ORIGINS` hostname).
 * When production sets it, it must be a bare hostname that the `FRONTEND_URL` host equals or sits
 * under — the WebAuthn registrable-suffix rule; any other value fails every passkey ceremony. An
 * unset or unparseable `FRONTEND_URL` is left to its own refine.
 */
function isValidProductionWebauthnRelyingPartyId(data: {
  NODE_ENV: string;
  WEBAUTHN_RP_ID?: string | undefined;
  FRONTEND_URL?: string | undefined;
}): boolean {
  if (data.NODE_ENV !== 'production') return true;
  const relyingPartyId = data.WEBAUTHN_RP_ID;
  if (!relyingPartyId) return true;
  if (!BARE_HOSTNAME.test(relyingPartyId)) return false;
  if (!data.FRONTEND_URL) return true;
  let frontendHost: string;
  try {
    frontendHost = new URL(data.FRONTEND_URL).hostname;
  } catch {
    return true;
  }
  const relyingParty = relyingPartyId.toLowerCase();
  return frontendHost === relyingParty || frontendHost.endsWith(`.${relyingParty}`);
}

/**
 * A-4: where test-only switches are refused — the production target, or any hosted deploy (the
 * `HOSTED_DEPLOYMENT` marker the Railway deploy sets, which covers the hosted `development`
 * environment too). Local machines and CI runners carry neither.
 */
function refusesTestSwitches(data: { NODE_ENV: string; HOSTED_DEPLOYMENT: boolean }): boolean {
  return data.NODE_ENV === 'production' || data.HOSTED_DEPLOYMENT;
}

/**
 * Process environment Zod schema. Refines `envSchemaBase` with cross-field invariants
 * (idempotency threshold ordering, METRICS_ENABLED → token, CAPTCHA configuration,
 * production Turnstile requirement, Redis topology, FRONTEND_URL protocol, the settings
 * production cannot start without — object storage and Resend — and a valid WebAuthn
 * relying-party id when one is set) so the API/worker boot fails fast on misconfiguration instead of surfacing partial
 * failures at runtime.
 */
export const envSchema = envSchemaBase
  .refine(
    (data) =>
      data.IDEMPOTENCY_CARDINALITY_CRITICAL_THRESHOLD >=
      data.IDEMPOTENCY_CARDINALITY_WARN_THRESHOLD,
    {
      message:
        'IDEMPOTENCY_CARDINALITY_CRITICAL_THRESHOLD must be >= IDEMPOTENCY_CARDINALITY_WARN_THRESHOLD',
      path: ['IDEMPOTENCY_CARDINALITY_CRITICAL_THRESHOLD'],
    },
  )
  .refine((data) => data.REDIS_MEMORY_CRITICAL_RATIO >= data.REDIS_MEMORY_WARN_RATIO, {
    message: 'REDIS_MEMORY_CRITICAL_RATIO must be >= REDIS_MEMORY_WARN_RATIO',
    path: ['REDIS_MEMORY_CRITICAL_RATIO'],
  })
  .refine((data) => data.PERSONAL_ORGANIZATION_ENABLED || data.TEAM_ORGANIZATION_ENABLED, {
    message:
      'At least one of PERSONAL_ORGANIZATION_ENABLED or TEAM_ORGANIZATION_ENABLED must be true — a deployment needs at least one organization kind.',
    path: ['PERSONAL_ORGANIZATION_ENABLED'],
  })
  .refine(
    (data) => {
      if (data.METRICS_ENABLED) {
        return Boolean(data.METRICS_SCRAPE_TOKEN && data.METRICS_SCRAPE_TOKEN.length >= 32);
      }
      return true;
    },
    {
      message: 'When METRICS_ENABLED=true, METRICS_SCRAPE_TOKEN (min 32 chars) is required',
      path: ['METRICS_SCRAPE_TOKEN'],
    },
  )
  .refine(
    (data) => {
      if (data.CAPTCHA_PROVIDER === 'turnstile') {
        return Boolean(data.CAPTCHA_SECRET);
      }
      return true;
    },
    {
      message: 'CAPTCHA_SECRET is required when CAPTCHA_PROVIDER=turnstile',
      path: ['CAPTCHA_SECRET'],
    },
  )
  .refine(
    (data) => {
      if (!refusesTestSwitches(data)) {
        return true;
      }
      return data.CAPTCHA_PROVIDER === 'turnstile' && Boolean(data.CAPTCHA_SECRET);
    },
    {
      message:
        'In production and on every hosted deploy (HOSTED_DEPLOYMENT=true), CAPTCHA_PROVIDER=turnstile and CAPTCHA_SECRET are required on public auth routes',
      path: ['CAPTCHA_PROVIDER'],
    },
  )
  .refine(
    (data) =>
      !(refusesTestSwitches(data) && TURNSTILE_TEST_SECRET_PATTERN.test(data.CAPTCHA_SECRET ?? '')),
    {
      // A Cloudflare test secret passes (or fails) every token and skips the verifier's hostname
      // pin — local CAPTCHA only (`pnpm setup:local --with-captcha`), never a deployed backend.
      message:
        'In production and on every hosted deploy (HOSTED_DEPLOYMENT=true), CAPTCHA_SECRET must be a real Turnstile secret, not a Cloudflare test secret',
      path: ['CAPTCHA_SECRET'],
    },
  )
  .refine(
    (data) => {
      // sec-r4-C3: production requires encryption-at-rest. A low-entropy key (e.g. the all-zero
      // .env.example template) would silently defeat encryption of MFA TOTP seeds and webhook
      // signing secrets for a deployed environment.
      if (data.NODE_ENV !== 'production') {
        return true;
      }
      // Reject placeholder / low-entropy keys (e.g. the all-zero .env.example template) that
      // would silently defeat encryption-at-rest for MFA TOTP seeds and webhook signing secrets.
      // A real `openssl rand -hex 32` key effectively always contains far more than 8 distinct
      // hex digits, while all-zeros / single-character placeholders contain one.
      return new Set(data.SECRETS_ENCRYPTION_KEY.toLowerCase()).size >= 8;
    },
    {
      message:
        'In production, SECRETS_ENCRYPTION_KEY must be a high-entropy 32-byte key (generate with `openssl rand -hex 32`); placeholder/low-entropy values are rejected',
      path: ['SECRETS_ENCRYPTION_KEY'],
    },
  )
  .refine(
    (data) => {
      return validateProductionRedisTopology({
        _cacheRedisUrl: data.REDIS_URL,
        bullMqRedisUrl: data.REDIS_BULLMQ_URL,
      });
    },
    {
      message:
        'REDIS_BULLMQ_URL, when set, must be a valid redis:// or rediss:// URL (a dedicated BullMQ endpoint is supported; see docs/deployment/runbooks/redis-topology.md)',
      path: ['REDIS_BULLMQ_URL'],
    },
  )
  .refine(
    (data) => {
      /**
       * `FRONTEND_URL` must be a valid http(s) URL whenever it is set; any environment may
       * use a real public URL.
       */
      if (!data.FRONTEND_URL) {
        return true;
      }
      try {
        const parsed = new URL(data.FRONTEND_URL);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    {
      message: 'FRONTEND_URL must be a valid http(s) URL.',
      path: ['FRONTEND_URL'],
    },
  )
  .refine(
    (data) => {
      /**
       * Every emailed link (verification code, invitation) and the OAuth callback
       * fallback is built from `FRONTEND_URL`; unset, they point at the local-dev fallback
       * `DEFAULT_FRONTEND_URL` (http://localhost:5173). Production requires it, over https.
       */
      if (data.NODE_ENV !== 'production') {
        return true;
      }
      if (!data.FRONTEND_URL) {
        return false;
      }
      try {
        return new URL(data.FRONTEND_URL).protocol === 'https:';
      } catch {
        return false;
      }
    },
    {
      message:
        'FRONTEND_URL must be set to an https URL in production (emailed links and the OAuth callback are built from it).',
      path: ['FRONTEND_URL'],
    },
  )
  .refine(
    (data) => {
      /**
       * The tracked-link base (TL11) is optional everywhere; when production sets it, it must be
       * https — a person's tap would otherwise leave Instagram over plaintext.
       */
      if (data.NODE_ENV !== 'production' || !data.LINK_REDIRECT_BASE_URL) {
        return true;
      }
      try {
        return new URL(data.LINK_REDIRECT_BASE_URL).protocol === 'https:';
      } catch {
        return false;
      }
    },
    {
      message: 'LINK_REDIRECT_BASE_URL, when set in production, must be an https URL.',
      path: ['LINK_REDIRECT_BASE_URL'],
    },
  )
  .refine(
    (data) =>
      /**
       * Uploads (avatars, logos, organization files) and personal-data exports store their files
       * in object storage; without a bucket and region both fail at use instead of at boot.
       */
      data.NODE_ENV !== 'production' || (Boolean(data.S3_BUCKET) && Boolean(data.S3_REGION)),
    {
      message:
        'S3_BUCKET and S3_REGION must be set in production (uploads and personal-data exports store files there).',
      path: ['S3_BUCKET'],
    },
  )
  .refine(
    (data) =>
      /**
       * The two halves of a storage credential: set together, or neither (the AWS SDK then uses
       * its default credential chain). One alone always signs requests that S3 rejects.
       */
      (data.S3_ACCESS_KEY_ID === undefined) === (data.S3_SECRET_ACCESS_KEY === undefined),
    {
      message:
        'S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are set together or not at all (unset, the AWS SDK default credential chain applies).',
      path: ['S3_ACCESS_KEY_ID'],
    },
  )
  .refine(
    (data) =>
      /**
       * Email codes and invitations are sent through Resend. Without a key the
       * mail worker never starts and every one of those mails waits in the outbox forever.
       */
      data.NODE_ENV !== 'production' || Boolean(data.RESEND_API_KEY),
    {
      message:
        'RESEND_API_KEY must be set in production (email codes and invitations are sent through it).',
      path: ['RESEND_API_KEY'],
    },
  )
  .refine((data) => isValidProductionWebauthnRelyingPartyId(data), {
    message:
      'WEBAUTHN_RP_ID, when set in production, must be a bare hostname that the FRONTEND_URL host equals or sits under (every passkey is bound to it).',
    path: ['WEBAUTHN_RP_ID'],
  })
  .refine(
    (data) => {
      const origins = data.ALLOWED_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
      // A literal `*` would make CORS reflect any origin and silently defeat the
      // session-cookie Origin/Referer checks — never allow it as an entry.
      if (origins.includes('*')) {
        return false;
      }
      // sec-r4-C1: production requires absolute https origins — plaintext http origins would weaken
      // the session-cookie Origin defense on a deployed environment.
      if (data.NODE_ENV !== 'production') {
        return true;
      }
      // In production every origin must be an absolute https:// URL.
      // Plaintext http origins would let cross-site requests ride over an
      // unencrypted channel and weaken the cookie-origin defenses that compare
      // against this allowlist.
      // sec-M9: ALSO reject entries that don't round-trip — a config that includes
      // userinfo (`https://attacker@allowed.com`), trailing slash, or any path is
      // an operator footgun: the runtime compares against browser-supplied `Origin`
      // (which strips all of these), so the entry silently never matches and the
      // origin gate fails closed against all requests instead of permitting the
      // intended host.
      return origins.every((origin) => {
        try {
          const parsed = new URL(origin);
          if (parsed.protocol !== 'https:') return false;
          if (parsed.username !== '' || parsed.password !== '') return false;
          if (parsed.pathname !== '' && parsed.pathname !== '/') return false;
          if (parsed.search !== '' || parsed.hash !== '') return false;
          // Round-trip check: parsed.origin canonicalises away trailing slashes;
          // require the input already match the canonical form so config drift is
          // surfaced loudly rather than silently broken.
          return parsed.origin === origin;
        } catch {
          return false;
        }
      });
    },
    {
      message:
        'ALLOWED_ORIGINS must not contain `*`; in production every entry must be an absolute https:// origin without userinfo, path, query, fragment, or trailing slash.',
      path: ['ALLOWED_ORIGINS'],
    },
  )
  .refine(
    (data) => {
      // When Resend is configured, EMAIL_FROM_ADDRESS must be set explicitly. There is no
      // hardcoded sender fallback: a default `from` on an unverified domain is silently
      // rejected by Resend, so auth mail (email codes, verification, invitations) never arrives.
      if (!data.RESEND_API_KEY) {
        return true;
      }
      return Boolean(data.EMAIL_FROM_ADDRESS);
    },
    {
      message: 'EMAIL_FROM_ADDRESS is required when RESEND_API_KEY is set.',
      path: ['EMAIL_FROM_ADDRESS'],
    },
  )
  .refine(
    (data) => {
      // sec-B finding #19: when Stripe is configured, EMAIL_FROM_ADDRESS must be set.
      // `buildStripeCustomerEmail` derives the customer-email domain from this value;
      // a missing setting previously fell back to `billing+<id>@invalid`, sending
      // Stripe receipts/dunning/refund notifications to a reserved-TLD address that
      // bounces permanently. Mirrors the Resend pairing above.
      if (!data.STRIPE_SECRET_KEY) {
        return true;
      }
      return Boolean(data.EMAIL_FROM_ADDRESS);
    },
    {
      message:
        'EMAIL_FROM_ADDRESS is required when STRIPE_SECRET_KEY is set — Stripe customer emails are derived from this address.',
      path: ['EMAIL_FROM_ADDRESS'],
    },
  )
  .refine((data) => data.COOKIE_SAMESITE !== 'none' || data.COOKIE_SECURE === true, {
    message:
      'COOKIE_SAMESITE=none requires COOKIE_SECURE=true — browsers reject a cross-site cookie without the Secure attribute.',
    path: ['COOKIE_SAMESITE'],
  })
  .refine(
    (data) => !data.OAUTH_GOOGLE_CLIENT_ID || Boolean(data.OAUTH_GOOGLE_REDIRECT_URI?.trim()),
    {
      // The fallback in google-oauth.provider.ts builds `${FRONTEND_URL}/callback/google` (the
      // SPA's provider-specific OAuth landing page, which forwards code+state to this API's
      // callback route). The value must match the provider-console registration exactly, so
      // require it whenever the provider is configured — a loud boot failure beats a silently
      // wrong redirect that only surfaces as a provider-side `redirect_uri_mismatch`.
      message:
        "OAUTH_GOOGLE_REDIRECT_URI is required when OAUTH_GOOGLE_CLIENT_ID is set — it must match the Google Cloud Console entry exactly and point at the SPA's /callback/google page (e.g. https://app.example.com/callback/google).",
      path: ['OAUTH_GOOGLE_REDIRECT_URI'],
    },
  )
  .refine(
    (data) => {
      const appleKeys = [
        data.OAUTH_APPLE_CLIENT_ID,
        data.OAUTH_APPLE_TEAM_ID,
        data.OAUTH_APPLE_KEY_ID,
        data.OAUTH_APPLE_PRIVATE_KEY,
        data.OAUTH_APPLE_REDIRECT_URI,
      ];
      const setCount = appleKeys.filter((value) => Boolean(value?.trim())).length;
      return setCount === 0 || setCount === appleKeys.length;
    },
    {
      // A half-configured Apple sign-in fails at the first swap (no key to sign the client secret,
      // or Apple's `redirect_uri_mismatch`); refuse it at boot instead.
      message:
        'Sign in with Apple needs all five of OAUTH_APPLE_CLIENT_ID, OAUTH_APPLE_TEAM_ID, OAUTH_APPLE_KEY_ID, OAUTH_APPLE_PRIVATE_KEY and OAUTH_APPLE_REDIRECT_URI, or none. OAUTH_APPLE_REDIRECT_URI is the public URL of POST /api/v1/auth/oauth/apple/callback (e.g. https://api.example.com/api/v1/auth/oauth/apple/callback), registered on the Apple Services ID.',
      path: ['OAUTH_APPLE_CLIENT_ID'],
    },
  )
  .refine(
    (data) => {
      // `none` makes the Origin allowlist the primary CSRF control on the cookie-session route,
      // so it must be trustworthy in EVERY environment — not only where NODE_ENV says production.
      // The existing https rule below is production-gated, and a cross-site deployment need not be
      // NODE_ENV=production to be internet-facing.
      if (data.COOKIE_SAMESITE !== 'none') {
        return true;
      }
      return data.ALLOWED_ORIGINS.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
        .every((origin) => {
          try {
            return new URL(origin).protocol === 'https:';
          } catch {
            return false;
          }
        });
    },
    {
      message:
        'COOKIE_SAMESITE=none requires every ALLOWED_ORIGINS entry to be an absolute https:// origin — the Origin allowlist is the primary CSRF control once the session cookie is cross-site.',
      path: ['ALLOWED_ORIGINS'],
    },
  )
  .refine(
    (data) => {
      // sec-r4-C2: in production, session + CSRF cookies must carry the Secure attribute so they
      // are never transmitted over plaintext HTTP. COOKIE_SECURE=false is only valid for local
      // plaintext loops (development).
      if (data.NODE_ENV !== 'production') {
        return true;
      }
      return data.COOKIE_SECURE === true;
    },
    {
      message: 'COOKIE_SECURE must be true in production (cookies sent over HTTPS only).',
      path: ['COOKIE_SECURE'],
    },
  )
  // A socket that goes quiet while its handler waits for a pooled connection and then for Stripe
  // must not be cut before the handler can answer (with a 503 + Retry-After, at worst).
  .refine(
    (data) =>
      !data.FASTIFY_CONNECTION_TIMEOUT_MS ||
      data.FASTIFY_CONNECTION_TIMEOUT_MS >=
        data.DATABASE_POOL_ACQUIRE_TIMEOUT_MS + data.STRIPE_HTTP_TIMEOUT_MS,
    {
      message:
        'FASTIFY_CONNECTION_TIMEOUT_MS is a socket inactivity timeout: unset it (or 0), or make it at least DATABASE_POOL_ACQUIRE_TIMEOUT_MS + STRIPE_HTTP_TIMEOUT_MS so a handler waiting on the pool and Stripe can still answer.',
      path: ['FASTIFY_CONNECTION_TIMEOUT_MS'],
    },
  )
  // ── Category-B environment constraints for the policy flags ────────────────
  // Runtime code no longer compares NODE_ENV; these refines are the single place that keeps a
  // security-critical flag from being overridden to an unsafe value in the wrong environment.
  .refine((data) => data.NODE_ENV !== 'production' || data.SENTRY_DSN !== undefined, {
    message:
      'SENTRY_DSN must be set in production (without it every error, final job failure and alert is dropped silently).',
    path: ['SENTRY_DSN'],
  })
  .refine((data) => !refusesTestSwitches(data) || data.CAPTCHA_BYPASS_ALLOWED === false, {
    message:
      'CAPTCHA_BYPASS_ALLOWED must be false in production and on every hosted deploy (captcha bypass is a dev/test affordance only).',
    path: ['CAPTCHA_BYPASS_ALLOWED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.CAPTCHA_FAIL_OPEN === false, {
    message:
      'CAPTCHA_FAIL_OPEN must be false in production (a Turnstile outage must not switch captcha off).',
    path: ['CAPTCHA_FAIL_OPEN'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.SESSION_ORIGIN_CSRF_REQUIRED === true, {
    message:
      'SESSION_ORIGIN_CSRF_REQUIRED must be true in production (CSRF double-submit is required when the Origin header is absent).',
    path: ['SESSION_ORIGIN_CSRF_REQUIRED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.WEBHOOK_ALLOWLIST_REQUIRED === true, {
    message:
      'WEBHOOK_ALLOWLIST_REQUIRED must be true in production (an empty webhook allowlist would open an SSRF hole).',
    path: ['WEBHOOK_ALLOWLIST_REQUIRED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.METRICS_AUTH_REQUIRED === true, {
    message:
      'METRICS_AUTH_REQUIRED must be true in production (the worker /metrics endpoint must require a bearer token).',
    path: ['METRICS_AUTH_REQUIRED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.BLOCK_DISPOSABLE_EMAIL === true, {
    message:
      'BLOCK_DISPOSABLE_EMAIL must be true in production (disposable/temporary email domains are rejected on signup — the relaxed false is a dev/test affordance only).',
    path: ['BLOCK_DISPOSABLE_EMAIL'],
  })
  // Boot-time safety checks: each must stay enforced in production (former isHostedDeployment gate).
  .refine((data) => data.NODE_ENV !== 'production' || data.DATABASE_TLS_ENFORCED === true, {
    message:
      'DATABASE_TLS_ENFORCED must be true in production (the Postgres server certificate must be verified).',
    path: ['DATABASE_TLS_ENFORCED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.DATABASE_RLS_SAFETY_ENFORCED === true, {
    message:
      'DATABASE_RLS_SAFETY_ENFORCED must be true in production (a superuser/BYPASSRLS role silently disables tenant RLS).',
    path: ['DATABASE_RLS_SAFETY_ENFORCED'],
  })
  .refine(
    (data) => data.NODE_ENV !== 'production' || data.DATABASE_CONNECTION_BUDGET_ENFORCED === true,
    {
      message:
        'DATABASE_CONNECTION_BUDGET_ENFORCED must be true in production (deployment replica counts are required to validate the Postgres connection budget).',
      path: ['DATABASE_CONNECTION_BUDGET_ENFORCED'],
    },
  )
  .refine((data) => data.NODE_ENV !== 'production' || data.REDIS_TLS_ENFORCED === true, {
    message:
      'REDIS_TLS_ENFORCED must be true in production (plaintext redis:// to a public host must fail closed).',
    path: ['REDIS_TLS_ENFORCED'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || data.TRUST_PROXY_REQUIRED === true, {
    message:
      'TRUST_PROXY_REQUIRED must be true in production (without a trusted proxy hop every client collapses to the proxy IP).',
    path: ['TRUST_PROXY_REQUIRED'],
  })
  // D-6: a /0 in the TRUST_PROXY address list trusts every peer — the bare `true` the field refuses.
  .refine(
    (data) => data.NODE_ENV !== 'production' || !trustProxyTrustsEveryAddress(data.TRUST_PROXY),
    {
      message:
        'TRUST_PROXY must not trust every address in production (a /0 CIDR lets any client set X-Forwarded-For); list the proxy addresses.',
      path: ['TRUST_PROXY'],
    },
  )
  .refine(
    (data) =>
      data.OPS_ADMIN_TOKEN === undefined || data.OPS_ADMIN_TOKEN !== data.METRICS_SCRAPE_TOKEN,
    {
      message:
        'OPS_ADMIN_TOKEN must differ from METRICS_SCRAPE_TOKEN (the scrape token is shared with scrapers and must not authorize operator writes).',
      path: ['OPS_ADMIN_TOKEN'],
    },
  )
  .refine((data) => !refusesTestSwitches(data) || data.TEST_MODE === false, {
    message:
      'TEST_MODE must be false in production and on every hosted deploy (HOSTED_DEPLOYMENT=true) — it gates test-only affordances, such as the sign-in code echo, that must never be reachable on a deployed runtime.',
    path: ['TEST_MODE'],
  })
  .refine((data) => !data.HOSTED_DEPLOYMENT || data.NODE_ENV !== 'local', {
    message:
      "HOSTED_DEPLOYMENT=true names a deploy, so NODE_ENV must be a deploy target ('development' or 'production'), not 'local'.",
    path: ['HOSTED_DEPLOYMENT'],
  })
  .refine(
    (data) =>
      data.AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED ||
      (!data.HOSTED_DEPLOYMENT && (data.NODE_ENV === 'local' || data.NODE_ENV === 'development')),
    {
      message:
        "AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED may only be false on the 'local' or 'development' targets off a hosted deploy — a local machine or a CI runner (it is the anti-mail-bomb spacing on send-code, so a deployed runtime must keep it on). Stated as an allowlist rather than a not-production test so a target added to the enum later is refused by default.",
      path: ['AUTH_EMAIL_CODE_RESEND_COOLDOWN_ENABLED'],
    },
  )
  .refine(
    (data) =>
      !data.MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED ||
      (!data.HOSTED_DEPLOYMENT && (data.NODE_ENV === 'local' || data.NODE_ENV === 'development')),
    {
      message:
        "MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED may only be true on the 'local' or 'development' targets off a hosted deploy — a local machine or a CI runner (it returns the raw invitation accept token in the add-member and resend answers, so a deployed runtime must deliver it only through the email). Stated as an allowlist rather than a not-production test so a target added to the enum later is refused by default.",
      path: ['MEMBERSHIP_INVITATION_TOKEN_ECHO_ENABLED'],
    },
  )
  .refine(
    (data) =>
      !data.MAIL_RESERVED_DOMAIN_SKIP_ENABLED ||
      data.NODE_ENV === 'local' ||
      data.NODE_ENV === 'development',
    {
      message:
        "MAIL_RESERVED_DOMAIN_SKIP_ENABLED may only be true on the 'local' or 'development' targets (it drops recipients before Resend, so a deployed production runtime must hand every one to Resend). Stated as an allowlist rather than a not-production test so a target added to the enum later is refused by default.",
      path: ['MAIL_RESERVED_DOMAIN_SKIP_ENABLED'],
    },
  )
  .refine((data) => data.NODE_ENV !== 'production' || data.REDIS_READY_CHECK_ENABLED === true, {
    message:
      'REDIS_READY_CHECK_ENABLED must be true in production (the ready-check must stay on outside the test harness).',
    path: ['REDIS_READY_CHECK_ENABLED'],
  })
  .refine((data) => !refusesTestSwitches(data) || data.RATE_LIMIT_RELAXED_CAPS === false, {
    message:
      'RATE_LIMIT_RELAXED_CAPS must be false in production and on every hosted deploy (credential-stuffing rate caps must stay tight).',
    path: ['RATE_LIMIT_RELAXED_CAPS'],
  })
  .refine(
    (data) => !refusesTestSwitches(data) || data.RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED === false,
    {
      message:
        'RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED must be false in production and on every hosted deploy (a stray RUN_REDIS_TESTS=0 must never downgrade the Redis limiter to per-process counting).',
      path: ['RATE_LIMIT_IN_MEMORY_FALLBACK_ALLOWED'],
    },
  )
  .refine(
    (data) => {
      // audit-#L1: the suite ships a static, PUBLICLY-COMMITTED RSA keypair (src/tests/setup.ts).
      // It must never sign or verify real tokens — reject it by base64-body fingerprint so a stray
      // copy-paste of the test key into a production secret fails closed at boot instead of silently
      // issuing forgeable tokens. Non-production (incl. the test harness running as `development`)
      // is unaffected. Rotate: recompute fingerprints via
      //   node -e "require('crypto');..." over src/tests/setup.ts and update FORBIDDEN_TEST_JWT_KEY_FINGERPRINTS.
      // H-10: refused on every hosted deploy (HOSTED_DEPLOYMENT), not only production — a hosted
      // development API signing with a public key mints tokens anyone can forge for it.
      if (!refusesTestSwitches(data)) {
        return true;
      }
      return !(
        containsForbiddenTestJwtKey(data.JWT_PRIVATE_KEY) ||
        containsForbiddenTestJwtKey(data.JWT_PUBLIC_KEY)
      );
    },
    {
      message:
        'JWT_PRIVATE_KEY / JWT_PUBLIC_KEY must not be the committed test keypair (src/tests/setup.ts) in production or on any hosted deploy — generate a fresh RSA keypair for the environment.',
      path: ['JWT_PRIVATE_KEY'],
    },
  )
  .refine(
    (data) => {
      // sec-UP10: presigned PUT has no client-side min-size enforcement, so a
      // zero-byte upload can occupy a row + presigned slot until the sweeper
      // reclaims it. Presigned POST policy carries `content-length-range` that
      // S3 evaluates at upload time, rejecting empty/oversized bodies before
      // they cost anything. Force POST in production; PUT remains available
      // for non-prod testing.
      if (data.NODE_ENV !== 'production') {
        return true;
      }
      return data.UPLOAD_USE_PRESIGNED_POST === true;
    },
    {
      message:
        'UPLOAD_USE_PRESIGNED_POST must be true in production (PUT fallback has no min-size enforcement).',
      path: ['UPLOAD_USE_PRESIGNED_POST'],
    },
  )
  .refine(
    (data) => {
      // sec-C11: ENABLE_RESPONSE_ENCRYPTION must be paired with a key source —
      // either the single RESPONSE_ENCRYPTION_KEY or a RESPONSE_ENCRYPTION_KEYS
      // keyring (for kid-based rotation). Other pairings (METRICS_ENABLED,
      // CAPTCHA_*) enforce this at the schema; this one was previously enforced
      // at `buildApp()` runtime, so a deploy without the key would crash on
      // first request instead of failing config validation at boot. The deeper
      // "keyring contains the current version" check lives in the resolver
      // (resolveActiveResponseEncryptionKey), which also runs at boot.
      if (!data.ENABLE_RESPONSE_ENCRYPTION) return true;
      const hasSingleKey =
        typeof data.RESPONSE_ENCRYPTION_KEY === 'string' && data.RESPONSE_ENCRYPTION_KEY.length > 0;
      const hasKeyring =
        typeof data.RESPONSE_ENCRYPTION_KEYS === 'string' &&
        data.RESPONSE_ENCRYPTION_KEYS.length > 0;
      return hasSingleKey || hasKeyring;
    },
    {
      message:
        'RESPONSE_ENCRYPTION_KEY (64 hex chars / 32 bytes for AES-256) or a RESPONSE_ENCRYPTION_KEYS keyring is required when ENABLE_RESPONSE_ENCRYPTION=true.',
      path: ['RESPONSE_ENCRYPTION_KEY'],
    },
  )
  .refine(
    (data) => data.DATABASE_WORKER_LOCK_TIMEOUT_MS < data.DATABASE_WORKER_STATEMENT_TIMEOUT_MS,
    {
      message:
        'DATABASE_WORKER_LOCK_TIMEOUT_MS must be < DATABASE_WORKER_STATEMENT_TIMEOUT_MS. statement_timeout includes time spent waiting for a lock, so an equal or larger lock timeout never fires and the worker lock wait is effectively unbounded.',
      path: ['DATABASE_WORKER_LOCK_TIMEOUT_MS'],
    },
  )
  .refine(
    (data) => {
      // statement_timeout measures TOTAL statement duration, lock wait included. So a
      // lock_timeout at or above it never fires — the statement timeout cuts the statement short
      // first and the lock bound is inert, silently restoring the unbounded-wait behaviour this
      // setting exists to prevent. 0 means "no statement timeout", so there is nothing to bound
      // against.
      if (data.DATABASE_HTTP_STATEMENT_TIMEOUT_MS === 0) {
        return true;
      }
      return data.DATABASE_LOCK_TIMEOUT_MS < data.DATABASE_HTTP_STATEMENT_TIMEOUT_MS;
    },
    {
      message:
        'DATABASE_LOCK_TIMEOUT_MS must be < DATABASE_HTTP_STATEMENT_TIMEOUT_MS (or the statement timeout must be 0). statement_timeout includes time spent waiting for a lock, so an equal or larger lock timeout never fires and the lock wait is effectively unbounded again.',
      path: ['DATABASE_LOCK_TIMEOUT_MS'],
    },
  )
  .refine(
    (data) => {
      // PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS is the Redis lock held while a permission
      // cache miss triggers a DB recompute. If the HTTP statement timeout exceeds the lock TTL,
      // the lock can expire before the DB query finishes, causing concurrent waiters to bypass
      // the stampede guard and all hit the database simultaneously.
      // 0 means "no statement timeout" — in that case we cannot enforce a bound.
      if (data.DATABASE_HTTP_STATEMENT_TIMEOUT_MS === 0) {
        return true;
      }
      return (
        data.DATABASE_HTTP_STATEMENT_TIMEOUT_MS <
        PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS * 1_000
      );
    },
    {
      message: `DATABASE_HTTP_STATEMENT_TIMEOUT_MS must be < ${PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS * 1_000} (PERMISSION_CACHE_RECOMPUTE_LOCK_TTL_SECONDS × 1000) or 0 (disabled). A longer timeout allows the recompute lock to expire mid-query, defeating the cache stampede guard.`,
      path: ['DATABASE_HTTP_STATEMENT_TIMEOUT_MS'],
    },
  )
  // sec-B6: Stripe secret key, when set, must carry a valid mode prefix
  // (`sk_test_` or `sk_live_`). A garbled value fails every Stripe API
  // call; fail closed at boot instead of at the first subscription.
  .refine(
    (data) =>
      data.STRIPE_SECRET_KEY === undefined ||
      data.STRIPE_SECRET_KEY.startsWith('sk_test_') ||
      data.STRIPE_SECRET_KEY.startsWith('sk_live_') ||
      // Restricted test keys (Dashboard sandbox / restricted API keys).
      data.STRIPE_SECRET_KEY.startsWith('rk_test_') ||
      data.STRIPE_SECRET_KEY.startsWith('rkcs_test_'),
    {
      message:
        'STRIPE_SECRET_KEY must begin with `sk_test_` / `sk_live_` (API key) or `rk_test_` / `rkcs_test_` (restricted sandbox key).',
      path: ['STRIPE_SECRET_KEY'],
    },
  )
  // sec-B6 + sec-new-B3: Stripe webhook secret, when set, must carry the `whsec_` prefix.
  // A wrong value fails every HMAC and silently freezes subscription state
  // (no past-due / cancellation events reach the DB) until Stripe disables
  // the endpoint after ~3 days.
  // sec-new-B3: accepts a comma-separated list for zero-downtime key rotation
  // (e.g. `whsec_old,whsec_new`); every segment must start with `whsec_`.
  // Trailing commas and whitespace around segments are ignored so copy-paste
  // errors from the Stripe Dashboard do not brick the webhook at boot.
  .refine(
    (data) => {
      if (data.STRIPE_WEBHOOK_SECRET === undefined) return true;
      const segments = data.STRIPE_WEBHOOK_SECRET.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return segments.length > 0 && segments.every((s) => s.startsWith('whsec_'));
    },
    {
      message:
        'STRIPE_WEBHOOK_SECRET must be a `whsec_`-prefixed value or a comma-separated list of `whsec_`-prefixed values (Stripe webhook secret format).',
      path: ['STRIPE_WEBHOOK_SECRET'],
    },
  )
  // sec-B6: In production, the Stripe secret key must be a live key
  // (`sk_live_*`). A test key in production silently fails every webhook
  // signature check and accepts no real payments.
  .refine(
    (data) => {
      if (data.NODE_ENV !== 'production') return true;
      if (data.STRIPE_SECRET_KEY === undefined) return true;
      return data.STRIPE_SECRET_KEY.startsWith('sk_live_');
    },
    {
      message:
        'In production, STRIPE_SECRET_KEY must be a live-mode key (`sk_live_*`). Test-mode keys silently fail every webhook HMAC and accept no real payments.',
      path: ['STRIPE_SECRET_KEY'],
    },
  )
  // sec-B5: production refuses to boot without Stripe. With no secret key the billing domain
  // records every subscription locally and never charges anyone (a paid plan's seats for free);
  // with no webhook secret the webhook route refuses every Stripe event, so renewals, failed
  // payments and cancellations never reach a subscription. Both keys are required (non-empty) in
  // production — one refine per key, so the error names the missing one. Outside production both
  // stay optional: a developer's machine, CI and the load-test rig run without a payment provider.
  // feat-instagram-dm-sending SN7, S18: production may send only with its own environment id (the
  // database's row must match it) and its own BullMQ Redis (sized for the send queues' delayed
  // jobs). Outside production both stay optional: a developer's machine sends on REDIS_URL.
  .refine(
    (data) =>
      data.NODE_ENV !== 'production' ||
      !data.SENDING_ENABLED ||
      Boolean(data.SENDING_ENVIRONMENT_ID),
    {
      message:
        "SENDING_ENVIRONMENT_ID must be set in production while SENDING_ENABLED is on — it must equal the database's app.sending_states.environment_id, so a restored copy never sends.",
      path: ['SENDING_ENVIRONMENT_ID'],
    },
  )
  .refine(
    (data) =>
      data.NODE_ENV !== 'production' || !data.SENDING_ENABLED || Boolean(data.REDIS_BULLMQ_URL),
    {
      message:
        'REDIS_BULLMQ_URL must be set in production while SENDING_ENABLED is on — the send queues need their own BullMQ Redis (S18).',
      path: ['REDIS_BULLMQ_URL'],
    },
  )
  .refine((data) => data.NODE_ENV !== 'production' || Boolean(data.STRIPE_SECRET_KEY), {
    message:
      'STRIPE_SECRET_KEY must be set in production (the live `sk_live_` key) — without it subscriptions are recorded locally and never charged.',
    path: ['STRIPE_SECRET_KEY'],
  })
  .refine((data) => data.NODE_ENV !== 'production' || Boolean(data.STRIPE_WEBHOOK_SECRET), {
    message:
      'STRIPE_WEBHOOK_SECRET must be set in production (the `whsec_` signing secret of the production webhook endpoint) — without it every Stripe event is refused and subscription state never updates.',
    path: ['STRIPE_WEBHOOK_SECRET'],
  })
  // audit #8: the RS256 signing keys were validated only by `min(1)`. A truncated PEM, a
  // non-RSA key, or an accidental sub-2048-bit key passed boot and either failed opaquely at
  // first sign/verify or (weak-but-valid) issued practically-forgeable tokens. Assert real RSA
  // PEMs of adequate modulus in DEPLOYED runtimes (production) — mirroring the entropy
  // floor already gated on SECRETS_ENCRYPTION_KEY. local/development/test use ephemeral keys.
  .refine(
    (data) =>
      data.NODE_ENV !== 'production' ||
      isStrongRsaPem({ pem: data.JWT_PRIVATE_KEY, kind: 'private' }),
    {
      message: `JWT_PRIVATE_KEY must be a valid RSA private-key PEM of at least ${MIN_JWT_RSA_MODULUS_BITS} bits.`,
      path: ['JWT_PRIVATE_KEY'],
    },
  )
  .refine(
    (data) =>
      data.NODE_ENV !== 'production' ||
      isStrongRsaPem({ pem: data.JWT_PUBLIC_KEY, kind: 'public' }),
    {
      message: `JWT_PUBLIC_KEY must be a valid RSA public-key PEM of at least ${MIN_JWT_RSA_MODULUS_BITS} bits.`,
      path: ['JWT_PUBLIC_KEY'],
    },
  )
  // audit #7: the Scalar API reference UI (GET /reference) mounts with no auth pre-handler and
  // no environment restriction. Exposing the full internal API contract unauthenticated in
  // production is a recon aid (and relaxes CSP on that subtree). Refuse to enable it in
  // production unless an operator explicitly opts in via API_REFERENCE_ALLOW_PRODUCTION=true.
  .refine(
    (data) =>
      !(
        data.NODE_ENV === 'production' &&
        data.ENABLE_API_REFERENCE &&
        !data.API_REFERENCE_ALLOW_PRODUCTION
      ),
    {
      message:
        'ENABLE_API_REFERENCE=true is not permitted in production (the /reference UI is unauthenticated and exposes the full API contract). Set API_REFERENCE_ALLOW_PRODUCTION=true to override deliberately.',
      path: ['ENABLE_API_REFERENCE'],
    },
  )
  // re-audit A1: the Bull-Board queue dashboard (/admin/queues) is SUPER_ADMIN-gated at runtime,
  // but unlike /reference it had no boot-time guard — so its protection rested entirely on a single
  // preHandler wiring. Refuse to enable it in production unless an operator explicitly opts in via
  // QUEUE_DASHBOARD_ALLOW_PRODUCTION=true (defense-in-depth safety net, mirroring ENABLE_API_REFERENCE).
  .refine(
    (data) =>
      !(
        data.NODE_ENV === 'production' &&
        data.ENABLE_QUEUE_DASHBOARD &&
        !data.QUEUE_DASHBOARD_ALLOW_PRODUCTION
      ),
    {
      message:
        'ENABLE_QUEUE_DASHBOARD=true is not permitted in production (the Bull-Board dashboard exposes job payloads and destructive job operations). Set QUEUE_DASHBOARD_ALLOW_PRODUCTION=true to override deliberately.',
      path: ['ENABLE_QUEUE_DASHBOARD'],
    },
  );

/**
 * Registry of variables migrated to the explicit {@link EnvVarSpec} manifest — each declared once
 * with its allowed-values summary + description, the Zod field derived from it. Grows section by
 * section (spread each `*_VARS` group here); `pnpm env:catalog` and the registry-coverage gate read
 * it. Not yet the whole schema — coverage ratchets up via `tooling/env-registry/coverage-budget.json`.
 */
export const ENV_VAR_REGISTRY: Readonly<Record<string, EnvVarSpec>> = {
  ...SERVER_VARS,
  ...BILLING_POLICY_VARS,
  ...PASSWORD_ROUTE_VARS,
  ...META_VARS,
  ...SENDING_VARS,
  ...DIRECT_MESSAGE_ENGINE_STEP_VARS,
  ...INSTAGRAM_CANARY_VARS,
  ...TEST_HARNESS_VARS,
};

/** Ordered list of env var names from the schema (for .env.example sync and scripts). */
export const envSchemaKeys = Object.keys(envSchemaBase.shape) as (keyof z.infer<
  typeof envSchema
>)[];

/**
 * Serialize a parsed Zod default to the exact string form stored in `.env.example`.
 *
 * @remarks
 * Never `String(object)` — that yields `"[object Object]"` (Sonar S6551). Scalars use `String`;
 * arrays keep the historical `String(array)` shape (`''` for `[]`, comma-join otherwise) so
 * env-catalog / github:sync exact-match defaults stay stable; objects are JSON-serialized; and
 * unrepresentable values (`null`/`undefined`/symbol/function) return `undefined` so the caller
 * omits the key rather than storing a garbage default.
 */
export function formatEnvSchemaDefault(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  if (Array.isArray(value)) return value.length === 0 ? '' : value.map(String).join(',');
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  return undefined;
}

/**
 * Resolved default value — stringified — for every schema key that HAS one, keyed by env var name.
 *
 * @remarks
 * Built with Zod's public `safeParse(undefined)` — the exact default-resolution the runtime applies
 * at boot, and the same technique {@link envSchemaRequiredKeys} uses — so it never touches Zod
 * internals and degrades safely: a key that resolves to `undefined` (optional-without-default) or
 * fails to parse (required) is simply ABSENT from the map. Values are post-transform and stringified
 * (`booleanString('false')` → `'false'`, `.default(3000)` → `'3000'`, `.default('info')` → `'info'`).
 *
 * Consumed by `pnpm github:sync` (`tooling/setup/github/sync-github-environments.ts`): a variable
 * whose local value string-equals this default is NOT pushed to the GitHub Environment and is pruned
 * if already present — an unset variable falls back to exactly this value at boot, so storing it is
 * redundant. The match is exact-string and therefore conservative: a semantically-equivalent but
 * differently-written value (`'1'` for a boolean, `'3000.0'` for a number) does NOT match and is
 * kept as an override, so the tool can never wrongly drop a real override.
 */
export const envSchemaDefaults: Readonly<Record<string, string>> = (() => {
  const defaults: Record<string, string> = {};
  for (const [key, schema] of Object.entries(envSchemaBase.shape)) {
    const parsed = (schema as z.ZodType).safeParse(undefined);
    if (parsed.success) {
      const formatted = formatEnvSchemaDefault(parsed.data);
      if (formatted !== undefined) defaults[key] = formatted;
    }
  }
  return defaults;
})();

/**
 * Keys whose schema entry has no default and is not marked `.optional()`. These must
 * always be present at runtime — the app Zod-rejects on first request otherwise.
 *
 * Used by `tooling/setup/github/validate-environment-runtime.ts` to assert deploy-target secrets
 * against the schema instead of treating every uncommented `.env.example` line as
 * required (which would also flag optional integrations like Stripe / OAuth / S3).
 */
export const envSchemaRequiredKeys: readonly string[] = Object.entries(envSchemaBase.shape)
  .filter(([, schema]) => !(schema as z.ZodType).safeParse(undefined).success)
  .map(([key]) => key);

/**
 * Keys that are syntactically optional in the schema but become effectively required
 * under common runtime conditions enforced by `.refine()` clauses. Tooling surfaces
 * these as warnings (not hard errors) since they depend on other flag values that
 * deploy validators cannot inspect directly (GitHub only exposes secret *names*).
 */
export const envSchemaConditionallyRequiredKeys: ReadonlyArray<{
  readonly key: string;
  readonly condition: string;
}> = [
  {
    key: 'METRICS_SCRAPE_TOKEN',
    condition: 'METRICS_ENABLED=true (schema default; explicit METRICS_ENABLED=false opts out)',
  },
  {
    key: 'CAPTCHA_SECRET',
    condition:
      'CAPTCHA_PROVIDER=turnstile (schema default is `disabled`; required in NODE_ENV=production)',
  },
  {
    key: 'EMAIL_FROM_ADDRESS',
    condition: 'RESEND_API_KEY is set, so always in production (no hardcoded sender fallback)',
  },
  { key: 'RESEND_API_KEY', condition: 'NODE_ENV=production (email codes, resets, invitations)' },
  { key: 'S3_BUCKET', condition: 'NODE_ENV=production (uploads and personal-data exports)' },
  { key: 'S3_REGION', condition: 'NODE_ENV=production (uploads and personal-data exports)' },
  {
    key: 'STRIPE_SECRET_KEY',
    condition: 'NODE_ENV=production, as a live sk_live_ key (subscriptions are charged through it)',
  },
  {
    key: 'STRIPE_WEBHOOK_SECRET',
    condition: 'NODE_ENV=production (Stripe events update subscription state through it)',
  },
  {
    key: 'SENDING_ENVIRONMENT_ID',
    condition: 'NODE_ENV=production and SENDING_ENABLED=true (a restored database never sends)',
  },
  {
    key: 'REDIS_BULLMQ_URL',
    condition:
      'NODE_ENV=production and SENDING_ENABLED=true (the send queues need their own Redis)',
  },
  {
    key: 'FRONTEND_URL',
    condition: 'NODE_ENV=production, as an https URL (emailed links and the OAuth callback use it)',
  },
];

/* ---------------------------------------------------------------------------
 * GitHub Secret vs Variable classification
 * ---------------------------------------------------------------------------
 *
 * The classification lives entirely in `.env.example`: every key sits under
 * either the "GitHub Secrets" half (pushed via `gh secret set`) or the
 * "GitHub Variables" half (pushed via `gh api .../variables`). `pnpm github:sync`
 * mirrors that structure into each missing `.env.<environment>`, and then
 * reads the same structure when pushing.
 *
 * When you add a new env var: add it to this schema AND to the correct half
 * of `.env.example`. The `be-env-schema-add` skill walks through which half +
 * sub-section to pick.
 * --------------------------------------------------------------------------- */
