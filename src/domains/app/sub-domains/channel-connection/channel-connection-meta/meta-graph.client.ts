import { createHmac } from 'node:crypto';
import {
  INSTAGRAM_ACCESS_TOKEN_ERROR_CODE,
  MetaGraphApiError,
  buildMetaGraphMalformedAnswerError,
  describeMetaGraphError,
  isMetaCollaboratorsExpansionRefused,
  readMetaGraphErrorResponse,
  toMetaGraphApiError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  parseMetaGraphUsage,
  type MetaGraphUsageReading,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
import {
  buildOutboundFetchOptions,
  outboundFetchJsonWithHeaders,
} from '@/infrastructure/outbound/index.js';
import { META_INSIGHTS_PERMISSION } from '@/domains/app/sub-domains/channel-connection/channel-connection.constants.js';
import {
  type CircuitBreaker,
  metaGraphCircuit,
  metaGraphSendCircuit,
  metaGraphTokenCircuit,
} from '@/infrastructure/resilience/circuit-breaker.js';
import { getEnv } from '@/shared/config/env.config.js';
import {
  INSTAGRAM_ID_REGEX,
  INSTAGRAM_OPAQUE_ID_MAX_LENGTH,
  type InstagramMessageAccessState,
} from '@/shared/constants/instagram.constants.js';
import { ServiceUnavailableError } from '@/shared/errors/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { decryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';

/**
 * The pinned Graph API version (routes-final § 1 MC2) — a code constant like Stripe's API version,
 * never an env var (it does not vary by environment, P4). Bump deliberately and verify against
 * Meta's changelog.
 */
export const META_GRAPH_VERSION = 'v27.0';
/** The host of every Graph call: Unified Login's code exchange and every call with a stored token. */
export const META_GRAPH_BASE_URL = 'https://graph.facebook.com';
/**
 * The eight webhook fields every connected account is subscribed to (feat-instagram-dm-sending WC-30,
 * plan §25.7) — plus {@link INSTAGRAM_INSIGHTS_WEBHOOK_FIELD} for an account that granted
 * `instagram_manage_insights` ({@link instagramWebhookFieldsFor}, feat-instagram-insights N-D13).
 */
export const INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS = [
  'comments',
  'live_comments',
  'messages',
  'messaging_postbacks',
  'messaging_referral',
  'message_reactions',
  // Her read receipts — the team inbox's `seen` (feat-instagram-inbox CV9, WC-15 — ROUTE row R11).
  'messaging_seen',
  // The account's @mentions in other accounts' captions and comments (feat-instagram-engage IM1,
  // WC-2 — ROUTE row R6).
  'mentions',
] as const;

/**
 * An ended story's final numbers (feat-instagram-insights IN4, WC-2 — ROUTE row R9): subscribed only
 * for an account that granted `instagram_manage_insights` (N-D13) — whether Meta takes the field
 * without it is unverified (owner test NO1), so an account without it never asks.
 */
export const INSTAGRAM_INSIGHTS_WEBHOOK_FIELD = 'story_insights';

/**
 * Her edited DMs (feat-never-silent MF2): intake already reads `message_edit`; subscribed best effort —
 * whether Meta takes the field for our login type is owner test OT-2, so a refusal keeps the core on.
 */
export const INSTAGRAM_MESSAGE_EDIT_WEBHOOK_FIELD = 'message_edit';

/**
 * The best-effort webhook fields of one account (feat-never-silent MF2, N-D13): `message_edit`
 * always, and `story_insights` when its granted scopes hold `instagram_manage_insights`. Pure.
 */
export function instagramOptionalWebhookFieldsFor(
  grantedScopes: readonly string[],
): readonly string[] {
  return grantedScopes.includes(META_INSIGHTS_PERMISSION)
    ? [INSTAGRAM_MESSAGE_EDIT_WEBHOOK_FIELD, INSTAGRAM_INSIGHTS_WEBHOOK_FIELD]
    : [INSTAGRAM_MESSAGE_EDIT_WEBHOOK_FIELD];
}

/**
 * The webhook fields one account is subscribed to (WC-30, N-D13): the eight of
 * {@link INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS}, then its best-effort fields
 * ({@link instagramOptionalWebhookFieldsFor}). Pure.
 */
export function instagramWebhookFieldsFor(grantedScopes: readonly string[]): readonly string[] {
  return [
    ...INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS,
    ...instagramOptionalWebhookFieldsFor(grantedScopes),
  ];
}

/** An Instagram professional account's profile fields (the pick's read, the profile refresh). */
const INSTAGRAM_ACCOUNT_PROFILE_FIELDS =
  'id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website';
/**
 * Post and reel fields (schema-routes §6.2, IA16) — a carousel child's `thumbnail_url` too
 * (feat-instagram-collabs-and-media IM5: a video child's cover is the carousel's picture).
 */
const INSTAGRAM_MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,children{id,media_type,media_url,thumbnail_url}';
/**
 * A post's collaborators as an expansion of the media read (IM1) — asked only when the connection
 * holds `pages_read_engagement` (IM3), since Meta reads them only with it.
 */
const INSTAGRAM_MEDIA_COLLABORATORS_FIELD = 'collaborators{id,username,invite_status}';
/** One collaborator's fields (`GET /{ig-media-id}/collaborators`, IM2's fallback). */
const INSTAGRAM_COLLABORATOR_FIELDS = 'id,username,invite_status';
/**
 * The fields of a collaborative post another creator owns (`/{ig-user-id}/collaborative_media`,
 * IM6) — `username` is the owner's. ⚠️ Unverified against Meta beyond its docs (read 2026-12-11):
 * the owner's real Meta test (A-9) confirms them.
 */
const INSTAGRAM_COLLABORATIVE_MEDIA_FIELDS =
  'id,username,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count';

/** The post fields of a media read with the collaborators' expansion, when it is allowed (IM1). */
const INSTAGRAM_MEDIA_FIELDS_WITH_COLLABORATORS = `${INSTAGRAM_MEDIA_FIELDS},${INSTAGRAM_MEDIA_COLLABORATORS_FIELD}`;
/** Story fields (schema-routes §6.3, IA16). */
const INSTAGRAM_STORY_FIELDS = 'id,media_type,media_url,thumbnail_url,permalink,timestamp';
/** A person's profile and follow status in one read (contacts CQ3, the follow check). */
const INSTAGRAM_USER_PROFILE_FIELDS =
  'name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user';

/**
 * Receives Meta's usage read from one answer's headers (MC19, S13) — the channel connection's usage
 * service builds one per connection (`buildUsageRecorder`); the client calls it after the answer,
 * outside any transaction, and never fails a call on it.
 */
export type MetaGraphUsageRecorder = (reading: MetaGraphUsageReading) => Promise<void>;

/** Per-call options every Graph call takes: the request id and where Meta's usage goes. */
interface MetaGraphCallTracing {
  /** Sent as `X-Request-Id` for tracing. */
  requestId?: string | undefined;
  /** Where the usage headers of this call's answer go (MC19); omitted, they are not kept. */
  recordUsage?: MetaGraphUsageRecorder | undefined;
  /** The call's endpoint class — its circuit with `FAIR_SENDING_ENABLED` (K8); `read` by default. */
  callClass?: MetaGraphCallClass | undefined;
}

/**
 * Meta's endpoint classes (fix-dm-engine-hardening K8, F27): `send` (a message, a comment reply or
 * hide, a message attachment upload), `token` (the login exchange, `debug_token`, `/me`, the granted
 * permissions) and `read` (everything else).
 */
export type MetaGraphCallClass = 'send' | 'read' | 'token';

/**
 * The circuit a Meta call of `callClass` checks (fix-dm-engine-hardening K8, F27): with
 * `FAIR_SENDING_ENABLED` one per class — `metaGraphSendCircuit`, `metaGraphTokenCircuit`, and
 * `metaGraphCircuit` for reads — so a failing class opens only its own; flag off, the one
 * `metaGraphCircuit` for every call (read at call time).
 *
 * @remarks
 * Pure but for the flag. An open circuit still reads as `outage` to every caller (the sending core's
 * `never_connected`, S14, P109).
 */
export function metaGraphCircuitOf(callClass: MetaGraphCallClass): CircuitBreaker {
  if (!getEnv().FAIR_SENDING_ENABLED) return metaGraphCircuit;
  if (callClass === 'send') return metaGraphSendCircuit;
  if (callClass === 'token') return metaGraphTokenCircuit;
  return metaGraphCircuit;
}

/** The four Meta app settings of MC3. */
export interface MetaAppSettings {
  appId: string;
  appSecret: string;
  configId: string;
  redirectUri: string;
}

/**
 * Whether the four Meta app settings are set (`META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`,
 * `META_REDIRECT_URI`) — unset, the Instagram routes answer 503 `instagram_not_configured` (MC3),
 * and the Meta workers (the Instagram webhook's processing, the account check) stay off (WHC3).
 */
export function isMetaConfigured(): boolean {
  const environment = getEnv();
  return Boolean(
    environment.META_APP_ID &&
      environment.META_APP_SECRET &&
      environment.META_CONFIG_ID &&
      environment.META_REDIRECT_URI,
  );
}

/**
 * Throws 503 `instagram_not_configured` when any of the four Meta app settings is unset — for a
 * route that calls Meta with a stored token only (the post and story pickers, IA16), so it fails
 * closed as the exchanges do.
 */
export function assertInstagramConfigured(): void {
  readMetaAppSettings();
}

/**
 * The Meta app secret (`META_APP_SECRET`) alone, or 503 `instagram_not_configured` when it is unset
 * — for Meta's signed callbacks (deauthorize and data deletion), which check a signature and derive
 * a confirmation code, and for every call's `appsecret_proof`.
 */
export function readMetaAppSecret(): string {
  const appSecret = getEnv().META_APP_SECRET;
  if (!appSecret) throw instagramNotConfiguredError();
  return appSecret;
}

/** The 503 `instagram_not_configured` every unset Meta app setting answers. */
function instagramNotConfiguredError(): ServiceUnavailableError {
  return new ServiceUnavailableError('errors:instagramNotConfigured').withReason(
    'instagram_not_configured',
  );
}

/**
 * The four Meta app settings, or a 503 `instagram_not_configured` when any is unset (MC3) — read by
 * the login address and the code exchange (`meta-login.ts`).
 */
export function readMetaAppSettings(): MetaAppSettings {
  const environment = getEnv();
  const appId = environment.META_APP_ID;
  const appSecret = environment.META_APP_SECRET;
  const configId = environment.META_CONFIG_ID;
  const redirectUri = environment.META_REDIRECT_URI;
  if (!(appId && appSecret && configId && redirectUri)) throw instagramNotConfiguredError();
  return { appId, appSecret, configId, redirectUri };
}

/**
 * The second login configuration (`META_PAGE_CONFIG_ID`, P358) — the one that also asks for the
 * account's linked Facebook Page and `pages_show_list` — or `null` when it is unset.
 *
 * @remarks
 * Routes 1 and 40 read it only when their body asks for it (`with_page: true`); the caller answers
 * `400 instagram_page_login_not_configured` for `null`. The default configuration stays
 * `META_CONFIG_ID` ({@link readMetaAppSettings}).
 */
export function readMetaPageConfigId(): string | null {
  return getEnv().META_PAGE_CONFIG_ID ?? null;
}

/**
 * Hands the usage headers of one answer to the caller's recorder (MC19): parsed, and dropped when
 * the answer carries neither usage header. A failing recorder is logged and never fails the call —
 * the usage is a pace hint, the answer is what the caller needs.
 */
async function reportMetaGraphUsage({
  headers,
  recordUsage,
}: {
  headers: Headers | null;
  recordUsage: MetaGraphUsageRecorder | undefined;
}): Promise<void> {
  if (recordUsage === undefined || headers === null) return;
  const reading = parseMetaGraphUsage({ headers, readAt: new Date() });
  if (reading === null) return;
  try {
    await recordUsage(reading);
  } catch (error) {
    logger.warn(
      { event: 'meta_graph.usage.record_failed', error_name: (error as Error | null)?.name },
      'Meta usage could not be recorded',
    );
  }
}

/**
 * One Meta call through the outbound layer: the `meta-graph` timeout (10 s) and its class's circuit
 * ({@link metaGraphCircuitOf}),
 * the error answer read once ({@link readMetaGraphErrorResponse}), every failure a
 * `MetaGraphApiError`, and the usage headers of the answer — a success or an error — handed to
 * `recordUsage` (MC19).
 *
 * @remarks
 * - **Algorithm:** `outboundFetchJsonWithHeaders` expecting 200; an error answer is classified from
 *   its status, body and `Retry-After`; in either case the answer's headers go to
 *   {@link reportMetaGraphUsage} once the call is over — awaited, or, with
 *   `BILLING_PERIOD_COUNTERS_ENABLED` (fix-dm-engine-hardening R6), not awaited, so the answer is
 *   never held behind the usage write.
 * - **Failure modes:** every failure is a `MetaGraphApiError` (`auth`, `throttled`, `refused`,
 *   `outage`).
 * - **Side effects:** one HTTP request; the recorder's write, outside any transaction.
 * - **Notes:** exported for `meta-login.ts` only — every other caller uses a named call below.
 */
export async function callMetaGraph<TAnswer>({
  url,
  init,
  requestId,
  recordUsage,
  callClass = 'read',
}: {
  url: string;
  init?: RequestInit;
} & MetaGraphCallTracing): Promise<TAnswer> {
  const answered: { headers: Headers | null } = { headers: null };
  try {
    const answer = await outboundFetchJsonWithHeaders<TAnswer>(
      buildOutboundFetchOptions({
        name: 'meta-graph',
        url,
        init,
        requestId,
        circuit: metaGraphCircuitOf(callClass),
        expectedStatus: 200,
        classifyResponseError: (response, body) => {
          answered.headers = response.headers;
          return readMetaGraphErrorResponse({
            httpStatus: response.status,
            body,
            retryAfterHeader: response.headers.get('retry-after'),
          });
        },
      }),
    );
    answered.headers = answer.headers;
    return answer.body;
  } catch (error) {
    throw toMetaGraphApiError(error);
  } finally {
    // R6 (F3): the answer is returned without waiting for the usage write, so a caller never
    // holds Meta's id behind a database write; the report swallows its own failures.
    const report = reportMetaGraphUsage({ headers: answered.headers, recordUsage });
    if (getEnv().BILLING_PERIOD_COUNTERS_ENABLED) void report.catch(() => undefined);
    else await report;
  }
}

/**
 * `<base>/<version>/<path>?<query>` — every path segment already encoded; `undefined` query values
 * are left out. Exported for `meta-login.ts`.
 */
export function buildMetaGraphUrl({
  path,
  query = {},
  baseUrl = META_GRAPH_BASE_URL,
  version = META_GRAPH_VERSION,
}: {
  path: string;
  query?: Record<string, string | undefined>;
  baseUrl?: string;
  version?: string;
}): string {
  const url = new URL(`/${version}/${path}`, baseUrl);
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return url.toString();
}

/**
 * `appsecret_proof` (plan:L7183–L7194, SE.M.14): the HMAC-SHA256 of the access token keyed by the
 * app secret, hex — Meta refuses a stolen token used without the app's secret.
 */
export function buildMetaAppSecretProof({
  accessToken,
  appSecret,
}: {
  accessToken: string;
  appSecret: string;
}): string {
  return createHmac('sha256', appSecret).update(accessToken).digest('hex');
}

/**
 * The URL and request init of a Graph call with a customer's token (MC2): the token, decrypted only
 * here, travels only in `Authorization`; the URL carries `appsecret_proof` (redacted wherever a URL
 * is logged — its name holds `secret`).
 */
function buildMetaGraphTokenRequest({
  encryptedAccessToken,
  path,
  query = {},
  method = 'GET',
  jsonBody,
}: {
  encryptedAccessToken: string;
  path: string;
  query?: Record<string, string | undefined>;
  method?: 'GET' | 'POST' | 'DELETE';
  jsonBody?: unknown;
}): { url: string; init: RequestInit } {
  const appSecret = readMetaAppSecret();
  const accessToken = decryptFieldSecret(encryptedAccessToken);
  const url = buildMetaGraphUrl({
    path,
    query: { ...query, appsecret_proof: buildMetaAppSecretProof({ accessToken, appSecret }) },
  });
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (jsonBody === undefined) return { url, init: { method, headers } };
  headers['Content-Type'] = 'application/json';
  return { url, init: { method, headers, body: JSON.stringify(jsonBody) } };
}

/** One Graph call with a customer's token: {@link buildMetaGraphTokenRequest} + {@link callMetaGraph}. */
async function callMetaGraphWithToken<TAnswer>({
  encryptedAccessToken,
  path,
  query,
  method,
  jsonBody,
  requestId,
  recordUsage,
  callClass,
}: {
  encryptedAccessToken: string;
  path: string;
  query?: Record<string, string | undefined>;
  method?: 'GET' | 'POST' | 'DELETE';
  jsonBody?: unknown;
} & MetaGraphCallTracing): Promise<TAnswer> {
  const { url, init } = buildMetaGraphTokenRequest({
    encryptedAccessToken,
    path,
    ...(query !== undefined ? { query } : {}),
    ...(method !== undefined ? { method } : {}),
    ...(jsonBody !== undefined ? { jsonBody } : {}),
  });
  return callMetaGraph<TAnswer>({ url, init, requestId, recordUsage, callClass });
}

/** A non-empty string field of an Instagram answer, else `null`. */
export function readAnswerText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** A count field of an Instagram answer (a non-negative whole number), else `null`. */
export function readAnswerCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** An Instagram id: Graph sends a digit string; an exact JSON number is accepted too. */
export function readAnswerId(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

/**
 * The record an Instagram answer carries: `data[0]` when the body has `data` as a non-empty list
 * (the shape Meta's guides print), else the flat body (the shape a node read answers) — D33.
 * Anything not an object reads as empty, so the caller's check of what it needs fails it as malformed.
 */
function readInstagramAnswerRecord(answer: unknown): Record<string, unknown> {
  const body = readAnswerObject(answer);
  const record = Array.isArray(body.data) && body.data.length > 0 ? body.data[0] : body;
  return readAnswerObject(record);
}

/** Whether `value` is a plain object (not `null`, not a list). */
function isAnswerObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `value` as a plain object, else an empty one. */
function readAnswerObject(value: unknown): Record<string, unknown> {
  return isAnswerObject(value) ? value : {};
}

/** A connected Instagram professional account as the Graph API describes it; an absent field is `null`. */
export interface InstagramAccountProfile {
  /** The Instagram user id (`instagram_user_id`, webhook `entry.id`, the Graph path id). */
  instagramUserId: string;
  username: string | null;
  name: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  followsCount: number | null;
  mediaCount: number | null;
  biography: string | null;
  website: string | null;
}

/**
 * Reads one Instagram professional account's profile with its connection's token
 * (`GET /{instagram_user_id}`, routes-final § 1 MC7 — the pick's profile read; MC10 — the profile
 * refresh, P17).
 *
 * @remarks
 * - **Algorithm:** one Graph read on `graph.facebook.com` with the token in `Authorization` and
 *   `appsecret_proof`, fields `id,username,name,profile_picture_url,followers_count,follows_count,
 *   media_count,biography,website`; the profile is read from the flat body or `data[0]` (D33).
 * - **Failure modes:** `MetaGraphApiError` (`auth` for a dead token); an answer without `id` →
 *   `outage`.
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** replaces the launch's Instagram Login `/me` read (RC-6, WC-35); the profile is the
 *   organization's business data, not a secret.
 */
export async function readInstagramAccountProfile({
  encryptedAccessToken,
  instagramUserId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
} & MetaGraphCallTracing): Promise<InstagramAccountProfile> {
  const answer = readInstagramAnswerRecord(
    await callMetaGraphWithToken<unknown>({
      encryptedAccessToken,
      path: encodeURIComponent(instagramUserId),
      query: { fields: INSTAGRAM_ACCOUNT_PROFILE_FIELDS },
      requestId,
      recordUsage,
    }),
  );
  const answeredUserId = readAnswerId(answer.id);
  if (answeredUserId === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: '/{instagram_user_id}', missing: 'id' });
  }
  return {
    instagramUserId: answeredUserId,
    username: readAnswerText(answer.username),
    name: readAnswerText(answer.name),
    profilePictureUrl: readAnswerText(answer.profile_picture_url),
    followersCount: readAnswerCount(answer.followers_count),
    followsCount: readAnswerCount(answer.follows_count),
    mediaCount: readAnswerCount(answer.media_count),
    biography: readAnswerText(answer.biography),
    website: readAnswerText(answer.website),
  };
}

