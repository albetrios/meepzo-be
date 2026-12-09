import { createHash } from 'node:crypto';
import { isSecretKey } from '@/shared/utils/security/sensitive-redaction.util.js';

/**
 * Route patterns that must never participate in idempotency caching (token or secret issuance).
 *
 * @remarks
 * Matched against the Fastify route template from {@link normalizeIdempotencyRoutePath}, which is
 * the FULL prefixed path (e.g. `/api/v1/auth/email/login`). The patterns are therefore suffix-anchored
 * (`/…$/`, not `/^\/…$/`) so they match regardless of the `/api/v{n}` version prefix. The
 * api-key issuance route is the flattened `/api/v1/tenancy/organization/api-keys` (the active organization
 * comes from the token claim — there is no `/organizations/{organization_id}` segment).
 */
const IDEMPOTENCY_EXCLUDED_ROUTE_PATTERNS: RegExp[] = [
  // PASSWORD-ROUTES-DISABLED: the password login (registered only when PASSWORD_ROUTES_ENABLED=true).
  /\/auth\/login$/,
  /\/auth\/email\/login$/,
  /\/auth\/mfa\/login$/,
  /\/auth\/oauth\/[^/]+\/callback$/,
  /\/auth\/webauthn\/authenticate\/verify$/,
  /\/auth\/refresh$/,
  /\/tenancy\/organization\/api-keys$/,
];

/**
 * Exact JSON field names that expose a secret when a response body carries them with a value.
 *
 * @remarks
 * sec-C/M finding #12: the prior 4-name allowlist let many secret-bearing fields slip
 * through (`token`, `secret`, `password_reset_token`, `verification_token`,
 * `mfa_recovery_code`, `private_key`, `csrf_token`, etc.). The fingerprint helper now
 * pairs this allowlist with a substring-match fall-back via {@link isSecretKey} (the secret
 * fragments, which Pino redaction hides too), failing closed on any field whose name carries a
 * secret fragment. Personal data the logs hide but the API returns (`username`, `phone`, …) is not
 * a secret, so its responses stay cacheable and replayable (launch D38). The named allowlist is
 * retained as a fast path / regression doc. A field named here that holds `null` (or is absent)
 * holds no secret and does not count (feat-audience AU-D35). Exported only so a description can
 * name the fields; test a name with {@link isSecretResponseFieldName}, which pairs this set with
 * the fragments — never with this set alone (feat-audience AU-D36).
 */
export const IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES: ReadonlySet<string> = new Set([
  'access_token',
  'raw_key',
  'mfa_session_token',
  'refresh_token',
  // route-audit-#3: single-use / signed-URL secrets returned exactly once whose names carry no
  // secret fragment, so `isSecretKey` misses them — without this they get neither the
  // `cache-control: no-store` response header (compress.middleware) nor exclusion from the
  // idempotency response cache. `recovery_codes` = plaintext MFA-bypass codes; `download_url`
  // (GDPR data export) and `upload_url` (upload presign) embed time-boxed `X-Amz-Signature` grants.
  'recovery_codes',
  'download_url',
  'upload_url',
  // C-5: a stored file's signed read URL (`file_url`) and a photo's signed
  // thumbnail (`thumbnail_url`) — the same `X-Amz-Signature` grant, minted on every read.
  'file_url',
  'thumbnail_url',
  // Launch IA5: the Instagram token's ciphertext column. No serializer returns it (route 2 never
  // does); named here so a body that ever carried it is neither cached nor served without no-store.
  'encrypted_access_token',
]);

/**
 * Returns true when a JSON field name marks a secret: one of the exact
 * {@link IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES} (`download_url`, `file_url`, `recovery_codes`, …)
 * or a name holding a secret fragment ({@link isSecretKey}: `token`, `secret`, `api_key`, …).
 *
 * @remarks
 * The one rule the response cache and any input that names a JSON key of a response must share:
 * {@link responseBodyContainsSecretFields} applies it to every key of a body (the idempotency cache
 * and the compression middleware's no-store choice), and the contact property's key refuses a name
 * it answers true for — a property key is a key of the contact `PATCH` answer, so a key named
 * `file_url` would make every such answer uncacheable (feat-audience AU-D36). It reads the name
 * only: the field's value (a `null` holds no secret, AU-D35) is the caller's to weigh.
 */
export function isSecretResponseFieldName(key: string): boolean {
  return IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES.has(key) || isSecretKey(key);
}

/**
 * Normalizes a request path for idempotency fingerprinting: strips the query string and
 * collapses duplicate slashes. Prefer the Fastify route template when available so
 * `/api/v1/tenancy/organization/api-keys/:api_key_id` and concrete ids hash consistently.
 */
export function normalizeIdempotencyRoutePath(routePath: string): string {
  if (routePath.length === 0) return '/';
  const withoutQuery = routePath.split('?')[0] ?? routePath;
  return withoutQuery.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
}

/** Lexicographic (code-point) key comparator for the canonical-serialize sort. */
function compareFingerprintKeys({ a, b }: { a: string; b: string }): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * sec-M6: canonicalizing JSON serializer for the fingerprint body segment.
 *
 * @remarks
 * `JSON.stringify` silently drops `undefined` keys, so `{a:1, b:undefined}`
 * and `{a:1}` collide on the same fingerprint. Today benign — Zod strips
 * undefined before the middleware runs — but a future route that bypasses
 * Zod (raw JSON pass-through) would let a caller weaponize the collision
 * to replay a different body under the same idempotency key.
 *
 * The canonical form:
 *   - sorts object keys lexicographically (`{b,a}` and `{a,b}` collapse),
 *   - replaces `undefined` with the explicit marker `'__undefined__'`,
 *   - leaves arrays in declared order (insertion semantics matter for them).
 *
 * Detection guarantee: any two structurally distinct bodies (including ones
 * differing only in undefined-key presence) produce distinct fingerprints.
 */
