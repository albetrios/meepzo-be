import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { CreateRateLimitOptions } from '@fastify/rate-limit';
import { env } from '@/shared/config/env.config.js';
import { getAuthenticatedActorId } from '@/shared/utils/http/request.util.js';
import { rateLimitIpKey } from '@/shared/utils/http/rate-limit-ip-key.util.js';
import { Sentry } from '@/infrastructure/observability/sentry/sentry.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { shouldEmitRateLimitTelemetry } from '@/shared/middlewares/rate-limit/rate-limit-telemetry-throttle.js';

/**
 * Per-route rate limit presets for high-risk endpoints.
 * Authenticated presets use hook `preHandler` so `keyGenerator` runs after `app.authenticate`.
 * Every IP fallback keys on {@link rateLimitIpKey} (IPv6 masked to its /64 — D-3).
 * @see https://github.com/fastify/fastify-rate-limit#custom-hook-example-usage-after-authentication
 */
function buildRateLimitKeyFromIpAddress(request: FastifyRequest): string {
  return `ip:${rateLimitIpKey(request.ip)}`;
}

/**
 * Shared `onExceeded` observer wired into every preset below so a throttled per-email / per-user /
 * per-organization request surfaces its bucket key. Emits the same structured `rate_limit.exceeded` warning
 * as the global limiter plus a warning-level Sentry breadcrumb for trace context. Observe-only — it
 * never changes throttling behavior. Matches the `onExceeded` signature `(request, key)`.
 *
 * `onExceeded`, not `onExceeding` — see the note on the global limiter's observer in
 * `rate-limit.middleware.ts`: `@fastify/rate-limit` calls `onExceeding` on every request it
 * ALLOWS, so these presets were reporting normal traffic as throttled and reporting nothing
 * when a caller was actually cut off.
 */
function recordRouteRateLimitExceeded(request: FastifyRequest, key: string): void {
  // Throttle the WARN + Sentry breadcrumb per key (see rate-limit-telemetry-throttle.ts) so a
  // hot per-user / per-organization bucket cannot flood logs and Sentry under load.
  if (!shouldEmitRateLimitTelemetry(key)) {
    return;
  }
  const url = request.routeOptions?.url ?? request.url;
  logger.warn({
    event: 'rate_limit.exceeded',
    ip: request.ip,
    method: request.method,
    url,
    key,
  });
  Sentry.addBreadcrumb({
    category: 'rate_limit',
    message: `Rate limit exceeded: ${key}`,
    level: 'warning',
    data: {
      method: request.method,
      url,
      ip: request.ip,
    },
  });
}

/**
 * Length of the SHA-256 hex prefix used as the per-email rate-limit bucket id (sec-re-11).
 * 16 hex chars (64 bits) is well clear of birthday collisions for the per-IP user-base
 * we'd realistically throttle in a 15-minute window, while keeping bucket keys short for
 * Redis. The full 64-char hash would also work; the trim is just hygiene.
 */
const RATE_LIMIT_EMAIL_HASH_PREFIX_LENGTH = 16;

/**
 * Derives a stable per-identity rate-limit key from the normalized email in the request body.
 * Falls back to the caller IP when no email is present (e.g. malformed body that still reaches
 * the limiter), so the bucket is never globally shared.
 *
 * sec-re-11: hash the email portion before embedding it in the key. The prior raw-email key
 * (`email:user@host.com`) was the literal value Redis stored, the value `recordRouteRateLimitExceeded`
 * logged via Pino, and the value the Sentry breadcrumb message interpolated. Pino's `redact.paths`
 * are exact-path so `key` was never matched; `redactSensitive` only catches URL/query-shaped
 * strings; the breadcrumb message isn't run through any redaction. Every credential-stuffing
 * campaign hitting the per-email cap therefore shipped its targeted addresses to BOTH Pino logs
 * AND Sentry breadcrumbs — a direct breach of the codebase's email redaction policy and the
 * restrictive Sentry data-collection posture (`dataCollection`, formerly `sendDefaultPii: false`).
 * Hashing the email keeps the bucket stable (deterministic per address) while making the
 * log/breadcrumb value an opaque identifier.
 */