/** One child of a carousel, as Instagram sends it. */
export interface InstagramMediaChildGraphItem {
  id: string;
  media_type?: string;
  media_url?: string;
  /** A video child's cover picture (IM5). */
  thumbnail_url?: string;
}

/**
 * One collaborator of a post as Meta sends it (`collaborators{id,username,invite_status}`, IM1) —
 * `invite_status` is `Accepted` or `Pending`.
 */
export interface InstagramMediaCollaboratorGraphItem {
  id: string;
  username?: string;
  invite_status?: string;
}

/**
 * A post or reel as Instagram sends it (schema-routes §6.2) — the wire shape, kept as read so the
 * media service can map it (IA16) and store it as `graph_data` (IA17).
 */
export interface InstagramMediaGraphItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  like_count?: number;
  children?: { data?: InstagramMediaChildGraphItem[] };
  /** Only when the read asked for the expansion (IM1); absent otherwise. */
  collaborators?: { data?: InstagramMediaCollaboratorGraphItem[] };
}

/**
 * A collaborative post another creator owns, as Meta lists it (`/{ig-user-id}/collaborative_media`,
 * IM6) — `username` is its owner's.
 */
export interface InstagramCollaborativeMediaGraphItem {
  id: string;
  username?: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
  comments_count?: number;
  like_count?: number;
}

/** A live story as Instagram sends it (schema-routes §6.3). */
export interface InstagramStoryGraphItem {
  id: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
}

/**
 * One page of an Instagram list: the items, and Instagram's `after` cursor only when Instagram has
 * a next page (IA16: `next` / `has_more` follow it).
 */
export interface InstagramGraphPage<TItem> {
  items: TItem[];
  nextCursor: string | null;
}

/** A Graph list answer: `data` and Instagram's own paging. */
type InstagramGraphListAnswer = {
  data?: unknown;
  paging?: { cursors?: { after?: unknown }; next?: unknown };
};

/** Options of {@link listInstagramMedia} and {@link listInstagramStories}. */
export interface ListInstagramItemsOptions extends MetaGraphCallTracing {
  encryptedAccessToken: string;
  /** The account's Instagram user id (the id the Graph paths take under Unified Login). */
  instagramUserId: string;
  /** Page size, passed on as Instagram's `limit` (the route allows 1–50). */
  limit: number;
  /** Instagram's `after` cursor from the previous page. */
  after?: string | undefined;
}

/** Reads one page of an account's edge (`media`, `stories`) with Instagram's cursor. */
async function listInstagramEdge<TItem extends { id: string }>({
  options,
  edge,
  fields,
}: {
  options: ListInstagramItemsOptions;
  edge: 'media' | 'stories' | 'live_media' | 'tags' | 'collaborative_media';
  fields: string;
}): Promise<InstagramGraphPage<TItem>> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken: options.encryptedAccessToken,
    path: `${encodeURIComponent(options.instagramUserId)}/${edge}`,
    query: { fields, limit: String(options.limit), after: options.after },
    requestId: options.requestId,
    recordUsage: options.recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation: `/${edge}`, missing: 'data' });
  }
  const items = answer.data.filter(
    (item): item is TItem =>
      typeof item === 'object' && item !== null && readAnswerId((item as TItem).id) !== null,
  );
  const hasNextPage = readAnswerText(answer.paging?.next) !== null;
  const afterCursor = readAnswerText(answer.paging?.cursors?.after);
  return { items, nextCursor: hasNextPage ? afterCursor : null };
}

/** Options of {@link listInstagramMedia}: a page, and whether to ask for the collaborators (IM1). */
export interface ListInstagramMediaOptions extends ListInstagramItemsOptions {
  /** Ask for `collaborators{…}` — only when the connection holds `pages_read_engagement` (IM3). */
  isCollaboratorsIncluded?: boolean | undefined;
}

/**
 * One page of posts and reels, and whether Meta refused the collaborators' expansion on it (IM2) —
 * the page was then read again without it, so its items carry no `collaborators`.
 */
export interface InstagramMediaGraphPage extends InstagramGraphPage<InstagramMediaGraphItem> {
  isCollaboratorsExpansionRefused: boolean;
}

/**
 * Lists one page of the account's posts and reels, live (`/{instagram_user_id}/media`, IA16) —
 * with each post's collaborators when asked (feat-instagram-collabs-and-media IM1, IM2).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/media?fields=…&limit=…&after=…` with the token in the
 *   `Authorization` header; items without an id are dropped. With `isCollaboratorsIncluded`, the
 *   fields add `collaborators{id,username,invite_status}`; when Meta refuses that read
 *   ({@link isMetaCollaboratorsExpansionRefused}), the page is read once more without it and
 *   answered with `isCollaboratorsExpansionRefused` — the caller's fallback reads each post's
 *   collaborators on its own (IM2).
 * - **Failure modes:** `MetaGraphApiError` — `auth` (the route's 404 `instagram_reconnect_required`),
 *   `throttled` / `outage` (503 with `Retry-After`); no `data` list → `outage`. A refusal of the
 *   read without the expansion surfaces as before.
 * - **Side effects:** one Instagram call — two when the expansion was refused; nothing is stored.
 * - **Notes:** `nextCursor` is `paging.cursors.after`, only when Instagram has `paging.next`. The
 *   refusal is logged once per page (`meta_graph.collaborators_expansion_refused`).
 */
export async function listInstagramMedia(
  options: ListInstagramMediaOptions,
): Promise<InstagramMediaGraphPage> {
  const isCollaboratorsIncluded = options.isCollaboratorsIncluded === true;
  try {
    const page = await listInstagramEdge<InstagramMediaGraphItem>({
      options,
      edge: 'media',
      fields: isCollaboratorsIncluded
        ? INSTAGRAM_MEDIA_FIELDS_WITH_COLLABORATORS
        : INSTAGRAM_MEDIA_FIELDS,
    });
    return { ...page, isCollaboratorsExpansionRefused: false };
  } catch (error) {
    if (!(isCollaboratorsIncluded && isMetaCollaboratorsExpansionRefused(error))) throw error;
    logCollaboratorsExpansionRefused({ operation: 'the media list', error });
    const page = await listInstagramEdge<InstagramMediaGraphItem>({
      options,
      edge: 'media',
      fields: INSTAGRAM_MEDIA_FIELDS,
    });
    return { ...page, isCollaboratorsExpansionRefused: true };
  }
}

