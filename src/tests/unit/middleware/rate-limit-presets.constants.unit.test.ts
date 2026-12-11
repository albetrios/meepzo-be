import type { RateLimitOptions } from '@fastify/rate-limit';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockEnv = vi.hoisted(() => ({
  RATE_LIMIT_RELAXED_CAPS: true as boolean,
}));

vi.mock('@/shared/config/env.config.js', () => ({
  env: mockEnv,
}));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('@/infrastructure/observability/sentry/sentry.js', () => ({
  Sentry: { addBreadcrumb: vi.fn() },
}));

describe('rate-limit-presets', () => {
  afterEach(() => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = true;
    vi.resetModules();
  });

  it('STRICT_PUBLIC_RATE_LIMIT allows 5000 req/min when RATE_LIMIT_RELAXED_CAPS', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = true;
    const { STRICT_PUBLIC_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(STRICT_PUBLIC_RATE_LIMIT.config.rateLimit.max).toBe(5000);
  });

  it('STRICT_PUBLIC_RATE_LIMIT caps public auth routes at 5 req/min outside test', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { STRICT_PUBLIC_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(STRICT_PUBLIC_RATE_LIMIT.config.rateLimit.max).toBe(5);
    expect(STRICT_PUBLIC_RATE_LIMIT.config.rateLimit.timeWindow).toBe(60_000);
  });

  it('STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS caps per email at 5 / 15 min outside test', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.max).toBe(5);
    expect(STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.timeWindow).toBe(15 * 60_000);
  });

  it('STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS lifts the cap when RATE_LIMIT_RELAXED_CAPS', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = true;
    const { STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.max).toBe(5000);
  });

  it('REFRESH_RATE_LIMIT caps token refresh at 30 req/min per IP outside test', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { REFRESH_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(REFRESH_RATE_LIMIT.config.rateLimit.max).toBe(30);
    expect(REFRESH_RATE_LIMIT.config.rateLimit.timeWindow).toBe(60_000);
  });

  it('INVITATION_PREVIEW_RATE_LIMIT caps the invitation page at 30 req/min per IP (route 118, TN11)', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { INVITATION_PREVIEW_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(INVITATION_PREVIEW_RATE_LIMIT.config.rateLimit.max).toBe(30);
    expect(INVITATION_PREVIEW_RATE_LIMIT.config.rateLimit.timeWindow).toBe(60_000);
  });

  it('INSTAGRAM_WEBHOOK_RATE_LIMIT opts the delivery route out of every per-IP cap (S9, P97)', async () => {
    const { INSTAGRAM_WEBHOOK_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(INSTAGRAM_WEBHOOK_RATE_LIMIT.config.rateLimit).toBe(false);
  });

  it('the unsigned-delivery limiter caps at 1,200 req/min per IP (WH4, S9)', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS, WEBHOOK_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS.max).toBe(1200);
    expect(INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS.timeWindow).toBe(60_000);
    expect(INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS.max).toBeGreaterThan(
      WEBHOOK_RATE_LIMIT.config.rateLimit.max,
    );
  });

  it('the unsigned-delivery limiter lifts the cap to 5,000 when RATE_LIMIT_RELAXED_CAPS', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = true;
    const { INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS.max).toBe(5000);
  });

  it('the unsigned-delivery limiter buckets per caller IP (IPv6 masked to its /64), apart from other limits', async () => {
    const { INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS.keyGenerator;
    expect(keyGenerator?.({ ip: '203.0.113.7' } as never)).toBe(
      'instagram-webhook-unsigned:203.0.113.7',
    );
    expect(keyGenerator?.({ ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd' } as never)).toBe(
      'instagram-webhook-unsigned:2001:db8:1:2::',
    );
  });

  it('REFRESH_RATE_LIMIT lifts the cap when RATE_LIMIT_RELAXED_CAPS (launch ROUTE #156, N22)', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = true;
    const { REFRESH_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    expect(REFRESH_RATE_LIMIT.config.rateLimit.max).toBe(5000);
  });

  it('sec-re-11: per-email key generator hashes the normalized body email and never embeds the raw address', async () => {
    // Prior to this fix the key was `email:user@example.com` verbatim — the
    // literal value Redis stored, the value the structured log carried, and
    // the value the Sentry breadcrumb message embedded. Hashing makes the
    // bucket stable (deterministic per address) while keeping the
    // log/breadcrumb value opaque so a credential-stuffing run no longer
    // ships the targeted addresses to observability.
    const crypto = await import('node:crypto');
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.keyGenerator;
    expect(keyGenerator).toBeDefined();
    const key = await keyGenerator?.({
      ip: '203.0.113.7',
      body: { email: '  USER@Example.COM ' },
    } as never);
    // Normalization (trim + lowercase) THEN hash, then take the first 16 hex chars.
    const expectedHashPrefix = crypto
      .createHash('sha256')
      .update('user@example.com')
      .digest('hex')
      .slice(0, 16);
    expect(key).toBe(`email:${expectedHashPrefix}`);
    // Belt-and-braces: the raw address must not appear anywhere.
    expect(key).not.toContain('user@example.com');
    expect(key).not.toContain('@');
  });

  it('sec-re-11: per-email key generator yields stable buckets per address (same email → same key)', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.keyGenerator;
    const keyFromFirstIp = await keyGenerator?.({
      ip: '203.0.113.7',
      body: { email: 'victim@example.com' },
    } as never);
    const keyFromDifferentIp = await keyGenerator?.({
      ip: '198.51.100.4', // Different IP — bucket must still collapse on the same email.
      body: { email: 'victim@example.com' },
    } as never);
    expect(keyFromFirstIp).toBe(keyFromDifferentIp);

    // And different emails yield different buckets.
    const otherKey = await keyGenerator?.({
      ip: '203.0.113.7',
      body: { email: 'someone-else@example.com' },
    } as never);
    expect(otherKey).not.toBe(keyFromFirstIp);
  });

  it('per-email key generator falls back to IP when the body has no usable email', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.keyGenerator;
    const key = await keyGenerator?.({ ip: '203.0.113.7', body: {} } as never);
    expect(key).toBe('ip:203.0.113.7');
  });

  it('every IP fallback keys an IPv6 caller on its /64 (D-3)', async () => {
    const {
      STRICT_PUBLIC_RATE_LIMIT,
      STRICT_AUTHED_RATE_LIMIT,
      ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
      EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
      STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS,
    } = await import('@/shared/middlewares/rate-limit/rate-limit-presets.constants.js');
    const request = { ip: '2001:db8:1:2:aaaa:bbbb:cccc:dddd', body: {}, auth: null } as never;
    const keyGenerators = [
      STRICT_PUBLIC_RATE_LIMIT.config.rateLimit.keyGenerator,
      STRICT_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator,
      ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator,
      EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator,
      STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS.keyGenerator,
    ];
    for (const keyGenerator of keyGenerators) {
      expect(await keyGenerator?.(request)).toBe('ip:2001:db8:1:2::');
    }
  });

  it('org-scoped key namespaces the organization by actor so victim buckets are isolated (audit #14)', async () => {
    const { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator;
    expect(keyGenerator).toBeDefined();

    // An attacker and a real member hitting the SAME victim organization resolve to DIFFERENT buckets,
    // so the attacker can never drain the member's quota.
    const attackerKey = await keyGenerator?.({
      ip: '203.0.113.7',
      organizationId: 'victim-organization',
      auth: { kind: 'user', userId: 'attacker-user' },
    } as never);
    const memberKey = await keyGenerator?.({
      ip: '198.51.100.4',
      organizationId: 'victim-organization',
      auth: { kind: 'user', userId: 'member-user' },
    } as never);

    expect(attackerKey).toBe('organization:victim-organization:actor:attacker-user');
    expect(memberKey).toBe('organization:victim-organization:actor:member-user');
    expect(attackerKey).not.toBe(memberKey);
  });

  it('org-scoped key namespaces API-key actors and falls back to actor, then IP', async () => {
    const { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } = await import(
      '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js'
    );
    const keyGenerator = ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator;

    // Production shape: an API-key principal carries `kind: 'apiKey'` and no `userId`. The old
    // `userId ?? apiKeyPublicId` returned the empty-string user sentinel here, collapsing the
    // bucket to `ip:` (finding D); the actor helper now resolves the api-key public id.
    const apiKeyActor = await keyGenerator?.({
      ip: '203.0.113.7',
      organizationId: 'organization-1',
      auth: { kind: 'apiKey', apiKeyPublicId: 'apikey-1' },
    } as never);
    expect(apiKeyActor).toBe('organization:organization-1:actor:apikey-1');

    const noOrgContext = await keyGenerator?.({
      ip: '203.0.113.7',
      auth: { kind: 'user', userId: 'user-1' },
    } as never);
    expect(noOrgContext).toBe('actor:user-1');

    const unauthenticated = await keyGenerator?.({
      ip: '203.0.113.7',
      auth: undefined,
    } as never);
    expect(unauthenticated).toBe('ip:203.0.113.7');
  });
  it('the expensive organization-scoped preset keeps the expensive budget (5 / 5 min) on the preHandler hook', async () => {
    mockEnv.RATE_LIMIT_RELAXED_CAPS = false;
    const { EXPENSIVE_AUTHED_RATE_LIMIT, EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } =
      await import('@/shared/middlewares/rate-limit/rate-limit-presets.constants.js');
    const expensive = EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit;

    expect(expensive.max).toBe(5);
    expect(expensive.timeWindow).toBe(5 * 60_000);
    expect(expensive.hook).toBe('preHandler');
    expect(expensive.max).toBe(EXPENSIVE_AUTHED_RATE_LIMIT.config.rateLimit.max);
    expect(expensive.timeWindow).toBe(EXPENSIVE_AUTHED_RATE_LIMIT.config.rateLimit.timeWindow);
  });

  it('the expensive organization-scoped preset gives two tenants’ API keys behind one IP their own buckets (audit #14)', async () => {
    const { EXPENSIVE_AUTHED_RATE_LIMIT, EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } =
      await import('@/shared/middlewares/rate-limit/rate-limit-presets.constants.js');
    const keyGenerator =
      EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator;
    const firstTenant = {
      ip: '203.0.113.7',
      auth: { kind: 'apiKey', apiKeyPublicId: 'apikey-1', organizationPublicId: 'organization-1' },
    } as never;
    const secondTenant = {
      ip: '203.0.113.7',
      auth: { kind: 'apiKey', apiKeyPublicId: 'apikey-2', organizationPublicId: 'organization-2' },
    } as never;

    expect(await keyGenerator(firstTenant)).toBe('organization:organization-1:actor:apikey-1');
    expect(await keyGenerator(secondTenant)).toBe('organization:organization-2:actor:apikey-2');
    // The user-or-IP preset puts both in the one `ip:` bucket — why the contact routes left it.
    const userOrIpKeyGenerator = EXPENSIVE_AUTHED_RATE_LIMIT.config.rateLimit.keyGenerator;
    expect(await userOrIpKeyGenerator(firstTenant)).toBe('ip:203.0.113.7');
    expect(await userOrIpKeyGenerator(secondTenant)).toBe('ip:203.0.113.7');
  });

  /*
   * Regression (same defect as the global limiter's): `@fastify/rate-limit` calls `onExceeding`
   * on every request it ALLOWS — `if (!isExceeded) { …; params.onExceeding(req, key); return }` —
   * so every preset wired there warned about traffic that was served and stayed silent for the
   * callers it actually cut off. Asserted across ALL of them rather than a sample: there are nine
   * wirings, and one left behind is one surface still reporting the opposite of what happened.
   */
  it('every preset reports the requests it REJECTED, not the ones it allowed', async () => {
    const presets = await import('@/shared/middlewares/rate-limit/rate-limit-presets.constants.js');
    // The per-email options feed a standalone `app.createRateLimit(...)` limiter, which never calls
    // `onExceeded`; it reports each refusal itself (`refuseRateLimitedRequest`).
    // So do the unsigned Instagram webhook delivery options (S9), and the delivery route's own
    // preset opts out of every route limiter (`rateLimit: false`) — there is nothing to observe.
    const STANDALONE_LIMITER_OPTIONS = new Set([
      'STRICT_PUBLIC_PER_EMAIL_RATE_LIMIT_OPTIONS',
      'INSTAGRAM_WEBHOOK_UNSIGNED_RATE_LIMIT_OPTIONS',
    ]);
    const OPTED_OUT_PRESETS = new Set(['INSTAGRAM_WEBHOOK_RATE_LIMIT']);
    const limiterOptions = Object.entries(presets)
      .filter(([name]) => !(STANDALONE_LIMITER_OPTIONS.has(name) || OPTED_OUT_PRESETS.has(name)))
      .map(([name, preset]) => {
        const candidate = preset as {
          config?: { rateLimit?: RateLimitOptions };
        } & RateLimitOptions;
        return [name, candidate.config?.rateLimit ?? candidate] as const;
      });
    expect(limiterOptions.length).toBeGreaterThan(0);

    for (const [name, options] of limiterOptions) {
      expect(options, `${name} declares no limiter options`).toBeDefined();
      expect(options.onExceeded, `${name} must observe onExceeded`).toBeTypeOf('function');
      expect(options.onExceeding, `${name} must NOT observe onExceeding`).toBeUndefined();
    }
  });
});