function buildRateLimitKeyFromRequestBodyEmail(request: FastifyRequest): string {
  const body = request.body as { email?: unknown } | undefined;
  const rawEmail = body?.email;
  if (typeof rawEmail === 'string') {
    const normalizedEmail = rawEmail.trim().toLowerCase();
    if (normalizedEmail.length > 0) {
      const emailHashPrefix = createHash('sha256')
        .update(normalizedEmail)
        .digest('hex')
        .slice(0, RATE_LIMIT_EMAIL_HASH_PREFIX_LENGTH);
      return `email:${emailHashPrefix}`;
    }
  }
  return `ip:${rateLimitIpKey(request.ip)}`;
}

function buildRateLimitKeyFromAuthenticatedUserOrIpAddress(request: FastifyRequest): string {
  const auth = request.auth;
  const userId = auth && auth.kind === 'user' ? auth.userId : undefined;
  return userId ? `user:${userId}` : `ip:${rateLimitIpKey(request.ip)}`;
}

/**
 * Builds the organization-scoped rate-limit key, namespaced by the authenticated actor
 * (`organization:<id>:actor:<userId|apiKeyPublicId>`).
 *
 * Keying on organization + actor — rather than the organization alone — prevents
 * cross-tenant rate-limit exhaustion: an actor probing `/organizations/:victimOrgId/...`
 * can only ever consume its OWN bucket within that namespace, never the shared bucket of
 * the victim org's real members (audit #14). It also isolates one member from exhausting
 * the quota of other members in the same organization. Falls back to the actor alone (no
 * verified organization context yet) and finally to the caller IP for unauthenticated edge cases.
 */
function buildRateLimitKeyFromOrganizationActorOrIpAddress(request: FastifyRequest): string {
  // Resolve the actor via the principal union so an API-key caller keys on its key public id
  // (`actor:<apiKeyPublicId>`) instead of collapsing to `ip:` — the old `userId ?? apiKeyPublicId`
  // returned the empty-string user sentinel for API keys, defeating per-actor isolation.
  const actorId = request.auth ? getAuthenticatedActorId(request.auth) : undefined;
  // Prefer the signed `org` token claim (the active organization for both user and API-key principals) over
  // the claim-derived request decoration. Without this the
  // per-(organization, actor) bucket would collapse to per-actor post-flatten, so one actor's spend
  // in one organization would throttle them everywhere instead of isolating quota by active organization.
  const requestWithOrganization = request as FastifyRequest & {
    organizationId?: string | null;
  };
  const organizationPublicId =
    request.auth?.organizationPublicId ?? requestWithOrganization.organizationId;
  if (
    organizationPublicId !== undefined &&
    organizationPublicId !== null &&
    organizationPublicId.length > 0 &&
    actorId
  ) {
    return `organization:${organizationPublicId}:actor:${actorId}`;
  }
  if (actorId) {
    return `actor:${actorId}`;
  }
  return `ip:${rateLimitIpKey(request.ip)}`;
}

// Read from the validated env config: RATE_LIMIT_RELAXED_CAPS defaults false (hardened); development
// sets it true in `.env` and the test harness sets it true (loopback E2E + dev UX are not throttled),
// while a schema refine forbids overriding it to true in production so credential-stuffing protection stays on.
const RATE_LIMIT_CAPS_RELAXED = env.RATE_LIMIT_RELAXED_CAPS;

/**
 * Sensitive public endpoints use a tight cap in production so credentials cannot be brute-forced
 * from a single IPv4 rapidly. Lift the ceiling when RATE_LIMIT_RELAXED_CAPS is set (development/test)
 * so Playwright E2E and loopback integration suites do not trip Redis-backed 429s from parallel workers.
 */
const STRICT_PUBLIC_ROUTE_MAX_REQUESTS_PER_WINDOW = RATE_LIMIT_CAPS_RELAXED ? 5000 : 5;