/** Logs Meta's refusal of the collaborators' expansion — its class and codes, never its text (IM2). */
function logCollaboratorsExpansionRefused({
  operation,
  error,
}: {
  operation: string;
  error: unknown;
}): void {
  logger.warn(
    {
      event: 'meta_graph.collaborators_expansion_refused',
      operation,
      meta_error: describeMetaGraphError(error),
    },
    'Meta refused the collaborators expansion; read again without it',
  );
}

/**
 * Lists one post's collaborators (`GET /{ig_media_id}/collaborators`, feat-instagram-collabs-and-media
 * IM2) — the picker's fallback when Meta refused the expansion on its page.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{media_id}/collaborators?fields=id,username,invite_status` with the
 *   token in the `Authorization` header; items without an id are dropped. Meta answers at most 5.
 * - **Failure modes:** `MetaGraphApiError` (the caller fails open to `[]`, K3); no `data` list →
 *   `outage`.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** Meta reads collaborators with Facebook Login only, needing `instagram_basic` and
 *   `pages_read_engagement`, for feed images, reels and carousels the account created — never a
 *   story (docs read 2026-12-11).
 */
export async function listInstagramMediaCollaborators({
  encryptedAccessToken,
  instagramMediaId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramMediaId: string;
} & MetaGraphCallTracing): Promise<InstagramMediaCollaboratorGraphItem[]> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramMediaId)}/collaborators`,
    query: { fields: INSTAGRAM_COLLABORATOR_FIELDS },
    requestId,
    recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation: '/collaborators', missing: 'data' });
  }
  return answer.data.filter(
    (item): item is InstagramMediaCollaboratorGraphItem =>
      isAnswerObject(item) && readAnswerId(item.id) !== null,
  );
}

/**
 * Lists one page of the collaborative posts other creators own that the account was invited to
 * (`/{instagram_user_id}/collaborative_media`, feat-instagram-collabs-and-media IM6), live.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/collaborative_media?fields=…&limit=…&after=…` with the token in
 *   the `Authorization` header; items without an id are dropped.
 * - **Failure modes:** as {@link listInstagramMedia} (without the expansion).
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** needs `instagram_basic` only; the fields are unverified beyond Meta's docs (owner
 *   test A-9). The account cannot reply to, hide or delete these posts' comments — the route marks
 *   each item not automatable.
 */
export async function listInstagramCollaborativeMedia(
  options: ListInstagramItemsOptions,
): Promise<InstagramGraphPage<InstagramCollaborativeMediaGraphItem>> {
  return listInstagramEdge<InstagramCollaborativeMediaGraphItem>({
    options,
    edge: 'collaborative_media',
    fields: INSTAGRAM_COLLABORATIVE_MEDIA_FIELDS,
  });
}

/**
 * Lists one page of the account's live stories (`/{instagram_user_id}/stories`, IA16).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/stories?fields=id,media_type,media_url,thumbnail_url,permalink,
 *   timestamp&limit=…&after=…` with the token in the `Authorization` header.
 * - **Failure modes:** as {@link listInstagramMedia}.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** a story's `expires_at` is the service's (`timestamp` + 24 h); Instagram sends none.
 */
export async function listInstagramStories(
  options: ListInstagramItemsOptions,
): Promise<InstagramGraphPage<InstagramStoryGraphItem>> {
  return listInstagramEdge<InstagramStoryGraphItem>({
    options,
    edge: 'stories',
    fields: INSTAGRAM_STORY_FIELDS,
  });
}

/**
 * Lists the account's Lives on air now (`/{instagram_user_id}/live_media`, feat-instagram-dm-sending
 * WC-16 — ROUTE row R48's Live check).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/live_media?fields=id&limit=…` with the token in the
 *   `Authorization` header; items without an id are dropped. A Live no longer listed has ended.
 * - **Failure modes:** as {@link listInstagramMedia}.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** the Live comment way to start is go-live-gated until Meta's §43 test (P36). Meta's
 *   documented answer (`ig-user/live_media`, read 2026-11-29) is `{ data: [IG Media], paging: {} }` —
 *   contract fixture `live-media.success` (fix-instagram-automation-test-run IA6); an empty `paging`
 *   reads as no next page.
 */
export async function listInstagramLiveMedia(
  options: ListInstagramItemsOptions,
): Promise<InstagramGraphPage<{ id: string }>> {
  return listInstagramEdge<{ id: string }>({ options, edge: 'live_media', fields: 'id' });
}

/** A post or reel the account is tagged in, as Meta lists it (`/{ig-user-id}/tags`, feat-instagram-engage IM6). */
export interface InstagramTaggedMediaGraphItem {
  id: string;
  /** The tagging account's username — the media's owner. */
  username?: string;
  caption?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp?: string;
}

/** The fields of a tagged post (IM6) ⚠️ unverified against Meta — owner test EO1. */
const INSTAGRAM_TAGGED_MEDIA_FIELDS =
  'id,username,caption,media_type,media_url,thumbnail_url,permalink,timestamp';

/**
 * Lists one page of the posts the account is tagged in, live (`/{instagram_user_id}/tags`,
 * feat-instagram-engage route 181, IM6).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/tags?fields=…&limit=…&after=…` with the token in the
 *   `Authorization` header; items without an id are dropped.
 * - **Failure modes:** as {@link listInstagramMedia}.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** the fields are unverified against Meta (owner test EO1).
 */
export async function listInstagramTaggedMedia(
  options: ListInstagramItemsOptions,
): Promise<InstagramGraphPage<InstagramTaggedMediaGraphItem>> {
  return listInstagramEdge<InstagramTaggedMediaGraphItem>({
    options,
    edge: 'tags',
    fields: INSTAGRAM_TAGGED_MEDIA_FIELDS,
  });
}

/** What Meta answers for a mention's caption or comment (feat-instagram-engage IM2). */
export interface InstagramMentionGraphText {
  /** The caption's or comment's text; `null` when Meta sent none. */
  text: string | null;
  /** The writer's username; `null` when Meta sent none. */
  username: string | null;
  /** Meta's time of the caption or comment; `null` when Meta sent none or an unreadable one. */
  timestamp: Date | null;
  /** The media's permalink (a caption mention only). */
  permalink: string | null;
  /** The media's type, lower case (a caption mention only). */
  mediaType: string | null;
  /**
   * The writer's Instagram user id — the caption's `owner.id`, the comment's `from.id`
   * (change-instagram-ux-polish MN1, ⚠️ unverified, owner test EO1); `null` when Meta sent none or
   * one that is not digits (the shared `INSTAGRAM_ID_*` rule).
   */
  authorInstagramUserId: string | null;
}

/** The `id` of a Graph object field (`owner`, `from`) when it is an Instagram id (digits), else `null`. */
function readAnswerInstagramId(value: unknown): string | null {
  const id = readAnswerText(readAnswerObject(value).id);
  return id !== null && INSTAGRAM_ID_REGEX.test(id) ? id : null;
}

/** A Graph time as a `Date`, or `null` when absent or unreadable. */
function readAnswerTime(value: unknown): Date | null {
  const text = readAnswerText(value);
  if (text === null) return null;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? null : time;
}

/**
 * Reads the caption the account was @mentioned in (`GET /{ig-user-id}?fields=mentioned_media.media_id(…)`,
 * feat-instagram-engage IM2) — once, at intake.
 *
 * @remarks
 * - **Algorithm:** one call asking
 *   `mentioned_media.media_id({media_id}){caption,username,timestamp,permalink,media_type,owner{id}}` —
 *   `owner{id}` names the writer (change-instagram-ux-polish MN1).
 * - **Failure modes:** `MetaGraphApiError`; an answer without `mentioned_media` → `null` (Meta gave
 *   nothing, so the intake stores the mention not read — fix-instagram-automation-test-run IA5).
 * - **Side effects:** one Instagram call.
 * - **Notes:** ⚠️ the field shape is unverified against Meta under Unified Login (owner test EO1);
 *   the caller fails open — a failed read stores the mention without its text. Meta's page
 *   (`ig-user/mentioned_media`, read 2026-11-29; contract fixture `mentioned-media.success`, IA6)
 *   documents `caption`, `media_type`, `timestamp` and `username` but **not `permalink`** —
 *   unverified, so `permalink` may always read `null`; the real-account re-test (R19) settles it.
 */
export async function readInstagramMentionedMedia({
  encryptedAccessToken,
  instagramUserId,
  instagramMediaId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  instagramMediaId: string;
} & MetaGraphCallTracing): Promise<InstagramMentionGraphText | null> {
  const answer = await callMetaGraphWithToken<{ mentioned_media?: unknown }>({
    encryptedAccessToken,
    path: encodeURIComponent(instagramUserId),
    query: {
      fields: `mentioned_media.media_id(${instagramMediaId}){caption,username,timestamp,permalink,media_type,owner{id}}`,
    },
    requestId,
    recordUsage,
  });
  if (!isAnswerObject(answer.mentioned_media)) return null;
  const media = answer.mentioned_media;
  return {
    text: readAnswerText(media.caption),
    username: readAnswerText(media.username),
    timestamp: readAnswerTime(media.timestamp),
    permalink: readAnswerText(media.permalink),
    mediaType: readAnswerText(media.media_type)?.toLowerCase() ?? null,
    authorInstagramUserId: readAnswerInstagramId(media.owner),
  };
}

/**
 * Reads the comment the account was @mentioned in (`GET /{ig-user-id}?fields=mentioned_comment.comment_id(…)`,
 * feat-instagram-engage IM2) — once, at intake.
 *
 * @remarks
 * - **Algorithm:** one call asking
 *   `mentioned_comment.comment_id({comment_id}){text,username,timestamp,from{id,username}}` —
 *   `from` names the writer (change-instagram-ux-polish MN1); `username`, else `from.username`.
 * - **Failure modes:** `MetaGraphApiError`; an answer without `mentioned_comment` → `null` (Meta
 *   gave nothing, so the intake stores the mention not read — fix-instagram-automation-test-run IA5).
 * - **Side effects:** one Instagram call.
 * - **Notes:** ⚠️ unverified against Meta (owner test EO1); the caller fails open. Meta's page
 *   (`ig-user/mentioned_comment`, read 2026-11-29; contract fixture `mentioned-comment.success`, IA6)
 *   documents `id`, `like_count`, `media`, `text`, `timestamp` — **not `username`** (nor `from`):
 *   unverified, so `username` likely always reads `null` and the writer rests on `from{id,username}`
 *   (MN1) — without it a comment @mention links no contact (no mention run starts for it); the
 *   real-account re-test (R19) settles it.
 */
export async function readInstagramMentionedComment({
  encryptedAccessToken,
  instagramUserId,
  instagramCommentId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  instagramCommentId: string;
} & MetaGraphCallTracing): Promise<InstagramMentionGraphText | null> {
  const answer = await callMetaGraphWithToken<{ mentioned_comment?: unknown }>({
    encryptedAccessToken,
    path: encodeURIComponent(instagramUserId),
    query: {
      fields: `mentioned_comment.comment_id(${instagramCommentId}){text,username,timestamp,from{id,username}}`,
    },
    requestId,
    recordUsage,
  });
  if (!isAnswerObject(answer.mentioned_comment)) return null;
  const comment = answer.mentioned_comment;
  return {
    text: readAnswerText(comment.text),
    username:
      readAnswerText(comment.username) ?? readAnswerText(readAnswerObject(comment.from).username),
    timestamp: readAnswerTime(comment.timestamp),
    permalink: null,
    mediaType: null,
    authorInstagramUserId: readAnswerInstagramId(comment.from),
  };
}

/** One metric of an `/insights` answer: its name and, when Meta sent one, its whole-number value. */
function readInsightMetricValue(item: Record<string, unknown>): number | null {
  const total = readAnswerObject(item.total_value).value;
  if (typeof total === 'number' && Number.isFinite(total)) return total;
  const values = Array.isArray(item.values) ? item.values : [];
  const last = readAnswerObject(values.at(-1)).value;
  return typeof last === 'number' && Number.isFinite(last) ? last : null;
}

/**
 * An `/insights` answer as name → number (feat-instagram-insights IN3): each `data[]` item's
 * `total_value.value`, else its last `values[].value`; an item without a name or a number is left out.
 */
function readInsightMetrics(answer: InstagramGraphListAnswer): Record<string, number> {
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation: '/insights', missing: 'data' });
  }
  const metrics: Record<string, number> = {};
  for (const entry of answer.data) {
    const item = readAnswerObject(entry);
    const name = readAnswerText(item.name);
    const value = readInsightMetricValue(item);
    if (name !== null && value !== null) metrics[name] = value;
  }
  return metrics;
}