function canonicalSerializeForFingerprint(value: unknown): string {
  if (value === undefined) return '"__undefined__"';
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? '"__undefined__"';
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalSerializeForFingerprint(entry)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    compareFingerprintKeys({ a, b }),
  );
  const segments = entries.map(
    ([key, nested]) => `${JSON.stringify(key)}:${canonicalSerializeForFingerprint(nested)}`,
  );
  return `{${segments.join(',')}}`;
}

/**
 * Builds a stable SHA-256 fingerprint segment from HTTP method, normalized route, path parameters
 * and body. Two requests with the same idempotency key but a different method, route, record or
 * body must not replay.
 *
 * @remarks
 * sec-M6: uses {@link canonicalSerializeForFingerprint} so `undefined`
 * values and key ordering can't produce silent collisions.
 *
 * G2-6: `routePath` is the route TEMPLATE (`/tenancy/organization/memberships/:membership_id`), so
 * without the path parameters a key reused on another record — the same body sent to
 * `PATCH …/mem_B` — matched `PATCH …/mem_A`'s fingerprint and replayed member A's response. The canonical
 * `pathParameters` (Fastify's `request.params`) now join the fingerprint; a route without path
 * parameters fingerprints exactly as before.
 */
export function buildIdempotencyRequestFingerprint(parameters: {
  method: string;
  routePath: string;
  pathParameters?: unknown;
  body: unknown;
}): string {
  const normalizedRoute = normalizeIdempotencyRoutePath(parameters.routePath);
  const pathParameters = parameters.pathParameters;
  const routeSegment =
    typeof pathParameters === 'object' &&
    pathParameters !== null &&
    Object.keys(pathParameters).length > 0
      ? `${normalizedRoute}:${canonicalSerializeForFingerprint(pathParameters)}`
      : normalizedRoute;
  let bodySegment: string;
  if (parameters.body === undefined || parameters.body === null) {
    bodySegment = '';
  } else if (typeof parameters.body === 'string') {
    bodySegment = parameters.body;
  } else {
    bodySegment = canonicalSerializeForFingerprint(parameters.body);
  }
  const canonical = `${(parameters.method ?? 'GET').toUpperCase()}:${routeSegment}:${bodySegment}`;
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Returns true when the route must not store or replay idempotent responses (auth/token issuance).
 */
export function isIdempotencyRouteExcluded(routePath: string): boolean {
  const normalized = normalizeIdempotencyRoutePath(routePath);
  return IDEMPOTENCY_EXCLUDED_ROUTE_PATTERNS.some((pattern) => pattern.test(normalized));
}

function objectContainsSecretField(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) {
    return value.some((entry) => objectContainsSecretField(entry));
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      // sec-C/M #12: layered guard (`isSecretResponseFieldName`). The named allowlist is the
      // fast path / regression doc for the exact names (some carry no fragment); `isSecretKey` is
      // the broad backstop that catches `token`, `secret`, `password`, `credential`, `cookie`,
      // `jwt`, `private_key`, and similar substrings. Failing closed on either match is the same
      // trade-off Pino redaction already accepts.
      // feat-audience AU-D35: a secret-named field whose value is `null` (or absent) holds no
      // secret — the export start's `download_url: null` must not keep its answer from the replay
      // cache (a retry would build a second export, a reused key would answer 200, not 422).
      const holdsValue = nested !== null && nested !== undefined;
      if (holdsValue && isSecretResponseFieldName(key)) return true;
      if (objectContainsSecretField(nested)) return true;
    }
    return false;
  }
  return false;
}

/**
 * sec-C/M #12: substrings that indicate the body almost certainly carries a secret-bearing
 * field when JSON parsing fails. Mirrors the broader `isSecretKey` matcher but operates on
 * raw bytes — the parse-failure branch never sees parsed keys, so a coarse string search is
 * the only available signal. Match on the JSON-quoted form (`"<fragment>"`) and on adjacent
 * snake_case fragments (`_<fragment>"` / `<fragment>_`) to keep false positives bounded.
 */
const RESPONSE_BODY_SECRET_FRAGMENTS = [
  'token',
  'secret',
  'password',
  'credential',
  'cookie',
  'jwt',
  'private_key',
  'api_key',
  'recovery_code',
] as const;

/**
 * Returns true when a serialized HTTP response body carries token or raw-secret fields and must
 * not be written to the idempotency Redis cache.
 *
 * @remarks
 * A field counts when {@link isSecretResponseFieldName} answers true for its name and it holds a
 * value: a secret-named field holding `null` (or absent) does not count (feat-audience AU-D35). A
 * body that is not JSON falls back to a substring scan of {@link RESPONSE_BODY_SECRET_FRAGMENTS}.
 * The compression middleware reuses this matcher, so its `no-store` / `identity-no-compress`
 * choice follows the same rule as the idempotency cache.
 */
export function responseBodyContainsSecretFields(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as unknown;
    return objectContainsSecretField(parsed);
  } catch {
    // safe-catch: a non-JSON body is expected (not a fault); fall back to a conservative
    // case-insensitive substring scan rather than failing the secret-exclusion check.
    const lower = body.toLowerCase();
    for (const fragment of RESPONSE_BODY_SECRET_FRAGMENTS) {
      if (
        lower.includes(`"${fragment}"`) ||
        lower.includes(`_${fragment}"`) ||
        lower.includes(`"${fragment}_`)
      ) {
        return true;
      }
    }
    return false;
  }
}