/** Sensitive public auth-style endpoints — strict cap keyed by IP. */
export const STRICT_PUBLIC_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: STRICT_PUBLIC_ROUTE_MAX_REQUESTS_PER_WINDOW,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * Per-identity cap (5 requests / 15 min per normalized email in production) for unauthenticated
 * credential and outbound-email endpoints (email-code request, passkey options) and the signed-in
 * email-change ask, whose code goes to the body's address.
 * The IP-only {@link STRICT_PUBLIC_RATE_LIMIT} is spoofable, so this complements it by binding the
 * limit to the targeted account/email — blunting credential stuffing, account enumeration, and
 * mailbomb abuse on public auth routes. Lifted when RATE_LIMIT_RELAXED_CAPS is set (development/test)
 * so loopback suites that loop these routes do not produce flaky 429s.
 */
const STRICT_PUBLIC_PER_EMAIL_MAX_REQUESTS_PER_WINDOW = RATE_LIMIT_CAPS_RELAXED ? 5000 : 5;
const STRICT_PUBLIC_PER_EMAIL_WINDOW_MS = 15 * MILLISECONDS_PER_MINUTE;

/**
 * Options for the per-email limiter `app.createRateLimit(...)` builds in
 * `createPerEmailRateLimitPreHandler` (`per-email-rate-limit.ts`) — throttles per normalized
 * email/identity, independent of IP; keyed at `preHandler` so the validated body is available.
 *
 * @remarks
 * A standalone limiter, never `app.rateLimit(...)`: `@fastify/rate-limit` marks a request as
 * limited the first time any of its hooks runs, so on a route that already carries
 * {@link STRICT_PUBLIC_RATE_LIMIT} (an `onRequest` hook) an `app.rateLimit()` preHandler returned
 * without counting and the per-email cap never fired.
 */
export const STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS: CreateRateLimitOptions = {
  max: STRICT_PUBLIC_PER_EMAIL_MAX_REQUESTS_PER_WINDOW,
  timeWindow: STRICT_PUBLIC_PER_EMAIL_WINDOW_MS,
  keyGenerator: buildRateLimitKeyFromRequestBodyEmail,
};

const STRICT_AUTHED_MAX_REQUESTS_PER_WINDOW = RATE_LIMIT_CAPS_RELAXED ? 5000 : 10;
const MODERATE_AUTHED_MAX_REQUESTS_PER_WINDOW = RATE_LIMIT_CAPS_RELAXED ? 5000 : 30;

/**
 * Authenticated credential / abuse-sensitive mutations (10 req / 60s in production), keyed by
 * user when possible. The cap is lifted when RATE_LIMIT_RELAXED_CAPS is set (development/test) so
 * suites that loop through step-up / MFA flows from a single loopback IP do not produce flaky 429s.
 */
export const STRICT_AUTHED_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: STRICT_AUTHED_MAX_REQUESTS_PER_WINDOW,
      timeWindow: MILLISECONDS_PER_MINUTE,
      hook: 'preHandler' as const,
      keyGenerator: buildRateLimitKeyFromAuthenticatedUserOrIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/** Moderate cap for authenticated operations that send email or mint URLs (30 req / 60s). */