/**
 * Reads an account's numbers of one day (`GET /{ig-user-id}/insights`, feat-instagram-insights IN2,
 * IN3) — the daily snapshot's account read.
 *
 * @remarks
 * - **Algorithm:** one call: `metric=<the names>&period=day&metric_type=total_value&since&until` (Unix
 *   seconds of the day's start and end), the token in the `Authorization` header.
 * - **Failure modes:** `MetaGraphApiError` (`auth` — the permission or token refused; `throttled` /
 *   `outage`); no `data` list → `outage`.
 * - **Side effects:** one Instagram call; nothing is stored here.
 * - **Notes:** ⚠️ the metric names and periods are unverified against Meta (owner test NO1). Meta's
 *   page (`instagram-user/insights`, read 2026-11-29; contract fixture `account-insights.success`,
 *   IA6) documents only `total_value { value, breakdowns }` for the account read; the `values[]`
 *   fallback `readInsightMetrics` keeps is **unverified** for it (tolerated, never needed by the
 *   documented answer).
 */
export async function readInstagramAccountInsights({
  encryptedAccessToken,
  instagramUserId,
  metrics,
  since,
  until,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  metrics: readonly string[];
  /** The day's start, Unix seconds. */
  since: number;
  /** The day's end, Unix seconds. */
  until: number;
} & MetaGraphCallTracing): Promise<Record<string, number>> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/insights`,
    query: {
      metric: metrics.join(','),
      period: 'day',
      metric_type: 'total_value',
      since: String(since),
      until: String(until),
    },
    requestId,
    recordUsage,
  });
  return readInsightMetrics(answer);
}

/**
 * The `timeframe` values Meta documents for `follower_demographics` (`instagram-user/insights`, read
 * 2026-11-29): the parameter is required for that metric.
 */
export type InstagramFollowerDemographicsTimeframe =
  | 'last_14_days'
  | 'last_30_days'
  | 'last_90_days'
  | 'prev_month'
  | 'this_month'
  | 'this_week';

/**
 * Reads an account's audience (`GET /{ig-user-id}/insights?metric=follower_demographics`,
 * feat-instagram-insights IN3) — on the account snapshot only.
 *
 * @remarks
 * - **Algorithm:** one call per breakdown would cost four; one call asks every breakdown, over the
 *   caller's `timeframe`, and the answer's `total_value.breakdowns` is kept as Meta sent it, by metric
 *   name.
 * - **Failure modes:** `MetaGraphApiError`; Meta holds the audience back below its follower
 *   threshold — an answer without data reads as `null`.
 * - **Side effects:** one Instagram call.
 * - **Notes:** ⚠️ unverified against Meta (owner test NO1); the caller fails open (no demographics).
 *   Meta's page (`instagram-user/insights`, read 2026-11-29, IA6) documents `follower_demographics`
 *   with `period=lifetime`, a **required `timeframe`** (sent since fix-instagram-automation-test-run
 *   R21, D26 — the snapshot asks `last_30_days`), nothing under 100 followers and the top 45 only, and
 *   shows no JSON for it — the contract fixture `follower-demographics.success` follows its
 *   `engaged_audience_demographics` example, so the answer shape is **unverified**.
 */
export async function readInstagramAccountDemographics({
  encryptedAccessToken,
  instagramUserId,
  breakdowns,
  timeframe,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  breakdowns: readonly string[];
  /** The window Meta counts the audience over — required for `follower_demographics`. */
  timeframe: InstagramFollowerDemographicsTimeframe;
} & MetaGraphCallTracing): Promise<Record<string, unknown> | null> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/insights`,
    query: {
      metric: 'follower_demographics',
      period: 'lifetime',
      timeframe,
      metric_type: 'total_value',
      breakdown: breakdowns.join(','),
    },
    requestId,
    recordUsage,
  });
  const demographics: Record<string, unknown> = {};
  for (const entry of Array.isArray(answer.data) ? answer.data : []) {
    const item = readAnswerObject(entry);
    const name = readAnswerText(item.name);
    const breakdownList = readAnswerObject(item.total_value).breakdowns;
    if (name !== null && Array.isArray(breakdownList)) demographics[name] = breakdownList;
  }
  return Object.keys(demographics).length === 0 ? null : demographics;
}

/**
 * Reads one post's or reel's numbers so far (`GET /{media-id}/insights`, feat-instagram-insights IN2,
 * IN3) — the daily snapshot's post read.
 *
 * @remarks
 * - **Algorithm:** one call: `metric=<the names>`, the token in the `Authorization` header.
 * - **Failure modes:** `MetaGraphApiError` — a metric Meta does not offer for this media type is a
 *   `validation` refusal the caller skips; no `data` list → `outage`.
 * - **Side effects:** one Instagram call.
 * - **Notes:** ⚠️ the metric names are unverified against Meta (owner test NO1). Meta's documented
 *   answer (`instagram-media/insights`, read 2026-11-29; contract fixture `media-insights.success`,
 *   IA6): `data[]` of `name`, `period` `lifetime`, `values: [{ value }]` and `total_value { value,
 *   breakdowns }` — both read, `total_value` first.
 */
export async function readInstagramMediaInsights({
  encryptedAccessToken,
  instagramMediaId,
  metrics,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramMediaId: string;
  metrics: readonly string[];
} & MetaGraphCallTracing): Promise<Record<string, number>> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramMediaId)}/insights`,
    query: { metric: metrics.join(',') },
    requestId,
    recordUsage,
  });
  return readInsightMetrics(answer);
}

/**
 * Reads one post by its Instagram media id — the post a comment arrived on, stored the first time
 * (WH13, IA17) — with its collaborators when asked (feat-instagram-collabs-and-media WK3).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{media_id}?fields=<the media fields>` with the token in the
 *   `Authorization` header; with `isCollaboratorsIncluded` the fields add
 *   `collaborators{id,username,invite_status}`. When Meta refuses that read
 *   ({@link isMetaCollaboratorsExpansionRefused}), the post is read once more without it and
 *   answered without `collaborators` — the caller stores `[]` (WK3, fail-open).
 * - **Failure modes:** `MetaGraphApiError`; an answer without `id` → `outage`. Meta's "does not
 *   exist" (`isMetaMediaNotFound`) is never retried — it surfaces to the caller.
 * - **Side effects:** one Instagram call — two when the expansion was refused.
 * - **Notes:** the same fields as {@link listInstagramMedia}.
 */
export async function readInstagramMediaItem({
  encryptedAccessToken,
  instagramMediaId,
  isCollaboratorsIncluded = false,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramMediaId: string;
  /** Ask for `collaborators{…}` — only when the connection holds `pages_read_engagement` (WK4). */
  isCollaboratorsIncluded?: boolean | undefined;
} & MetaGraphCallTracing): Promise<InstagramMediaGraphItem> {
  const read = (fields: string): Promise<InstagramMediaGraphItem> =>
    callMetaGraphWithToken<InstagramMediaGraphItem>({
      encryptedAccessToken,
      path: encodeURIComponent(instagramMediaId),
      query: { fields },
      requestId,
      recordUsage,
    });
  let answer: InstagramMediaGraphItem;
  try {
    answer = await read(
      isCollaboratorsIncluded ? INSTAGRAM_MEDIA_FIELDS_WITH_COLLABORATORS : INSTAGRAM_MEDIA_FIELDS,
    );
  } catch (error) {
    if (!(isCollaboratorsIncluded && isMetaCollaboratorsExpansionRefused(error))) throw error;
    logCollaboratorsExpansionRefused({ operation: 'the media read', error });
    answer = await read(INSTAGRAM_MEDIA_FIELDS);
  }
  if (readAnswerId(answer.id) === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the media read', missing: 'id' });
  }
  return answer;
}

/** The fields of one comment the missed-comment look reads (WC-26) — the webhook's comment shape. */
const INSTAGRAM_COMMENT_FIELDS = 'id,text,timestamp,username,from,parent_id';

/** One page of a post's comments: Meta's own page size (WH17, plan §34 rule 19 — 50). */
export const INSTAGRAM_COMMENT_PAGE_SIZE = 50;

/**
 * A comment as Meta lists it under a post (`GET /{media_id}/comments`), with its replies when they
 * were asked for — the wire shape, kept as read so the missed-comment look can save it as the
 * webhook would (WH17).
 */
export interface InstagramCommentGraphItem {
  id: string;
  text?: string;
  timestamp?: string;
  username?: string;
  from?: { id?: string; username?: string };
  parent_id?: string;
  replies?: { data?: InstagramCommentGraphItem[] };
}

/** Options of {@link listInstagramMediaComments}. */
export interface ListInstagramMediaCommentsOptions extends MetaGraphCallTracing {
  encryptedAccessToken: string;
  /** The post's Instagram media id. */
  instagramMediaId: string;
  /** `true` asks for each comment's replies too (D64: only while comment replies start runs). */
  isRepliesIncluded: boolean;
  /** Meta's `after` cursor from the previous page. */
  after?: string | undefined;
}

/**
 * Lists one page of a post's comments, newest first (`GET /{media_id}/comments`, WH17, WC-26) — the
 * missed-comment look's read.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{media_id}/comments?fields=id,text,timestamp,username,from,parent_id
 *   [,replies{…}]&limit=50&after=…` with the token in the `Authorization` header; items without an
 *   id are dropped. Meta has no time filter, so the caller pages until a comment is older than it
 *   needs.
 * - **Failure modes:** `MetaGraphApiError` (`auth`, `throttled`, `refused`, `outage`); no `data`
 *   list → `outage`.
 * - **Side effects:** one Instagram call; the usage recorder's write after it.
 * - **Notes:** whether Meta returns replies through `replies` is a §43 test (D64); `nextCursor` only
 *   when Meta has `paging.next`. Meta's page (`ig-media/comments`, read 2026-11-29; contract fixture
 *   `media-comments.success`, IA6) shows `data[]` of `timestamp`, `text`, `id` and **no paging
 *   object** on this edge — the `paging.next` / `paging.cursors.after` read is **unverified** (absent,
 *   the page is the last); `username` and `from` are IG Comment fields but not in the sample, and
 *   `parent_id` is unverified — an item without them is kept as sent.
 */
export async function listInstagramMediaComments(
  options: ListInstagramMediaCommentsOptions,
): Promise<InstagramGraphPage<InstagramCommentGraphItem>> {
  const fields = options.isRepliesIncluded
    ? `${INSTAGRAM_COMMENT_FIELDS},replies{${INSTAGRAM_COMMENT_FIELDS}}`
    : INSTAGRAM_COMMENT_FIELDS;
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken: options.encryptedAccessToken,
    path: `${encodeURIComponent(options.instagramMediaId)}/comments`,
    query: { fields, limit: String(INSTAGRAM_COMMENT_PAGE_SIZE), after: options.after },
    requestId: options.requestId,
    recordUsage: options.recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation: '/comments', missing: 'data' });
  }
  const items = answer.data.filter(
    (item): item is InstagramCommentGraphItem =>
      typeof item === 'object' &&
      item !== null &&
      readAnswerId((item as InstagramCommentGraphItem).id) !== null,
  );
  const hasNextPage = readAnswerText(answer.paging?.next) !== null;
  const afterCursor = readAnswerText(answer.paging?.cursors?.after);
  return { items, nextCursor: hasNextPage ? afterCursor : null };
}

/** The fields of a comment's replies read (change-instagram-ux-polish CM3). */
const INSTAGRAM_COMMENT_REPLY_FIELDS = 'id,text,timestamp,username,from';

/** Options of {@link listInstagramCommentReplies}. */
export interface ListInstagramCommentRepliesOptions extends MetaGraphCallTracing {
  encryptedAccessToken: string;
  /** Meta's id of the comment whose replies are read. */
  instagramCommentId: string;
  /** Meta's `after` cursor from the previous page. */
  after?: string | undefined;
}

/**
 * Lists one page of a comment's replies (`GET /{comment_id}/replies`, change-instagram-ux-polish
 * CM3, WC-5) — the reply settle's read of whether a team reply Meta did not answer was posted.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{comment_id}/replies?fields=id,text,timestamp,username,from&limit=50
 *   &after=…` with the token in the `Authorization` header; items without an id are dropped.
 * - **Failure modes:** `MetaGraphApiError` (`auth`, `throttled`, `refused`, `outage`); no `data`
 *   list → `outage`.
 * - **Side effects:** one Instagram call, read only; the usage recorder's write after it.
 * - **Notes:** ⚠️ unverified against Meta (routes-final CMQ1, K7 — the D64 class): whether the
 *   account's own reply is listed with `from` and `text`; the caller reads a refusal as "not found".
 *   `nextCursor` only when Meta has `paging.next`.
 */
export async function listInstagramCommentReplies(
  options: ListInstagramCommentRepliesOptions,
): Promise<InstagramGraphPage<InstagramCommentGraphItem>> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken: options.encryptedAccessToken,
    path: `${encodeURIComponent(options.instagramCommentId)}/replies`,
    query: {
      fields: INSTAGRAM_COMMENT_REPLY_FIELDS,
      limit: String(INSTAGRAM_COMMENT_PAGE_SIZE),
      after: options.after,
    },
    requestId: options.requestId,
    recordUsage: options.recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation: '/replies', missing: 'data' });
  }
  const items = answer.data.filter(
    (item): item is InstagramCommentGraphItem =>
      typeof item === 'object' &&
      item !== null &&
      readAnswerId((item as InstagramCommentGraphItem).id) !== null,
  );
  const hasNextPage = readAnswerText(answer.paging?.next) !== null;
  const afterCursor = readAnswerText(answer.paging?.cursors?.after);
  return { items, nextCursor: hasNextPage ? afterCursor : null };
}