export const MODERATE_AUTHED_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: MODERATE_AUTHED_MAX_REQUESTS_PER_WINDOW,
      timeWindow: MILLISECONDS_PER_MINUTE,
      hook: 'preHandler' as const,
      keyGenerator: buildRateLimitKeyFromAuthenticatedUserOrIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * Token refresh (30 req / 60s in production), keyed by IP — runs on the default hook (onRequest).
 * Lifted when RATE_LIMIT_RELAXED_CAPS is set (development/test), like its siblings: every tab of a
 * frontend E2E run — and every k6 VU — refreshes from one loopback IP, so the shared 30/min bucket
 * ended sessions mid-suite (launch ROUTE #156, N22).
 */
export const REFRESH_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: RATE_LIMIT_CAPS_RELAXED ? 5000 : 30,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/** Invitation page reads one IP may make a minute (feat-instagram-dm-sending TN11, route 118). */
const INVITATION_PREVIEW_PER_MINUTE = 30;

/**
 * The invitation preview — `POST /tenancy/membership-invitations/{membership_invitation_id}/preview`
 * (route 118): {@link INVITATION_PREVIEW_PER_MINUTE} req / 60s per IP, on the default hook
 * (onRequest — the route is PUBLIC). No captcha: it answers nothing without the emailed token.
 * Lifted when RATE_LIMIT_RELAXED_CAPS is set (development/test), like its siblings.
 */
export const INVITATION_PREVIEW_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: RATE_LIMIT_CAPS_RELAXED ? 5000 : INVITATION_PREVIEW_PER_MINUTE,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/** Stripe webhook ingress (60 req / 60s per IP) — signature verified but cap abuse. */
export const WEBHOOK_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: RATE_LIMIT_CAPS_RELAXED ? 5000 : 60,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * Unsigned Instagram webhook deliveries a client address may send per minute — `POST
 * /app/social/channel-connections/meta/webhooks/instagram` (route 61): 1,200 (5,000 when caps are
 * relaxed, like the others) — feat-instagram-dm-sending WH4, S9 (P97).
 */
const INSTAGRAM_WEBHOOK_UNSIGNED_MAX_PER_WINDOW = RATE_LIMIT_CAPS_RELAXED ? 5000 : 1200;

/**
 * Instagram webhook deliveries (route 61): **no per-IP cap on the route** — the global limiter is
 * opted out (`rateLimit: false`) — because the cap counts unsigned traffic only (S9, P97, AC-16.6):
 * the ingress plugin counts each request without a signature header, or whose signature is wrong,
 * against {@link INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS}.
 *
 * @remarks
 * Meta sends from a small pool of addresses, and one viral "comment to get the link" post brings
 * thousands of comments a minute: a per-IP cap on every request would throttle real events, and
 * Meta answers repeated 429s by slowing, then disabling the subscription. A validly signed request
 * is Meta's by proof, so it is never counted. Junk still meets the cap: a request without the
 * signature header is counted and refused before its body is read, a wrongly signed one costs
 * reading its body (5 MB at most) and one HMAC — its JSON is never parsed (D53) — and neither
 * reaches the database. Meta's subscription check (route 60, once per subscription) keeps
 * {@link WEBHOOK_RATE_LIMIT}.
 */
export const INSTAGRAM_WEBHOOK_RATE_LIMIT = {
  config: {
    rateLimit: false,
  },
} as const;

/**
 * The per-address limiter of unsigned Instagram webhook deliveries (S9, P97) — what
 * `instagramWebhookIngressPlugin` builds with `app.createRateLimit(...)`: 1,200 a minute per IP
 * (IPv6 /64), one bucket per address, shared with nothing else.
 *
 * @remarks
 * Counted only on a refused signature (missing, malformed or wrong); the 1,201st such request in a
 * window is a `429` instead of a `400`. Shares the rate-limit middleware's store (Redis, with its
 * in-process fall-over).
 */
export const INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS: CreateRateLimitOptions = {
  max: INSTAGRAM_WEBHOOK_UNSIGNED_MAX_PER_WINDOW,
  timeWindow: MILLISECONDS_PER_MINUTE,
  keyGenerator: (request) => `instagram-webhook-unsigned:${rateLimitIpKey(request.ip)}`,
};

/**
 * Unauthenticated read-only catalog endpoints (60 req / 60s per IP) — today the public plan
 * catalog (`GET /billing/plans`, `GET /billing/plans/:plan_id`).
 *
 * @remarks
 * These routes are deliberately public (they are on the reviewed allowlist in
 * `public-route-allowlist.global.test.ts`) but they still hit Postgres on every call — the
 * `304` short-circuit only helps clients that send `If-None-Match`. Without a per-route cap
 * they were the only unauthenticated, uncapped surface in the billing domain, falling back to
 * the global limiter alone. The cap is deliberately looser than {@link STRICT_PUBLIC_RATE_LIMIT}
 * (5/min): nothing here is credential-bearing, so the threat is read amplification, not
 * brute force. Keyed by IP on the default `onRequest` hook — there is no authenticated actor
 * to key on. Lifted when RATE_LIMIT_RELAXED_CAPS is set (development/test) so loopback suites
 * that loop the catalog do not produce flaky 429s.
 */
export const PUBLIC_READ_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: RATE_LIMIT_CAPS_RELAXED ? 5000 : 60,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * The public tracked-link redirect `GET /l/{tracked_link_code}` (feat-notifications-links-tags-and-
 * inbox TL7): 3,000 opens per minute per client address before a 429 — an abuse cap only. A
 * broadcast opened by many people behind one carrier address must keep redirecting, so the record
 * of a click stops much earlier (300 per minute, the service's soft limit) while the redirect goes on.
 */
export const TRACKED_LINK_REDIRECT_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: RATE_LIMIT_CAPS_RELAXED ? 5000 : 3000,
      timeWindow: MILLISECONDS_PER_MINUTE,
      keyGenerator: buildRateLimitKeyFromIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * Organization-scoped mutations (100 req / 60s), keyed by organization + authenticated
 * actor (`organization:<id>:actor:<actorId>`). Per-actor namespacing prevents cross-tenant
 * exhaustion of a victim org's shared bucket and isolates members from one another
 * (audit #14). Runs on the `preHandler` hook so it is appended AFTER the route's
 * `requireOrganizationPermission` preHandler — unauthorized callers are rejected before the
 * key is ever derived.
 */
export const ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: 100,
      timeWindow: MILLISECONDS_PER_MINUTE,
      hook: 'preHandler' as const,
      keyGenerator: buildRateLimitKeyFromOrganizationActorOrIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/** The expensive budget's requests per window — shared by both expensive presets below. */
const EXPENSIVE_AUTHED_MAX_REQUESTS_PER_WINDOW = 5;

/** The expensive budget's window (5 minutes) — shared by both expensive presets below. */
const EXPENSIVE_AUTHED_WINDOW_MILLISECONDS = 5 * MILLISECONDS_PER_MINUTE;

/** Expensive operations (5 req / 5 min), keyed by user when possible. */
export const EXPENSIVE_AUTHED_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: EXPENSIVE_AUTHED_MAX_REQUESTS_PER_WINDOW,
      timeWindow: EXPENSIVE_AUTHED_WINDOW_MILLISECONDS,
      hook: 'preHandler' as const,
      keyGenerator: buildRateLimitKeyFromAuthenticatedUserOrIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;

/**
 * Expensive organization-scoped operations that also take an API key (5 req / 5 min, the
 * {@link EXPENSIVE_AUTHED_RATE_LIMIT} budget), keyed by organization + authenticated actor
 * (`organization:<id>:actor:<userId|apiKeyPublicId>`) like {@link ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT}
 * — today the bulk contact erase (`POST /app/contacts/bulk-deletions`) and the contact export start
 * (`POST /app/contact-exports`).
 *
 * @remarks
 * {@link EXPENSIVE_AUTHED_RATE_LIMIT} keys a user principal on `user:<id>` but puts an API-key
 * caller in the `ip:<address>` bucket, so two tenants' integrations behind one egress IP (a shared
 * NAT, one cloud provider's address) would share — and could exhaust — one 5-per-5-minutes budget:
 * the cross-tenant exhaustion audit #14 fixed for the organization-scoped preset. Keying on
 * organization + actor gives every API key and every member its own bucket inside its own
 * organization. Same `preHandler` hook, so the route's permission check rejects an unauthorized
 * caller before the key is derived. Not lifted by `RATE_LIMIT_RELAXED_CAPS`, as its sibling.
 */
export const EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT = {
  config: {
    rateLimit: {
      max: EXPENSIVE_AUTHED_MAX_REQUESTS_PER_WINDOW,
      timeWindow: EXPENSIVE_AUTHED_WINDOW_MILLISECONDS,
      hook: 'preHandler' as const,
      keyGenerator: buildRateLimitKeyFromOrganizationActorOrIpAddress,
      onExceeded: recordRouteRateLimitExceeded,
    },
  },
} as const;