/**
 * Reads one comment's own time (`GET /{comment_id}?fields=timestamp`) — intake's read for a comment
 * whose webhook came over an hour late (WH12 step 2).
 *
 * @remarks
 * - **Algorithm:** one call with the token in the `Authorization` header.
 * - **Failure modes:** `MetaGraphApiError`; an answer without a readable `timestamp` → `null`.
 * - **Side effects:** one Instagram call.
 * - **Notes:** intake fails open on any failure (WH25). `timestamp` (ISO 8601) is a documented IG
 *   Comment field (`ig-comment`, read 2026-11-29; contract fixture `comment.success`, IA6).
 */
export async function readInstagramCommentTime({
  encryptedAccessToken,
  instagramCommentId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramCommentId: string;
} & MetaGraphCallTracing): Promise<Date | null> {
  const answer = await callMetaGraphWithToken<Record<string, unknown>>({
    encryptedAccessToken,
    path: encodeURIComponent(instagramCommentId),
    query: { fields: 'timestamp' },
    requestId,
    recordUsage,
  });
  const timestamp = readAnswerText(answer.timestamp);
  if (timestamp === null) return null;
  const time = new Date(timestamp);
  return Number.isNaN(time.getTime()) ? null : time;
}

/** Options of the webhook subscription calls. */
export interface InstagramWebhookSubscriptionOptions extends MetaGraphCallTracing {
  encryptedAccessToken: string;
  /** The account's Instagram user id (the id the Graph paths take under Unified Login). */
  instagramUserId: string;
}

/** Fails unless Instagram answered `{ success: true }`. */
function assertInstagramSuccessAnswer({
  answer,
  operation,
}: {
  answer: { success?: unknown };
  operation: string;
}): void {
  if (answer.success !== true) {
    throw buildMetaGraphMalformedAnswerError({ operation, missing: 'success: true' });
  }
}

/**
 * Subscribes the account to its webhook fields (`POST /{instagram_user_id}/subscribed_apps`, WC-30,
 * IA8, N-D13): the eight core fields first, then its best-effort fields one by one — `message_edit`
 * (feat-never-silent MF2) and, only with `instagram_manage_insights`, `story_insights`.
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{id}/subscribed_apps?subscribed_fields=comments,live_comments,
 *   messages,messaging_postbacks,messaging_referral,message_reactions,messaging_seen,mentions` with the
 *   token in the `Authorization` header; Instagram answers `{ success: true }`. Then each best-effort
 *   field on top ({@link subscribeInstagramOptionalWebhookFields}).
 * - **Failure modes:** the core call's `MetaGraphApiError` (any answer but `success: true` →
 *   `outage`); a best-effort field never fails this one — whether Meta takes it is unverified (owner
 *   tests OT-2, NO1), so its refusal is logged and the eight stay on.
 * - **Side effects:** two or three Instagram calls — Meta starts sending this account's events.
 * - **Notes:** safe to repeat. The connect logs a failure and never fails on it.
 */
export async function subscribeInstagramWebhookFields({
  encryptedAccessToken,
  instagramUserId,
  grantedScopes,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions & {
  /** The account's granted scopes — `story_insights` only with `instagram_manage_insights` (N-D13). */
  grantedScopes: readonly string[];
}): Promise<void> {
  const answer = await callMetaGraphWithToken<{ success?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/subscribed_apps`,
    query: { subscribed_fields: INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS.join(',') },
    method: 'POST',
    requestId,
    recordUsage,
  });
  assertInstagramSuccessAnswer({ answer, operation: 'the webhook subscription' });
  await subscribeInstagramOptionalWebhookFields({
    encryptedAccessToken,
    instagramUserId,
    keptFields: [],
    fields: instagramOptionalWebhookFieldsFor(grantedScopes),
    requestId,
    recordUsage,
  });
}

/**
 * Adds best-effort fields to an account already subscribed to the eight core fields (feat-never-silent
 * MF2, N-D13) — one field per call on top of the core, the `keptFields` already on and those added so
 * far, so Meta refusing one (a field not served for the login type) keeps every other on. Answers the
 * fields added.
 *
 * @remarks
 * - **Algorithm:** per field, `POST /v27.0/{id}/subscribed_apps` with the eight, `keptFields`, the
 *   fields added so far and this one.
 * - **Failure modes:** none thrown — a refusal or outage is logged
 *   (`meta_graph.webhook.optional_field_not_subscribed`, with the field) and that field left off; the
 *   next subscription check tries again.
 * - **Side effects:** one Instagram call per field.
 * - **Notes:** `message_edit` (owner test OT-2) and `story_insights` (only with
 *   `instagram_manage_insights`, owner test NO1) are the two.
 */
export async function subscribeInstagramOptionalWebhookFields({
  encryptedAccessToken,
  instagramUserId,
  keptFields,
  fields,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions & {
  /** Best-effort fields already on (kept in every call). */
  keptFields: readonly string[];
  /** The best-effort fields to add, in order. */
  fields: readonly string[];
}): Promise<string[]> {
  const added: string[] = [];
  for (const field of fields) {
    try {
      const answer = await callMetaGraphWithToken<{ success?: unknown }>({
        encryptedAccessToken,
        path: `${encodeURIComponent(instagramUserId)}/subscribed_apps`,
        query: {
          subscribed_fields: [
            ...INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS,
            ...keptFields,
            ...added,
            field,
          ].join(','),
        },
        method: 'POST',
        requestId,
        recordUsage,
      });
      assertInstagramSuccessAnswer({ answer, operation: `the ${field} subscription` });
      added.push(field);
    } catch (error) {
      logger.warn(
        {
          event: 'meta_graph.webhook.optional_field_not_subscribed',
          field,
          requestId,
          failure: describeMetaGraphError(error),
        },
        'Meta did not take a best-effort webhook field',
      );
    }
  }
  return added;
}

/**
 * Unsubscribes the account from every webhook field (`DELETE /{instagram_user_id}/subscribed_apps`)
 * — the disconnect (IA14).
 *
 * @remarks
 * - **Algorithm:** `DELETE /v27.0/{id}/subscribed_apps` with the token in the `Authorization`
 *   header; Instagram answers `{ success: true }`.
 * - **Failure modes:** `MetaGraphApiError`; any answer but `success: true` → `outage`.
 * - **Side effects:** one Instagram call — Meta stops sending this account's events.
 * - **Notes:** safe to repeat.
 */
export async function unsubscribeInstagramWebhookFields({
  encryptedAccessToken,
  instagramUserId,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions): Promise<void> {
  const answer = await callMetaGraphWithToken<{ success?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/subscribed_apps`,
    method: 'DELETE',
    requestId,
    recordUsage,
  });
  assertInstagramSuccessAnswer({ answer, operation: 'the webhook unsubscription' });
}

/**
 * The webhook fields the account is subscribed to for our app (`GET /{instagram_user_id}/subscribed_apps`)
 * — the 10-minute subscription check (WC-25).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{id}/subscribed_apps` with the token in the `Authorization` header;
 *   Meta answers `{ data: [{ app_id, subscribed_fields: [...] }] }`, one entry per app (the real
 *   answer of the 2026-11-27 test run, fix-instagram-automation-test-run IA4). The entry whose
 *   `app_id` is `appId` gives the fields — an entry without `app_id` is matched by its `id` (the
 *   Page shape, `{ id, name, subscribed_fields }`); no such entry → an empty list (nothing subscribed).
 * - **Failure modes:** `MetaGraphApiError`; no `data` list → `outage`.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** matching `id` alone found no entry in Meta's answer, so every check read "all fields
 *   missing" and raised a false `webhook_subscription_lost` (T4). ⚠️ **Unverified:** Meta documents
 *   this edge only as a `POST` answering `{ success: true }` (`webhooks`, read 2026-11-29); the `GET`
 *   shape is the one observed on the real account 2026-11-27 (contract fixture `subscribed-apps.read`).
 */
export async function readInstagramWebhookSubscribedFields({
  encryptedAccessToken,
  instagramUserId,
  appId,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions & { appId: string }): Promise<string[]> {
  const answer = await callMetaGraphWithToken<{ data?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/subscribed_apps`,
    requestId,
    recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({
      operation: 'the webhook subscription read',
      missing: 'data',
    });
  }
  const ours = answer.data
    .map((entry) => readAnswerObject(entry))
    .find((entry) => (readAnswerId(entry.app_id) ?? readAnswerId(entry.id)) === appId);
  if (ours === undefined || !Array.isArray(ours.subscribed_fields)) return [];
  return ours.subscribed_fields.filter((field): field is string => typeof field === 'string');
}

/** One starter question (an Instagram ice breaker): its text and the payload a tap sends back. */
export interface InstagramIceBreaker {
  question: string;
  payload: string;
}

/** Fails unless Meta answered `{ result: 'success' }` (the Messenger profile calls). */
function assertMessengerProfileSuccess({
  answer,
  operation,
}: {
  answer: { result?: unknown };
  operation: string;
}): void {
  if (answer.result !== 'success') {
    throw buildMetaGraphMalformedAnswerError({ operation, missing: "result: 'success'" });
  }
}

/**
 * Writes the account's whole starter-question list (Instagram's ice breakers,
 * `POST /{instagram_user_id}/messenger_profile`) — the starter-question sync (WC-31) and the set-up
 * (WC-30).
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{id}/messenger_profile` with the JSON body `{ platform: 'instagram',
 *   ice_breakers: [{ locale: 'default', call_to_actions: [{ question, payload }] }] }`; Meta answers
 *   `{ result: 'success' }`. The list replaces the one Meta holds.
 * - **Failure modes:** `MetaGraphApiError`; any other answer → `outage`.
 * - **Side effects:** one Instagram call — the chat's starter questions change at once.
 * - **Notes:** safe to repeat; an empty list is {@link deleteInstagramIceBreakers}'s.
 */
export async function setInstagramIceBreakers({
  encryptedAccessToken,
  instagramUserId,
  iceBreakers,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions & {
  iceBreakers: readonly InstagramIceBreaker[];
}): Promise<void> {
  const answer = await callMetaGraphWithToken<{ result?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/messenger_profile`,
    method: 'POST',
    jsonBody: {
      platform: 'instagram',
      ice_breakers: [
        {
          locale: 'default',
          call_to_actions: iceBreakers.map(({ question, payload }) => ({ question, payload })),
        },
      ],
    },
    requestId,
    recordUsage,
  });
  assertMessengerProfileSuccess({ answer, operation: 'the starter-question write' });
}

/**
 * Removes the account's starter questions (`DELETE /{instagram_user_id}/messenger_profile`,
 * `fields: ['ice_breakers']`) — the sync of an account with none live (WC-31) and route 8's
 * disconnect (CA8).
 *
 * @remarks
 * - **Algorithm:** `DELETE /v27.0/{id}/messenger_profile?platform=instagram` with the JSON body
 *   `{ fields: ['ice_breakers'] }`; Meta answers `{ result: 'success' }`.
 * - **Failure modes:** `MetaGraphApiError`; any other answer → `outage`.
 * - **Side effects:** one Instagram call.
 * - **Notes:** safe to repeat.
 */
export async function deleteInstagramIceBreakers({
  encryptedAccessToken,
  instagramUserId,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions): Promise<void> {
  const answer = await callMetaGraphWithToken<{ result?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/messenger_profile`,
    query: { platform: 'instagram' },
    method: 'DELETE',
    jsonBody: { fields: ['ice_breakers'] },
    requestId,
    recordUsage,
  });
  assertMessengerProfileSuccess({ answer, operation: 'the starter-question removal' });
}

/** Graph's "(#200) … disabled access to Instagram Direct" — message access is off (plan §25.14). */
const INSTAGRAM_MESSAGE_ACCESS_OFF_ERROR_CODE = 200;
/** Graph's permission code whose subcode below means message access is off. */
const INSTAGRAM_MESSAGE_ACCESS_OFF_PERMISSION_CODE = 10;
/** Code 10's subcode for message access off (plan §25.14 `CODES_ACCESS_OFF`, test needed). */
const INSTAGRAM_MESSAGE_ACCESS_OFF_PERMISSION_SUBCODE = 2534077;

/** What the read-only message-access probe found (plan §25.14). */
export type InstagramMessageAccess = InstagramMessageAccessState;

/**
 * Probes once, read-only, whether "Allow access to messages" is on for the account
 * (`GET /{instagram_user_id}/conversations?platform=instagram&limit=1`) — the set-up's last step
 * (WC-30, plan §25.14).
 *
 * @remarks
 * - **Algorithm:** the read; an answer → `on`. Meta's code 200 (any subcode) or code 10 with subcode
 *   2534077 → `off`. Any other refusal or outage → `unknown` (the probe never fails the set-up).
 * - **Failure modes:** a refused token (code 190) is rethrown — the caller breaks the account. With
 *   `isOutageThrown` (the owner's re-check, route 154 of feat-meta-connect-flow) Meta down, throttling
 *   or its circuit open is rethrown too, so the route answers `503` and stores nothing.
 * - **Side effects:** one Instagram call; nothing is stored or sent.
 * - **Notes:** which call shows it under Unified Login is a Meta test still to run (plan §43); the
 *   codes live here, beside the client's other code tables. ⚠️ **Unverified:** neither code 200 nor
 *   code 10 / subcode 2534077 is in Meta's docs (`error-codes`, `messaging-api`, read 2026-11-29) —
 *   observed / the intake plan's; contract fixtures `graph-error.message-access-disabled` and
 *   `graph-error.messaging-unavailable` (fix-instagram-automation-test-run IA6).
 */
export async function probeInstagramMessageAccess({
  encryptedAccessToken,
  instagramUserId,
  requestId,
  recordUsage,
  isOutageThrown = false,
}: InstagramWebhookSubscriptionOptions & {
  /** Rethrow an outage instead of answering `unknown` (route 154). */
  isOutageThrown?: boolean;
}): Promise<InstagramMessageAccess> {
  try {
    await callMetaGraphWithToken<unknown>({
      encryptedAccessToken,
      path: `${encodeURIComponent(instagramUserId)}/conversations`,
      query: { platform: 'instagram', limit: '1', fields: 'id' },
      requestId,
      recordUsage,
    });
    return 'on';
  } catch (error) {
    if (!(error instanceof MetaGraphApiError)) {
      if (isOutageThrown) throw error;
      return 'unknown';
    }
    const code = error.instagramErrorCode;
    if (code === INSTAGRAM_ACCESS_TOKEN_ERROR_CODE) throw error;
    if (isOutageThrown && (error.errorClass === 'outage' || error.errorClass === 'throttled')) {
      throw error;
    }
    if (
      code === INSTAGRAM_MESSAGE_ACCESS_OFF_ERROR_CODE ||
      (code === INSTAGRAM_MESSAGE_ACCESS_OFF_PERMISSION_CODE &&
        error.instagramErrorSubcode === INSTAGRAM_MESSAGE_ACCESS_OFF_PERMISSION_SUBCODE)
    ) {
      return 'off';
    }
    return 'unknown';
  }
}

/** How many conversations the latest-activity read asks for (Meta answers the newest first). */
const INSTAGRAM_LATEST_CONVERSATION_READ_LIMIT = 5;

/**
 * When the account's newest Instagram conversation last changed
 * (`GET /{instagram_user_id}/conversations?platform=instagram&fields=updated_time&limit=5`) — the
 * subscription check's evidence that direct messages happen while no `messages` webhook arrives
 * (Meta's Unified Login limit for an account shared without its Facebook Page, P358).
 *
 * @remarks
 * - **Algorithm:** the read with the connection's token; the latest `updated_time` of the answer's
 *   `data` (Meta lists the newest first; the five are compared anyway). No conversation → `null`.
 * - **Failure modes:** `MetaGraphApiError` (a refused token is the caller's break); an answer
 *   without a `data` list → `outage`.
 * - **Side effects:** one Instagram call; nothing is stored — ids and times only, never a message.
 * - **Notes:** a conversation whose `updated_time` does not read as a time is left out.
 */
export async function readInstagramLatestConversationTime({
  encryptedAccessToken,
  instagramUserId,
  requestId,
  recordUsage,
}: InstagramWebhookSubscriptionOptions): Promise<Date | null> {
  const answer = await callMetaGraphWithToken<{ data?: unknown }>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/conversations`,
    query: {
      platform: 'instagram',
      fields: 'updated_time',
      limit: String(INSTAGRAM_LATEST_CONVERSATION_READ_LIMIT),
    },
    requestId,
    recordUsage,
  });
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({
      operation: 'the conversations read',
      missing: 'data',
    });
  }
  let latest: Date | null = null;
  for (const conversation of answer.data) {
    const updatedTime = readAnswerText(readAnswerObject(conversation).updated_time);
    const updatedAt = updatedTime === null ? null : new Date(updatedTime);
    if (updatedAt === null || Number.isNaN(updatedAt.getTime())) continue;
    if (latest === null || updatedAt > latest) latest = updatedAt;
  }
  return latest;
}

/** Who a message goes to: a person (`id`, their Instagram-scoped id) or a comment (a private reply). */
export type InstagramMessageRecipient = { id: string } | { comment_id: string };

/**
 * A quick reply under a message: a text choice. Instagram's own email / phone buttons
 * (`user_email`, `user_phone_number`) were disabled by Meta on 5 Oct 2026 and are not sent
 * (fix-meta-unified-login F2).
 */
export interface InstagramQuickReply {
  content_type: 'text';
  title?: string;
  payload?: string;
}

/**
 * The `message` object of a send, in Instagram's wire shape: text, quick replies, a template, a file
 * by its uploaded `attachment_id` (`image`, `audio`, `file`) or one of the account's posts
 * (`MEDIA_SHARE`).
 */
export interface InstagramOutgoingMessage {
  text?: string;
  quick_replies?: readonly InstagramQuickReply[];
  attachment?: {
    type: 'template' | 'image' | 'audio' | 'file' | 'MEDIA_SHARE';
    payload: Readonly<Record<string, unknown>>;
  };
  /** The message this one answers (Meta's `mid`) — the team inbox's reply ⚠️ owner test I1. */
  reply_to?: { mid: string };
}

/** What Instagram answers for a sent message. */
export interface InstagramSentMessage {
  messageId: string | null;
  recipientId: string | null;
}

/**
 * Sends a direct message, or a private reply to a comment (`recipient.comment_id`), from the
 * account (`POST /{instagram_user_id}/messages`) — sub-domains 3–4.
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{id}/messages` with JSON `{ recipient, message }` and the token in
 *   the `Authorization` header; returns Instagram's `message_id` and `recipient_id`.
 * - **Failure modes:** `MetaGraphApiError` — `auth` (a dead token: the guarded status change),
 *   `refused` (code 10 outside the 24-hour messaging window: only this send fails,
 *   D32), `throttled`, `outage`.
 * - **Side effects:** one Instagram call — the person receives the message.
 * - **Notes:** not idempotent — the run engine's claim keeps a message from going twice (D16); the
 *   200–1000 ms pause before a send (K10) is the caller's.
 */
export async function sendInstagramMessage({
  encryptedAccessToken,
  instagramUserId,
  recipient,
  message,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  recipient: InstagramMessageRecipient;
  message: InstagramOutgoingMessage;
} & MetaGraphCallTracing): Promise<InstagramSentMessage> {
  const answer = await callMetaGraphWithToken<{ message_id?: unknown; recipient_id?: unknown }>({
    callClass: 'send',
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/messages`,
    method: 'POST',
    jsonBody: { recipient, message },
    requestId,
    recordUsage,
  });
  return {
    messageId: readAnswerText(answer.message_id),
    recipientId: readAnswerId(answer.recipient_id),
  };
}

/** A sender action of the team inbox (feat-instagram-inbox R8): typing on, or her messages seen. */
export type InstagramSenderAction = 'typing_on' | 'mark_seen';

/**
 * Sends a sender action to a person from the account (`POST /{instagram_user_id}/messages` with
 * `sender_action`) — route 163's typing indicator and route 162's mark seen on open.
 *
 * @remarks
 * - **Algorithm:** one Graph call with the token in the `Authorization` header; the body names her
 *   Instagram-scoped id and the action.
 * - **Failure modes:** `MetaGraphApiError` (the caller classifies it); an open circuit throws before
 *   any call.
 * - **Side effects:** one Instagram call; nothing is stored.
 * - **Notes:** ⚠️ the action names and their 24-hour window are as Meta's Messenger Platform for
 *   Instagram documents them — owner test I1 (feat-instagram-inbox); not idempotent but harmless to
 *   repeat.
 */
export async function sendInstagramSenderAction({
  encryptedAccessToken,
  instagramUserId,
  recipientInstagramUserId,
  action,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  recipientInstagramUserId: string;
  action: InstagramSenderAction;
} & MetaGraphCallTracing): Promise<void> {
  await callMetaGraphWithToken<unknown>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/messages`,
    method: 'POST',
    jsonBody: { recipient: { id: recipientInstagramUserId }, sender_action: action },
    requestId,
    recordUsage,
  });
}

/**
 * Reacts to one of her messages, or takes the reaction back (`POST /{instagram_user_id}/messages`
 * with `sender_action: react | unreact` and `payload.message_id`) — route 166.
 *
 * @remarks
 * - **Algorithm:** one Graph call; `react` carries the reaction, `unreact` only the message id.
 * - **Failure modes:** `MetaGraphApiError` (the caller classifies it).
 * - **Side effects:** one Instagram call; nothing is stored here.
 * - **Notes:** ⚠️ Meta's reaction set and the unreact body are owner test I1 (feat-instagram-inbox).
 */
export async function sendInstagramReaction({
  encryptedAccessToken,
  instagramUserId,
  recipientInstagramUserId,
  metaMessageId,
  reaction,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  recipientInstagramUserId: string;
  /** Meta's id of the message reacted to. */
  metaMessageId: string;
  /** The reaction, or `null` to take the reaction back. */
  reaction: string | null;
} & MetaGraphCallTracing): Promise<void> {
  await callMetaGraphWithToken<unknown>({
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/messages`,
    method: 'POST',
    jsonBody: {
      recipient: { id: recipientInstagramUserId },
      sender_action: reaction === null ? 'unreact' : 'react',
      payload:
        reaction === null ? { message_id: metaMessageId } : { message_id: metaMessageId, reaction },
    },
    requestId,
    recordUsage,
  });
}

/** What Instagram answers for a public comment reply. */
export interface InstagramCommentReply {
  /** The reply's own comment id. */
  instagramCommentReplyId: string | null;
}

/**
 * Replies publicly under a comment (`POST /{comment_id}/replies`) — sub-domain 3's public reply.
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{comment_id}/replies` with JSON `{ message: text }` and the token
 *   in the `Authorization` header; returns the reply's id.
 * - **Failure modes:** `MetaGraphApiError`, as {@link sendInstagramMessage}.
 * - **Side effects:** one Instagram call — a public comment appears.
 * - **Notes:** not idempotent; the caller's claim keeps it single.
 */
export async function replyToInstagramComment({
  encryptedAccessToken,
  instagramCommentId,
  text,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramCommentId: string;
  text: string;
} & MetaGraphCallTracing): Promise<InstagramCommentReply> {
  const answer = await callMetaGraphWithToken<{ id?: unknown }>({
    callClass: 'send',
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramCommentId)}/replies`,
    method: 'POST',
    jsonBody: { message: text },
    requestId,
    recordUsage,
  });
  return { instagramCommentReplyId: readAnswerId(answer.id) };
}

/**
 * Hides a comment under the account's post (`POST /{comment_id}?hide=true`) — sub-domain 6's hide
 * (plan §29.4 rule 5, `instagram_manage_comments`).
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{comment_id}?hide=true` with the token in the `Authorization`
 *   header; Instagram answers `{ success: true }`.
 * - **Failure modes:** `MetaGraphApiError` as {@link sendInstagramMessage}; any answer but
 *   `success: true` → `outage` (malformed answer).
 * - **Side effects:** one Instagram call — the comment is hidden from everyone but its writer.
 * - **Notes:** safe to repeat; the reply lane's claim keeps it single.
 */
export async function hideInstagramComment(
  options: { encryptedAccessToken: string; instagramCommentId: string } & MetaGraphCallTracing,
): Promise<void> {
  await setInstagramCommentHidden({ ...options, isHidden: true });
}

/**
 * Shows a hidden comment again (`POST /{comment_id}?hide=false`) — the comment inbox's unhide
 * (feat-instagram-engage routes-final IC3, route 178).
 *
 * @remarks
 * - **Algorithm:** as {@link hideInstagramComment}, with `hide=false`.
 * - **Failure modes:** as {@link hideInstagramComment}.
 * - **Side effects:** one Instagram call — the comment is visible to everyone again.
 * - **Notes:** safe to repeat.
 */
export async function unhideInstagramComment(
  options: { encryptedAccessToken: string; instagramCommentId: string } & MetaGraphCallTracing,
): Promise<void> {
  await setInstagramCommentHidden({ ...options, isHidden: false });
}

/** The one hide call behind {@link hideInstagramComment} and {@link unhideInstagramComment}. */
async function setInstagramCommentHidden({
  encryptedAccessToken,
  instagramCommentId,
  isHidden,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramCommentId: string;
  isHidden: boolean;
} & MetaGraphCallTracing): Promise<void> {
  const answer = await callMetaGraphWithToken<{ success?: unknown }>({
    callClass: 'send',
    encryptedAccessToken,
    path: encodeURIComponent(instagramCommentId),
    query: { hide: isHidden ? 'true' : 'false' },
    method: 'POST',
    requestId,
    recordUsage,
  });
  assertInstagramSuccessAnswer({
    answer,
    operation: isHidden ? 'the comment hide' : 'the comment unhide',
  });
}

/**
 * Deletes a comment under the account's post (`DELETE /{comment_id}`) — the comment inbox's
 * delete (feat-instagram-engage routes-final IC3, IC4, route 179).
 *
 * @remarks
 * - **Algorithm:** `DELETE /v27.0/{comment_id}` with the token in the `Authorization` header;
 *   Instagram answers `{ success: true }`.
 * - **Failure modes:** `MetaGraphApiError` (code 100 when the comment is already gone — the caller
 *   reads it as deleted); any answer but `success: true` → `outage` (malformed answer).
 * - **Side effects:** one Instagram call — the comment is removed for everyone.
 * - **Notes:** safe to repeat (a second call answers the gone comment's error).
 */
export async function deleteInstagramComment({
  encryptedAccessToken,
  instagramCommentId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramCommentId: string;
} & MetaGraphCallTracing): Promise<void> {
  const answer = await callMetaGraphWithToken<{ success?: unknown }>({
    callClass: 'send',
    encryptedAccessToken,
    path: encodeURIComponent(instagramCommentId),
    method: 'DELETE',
    requestId,
    recordUsage,
  });
  assertInstagramSuccessAnswer({ answer, operation: 'the comment delete' });
}

/** What a comment read answers: whether it is still there to answer, and whether it is hidden. */
export interface InstagramCommentState {
  isHidden: boolean;
}

/**
 * Reads one comment (`GET /{comment_id}?fields=id,hidden`) — the send's check before a
 * `deleted_comment` (plan §33.7 rule 1): a comment Meta no longer shows answers its error.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{comment_id}?fields=id,hidden` with the token in the
 *   `Authorization` header.
 * - **Failure modes:** `MetaGraphApiError` (code 100 when the comment is gone); an answer without
 *   `id` → `outage` (malformed answer).
 * - **Side effects:** one Instagram call, read only.
 * - **Notes:** the caller reads a gone comment as `comment_gone` and one still there as bad text.
 *   `hidden` is a documented boolean of IG Comment (`ig-comment`, read 2026-11-29; contract fixture
 *   `comment.success`, IA6); absent, the comment reads as shown.
 */
export async function readInstagramComment({
  encryptedAccessToken,
  instagramCommentId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramCommentId: string;
} & MetaGraphCallTracing): Promise<InstagramCommentState> {
  const answer = await callMetaGraphWithToken<{ id?: unknown; hidden?: unknown }>({
    encryptedAccessToken,
    path: encodeURIComponent(instagramCommentId),
    query: { fields: 'id,hidden' },
    requestId,
    recordUsage,
  });
  if (readAnswerId(answer.id) === null) {
    throw buildMetaGraphMalformedAnswerError({ operation: 'the comment read', missing: 'id' });
  }
  return { isHidden: answer.hidden === true };
}

/** The kinds of file Instagram takes as a message attachment (image, voice note, PDF). */
export type InstagramAttachmentType = 'image' | 'audio' | 'file';

/** What Instagram answers for an uploaded attachment: its reusable id for this account. */
export interface InstagramUploadedAttachment {
  attachmentId: string;
}

/**
 * Uploads a message file to Instagram once for the account and answers its reusable id
 * (`POST /{instagram_user_id}/message_attachments`) — sub-domain 6.C (SN20, SNC15).
 *
 * @remarks
 * - **Algorithm:** `POST /v27.0/{id}/message_attachments` with JSON `{ platform: 'instagram',
 *   message: { attachment: { type, payload: { url, is_reusable: true } } } }` — Meta fetches the file
 *   from the short-lived presigned `url` — and the token in the `Authorization` header with
 *   `appsecret_proof`; returns Meta's `attachment_id`.
 * - **Failure modes:** `MetaGraphApiError` as {@link sendInstagramMessage}; an answer without
 *   `attachment_id` → `outage` (malformed answer).
 * - **Side effects:** one Instagram call; its usage goes to `recordUsage`.
 * - **Notes:** a later send names the file by `attachment_id` instead of a URL; the id lives in
 *   `app.instagram_attachments` (one per account and upload).
 */
export async function uploadInstagramMessageAttachment({
  encryptedAccessToken,
  instagramUserId,
  type,
  url,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramUserId: string;
  type: InstagramAttachmentType;
  /** Where Meta fetches the file (a short-lived presigned GET). */
  url: string;
} & MetaGraphCallTracing): Promise<InstagramUploadedAttachment> {
  const answer = await callMetaGraphWithToken<{ attachment_id?: unknown }>({
    callClass: 'send',
    encryptedAccessToken,
    path: `${encodeURIComponent(instagramUserId)}/message_attachments`,
    method: 'POST',
    jsonBody: {
      platform: 'instagram',
      message: { attachment: { type, payload: { url, is_reusable: true } } },
    },
    requestId,
    recordUsage,
  });
  const attachmentId = readAnswerId(answer.attachment_id);
  // An id longer than its column could never be saved: read it as no usable id, not a failed save.
  if (attachmentId === null || attachmentId.length > INSTAGRAM_OPAQUE_ID_MAX_LENGTH) {
    throw buildMetaGraphMalformedAnswerError({
      operation: 'the attachment upload',
      missing: 'attachment_id',
    });
  }
  return { attachmentId };
}

/** A person's profile and whether they follow the account (contacts CQ3); absent fields are `null`. */
export interface InstagramUserProfile {
  name: string | null;
  username: string | null;
  profilePictureUrl: string | null;
  followerCount: number | null;
  /** `is_user_follow_business` — the follow check; `null` when Instagram did not say. */
  isUserFollowingBusiness: boolean | null;
  /** `is_business_follow_user` — the account follows them; `null` when Instagram did not say. */
  isBusinessFollowingUser: boolean | null;
}

/**
 * Reads a person's profile and follow status in one call (`GET /{instagram_scoped_user_id}`) — the
 * contact profile read (CQ3) and the follow check (`is_user_follow_business`).
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/{igsid}?fields=name,username,profile_pic,follower_count,
 *   is_user_follow_business,is_business_follow_user` with the token in the `Authorization` header.
 * - **Failure modes:** `MetaGraphApiError` (`refused` when Instagram will not show this person).
 * - **Side effects:** one Instagram call.
 * - **Notes:** Instagram shows the profile only of someone who messaged or commented; callers fail
 *   open (a contact is saved without it).
 */
export async function readInstagramUserProfile({
  encryptedAccessToken,
  instagramScopedUserId,
  requestId,
  recordUsage,
}: {
  encryptedAccessToken: string;
  instagramScopedUserId: string;
} & MetaGraphCallTracing): Promise<InstagramUserProfile> {
  const answer = await callMetaGraphWithToken<Record<string, unknown>>({
    encryptedAccessToken,
    path: encodeURIComponent(instagramScopedUserId),
    query: { fields: INSTAGRAM_USER_PROFILE_FIELDS },
    requestId,
    recordUsage,
  });
  return {
    name: readAnswerText(answer.name),
    username: readAnswerText(answer.username),
    profilePictureUrl: readAnswerText(answer.profile_pic),
    followerCount: readAnswerCount(answer.follower_count),
    isUserFollowingBusiness:
      typeof answer.is_user_follow_business === 'boolean' ? answer.is_user_follow_business : null,
    isBusinessFollowingUser:
      typeof answer.is_business_follow_user === 'boolean' ? answer.is_business_follow_user : null,
  };
}

/** Options of every Unified Login read made with a connection's token (MC2). */
export interface MetaConnectionReadOptions extends MetaGraphCallTracing {
  /** The connection's system-user token, encrypted with `encryptFieldSecret`. */
  encryptedAccessToken: string;
}

/** Who a Unified Login token is: its business portfolio and its system user (MC5 step 3, F3). */
export interface MetaBusinessIdentity {
  /** Meta's `client_business_id` — the client's business portfolio; digits. */
  clientBusinessId: string;
  /**
   * The `/me` `id` — the business integration system user the token belongs to (the guide's
   * `app_scoped_id`; fix-meta-unified-login F3), or `null` when Meta's answer named none.
   */
  providerUserId: string | null;
}

/**
 * Reads who a Unified Login token is (`GET /me?fields=client_business_id`, MC5 step 3): the business
 * portfolio and, from the same answer's `id`, the system user (fix-meta-unified-login F3).
 *
 * @remarks
 * - **Algorithm:** one Graph read with the token in `Authorization` and `appsecret_proof`; both ids
 *   are read from the flat body or `data[0]` (D33). `id` comes back without being asked for.
 * - **Failure modes:** `MetaGraphApiError`; an answer without `client_business_id` → `outage`; an
 *   answer without a digits-only `id` → `providerUserId` `null` (the connect goes on).
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** both ids are digits, kept as exact strings.
 */
export async function readMetaBusinessIdentity({
  encryptedAccessToken,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions): Promise<MetaBusinessIdentity> {
  const answer = readInstagramAnswerRecord(
    await callMetaGraphWithToken<unknown>({
      callClass: 'token',
      encryptedAccessToken,
      path: 'me',
      query: { fields: 'client_business_id' },
      requestId,
      recordUsage,
    }),
  );
  const clientBusinessId = readAnswerId(answer.client_business_id);
  if (clientBusinessId === null) {
    throw buildMetaGraphMalformedAnswerError({
      operation: '/me (client_business_id)',
      missing: 'client_business_id',
    });
  }
  const providerUserId = readAnswerId(answer.id);
  return {
    clientBusinessId,
    providerUserId:
      providerUserId !== null && INSTAGRAM_ID_REGEX.test(providerUserId) ? providerUserId : null,
  };
}

/** What Meta's `debug_token` says of a stored token (fix-dm-engine-hardening CC1). */
export interface MetaTokenDebugAnswer {
  /** `data.is_valid` — `false` when Meta no longer accepts the token (removed app, expired, …). */
  isValid: boolean;
}

/**
 * Asks Meta whether a stored token is still valid (`GET /debug_token?input_token=…`,
 * fix-dm-engine-hardening CC1, CC4) — the verify-before-revoke of Meta's callbacks: a connection is
 * revoked only when this answers `isValid: false`.
 *
 * @remarks
 * - **Algorithm:** one Graph read; the stored token (decrypted only here) travels as `input_token`
 *   and the app's own access token (`<META_APP_ID>|<META_APP_SECRET>`) in `Authorization`, through
 *   {@link callMetaGraph} (the `meta-graph` timeout and circuit).
 * - **Failure modes:** `MetaGraphApiError` for any failure (`outage` for an answer without
 *   `data.is_valid`); 503 `instagram_not_configured` when the app id or secret is unset.
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** the outbound layer never logs a full URL, so neither token is logged.
 */
export async function debugMetaToken({
  encryptedAccessToken,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions): Promise<MetaTokenDebugAnswer> {
  const appId = getEnv().META_APP_ID;
  const appSecret = readMetaAppSecret();
  if (!appId) throw instagramNotConfiguredError();
  const url = buildMetaGraphUrl({
    path: 'debug_token',
    query: { input_token: decryptFieldSecret(encryptedAccessToken) },
  });
  const answer = await callMetaGraph<{ data?: { is_valid?: unknown } }>({
    callClass: 'token',
    url,
    init: { method: 'GET', headers: { Authorization: `Bearer ${appId}|${appSecret}` } },
    requestId,
    recordUsage,
  });
  if (typeof answer.data?.is_valid !== 'boolean') {
    throw buildMetaGraphMalformedAnswerError({
      operation: '/debug_token',
      missing: 'data.is_valid',
    });
  }
  return { isValid: answer.data.is_valid };
}

/** An Instagram account a Unified Login token is assigned (MC5, MC7). */
export interface MetaAssignedInstagramAccount {
  /** The Instagram user id (`provider_account_id` of the channel account). */
  instagramUserId: string;
  /** `@username` without the `@`, or `null` when Meta did not say. */
  username: string | null;
}

/** The largest page Meta answers for a connection's lists (100 a page — MC13). */
const META_CONNECTION_LIST_LIMIT = '100';

/** The `data` list of a Graph list answer as plain objects, or `outage` when it is not a list. */
function readGraphListData({
  answer,
  operation,
}: {
  answer: InstagramGraphListAnswer;
  operation: string;
}): Record<string, unknown>[] {
  if (!Array.isArray(answer.data)) {
    throw buildMetaGraphMalformedAnswerError({ operation, missing: 'data' });
  }
  return answer.data.map(readAnswerObject);
}

/**
 * The most pages of `/me/assigned_instagram_accounts` one read follows (100 accounts a page).
 *
 * @remarks
 * Rationale: a business portfolio shares a handful of Instagram accounts; ten pages (1,000
 * accounts) is far past any real portfolio and still bounds a misbehaving `paging.next` loop.
 *
 * Consequences of change:
 * - Decreasing → a large portfolio's list is read in part more often (`isComplete` false), so
 *   the token check marks no account of it `account_not_shared`.
 * - Increasing → more Meta calls (and usage) a read can spend before it stops.
 *
 * Last reviewed: 2026-11-25.
 */
export const META_ASSIGNED_ACCOUNTS_MAX_PAGES = 10;

/** The Instagram accounts a token is assigned, and whether Meta's whole list was read. */
export interface MetaAssignedInstagramAccountList {
  /** The accounts read, in Meta's order. */
  accounts: MetaAssignedInstagramAccount[];
  /**
   * `false` when the read stopped at {@link META_ASSIGNED_ACCOUNTS_MAX_PAGES} while Meta still had
   * a next page — an account missing from `accounts` may still be shared.
   */
  isComplete: boolean;
}

/**
 * Lists the Instagram accounts the token's business shares with the app
 * (`GET /me/assigned_instagram_accounts?fields=id,username`, MC5 step 3, MC7, MC10), every page.
 *
 * @remarks
 * - **Algorithm:** Graph reads of 100 with the token in `Authorization` and `appsecret_proof`,
 *   following `paging.cursors.after` while Meta answers `paging.next`, at most
 *   {@link META_ASSIGNED_ACCOUNTS_MAX_PAGES} pages; items without an id are dropped.
 * - **Failure modes:** `MetaGraphApiError` on any page (`auth` for a dead token — MC11), so a list
 *   is never answered with a page missing; no `data` list → `outage`.
 * - **Side effects:** one Meta call per page; its usage goes to `recordUsage`.
 * - **Notes:** re-read at every pick (P55); never cached. `isComplete` is `false` only when the cap
 *   cut the list — the token check then marks no account unshared (P353).
 */
export async function listMetaAssignedInstagramAccounts({
  encryptedAccessToken,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions): Promise<MetaAssignedInstagramAccountList> {
  const accounts: MetaAssignedInstagramAccount[] = [];
  let after: string | undefined;
  for (let page = 0; page < META_ASSIGNED_ACCOUNTS_MAX_PAGES; page += 1) {
    const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
      encryptedAccessToken,
      path: 'me/assigned_instagram_accounts',
      query: { fields: 'id,username', limit: META_CONNECTION_LIST_LIMIT, after },
      requestId,
      recordUsage,
    });
    for (const item of readGraphListData({
      answer,
      operation: '/me/assigned_instagram_accounts',
    })) {
      const instagramUserId = readAnswerId(item.id);
      if (instagramUserId !== null) {
        accounts.push({ instagramUserId, username: readAnswerText(item.username) });
      }
    }
    const hasNextPage = readAnswerText(answer.paging?.next) !== null;
    const afterCursor = readAnswerText(answer.paging?.cursors?.after);
    if (!hasNextPage || afterCursor === null) return { accounts, isComplete: true };
    after = afterCursor;
  }
  return { accounts, isComplete: false };
}

/**
 * The granted permission names of a `/me/permissions` answer, in Meta's order — or `null` when the
 * list is empty, which says nothing (a token type the edge does not serve answers `data: []`). A
 * list naming only declined permissions is an answer: nothing granted (`[]`).
 */
function readGrantedPermissionList(answer: InstagramGraphListAnswer): string[] | null {
  const items = readGraphListData({ answer, operation: '/me/permissions' });
  if (items.length === 0) return null;
  return items.flatMap((item) => {
    const permission = readAnswerText(item.permission);
    return permission !== null && item.status === 'granted' ? [permission] : [];
  });
}

/**
 * Whether a failed `/me/permissions` read may be retried through `/debug_token`
 * (fix-meta-unified-login F1, F-D4): Meta refused the read itself (`refused`, e.g. code 100 for a
 * token type the edge does not serve) or refused it for a permission (`auth` other than code 190).
 * A dead token (190), a throttle or an outage is rethrown — `/debug_token` would not help.
 */
function isPermissionReadRetryable(error: unknown): boolean {
  if (!(error instanceof MetaGraphApiError)) return false;
  if (error.errorClass === 'refused') return true;
  return (
    error.errorClass === 'auth' && error.instagramErrorCode !== INSTAGRAM_ACCESS_TOKEN_ERROR_CODE
  );
}

/**
 * The token's `scopes` as `/debug_token` reports them, with the app token
 * (`<app id>|<app secret>`) — Meta's token introspection, which reads any token type — or `null`
 * when the answer cannot be trusted.
 *
 * @remarks
 * - **Algorithm:** `GET /v27.0/debug_token?input_token=<token>&access_token=<app id>|<app secret>`;
 *   `null` when `data.is_valid` is `false`, `data.app_id` names another app, or `data.scopes` is not
 *   a list; else its names, de-duplicated in Meta's order (`[]` is an answer: nothing granted).
 * - **Failure modes:** `MetaGraphApiError`; `META_APP_ID` or `META_APP_SECRET` unset → 503
 *   `instagram_not_configured` (only those two are needed — a worker without the login settings
 *   still reads it).
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** both tokens ride in the query, as Meta documents the call; the outbound layer never
 *   logs a full URL, and both parameter names hold `token`, so any logged URL redacts them.
 */
async function readMetaDebugTokenScopes({
  encryptedAccessToken,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions): Promise<string[] | null> {
  const appSecret = readMetaAppSecret();
  const appId = getEnv().META_APP_ID;
  if (!appId) throw instagramNotConfiguredError();
  const answer = await callMetaGraph<{ data?: unknown }>({
    callClass: 'token',
    url: buildMetaGraphUrl({
      path: 'debug_token',
      query: {
        input_token: decryptFieldSecret(encryptedAccessToken),
        access_token: `${appId}|${appSecret}`,
      },
    }),
    requestId,
    recordUsage,
  });
  const data = readAnswerObject(answer.data);
  const answeredAppId = readAnswerId(data.app_id);
  if (data.is_valid === false || (answeredAppId !== null && answeredAppId !== appId)) return null;
  if (!Array.isArray(data.scopes)) return null;
  return [...new Set(data.scopes.flatMap((scope) => readAnswerText(scope) ?? []))];
}

/**
 * Reads the permissions the token holds (MC5 step 4, plan:L4577; fix-meta-unified-login F1):
 * `GET /me/permissions` (only `status: granted` counts), else `/debug_token`'s `scopes`.
 *
 * @remarks
 * - **Algorithm:** `/me/permissions` with the token in `Authorization` and `appsecret_proof`; a
 *   non-empty list is the answer (only declined ones → `[]`, which the callback answers
 *   `422 provider_permissions_missing`). When it answers an empty list, or Meta refuses it
 *   (`refused`, or `auth` other than code 190 — {@link isPermissionReadRetryable}), the token's
 *   `scopes` are read from `/debug_token` with the app token — a valid answer for this app is the
 *   answer, `[]` included.
 * - **Failure modes:** a dead token (190), a throttle or an outage of `/me/permissions` is rethrown;
 *   when neither read gives an answer (both empty or refused, `/debug_token` invalid or for another
 *   app), a malformed-answer `outage` (fix-meta-unified-login F-D3), logged as
 *   `meta_graph.permissions_unreadable` with codes only.
 * - **Side effects:** one or two Meta calls; their usage goes to `recordUsage`.
 * - **Notes:** Meta documents neither read for a Business Integration System User token; which one
 *   answers is the fix iteration's owner test O1.
 */
export async function readMetaGrantedPermissions(
  options: MetaConnectionReadOptions,
): Promise<string[]> {
  const { encryptedAccessToken, requestId, recordUsage } = options;
  let firstFailure: unknown = null;
  try {
    const granted = readGrantedPermissionList(
      await callMetaGraphWithToken<InstagramGraphListAnswer>({
        callClass: 'token',
        encryptedAccessToken,
        path: 'me/permissions',
        requestId,
        recordUsage,
      }),
    );
    if (granted !== null) return granted;
  } catch (error) {
    if (!isPermissionReadRetryable(error)) throw error;
    firstFailure = error;
  }
  let secondFailure: unknown = null;
  try {
    const scopes = await readMetaDebugTokenScopes(options);
    if (scopes !== null) return scopes;
  } catch (error) {
    if (error instanceof ServiceUnavailableError) throw error;
    secondFailure = error;
  }
  logger.warn(
    {
      event: 'meta_graph.permissions_unreadable',
      requestId,
      permissionsRead: firstFailure === null ? 'empty' : describeMetaGraphError(firstFailure),
      fallbackRead: secondFailure === null ? 'unusable' : describeMetaGraphError(secondFailure),
    },
    'meta_graph.permissions_unreadable',
  );
  throw buildMetaGraphMalformedAnswerError({
    operation: '/me/permissions and /debug_token',
    missing: 'a usable permission list',
  });
}

/** An ad account the connection's token can read (route 41, MC13). */
export interface MetaAdAccount {
  /** Meta's ad account id, without the `act_` prefix. */
  adAccountId: string;
  name: string | null;
  /** Meta's `account_status` number (1 active, 2 disabled, …), or `null`. */
  accountStatus: number | null;
}

/**
 * Lists the ad accounts of the connection (`GET /me/adaccounts?fields=account_id,name,account_status`,
 * MC13 — Meta's first 100, no paging).
 *
 * @remarks
 * - **Algorithm:** one Graph read with the token in `Authorization` and `appsecret_proof`; items
 *   without `account_id` are dropped.
 * - **Failure modes:** `MetaGraphApiError`; no `data` list → `outage`.
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** the caller checks `ads_read` on the connection first — without it the route answers
 *   an empty list and `meta.ad_access = 'missing'` and never calls this.
 */
export async function listMetaAdAccounts({
  encryptedAccessToken,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions): Promise<MetaAdAccount[]> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: 'me/adaccounts',
    query: { fields: 'account_id,name,account_status', limit: META_CONNECTION_LIST_LIMIT },
    requestId,
    recordUsage,
  });
  return readGraphListData({ answer, operation: '/me/adaccounts' }).flatMap((item) => {
    const adAccountId = readAnswerId(item.account_id);
    return adAccountId === null
      ? []
      : [
          {
            adAccountId,
            name: readAnswerText(item.name),
            accountStatus: readAnswerCount(item.account_status),
          },
        ];
  });
}

/** An ad of one ad account with its Instagram post (route 15, MC13). */
export interface MetaAd {
  adId: string;
  name: string | null;
  /** Meta's `effective_status` (`ACTIVE`, `PAUSED`, …). */
  status: string | null;
  /** The Instagram post the ad runs (`creative.effective_instagram_media_id`), or `null`. */
  instagramMediaId: string | null;
  /**
   * The Instagram account the ad runs as (`creative.instagram_user_id`), or `null` — route 15
   * matches it to a channel account by its Instagram id.
   */
  instagramUserId: string | null;
  thumbnailUrl: string | null;
  /** Meta's `created_time`, as sent. */
  createdAt: string | null;
}

/** Ad fields of route 15 (MC13). */
const META_AD_FIELDS =
  'id,name,effective_status,created_time,creative{effective_instagram_media_id,instagram_user_id,thumbnail_url}';

/**
 * Lists one page of an ad account's ads with their Instagram post
 * (`GET /act_{ad_account_id}/ads`, route 15, MC13 — one ad account at a time, P57).
 *
 * @remarks
 * - **Algorithm:** one Graph read with the token in `Authorization` and `appsecret_proof`,
 *   `limit` (1–50) and Meta's `after` cursor passed through; items without an id are dropped.
 * - **Failure modes:** `MetaGraphApiError` (`refused` for an ad account the token cannot read);
 *   no `data` list → `outage`.
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** `nextCursor` is `paging.cursors.after`, only when Meta has `paging.next`.
 */
export async function listMetaAdAccountAds({
  encryptedAccessToken,
  adAccountId,
  limit,
  after,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions & {
  adAccountId: string;
  limit: number;
  after?: string | undefined;
}): Promise<InstagramGraphPage<MetaAd>> {
  const answer = await callMetaGraphWithToken<InstagramGraphListAnswer>({
    encryptedAccessToken,
    path: `act_${encodeURIComponent(adAccountId)}/ads`,
    query: { fields: META_AD_FIELDS, limit: String(limit), after },
    requestId,
    recordUsage,
  });
  const items = readGraphListData({ answer, operation: '/act_{id}/ads' }).flatMap((item) => {
    const adId = readAnswerId(item.id);
    if (adId === null) return [];
    const creative = readAnswerObject(item.creative);
    return [
      {
        adId,
        name: readAnswerText(item.name),
        status: readAnswerText(item.effective_status),
        instagramMediaId: readAnswerId(creative.effective_instagram_media_id),
        instagramUserId: readAnswerId(creative.instagram_user_id),
        thumbnailUrl: readAnswerText(creative.thumbnail_url),
        createdAt: readAnswerText(item.created_time),
      },
    ];
  });
  const hasNextPage = readAnswerText(answer.paging?.next) !== null;
  return { items, nextCursor: hasNextPage ? readAnswerText(answer.paging?.cursors?.after) : null };
}

/**
 * Reads the Instagram post an ad runs (`GET /{ad_id}?fields=creative{effective_instagram_media_id}`)
 * — the post a past-comments read of an ad-comment automation reads (feat-instagram-dm-sending
 * § 4.C AU32, WC-41).
 *
 * @remarks
 * - **Algorithm:** one Graph read with the token in `Authorization` and `appsecret_proof`.
 * - **Failure modes:** `MetaGraphApiError` (`refused` for an ad the token cannot read).
 * - **Side effects:** one Meta call; its usage goes to `recordUsage`.
 * - **Notes:** `null` when the ad's creative names no Instagram post. Meta documents
 *   `effective_instagram_media_id` as a numeric string, "the ID of an Instagram post to use in an ad"
 *   (`marketing-api/reference/ad-creative`, read 2026-11-29; contract fixture `ad-creative.success`, IA6).
 */
export async function readMetaAdInstagramMediaId({
  encryptedAccessToken,
  adId,
  requestId,
  recordUsage,
}: MetaConnectionReadOptions & { adId: string }): Promise<string | null> {
  const answer = await callMetaGraphWithToken<Record<string, unknown>>({
    encryptedAccessToken,
    path: encodeURIComponent(adId),
    query: { fields: 'creative{effective_instagram_media_id}' },
    requestId,
    recordUsage,
  });
  return readAnswerId(readAnswerObject(answer.creative).effective_instagram_media_id);
}
