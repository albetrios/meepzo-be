import { createHmac } from 'node:crypto';
import { metaGraphCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import {
  META_GRAPH_VERSION,
  META_GRAPH_BASE_URL,
  INSTAGRAM_COMMENT_PAGE_SIZE,
  INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS,
  listInstagramLiveMedia,
  listInstagramMedia,
  listInstagramMediaComments,
  listInstagramStories,
  listInstagramTaggedMedia,
  listInstagramCommentReplies,
  readInstagramAccountDemographics,
  readInstagramAccountInsights,
  readInstagramMediaInsights,
  listMetaAdAccountAds,
  listMetaAdAccounts,
  listMetaAssignedInstagramAccounts,
  readInstagramAccountProfile,
  readInstagramComment,
  readInstagramCommentTime,
  readInstagramLatestConversationTime,
  readInstagramMediaItem,
  readInstagramMentionedComment,
  readInstagramMentionedMedia,
  readInstagramUserProfile,
  readInstagramWebhookSubscribedFields,
  debugMetaToken,
  readMetaBusinessIdentity,
  readMetaAdInstagramMediaId,
  readMetaGrantedPermissions,
  probeInstagramMessageAccess,
  replyToInstagramComment,
  hideInstagramComment,
  unhideInstagramComment,
  deleteInstagramComment,
  sendInstagramMessage,
  sendInstagramReaction,
  sendInstagramSenderAction,
  subscribeInstagramWebhookFields,
  unsubscribeInstagramWebhookFields,
  uploadInstagramMessageAttachment,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { exchangeMetaLoginCode } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-login.js';
import { AUTOMATION_BUTTON_TITLE_MAX_LENGTH } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { composeInstagramMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.js';
import {
  INSTAGRAM_OUTSIDE_MESSAGING_WINDOW_SUBCODE,
  INSTAGRAM_THROTTLE_DEFAULT_RETRY_AFTER_MS,
  INSTAGRAM_THROTTLE_MAX_RETRY_AFTER_MS,
  MetaGraphApiError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { getEnv } from '@/shared/config/env.config.js';
import { INSTAGRAM_OPAQUE_ID_MAX_LENGTH } from '@/shared/constants/instagram.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  decryptFieldSecret,
  encryptFieldSecret,
} from '@/shared/utils/security/field-secret-encryption.util.js';
import {
  redactSensitiveUrl,
  SENSITIVE_REDACTION_PLACEHOLDER,
} from '@/shared/utils/security/sensitive-redaction.util.js';
import nock from 'nock';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { z } from 'zod';

import accountInsightsSuccessFixture from './fixtures/meta-graph/account-insights.success.response.json' with {
  type: 'json',
};
import adCreativeSuccessFixture from './fixtures/meta-graph/ad-creative.success.response.json' with {
  type: 'json',
};
import adAccountsSuccessFixture from './fixtures/meta-graph/ad-accounts.success.response.json' with {
  type: 'json',
};
import adsSuccessFixture from './fixtures/meta-graph/ads.success.response.json' with {
  type: 'json',
};
import assignedInstagramAccountsSuccessFixture from './fixtures/meta-graph/assigned-instagram-accounts.success.response.json' with {
  type: 'json',
};
import assignedInstagramAccountsFirstPageFixture from './fixtures/meta-graph/assigned-instagram-accounts.first-page.response.json' with {
  type: 'json',
};
import commentSuccessFixture from './fixtures/meta-graph/comment.success.response.json' with {
  type: 'json',
};
import conversationsSuccessFixture from './fixtures/meta-graph/conversations.success.response.json' with {
  type: 'json',
};
import commentRepliesSuccessFixture from './fixtures/meta-graph/comment-replies.success.response.json' with {
  type: 'json',
};
import debugTokenSuccessFixture from './fixtures/meta-graph/debug-token.success.response.json' with {
  type: 'json',
};
import followerDemographicsSuccessFixture from './fixtures/meta-graph/follower-demographics.success.response.json' with {
  type: 'json',
};
import graphErrorApplicationThrottledFixture from './fixtures/meta-graph/graph-error.application-throttled.response.json' with {
  type: 'json',
};
import graphErrorBusinessThrottledFixture from './fixtures/meta-graph/graph-error.business-throttled.response.json' with {
  type: 'json',
};
import graphErrorMessageAccessDisabledFixture from './fixtures/meta-graph/graph-error.message-access-disabled.response.json' with {
  type: 'json',
};
import graphErrorMessagingUnavailableFixture from './fixtures/meta-graph/graph-error.messaging-unavailable.response.json' with {
  type: 'json',
};
import graphErrorOutsideMessagingWindowFixture from './fixtures/meta-graph/graph-error.outside-messaging-window.response.json' with {
  type: 'json',
};
import graphErrorQuickReplyRefusedFixture from './fixtures/meta-graph/graph-error.quick-reply-refused.response.json' with {
  type: 'json',
};
import graphErrorRecipientNotFoundFixture from './fixtures/meta-graph/graph-error.recipient-not-found.response.json' with {
  type: 'json',
};
import graphErrorTokenExpiredFixture from './fixtures/meta-graph/graph-error.token-expired.response.json' with {
  type: 'json',
};
import graphErrorTokenInvalidatedFixture from './fixtures/meta-graph/graph-error.token-invalidated.response.json' with {
  type: 'json',
};
import graphErrorUnexpectedFixture from './fixtures/meta-graph/graph-error.unexpected.response.json' with {
  type: 'json',
};
import liveMediaSuccessFixture from './fixtures/meta-graph/live-media.success.response.json' with {
  type: 'json',
};
import meSuccessFixture from './fixtures/meta-graph/instagram-account.success.response.json' with {
  type: 'json',
};
import meWrappedSuccessFixture from './fixtures/meta-graph/instagram-account.wrapped.success.response.json' with {
  type: 'json',
};
import meClientBusinessSuccessFixture from './fixtures/meta-graph/me-client-business.success.response.json' with {
  type: 'json',
};
import mediaCommentsSuccessFixture from './fixtures/meta-graph/media-comments.success.response.json' with {
  type: 'json',
};
import mediaInsightsSuccessFixture from './fixtures/meta-graph/media-insights.success.response.json' with {
  type: 'json',
};
import mediaFirstPageFixture from './fixtures/meta-graph/media.first-page.response.json' with {
  type: 'json',
};
import mediaLastPageFixture from './fixtures/meta-graph/media.last-page.response.json' with {
  type: 'json',
};
import mediaItemSuccessFixture from './fixtures/meta-graph/media-item.success.response.json' with {
  type: 'json',
};
import mentionedCommentSuccessFixture from './fixtures/meta-graph/mentioned-comment.success.response.json' with {
  type: 'json',
};
import mentionedMediaSuccessFixture from './fixtures/meta-graph/mentioned-media.success.response.json' with {
  type: 'json',
};
import messageAttachmentsSuccessFixture from './fixtures/meta-graph/message-attachments.success.response.json' with {
  type: 'json',
};
import messagesSuccessFixture from './fixtures/meta-graph/messages.success.response.json' with {
  type: 'json',
};
import oauthAccessTokenErrorFixture from './fixtures/meta-graph/oauth-access-token.error.response.json' with {
  type: 'json',
};
import permissionsSuccessFixture from './fixtures/meta-graph/permissions.success.response.json' with {
  type: 'json',
};
import storiesSuccessFixture from './fixtures/meta-graph/stories.success.response.json' with {
  type: 'json',
};
import subscribedAppsReadFixture from './fixtures/meta-graph/subscribed-apps.read.response.json' with {
  type: 'json',
};
import subscribedAppsSuccessFixture from './fixtures/meta-graph/subscribed-apps.success.response.json' with {
  type: 'json',
};
import unifiedLoginAccessTokenSuccessFixture from './fixtures/meta-graph/unified-login-access-token.success.response.json' with {
  type: 'json',
};
import userProfileSuccessFixture from './fixtures/meta-graph/user-profile.success.response.json' with {
  type: 'json',
};
import { registerThirdPartyContractTestIsolationHooks } from './helpers/register-contract-test-hooks.js';

registerThirdPartyContractTestIsolationHooks();

/**
 * The wire contract of the one Meta client (routes-final § 1 MC2, re-recorded at
 * feat-instagram-dm-sending ROUTE R3 — the Instagram Login calls, hosts and fixtures are gone, RC-6,
 * WC-35) (`src/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.ts`
 * and `meta-login.ts`): what each call sends to `graph.facebook.com`, where the token travels (only
 * `Authorization`, with `appsecret_proof`), and how Meta's real answers — success and error — are read.
 *
 * Where each fixture's shape comes from (`fixtures/meta-graph/`):
 *
 * | Fixture | Source |
 * | --- | --- |
 * | `unified-login-access-token.success`, `oauth-access-token.error` | Facebook Login for Business — the code exchange `GET /oauth/access_token` (`access_token`, `token_type`; a used code is Graph's `OAuthException` code 100) — developers.facebook.com/docs/facebook-login/facebook-login-for-business, docs/facebook-login/guides/advanced/manual-flow |
 * | `me-client-business.success` | `GET /me?fields=client_business_id` of a business-integration system user token — docs/facebook-login/facebook-login-for-business (Business Integration System User access tokens) |
 * | `assigned-instagram-accounts.success` | the system user's `assigned_instagram_accounts` edge (`id`, `username`, cursor paging) — docs/marketing-api/reference/system-user |
 * | `permissions.success` | `GET /me/permissions` (`permission`, `status` granted / declined) — docs/graph-api/reference/user/permissions |
 * | `debug-token.success` | `GET /debug_token?input_token&access_token=<app token>` → `data` with `type`, `is_valid`, `scopes`, `granular_scopes` (`scope`, `target_ids`) — docs/graph-api/reference/debug_token; the fallback when `/me/permissions` names nothing (fix-meta-unified-login F1) — which of the two answers for a system-user token is still owner test O1 |
 * | `ad-accounts.success`, `ads.success` | `GET /me/adaccounts` and an ad account's `/ads` with `creative{effective_instagram_media_id,instagram_user_id,thumbnail_url}` — docs/marketing-api/reference/ad-account, …/ad-account/ads, …/ad-creative |
 * | `instagram-account.success` / `.wrapped.success` | the IG User node read by its id on `graph.facebook.com` (`id`, `username`, counts) — docs/instagram-platform/instagram-graph-api/reference/ig-user; flat, or inside `data` as Meta's guides print it (D33) |
 * | `media.first-page` / `.last-page`, `stories.success`, `media-item.success` | IG User `/media` and `/stories` edges and the IG Media node (ISO `+0000` timestamps, `children.data`) — docs/instagram-platform/instagram-graph-api/reference/ig-user/media, …/ig-user/stories; Graph's cursor paging (`paging.cursors`, `paging.next` carrying `access_token` as live answers do) — docs/graph-api/results |
 * | `conversations.success` | IG User `/conversations?platform=instagram&fields=updated_time` on `graph.facebook.com` with the system-user token — newest first, `updated_time` with `+0000`, cursor paging — docs/graph-api/reference/conversation, docs/instagram-platform/webhooks (Unified Login: look up direct messages missed while `messages` webhooks were missing, P358) |
 * | `subscribed-apps.success` | `POST` / `DELETE /{id}/subscribed_apps` → `{ success: true }` — docs/instagram-platform/webhooks |
 * | `subscribed-apps.read` | `GET /{id}/subscribed_apps` → `data[]`, one entry per app, keyed by `app_id` with its `subscribed_fields` (no `id`, no `name`) — Meta's verbatim answer on the real account in the 2026-11-27 test run (fix-instagram-automation-test-run T4, IA4). **Unverified:** observed on the real account 2026-11-27; not in Meta's docs — developers.facebook.com/documentation/instagram-platform/webhooks (read 2026-11-29) documents only the `POST` and its `{ "success": true }` |
 * | `messages.success` | Send Messages and Private Replies → `{ recipient_id, message_id }` — docs/messenger-platform/instagram (the Instagram Messaging API on Facebook Login), docs/instagram-platform/private-replies |
 * | `message-attachments.success` | the Attachment Upload API → `{ attachment_id }` for a reusable file (`platform: instagram`, `payload.url`, `is_reusable: true`) — docs/messenger-platform/reference/attachment-upload-api, docs/instagram-platform/instagram-api-with-facebook-login/messaging-api (send a media message by `attachment_id`) |
 * | `comment-replies.success` | IG Comment `/replies` → `{ id }` — docs/instagram-platform/instagram-graph-api/reference/ig-comment/replies |
 * | `user-profile.success` | Instagram User Profile API (Meta's own sample person) — docs/messenger-platform/instagram/features/user-profile |
 * | `graph-error.*` | Graph's error envelope and codes (190 with subcode 460 / 463, 4, 2 with `is_transient`) — docs/graph-api/guides/error-handling; `80002` (the Instagram business-use-case rate limit, subcode 2446079) — docs/graph-api/overview/rate-limiting; `100` / `2534014` — docs/messenger-platform/error-codes; `10` / `2534022` (a message outside the 24-hour messaging window; Messenger's `2018278` means the same) — docs/messenger-platform/error-codes, D32; `100` / `2534015` (the email / phone quick reply refused — kept as a plain refusal; Meta disabled those buttons on 5 Oct 2026, fix-meta-unified-login F2) — the intake's schema-routes § 6.5, no Meta page names it |
 *
 * Meta's documented answers for the readers that had none (fix-instagram-automation-test-run IA6, AC-18). Each row
 * names its page under `https://developers.facebook.com/documentation/instagram-platform/` (the old `/docs/…` paths
 * 404), **read 2026-11-29** (no page shows a "last updated" date). Shapes and field names are Meta's; ids, texts and
 * numbers are this suite's unless the row says verbatim. A field the code reads that the page does not document is
 * marked **unverified** — the real-account re-test (R19) settles it, and each test proves the reader copes without it.
 *
 * | Fixture | Source |
 * | --- | --- |
 * | `media-comments.success` | `GET /{ig-media-id}/comments` — `instagram-graph-api/reference/ig-media/comments.md`, the page's sample verbatim (`data[]` of `timestamp`, `text`, `id`). At most 50 per query. **Unverified:** the paging object (the page shows none on this edge; `after` / `limit` appear only on `/ordered_comments`); `username`, `from` are requestable IG Comment fields but not in the sample; `parent_id` is not among the fields the read noted; replies only by field expansion `replies{…}` |
 * | `comment.success` | `GET /{ig-comment-id}` — `instagram-graph-api/reference/ig-comment.md`: the sample's shape (`hidden`, `media { id }`, `timestamp`, `id`); fields `from { id, username }`, `hidden` (boolean), `id`, `text`, `timestamp` (ISO 8601), `username` |
 * | `live-media.success` | `GET /{ig-user-id}/live_media` — `instagram-graph-api/reference/ig-user/live_media.md`: `{ data: [IG Media], paging: {} }`, an item `id`, `media_type` `BROADCAST`, `media_product_type` `LIVE`, `owner { id }`, `username`, `comments { data }`; only Lives on air now |
 * | `mentioned-media.success` | `GET /{ig-user-id}?fields=mentioned_media.media_id(…){…}` — `instagram-graph-api/reference/ig-user/mentioned_media.md`: the sample's shape (`mentioned_media { caption, media_type, id }`, `id`); fields caption, comments, comments_count, id, like_count, media_type, media_url, owner, timestamp, username. **Unverified:** `permalink` (the code asks for it; not in the fields table) |
 * | `mentioned-comment.success` | `GET /{ig-user-id}?fields=mentioned_comment.comment_id(…){…}` — `instagram-graph-api/reference/ig-user/mentioned_comment.md`: the sample's shape (`mentioned_comment { timestamp, like_count, text, id }`, `id`); fields id, like_count, media, text, timestamp. **Unverified:** `username` (the code asks for it; not a documented field — so a comment mention likely links no contact) |
 * | `ad-creative.success` | `GET /{ad-id}?fields=creative{effective_instagram_media_id}` — https://developers.facebook.com/docs/marketing-api/reference/ad-creative: `effective_instagram_media_id`, a numeric string, "The ID of an Instagram post to use in an ad" |
 * | `media-insights.success` | `GET /{ig-media-id}/insights` — `reference/instagram-media/insights.md`: `data[]` of `name`, `period` `lifetime`, `values: [{ value }]`, `title`, `description`, `total_value { value, breakdowns: [{ dimension_keys, results: [{ dimension_values, value }] }] }`, `id`; no `metric_type`, no `end_time` |
 * | `account-insights.success` | `GET /{ig-user-id}/insights` — `api-reference/instagram-user/insights.md`: `metric_type` `time_series` \| `total_value`, breakdowns only with `total_value`; `data[]` of `name`, `period`, `title`, `description`, `total_value { value, breakdowns: [{ dimension_keys, results: [{ dimension_values, value, end_time }] }] }`, `id`; `paging { previous, next }`. **Unverified:** a `values[]` list (the page shows no `values: [{ value, end_time }]` for the account read; the reader still takes one) |
 * | `follower-demographics.success` | the same page, metric `follower_demographics`: `period` `lifetime`, `timeframe` required (`last_14_days`, `last_30_days`, `last_90_days`, `prev_month`, `this_month`, `this_week`; the reader sends the snapshot's `last_30_days` since fix-instagram-automation-test-run R21, D26), breakdowns age / city / country / gender, nothing under 100 followers, top 45 only. **Unverified:** the page has no JSON for it — the fixture follows its only demographic example (`engaged_audience_demographics`: `dimension_keys ["timeframe","country"]`, `dimension_values ["LAST_90_DAYS","AR"]`) |
 * | `graph-error.message-access-disabled`, `graph-error.messaging-unavailable` | the message-access probe's `off` answers: code `200` (subcode `2534041`, the intake plan's `CODES_ACCESS_OFF`, "(#200) … disabled access to Instagram Direct") and code `10` / subcode `2534077`, in Graph's error envelope (docs/graph-api/guides/error-handling). **Unverified:** observed / not in Meta's docs — `error-codes.md` and `messaging-api.md` (read 2026-11-29) name neither; the messages are this suite's |
 */
describe('Meta outbound contract (`meta-graph.client`)', () => {
  /** The connection's token in plain text — the value that must never reach a URL or a log. */
  const ACCOUNT_ACCESS_TOKEN = 'EAAG-contract-fixture-account-access-token';
  /** The account's Instagram user id — the id every Graph path takes under Unified Login. */
  const APP_USER_ID = meSuccessFixture.id;
  const GRAPH_VERSION_PATH = `/${META_GRAPH_VERSION}`;
  const MEDIA_FIELDS =
    'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,like_count,children{id,media_type,media_url,thumbnail_url}';
  const STORY_FIELDS = 'id,media_type,media_url,thumbnail_url,permalink,timestamp';
  const ACCOUNT_PROFILE_FIELDS =
    'id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website';
  const LOGGER_LEVELS = ['error', 'warn', 'info', 'debug'] as const;

  /** Meta's Graph error envelope (`docs/graph-api/guides/error-handling`). */
  const GraphErrorEnvelopeContractSchema = z.object({
    error: z
      .object({
        message: z.string().min(1),
        type: z.string().min(1),
        code: z.number().int(),
        error_subcode: z.number().int().optional(),
        is_transient: z.boolean().optional(),
        fbtrace_id: z.string().min(1),
      })
      .loose(),
  });
  /** The Unified Login code exchange's answer: a token that never ends (no `expires_in`, D24). */
  const UnifiedLoginTokenContractSchema = z.object({
    access_token: z.string().min(1),
    token_type: z.literal('bearer'),
    /** Present only for a configuration whose token ends (P355). */
    expires_in: z.number().int().nonnegative().optional(),
  });
  /** One page of an edge with Graph's cursor paging. */
  const GraphListPageContractSchema = z.object({
    data: z.array(z.object({ id: z.string().regex(/^\d+$/) }).loose()),
    paging: z
      .object({
        cursors: z.object({ before: z.string().min(1), after: z.string().min(1) }),
        next: z.url().optional(),
      })
      .optional(),
  });
  /** An IG Media node: ids are digit strings, timestamps ISO 8601 with `+0000`. */
  const MediaNodeContractSchema = z
    .object({
      id: z.string().regex(/^\d+$/),
      media_type: z.enum(['IMAGE', 'VIDEO', 'CAROUSEL_ALBUM']),
      permalink: z.url(),
      timestamp: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0000$/),
    })
    .loose();

  /**
   * The `appsecret_proof` every call with a customer's token carries (SE.M.14): the HMAC-SHA256 of
   * the token keyed by the app secret, hex — computed here, apart from the client, so the wire is pinned.
   */
  function appSecretProofQuery(): { appsecret_proof: string } {
    return {
      appsecret_proof: createHmac('sha256', String(getEnv().META_APP_SECRET))
        .update(ACCOUNT_ACCESS_TOKEN)
        .digest('hex'),
    };
  }

  let encryptedAccountAccessToken = '';
  let loggerSpies: ReturnType<typeof vi.spyOn>[] = [];

  /** The Graph host, expecting the account's token in the `Authorization` header (IA4). */
  function graphWithAccountToken(): nock.Scope {
    return nock(META_GRAPH_BASE_URL).matchHeader('authorization', `Bearer ${ACCOUNT_ACCESS_TOKEN}`);
  }

  /** The full URL that reached nock: a `Request` when the call used `fetch`, else a path string. */
  function readInterceptedUrl({
    interceptedUri,
    baseUrl,
  }: {
    interceptedUri: unknown;
    baseUrl: string;
  }): string {
    return typeof interceptedUri === 'string'
      ? new URL(interceptedUri, baseUrl).toString()
      : (interceptedUri as { url: string }).url;
  }

  /** A Graph URL carries no token: no `access_token` parameter and no plain token anywhere. */
  function expectUrlWithoutToken(url: string): void {
    expect(new URL(url).searchParams.has('access_token')).toBe(false);
    expect(url).not.toContain(ACCOUNT_ACCESS_TOKEN);
  }

  /** Silences the logger and returns a reader of everything logged since, errors expanded. */
  function recordLoggedText(): () => string {
    loggerSpies = LOGGER_LEVELS.map((level) =>
      vi.spyOn(logger, level).mockImplementation(() => undefined),
    );
    return () =>
      JSON.stringify(
        loggerSpies.flatMap((spy) => spy.mock.calls),
        (_key, value: unknown) =>
          value instanceof Error ? { ...value, name: value.name, message: value.message } : value,
      );
  }

  /** An error as text — its message and every own field — to prove what it never carries. */
  function describeRejection(rejection: unknown): string {
    return rejection instanceof Error
      ? `${rejection.message} ${JSON.stringify({ ...rejection })}`
      : String(rejection);
  }

  beforeEach(() => {
    encryptedAccountAccessToken = encryptFieldSecret(ACCOUNT_ACCESS_TOKEN);
  });

  afterEach(() => {
    for (const spy of loggerSpies) spy.mockRestore();
    loggerSpies = [];
    // Every interceptor was used: each call went exactly where the contract says.
    expect(nock.pendingMocks()).toEqual([]);
  });

  describe('the Unified Login calls (MC2, MC5, MC13)', () => {
    test('the code exchange sends the app id, secret, return page and code to graph.facebook.com and encrypts the answer', async () => {
      const environment = getEnv();
      UnifiedLoginTokenContractSchema.parse(unifiedLoginAccessTokenSuccessFixture);
      let interceptedUrl = '';
      nock(META_GRAPH_BASE_URL)
        .get(`${GRAPH_VERSION_PATH}/oauth/access_token`)
        .query({
          client_id: String(environment.META_APP_ID),
          client_secret: String(environment.META_APP_SECRET),
          redirect_uri: String(environment.META_REDIRECT_URI),
          code: 'AQB-contract-code',
        })
        .reply(200, (interceptedUri: string) => {
          interceptedUrl = readInterceptedUrl({ interceptedUri, baseUrl: META_GRAPH_BASE_URL });
          return unifiedLoginAccessTokenSuccessFixture;
        });
      const readLoggedText = recordLoggedText();

      const token = await exchangeMetaLoginCode({ code: 'AQB-contract-code' });

      expect(token.encryptedAccessToken).not.toContain(
        unifiedLoginAccessTokenSuccessFixture.access_token,
      );
      expect(decryptFieldSecret(token.encryptedAccessToken)).toBe(
        unifiedLoginAccessTokenSuccessFixture.access_token,
      );
      // No `expires_in`: the configuration's token never ends (P355).
      expect(token.expiresAt).toBeNull();
      // The secret rides the query, as Meta documents the exchange; every logged URL is redacted.
      expect(redactSensitiveUrl(interceptedUrl)).not.toContain(String(environment.META_APP_SECRET));
      expect(redactSensitiveUrl(interceptedUrl)).toContain(SENSITIVE_REDACTION_PLACEHOLDER);
      expect(readLoggedText()).not.toContain(String(environment.META_APP_SECRET));
    });

    test('the permission read falls back to /debug_token with the app token; both tokens ride the query, every logged URL is redacted (F1)', async () => {
      const environment = getEnv();
      const appAccessToken = `${environment.META_APP_ID}|${environment.META_APP_SECRET}`;
      let interceptedUrl = '';
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/me/permissions`)
        .query(appSecretProofQuery())
        .reply(200, { data: [] });
      nock(META_GRAPH_BASE_URL)
        .get(`${GRAPH_VERSION_PATH}/debug_token`)
        .query({ input_token: ACCOUNT_ACCESS_TOKEN, access_token: appAccessToken })
        .reply(200, (interceptedUri: string) => {
          interceptedUrl = readInterceptedUrl({ interceptedUri, baseUrl: META_GRAPH_BASE_URL });
          // Meta answers for the asking app: the fixture's `app_id` is this environment's.
          return {
            ...debugTokenSuccessFixture,
            data: { ...debugTokenSuccessFixture.data, app_id: String(environment.META_APP_ID) },
          };
        });
      const readLoggedText = recordLoggedText();

      await expect(
        readMetaGrantedPermissions({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual(debugTokenSuccessFixture.data.scopes);
      expect(redactSensitiveUrl(interceptedUrl)).not.toContain(ACCOUNT_ACCESS_TOKEN);
      expect(redactSensitiveUrl(interceptedUrl)).not.toContain(String(environment.META_APP_SECRET));
      expect(readLoggedText()).not.toContain(ACCOUNT_ACCESS_TOKEN);
      expect(readLoggedText()).not.toContain(String(environment.META_APP_SECRET));
    });

    test('a used code is refused — never an outage, never a circuit failure', async () => {
      GraphErrorEnvelopeContractSchema.parse(oauthAccessTokenErrorFixture);
      nock(META_GRAPH_BASE_URL)
        .get(`${GRAPH_VERSION_PATH}/oauth/access_token`)
        .query(true)
        .reply(400, oauthAccessTokenErrorFixture);
      recordLoggedText();

      await expect(exchangeMetaLoginCode({ code: 'AQB-used' })).rejects.toMatchObject({
        errorClass: 'refused',
        instagramErrorCode: 100,
        countsAsCircuitFailure: false,
      });
    });

    test('the business, the assigned accounts and the granted permissions are read with the token in Authorization only', async () => {
      const interceptedUrls: string[] = [];
      const record = (body: unknown) => (interceptedUri: string) => {
        interceptedUrls.push(readInterceptedUrl({ interceptedUri, baseUrl: META_GRAPH_BASE_URL }));
        return body;
      };
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/me`)
        .query((query) => query.fields === 'client_business_id' && Boolean(query.appsecret_proof))
        .reply(200, record(meClientBusinessSuccessFixture))
        .get(`${GRAPH_VERSION_PATH}/me/assigned_instagram_accounts`)
        .query((query) => query.fields === 'id,username' && query.limit === '100')
        .reply(200, record(assignedInstagramAccountsSuccessFixture))
        .get(`${GRAPH_VERSION_PATH}/me/permissions`)
        .query(true)
        .reply(200, record(permissionsSuccessFixture));

      await expect(
        readMetaBusinessIdentity({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual({
        clientBusinessId: meClientBusinessSuccessFixture.client_business_id,
        providerUserId: meClientBusinessSuccessFixture.id,
      });
      await expect(
        listMetaAssignedInstagramAccounts({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual({
        accounts: assignedInstagramAccountsSuccessFixture.data.map((account) => ({
          instagramUserId: account.id,
          username: account.username,
        })),
        isComplete: true,
      });
      // A declined permission is not granted.
      await expect(
        readMetaGrantedPermissions({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual([
        'instagram_basic',
        'instagram_manage_messages',
        'instagram_manage_comments',
      ]);
      for (const url of interceptedUrls) expectUrlWithoutToken(url);
    });

    test('debug_token sends the stored token as input_token and the app token in Authorization (fix-dm-engine-hardening CC1)', async () => {
      const environment = getEnv();
      nock(META_GRAPH_BASE_URL)
        .matchHeader(
          'authorization',
          `Bearer ${environment.META_APP_ID}|${environment.META_APP_SECRET}`,
        )
        .get(`${GRAPH_VERSION_PATH}/debug_token`)
        .query((query) => query.input_token === ACCOUNT_ACCESS_TOKEN)
        .reply(200, { data: { app_id: environment.META_APP_ID, is_valid: false } });

      await expect(
        debugMetaToken({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual({ isValid: false });
    });

    test('a debug_token answer without data.is_valid is an outage (the check stays pending)', async () => {
      nock(META_GRAPH_BASE_URL)
        .get(`${GRAPH_VERSION_PATH}/debug_token`)
        .query(true)
        .reply(200, { data: {} });

      await expect(
        debugMetaToken({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).rejects.toMatchObject({ errorClass: 'outage' });
    });

    test("the assigned accounts follow Meta's paging.next with the after cursor until the last page (P353)", async () => {
      GraphListPageContractSchema.parse(assignedInstagramAccountsFirstPageFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/me/assigned_instagram_accounts`)
        .query(
          (query) =>
            query.fields === 'id,username' && query.limit === '100' && query.after === undefined,
        )
        .reply(200, assignedInstagramAccountsFirstPageFixture)
        .get(`${GRAPH_VERSION_PATH}/me/assigned_instagram_accounts`)
        .query(
          (query) =>
            query.after === assignedInstagramAccountsFirstPageFixture.paging.cursors.after &&
            Boolean(query.appsecret_proof),
        )
        .reply(200, assignedInstagramAccountsSuccessFixture);

      const list = await listMetaAssignedInstagramAccounts({
        encryptedAccessToken: encryptedAccountAccessToken,
      });

      expect(list.isComplete).toBe(true);
      expect(list.accounts.map((account) => account.instagramUserId)).toEqual([
        '17841400000000101',
        ...assignedInstagramAccountsSuccessFixture.data.map((account) => account.id),
      ]);
    });

    test("the ad accounts, then one ad account's ads with their Instagram post and Meta's cursor", async () => {
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/me/adaccounts`)
        .query(true)
        .reply(200, adAccountsSuccessFixture)
        .get(`${GRAPH_VERSION_PATH}/act_1234567890123/ads`)
        .query((query) => query.limit === '25' && query.after === 'cursor-one')
        .reply(200, adsSuccessFixture);

      await expect(
        listMetaAdAccounts({ encryptedAccessToken: encryptedAccountAccessToken }),
      ).resolves.toEqual([
        { adAccountId: '1234567890123', name: 'Contract Fixture Ads', accountStatus: 1 },
      ]);
      const page = await listMetaAdAccountAds({
        encryptedAccessToken: encryptedAccountAccessToken,
        adAccountId: '1234567890123',
        limit: 25,
        after: 'cursor-one',
      });
      expect(page.items).toEqual([
        {
          adId: '120200000000000001',
          name: 'Winter sale',
          status: 'ACTIVE',
          instagramMediaId: '18030000000000001',
          instagramUserId: '17841400000000001',
          thumbnailUrl: 'https://scontent.cdninstagram.com/v/contract-fixture-ad.jpg',
          createdAt: '2026-11-01T10:00:00+0000',
        },
      ]);
      // The cursor, never paging.next (it carries a token).
      expect(page.nextCursor).toBe(adsSuccessFixture.paging.cursors.after);
    });
  });

  describe('the Graph reads (the token in the Authorization header, never the URL)', () => {
    /** The IG User node read by its id: the id as a digit string, counts. */
    const AccountProfileContractSchema = z
      .object({
        id: z.string().regex(/^\d+$/),
        username: z.string().min(1),
        followers_count: z.number().int().nonnegative(),
        follows_count: z.number().int().nonnegative(),
        media_count: z.number().int().nonnegative(),
      })
      .loose();
    /** The account both `/me` fixtures describe, as the client maps it. */
    const expectedAccountProfile = {
      instagramUserId: meSuccessFixture.id,
      username: meSuccessFixture.username,
      name: meSuccessFixture.name,
      profilePictureUrl: meSuccessFixture.profile_picture_url,
      followersCount: meSuccessFixture.followers_count,
      followsCount: meSuccessFixture.follows_count,
      mediaCount: meSuccessFixture.media_count,
      biography: meSuccessFixture.biography,
      website: meSuccessFixture.website,
    };

    test('the account read asks for the profile fields by its id and maps the account', async () => {
      AccountProfileContractSchema.parse(meSuccessFixture);
      let interceptedUrl = '';
      graphWithAccountToken()
        .matchHeader('x-request-id', 'contract-instagram-request')
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query((query) => query.fields === ACCOUNT_PROFILE_FIELDS)
        .reply(200, (interceptedUri: string) => {
          interceptedUrl = readInterceptedUrl({
            interceptedUri,
            baseUrl: META_GRAPH_BASE_URL,
          });
          return meSuccessFixture;
        });

      const accountProfile = await readInstagramAccountProfile({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        requestId: 'contract-instagram-request',
      });

      expectUrlWithoutToken(interceptedUrl);
      expect(accountProfile).toEqual(expectedAccountProfile);
    });

    test("the account wrapped in data, as Meta's guide prints it, is read from data[0] — the same account as the flat answer (D33)", async () => {
      z.object({ data: z.array(AccountProfileContractSchema).min(1) }).parse(
        meWrappedSuccessFixture,
      );
      expect(meWrappedSuccessFixture.data[0]).toEqual(meSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query((query) => query.fields === ACCOUNT_PROFILE_FIELDS)
        .reply(200, meWrappedSuccessFixture);

      await expect(
        readInstagramAccountProfile({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
        }),
      ).resolves.toEqual(expectedAccountProfile);
    });

    test("media pages follow Instagram's after cursor and never hand back paging.next, which carries a token", async () => {
      GraphListPageContractSchema.parse(mediaFirstPageFixture);
      GraphListPageContractSchema.parse(mediaLastPageFixture);
      // The recorded next page is on the Graph host and version the client calls (AC-1.17).
      const recordedNext = new URL(mediaFirstPageFixture.paging.next);
      expect(recordedNext.origin).toBe(META_GRAPH_BASE_URL);
      expect(recordedNext.pathname.startsWith(`${GRAPH_VERSION_PATH}/`)).toBe(true);
      for (const mediaNode of [...mediaFirstPageFixture.data, ...mediaLastPageFixture.data]) {
        MediaNodeContractSchema.parse(mediaNode);
      }
      const interceptedUrls: string[] = [];
      const nextCursor = mediaFirstPageFixture.paging.cursors.after;
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/media`)
        .query({ fields: MEDIA_FIELDS, limit: '2', ...appSecretProofQuery() })
        .reply(200, (interceptedUri: string) => {
          interceptedUrls.push(
            readInterceptedUrl({ interceptedUri, baseUrl: META_GRAPH_BASE_URL }),
          );
          return mediaFirstPageFixture;
        });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/media`)
        .query({ fields: MEDIA_FIELDS, limit: '2', after: nextCursor, ...appSecretProofQuery() })
        .reply(200, (interceptedUri: string) => {
          interceptedUrls.push(
            readInterceptedUrl({ interceptedUri, baseUrl: META_GRAPH_BASE_URL }),
          );
          return mediaLastPageFixture;
        });
      const listOptions = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        limit: 2,
      };

      const firstPage = await listInstagramMedia(listOptions);
      const lastPage = await listInstagramMedia({ ...listOptions, after: nextCursor });

      expect(firstPage).toEqual({
        items: mediaFirstPageFixture.data,
        nextCursor,
        isCollaboratorsExpansionRefused: false,
      });
      expect(lastPage).toEqual({
        items: mediaLastPageFixture.data,
        nextCursor: null,
        isCollaboratorsExpansionRefused: false,
      });
      // Meta's `paging.next` URL repeats the account's token; only the bare cursor leaves the client.
      expect(JSON.stringify([firstPage, lastPage])).not.toContain(ACCOUNT_ACCESS_TOKEN);
      for (const interceptedUrl of interceptedUrls) expectUrlWithoutToken(interceptedUrl);
    });

    test('stories list with the story fields; a page without paging.next has no next cursor', async () => {
      GraphListPageContractSchema.parse(storiesSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/stories`)
        .query({ fields: STORY_FIELDS, limit: '25', ...appSecretProofQuery() })
        .reply(200, storiesSuccessFixture);

      const storiesPage = await listInstagramStories({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        limit: 25,
      });

      expect(storiesPage).toEqual({ items: storiesSuccessFixture.data, nextCursor: null });
    });

    test("an account's day of insights is read from Meta's documented total_value answer, breakdowns and paging ignored (IN3, IA6)", async () => {
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/insights`)
        .query({
          metric: 'reach,views',
          period: 'day',
          metric_type: 'total_value',
          since: '1795737600',
          until: '1795824000',
          ...appSecretProofQuery(),
        })
        .reply(200, accountInsightsSuccessFixture);

      const metrics = await readInstagramAccountInsights({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        metrics: ['reach', 'views'],
        since: 1795737600,
        until: 1795824000,
      });

      expect(metrics).toEqual({ reach: 1240, views: 3100 });
    });

    test("an account metric answered with a values list — not in Meta's docs for the account read, unverified — is still read; one without a number is left out (IN3)", async () => {
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/insights`)
        .query(true)
        .reply(200, {
          data: [
            { name: 'views', period: 'day', values: [{ value: 3100 }] },
            { name: 'no_value', period: 'day' },
          ],
        });

      const metrics = await readInstagramAccountInsights({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        metrics: ['views', 'no_value'],
        since: 1795737600,
        until: 1795824000,
      });

      expect(metrics).toEqual({ views: 3100 });
    });

    test("a post's insights are read by its media id from Meta's documented answer: values[{ value }], total_value first (IN3, IA6)", async () => {
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/17900000000000003/insights`)
        .query({ metric: 'reach,likes', ...appSecretProofQuery() })
        .reply(200, mediaInsightsSuccessFixture);

      const metrics = await readInstagramMediaInsights({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramMediaId: '17900000000000003',
        metrics: ['reach', 'likes'],
      });

      expect(metrics).toEqual({ reach: 820, likes: 64 });
    });

    test('tagged media lists with the tagged fields and passes the bare after cursor (feat-instagram-engage IM6)', async () => {
      const taggedPage = {
        data: [
          {
            id: '17900000000000004',
            username: 'maria.makes',
            caption: 'My new mug',
            media_type: 'IMAGE',
            media_url: 'https://scontent.cdninstagram.com/v/maria-mug.jpg',
            permalink: 'https://www.instagram.com/p/MariaMug/',
            timestamp: '2026-11-27T18:20:00+0000',
          },
        ],
        paging: { cursors: { before: 'QVFIUa', after: 'QVFIUb' } },
      };
      GraphListPageContractSchema.parse(taggedPage);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/tags`)
        .query({
          fields: 'id,username,caption,media_type,media_url,thumbnail_url,permalink,timestamp',
          limit: '25',
          ...appSecretProofQuery(),
        })
        .reply(200, taggedPage);

      const page = await listInstagramTaggedMedia({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        limit: 25,
      });

      expect(page).toEqual({ items: taggedPage.data, nextCursor: null });
    });

    test("the mentioned caption is read from Meta's documented mentioned_media answer with its writer (owner{id}); permalink (unverified) absent reads null (EO1, IA6, MN1)", async () => {
      const fields =
        'mentioned_media.media_id(17873440459141021){caption,username,timestamp,permalink,media_type,owner{id}}';
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, mentionedMediaSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, {
          ...mentionedMediaSuccessFixture,
          mentioned_media: {
            ...mentionedMediaSuccessFixture.mentioned_media,
            username: 'maria.makes',
            timestamp: '2026-11-28T09:00:00+0000',
            permalink: 'https://www.instagram.com/p/MariaPost/',
            owner: { id: '17841400000000777' },
          },
        });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, { id: APP_USER_ID });
      const read = () =>
        readInstagramMentionedMedia({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          instagramMediaId: '17873440459141021',
        });

      // Meta's documented fields: the caption and the type, no writer.
      expect(await read()).toEqual({
        text: 'Love this @acme.shop',
        username: null,
        timestamp: null,
        permalink: null,
        mediaType: 'image',
        authorInstagramUserId: null,
      });
      expect(await read()).toEqual({
        text: 'Love this @acme.shop',
        username: 'maria.makes',
        timestamp: new Date('2026-11-28T09:00:00.000Z'),
        permalink: 'https://www.instagram.com/p/MariaPost/',
        mediaType: 'image',
        authorInstagramUserId: '17841400000000777',
      });
      // No `mentioned_media` → nothing read (IA5).
      expect(await read()).toBeNull();
    });

    test("the mentioned comment is read from Meta's documented mentioned_comment answer with its writer (from{id,username}): no username (unverified) → null; no field → null (IA5, IA6, MN1)", async () => {
      const fields =
        'mentioned_comment.comment_id(17873440459141021){text,username,timestamp,from{id,username}}';
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, mentionedCommentSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, {
          ...mentionedCommentSuccessFixture,
          mentioned_comment: {
            ...mentionedCommentSuccessFixture.mentioned_comment,
            from: { id: '17841400000000777', username: 'maria.makes' },
          },
        });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, {
          ...mentionedCommentSuccessFixture,
          mentioned_comment: {
            ...mentionedCommentSuccessFixture.mentioned_comment,
            username: 'maria.makes',
          },
        });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query({ fields, ...appSecretProofQuery() })
        .reply(200, { id: APP_USER_ID });
      const read = () =>
        readInstagramMentionedComment({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          instagramCommentId: '17873440459141021',
        });

      // Meta's documented fields: the text and the time, no writer — the intake links no contact.
      expect(await read()).toEqual({
        text: 'cc @acme.shop',
        username: null,
        timestamp: new Date('2017-05-03T16:09:08.000Z'),
        permalink: null,
        mediaType: null,
        authorInstagramUserId: null,
      });
      // `from` names the writer; its username stands in when `username` is absent (MN1).
      expect(await read()).toEqual({
        text: 'cc @acme.shop',
        username: 'maria.makes',
        timestamp: new Date('2017-05-03T16:09:08.000Z'),
        permalink: null,
        mediaType: null,
        authorInstagramUserId: '17841400000000777',
      });
      expect((await read())?.username).toBe('maria.makes');
      expect(await read()).toBeNull();
    });

    test("the comment replies read asks the replies' writer fields and pages by Meta's cursor (change-instagram-ux-polish CM3)", async () => {
      const commentId = '17800000000000005';
      const reply = {
        id: '17800000000000999',
        text: 'Sent you a DM!',
        timestamp: '2026-11-30T09:05:00+0000',
        username: 'acme.shop',
        from: { id: APP_USER_ID, username: 'acme.shop' },
      };
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${commentId}/replies`)
        .query({ fields: 'id,text,timestamp,username,from', limit: '50', ...appSecretProofQuery() })
        .reply(200, {
          data: [reply, { text: 'no id' }],
          paging: { cursors: { after: 'cursor-2' }, next: 'https://graph.facebook.com/next' },
        });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${commentId}/replies`)
        .query({
          fields: 'id,text,timestamp,username,from',
          limit: '50',
          after: 'cursor-2',
          ...appSecretProofQuery(),
        })
        .reply(200, { data: [] });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${commentId}/replies`)
        .query(true)
        .reply(200, { error_free: true });

      expect(
        await listInstagramCommentReplies({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramCommentId: commentId,
        }),
      ).toEqual({ items: [reply], nextCursor: 'cursor-2' });
      expect(
        await listInstagramCommentReplies({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramCommentId: commentId,
          after: 'cursor-2',
        }),
      ).toEqual({ items: [], nextCursor: null });
      // An answer without `data` is malformed (an outage to the caller).
      await expect(
        listInstagramCommentReplies({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramCommentId: commentId,
        }),
      ).rejects.toBeInstanceOf(MetaGraphApiError);
    });

    test('the single media read asks for the media fields and keeps the carousel children as sent', async () => {
      MediaNodeContractSchema.parse(mediaItemSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${mediaItemSuccessFixture.id}`)
        .query({ fields: MEDIA_FIELDS, ...appSecretProofQuery() })
        .reply(200, mediaItemSuccessFixture);

      const mediaItem = await readInstagramMediaItem({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramMediaId: mediaItemSuccessFixture.id,
      });

      expect(mediaItem).toEqual(mediaItemSuccessFixture);
    });

    test("the profile read, the follow check and whether the account follows her come from one read of the person's Instagram-scoped id", async () => {
      z.object({
        name: z.string().min(1),
        username: z.string().min(1),
        profile_pic: z.url(),
        follower_count: z.number().int().nonnegative(),
        is_user_follow_business: z.boolean(),
        is_business_follow_user: z.boolean(),
      })
        .loose()
        .parse(userProfileSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${userProfileSuccessFixture.id}`)
        .query({
          fields:
            'name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user',
          ...appSecretProofQuery(),
        })
        .reply(200, userProfileSuccessFixture);

      const userProfile = await readInstagramUserProfile({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramScopedUserId: userProfileSuccessFixture.id,
      });

      // `false` stays `false` — a person who does not follow is not "unknown"; Meta's documented
      // sample answers `is_business_follow_user: true` — the account follows her (feat-audience CT11).
      expect(userProfile).toEqual({
        name: userProfileSuccessFixture.name,
        username: userProfileSuccessFixture.username,
        profilePictureUrl: userProfileSuccessFixture.profile_pic,
        followerCount: userProfileSuccessFixture.follower_count,
        isUserFollowingBusiness: false,
        isBusinessFollowingUser: true,
      });
    });
  });

  describeWithHardeningFlags({
    title:
      'the follower-demographics read sends the documented timeframe (fix-instagram-automation-test-run R21, D26)',
    body: () => {
      test("an account's audience is asked with Meta's required timeframe, keeps Meta's breakdowns by metric; none answered reads null (IN3, IA6 unverified shape)", async () => {
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/insights`)
          .query({
            metric: 'follower_demographics',
            period: 'lifetime',
            timeframe: 'last_30_days',
            metric_type: 'total_value',
            breakdown: 'country',
            ...appSecretProofQuery(),
          })
          .reply(200, followerDemographicsSuccessFixture);
        // Under 100 followers Meta returns nothing for it.
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/insights`)
          .query(true)
          .reply(200, { data: [] });

        const answered = await readInstagramAccountDemographics({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          breakdowns: ['country'],
          timeframe: 'last_30_days',
        });
        const heldBack = await readInstagramAccountDemographics({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          breakdowns: ['country'],
          timeframe: 'last_30_days',
        });

        expect(answered).toEqual({
          follower_demographics: followerDemographicsSuccessFixture.data[0]?.total_value.breakdowns,
        });
        expect(heldBack).toBeNull();
      });
    },
  });

  describeWithHardeningFlags({
    title:
      "Meta's documented answers for the comment, Live, message-access and ad readers (fix-instagram-automation-test-run IA6)",
    body: () => {
      const COMMENT_FIELDS = 'id,text,timestamp,username,from,parent_id';
      /** An IG Comment as Meta's pages print it: a digit id, an ISO 8601 `+0000` time. */
      const CommentNodeContractSchema = z
        .object({
          id: z.string().regex(/^\d+$/),
          timestamp: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0000$/),
        })
        .loose();

      test("a post's comments page is Meta's sample verbatim: the items as sent, no paging (unverified) → no next page", async () => {
        z.object({ data: z.array(CommentNodeContractSchema) })
          .strict()
          .parse(mediaCommentsSuccessFixture);
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/17895695668004550/comments`)
          .query({
            fields: COMMENT_FIELDS,
            limit: String(INSTAGRAM_COMMENT_PAGE_SIZE),
            ...appSecretProofQuery(),
          })
          .reply(200, mediaCommentsSuccessFixture);
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/17895695668004550/comments`)
          .query({
            fields: `${COMMENT_FIELDS},replies{${COMMENT_FIELDS}}`,
            limit: '50',
            after: 'QVFIUmNvbW1lbnRz',
            ...appSecretProofQuery(),
          })
          .reply(200, { data: [{ text: 'no id' }, ...mediaCommentsSuccessFixture.data] });

        const firstPage = await listInstagramMediaComments({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramMediaId: '17895695668004550',
          isRepliesIncluded: false,
        });
        const repliesPage = await listInstagramMediaComments({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramMediaId: '17895695668004550',
          isRepliesIncluded: true,
          after: 'QVFIUmNvbW1lbnRz',
        });

        // No username, from or parent_id in Meta's sample: the item is kept as sent.
        expect(firstPage).toEqual({ items: mediaCommentsSuccessFixture.data, nextCursor: null });
        // An item without an id is dropped.
        expect(repliesPage).toEqual({ items: mediaCommentsSuccessFixture.data, nextCursor: null });
      });

      test("one comment's time is read from Meta's IG Comment answer; no timestamp reads null", async () => {
        CommentNodeContractSchema.parse(commentSuccessFixture);
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${commentSuccessFixture.id}`)
          .query({ fields: 'timestamp', ...appSecretProofQuery() })
          .reply(200, commentSuccessFixture)
          .get(`${GRAPH_VERSION_PATH}/${commentSuccessFixture.id}`)
          .query({ fields: 'timestamp', ...appSecretProofQuery() })
          .reply(200, { id: commentSuccessFixture.id });
        const read = () =>
          readInstagramCommentTime({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramCommentId: commentSuccessFixture.id,
          });

        expect(await read()).toEqual(new Date('2017-05-19T23:27:28.000Z'));
        expect(await read()).toBeNull();
      });

      test("one comment's hidden flag is read from Meta's IG Comment answer: false, true, absent → shown; no id → outage", async () => {
        z.object({ id: z.string().regex(/^\d+$/), hidden: z.boolean() })
          .loose()
          .parse(commentSuccessFixture);
        const commentPath = `${GRAPH_VERSION_PATH}/${commentSuccessFixture.id}`;
        const commentQuery = { fields: 'id,hidden', ...appSecretProofQuery() };
        graphWithAccountToken()
          .get(commentPath)
          .query(commentQuery)
          .reply(200, commentSuccessFixture)
          .get(commentPath)
          .query(commentQuery)
          .reply(200, { ...commentSuccessFixture, hidden: true })
          .get(commentPath)
          .query(commentQuery)
          .reply(200, { id: commentSuccessFixture.id })
          .get(commentPath)
          .query(commentQuery)
          .reply(200, { hidden: true });
        const read = () =>
          readInstagramComment({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramCommentId: commentSuccessFixture.id,
          });

        expect(await read()).toEqual({ isHidden: false });
        expect(await read()).toEqual({ isHidden: true });
        expect(await read()).toEqual({ isHidden: false });
        await expect(read()).rejects.toMatchObject({ errorClass: 'outage' });
      });

      test("the Lives on air are read from Meta's live_media answer; its empty paging object → no next page", async () => {
        z.object({
          data: z.array(
            z
              .object({
                id: z.string().regex(/^\d+$/),
                media_type: z.literal('BROADCAST'),
                media_product_type: z.literal('LIVE'),
              })
              .loose(),
          ),
          paging: z.object({}).loose(),
        }).parse(liveMediaSuccessFixture);
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/live_media`)
          .query({ fields: 'id', limit: '25', ...appSecretProofQuery() })
          .reply(200, liveMediaSuccessFixture)
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/live_media`)
          .query(true)
          .reply(200, { data: [] });
        const read = () =>
          listInstagramLiveMedia({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramUserId: APP_USER_ID,
            limit: 25,
          });

        expect(await read()).toEqual({ items: liveMediaSuccessFixture.data, nextCursor: null });
        // No Live on air: an empty list, never a failure.
        expect(await read()).toEqual({ items: [], nextCursor: null });
      });

      test("the message-access probe: an answer → on; 200 and 10 / 2534077 (unverified, not in Meta's docs) → off; another refusal → unknown; a dead token is thrown", async () => {
        GraphErrorEnvelopeContractSchema.parse(graphErrorMessageAccessDisabledFixture);
        GraphErrorEnvelopeContractSchema.parse(graphErrorMessagingUnavailableFixture);
        const conversationsPath = `${GRAPH_VERSION_PATH}/${APP_USER_ID}/conversations`;
        const probeQuery = {
          platform: 'instagram',
          limit: '1',
          fields: 'id',
          ...appSecretProofQuery(),
        };
        graphWithAccountToken()
          .get(conversationsPath)
          .query(probeQuery)
          .reply(200, conversationsSuccessFixture)
          .get(conversationsPath)
          .query(probeQuery)
          .reply(403, graphErrorMessageAccessDisabledFixture)
          .get(conversationsPath)
          .query(probeQuery)
          .reply(400, graphErrorMessagingUnavailableFixture)
          .get(conversationsPath)
          .query(probeQuery)
          .reply(400, graphErrorOutsideMessagingWindowFixture)
          .get(conversationsPath)
          .query(probeQuery)
          .reply(400, graphErrorRecipientNotFoundFixture)
          .get(conversationsPath)
          .query(probeQuery)
          .reply(401, graphErrorTokenExpiredFixture);
        recordLoggedText();
        const probe = () =>
          probeInstagramMessageAccess({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramUserId: APP_USER_ID,
          });

        expect(await probe()).toBe('on');
        expect(await probe()).toBe('off');
        expect(await probe()).toBe('off');
        // Code 10 with another subcode is not message access off.
        expect(await probe()).toBe('unknown');
        expect(await probe()).toBe('unknown');
        await expect(probe()).rejects.toMatchObject({ instagramErrorCode: 190 });
      });

      test("the ad's Instagram post is read from creative.effective_instagram_media_id (a numeric string); no creative or no post → null", async () => {
        z.object({
          id: z.string().regex(/^\d+$/),
          creative: z.object({ effective_instagram_media_id: z.string().regex(/^\d+$/) }).loose(),
        }).parse(adCreativeSuccessFixture);
        const adPath = `${GRAPH_VERSION_PATH}/${adCreativeSuccessFixture.id}`;
        const adQuery = {
          fields: 'creative{effective_instagram_media_id}',
          ...appSecretProofQuery(),
        };
        graphWithAccountToken()
          .get(adPath)
          .query(adQuery)
          .reply(200, adCreativeSuccessFixture)
          .get(adPath)
          .query(adQuery)
          .reply(200, { id: adCreativeSuccessFixture.id, creative: { id: '120200000000000101' } })
          .get(adPath)
          .query(adQuery)
          .reply(200, { id: adCreativeSuccessFixture.id });
        const read = () =>
          readMetaAdInstagramMediaId({
            encryptedAccessToken: encryptedAccountAccessToken,
            adId: adCreativeSuccessFixture.id,
          });

        expect(await read()).toBe(adCreativeSuccessFixture.creative.effective_instagram_media_id);
        expect(await read()).toBeNull();
        expect(await read()).toBeNull();
      });
    },
  });

  describe('the conversations read (P358)', () => {
    test('reads the newest conversation time with the token in the header, ids and times only', async () => {
      z.object({
        data: z.array(
          z.object({
            id: z.string().min(1),
            updated_time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+0000$/),
          }),
        ),
      })
        .loose()
        .parse(conversationsSuccessFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/conversations`)
        .query({
          platform: 'instagram',
          fields: 'updated_time',
          limit: '5',
          ...appSecretProofQuery(),
        })
        .reply(200, conversationsSuccessFixture);

      await expect(
        readInstagramLatestConversationTime({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
        }),
      ).resolves.toEqual(new Date('2026-11-25T18:42:07.000Z'));
    });

    test('no conversation reads as null; an answer without data is an outage', async () => {
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/conversations`)
        .query(true)
        .reply(200, { data: [] });
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/conversations`)
        .query(true)
        .reply(200, {});
      const options = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
      };

      await expect(readInstagramLatestConversationTime(options)).resolves.toBeNull();
      await expect(readInstagramLatestConversationTime(options)).rejects.toMatchObject({
        errorClass: 'outage',
      });
    });
  });

  describeWithHardeningFlags({
    title: 'the webhook subscription read (WC-25; fix-instagram-automation-test-run IA4)',
    body: () => {
      test("Meta's subscribed_apps answer keys each app by app_id: ours is found and its fields read (fix-instagram-automation-test-run IA4)", async () => {
        z.object({
          data: z.array(
            z.object({
              app_id: z.string().regex(/^\d+$/),
              subscribed_fields: z.array(z.string().min(1)),
            }),
          ),
        }).parse(subscribedAppsReadFixture);
        const [ours] = subscribedAppsReadFixture.data;
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
          .query(appSecretProofQuery())
          .reply(200, subscribedAppsReadFixture);

        await expect(
          readInstagramWebhookSubscribedFields({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramUserId: APP_USER_ID,
            appId: String(ours?.app_id),
          }),
        ).resolves.toEqual(ours?.subscribed_fields);
      });

      test("the GET is not in Meta's docs (unverified): no entry of ours, or one without subscribed_fields, reads as nothing subscribed (IA6)", async () => {
        const [ours] = subscribedAppsReadFixture.data;
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
          .query(appSecretProofQuery())
          .reply(200, { data: [] })
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
          .query(appSecretProofQuery())
          .reply(200, { data: [{ app_id: ours?.app_id }] });
        const read = () =>
          readInstagramWebhookSubscribedFields({
            encryptedAccessToken: encryptedAccountAccessToken,
            instagramUserId: APP_USER_ID,
            appId: String(ours?.app_id),
          });

        expect(await read()).toEqual([]);
        expect(await read()).toEqual([]);
      });
    },
  });

  describe('the writes', () => {
    test('subscribed_apps: subscribe posts the eight webhook fields, then story_insights in its own call with instagram_manage_insights (WC-30, N-D13), unsubscribe deletes, all read success: true', async () => {
      z.object({ success: z.literal(true) }).parse(subscribedAppsSuccessFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
        .query({
          subscribed_fields:
            'comments,live_comments,messages,messaging_postbacks,messaging_referral,message_reactions,messaging_seen,mentions',
          ...appSecretProofQuery(),
        })
        .reply(200, subscribedAppsSuccessFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
        .query({
          subscribed_fields:
            'comments,live_comments,messages,messaging_postbacks,messaging_referral,message_reactions,messaging_seen,mentions,story_insights',
          ...appSecretProofQuery(),
        })
        .reply(200, subscribedAppsSuccessFixture);
      graphWithAccountToken()
        .delete(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/subscribed_apps`)
        .query(appSecretProofQuery())
        .reply(200, subscribedAppsSuccessFixture);
      const subscriptionOptions = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
      };

      expect(INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS).toEqual([
        'comments',
        'live_comments',
        'messages',
        'messaging_postbacks',
        'messaging_referral',
        'message_reactions',
        'messaging_seen',
        'mentions',
      ]);
      await expect(
        subscribeInstagramWebhookFields({
          ...subscriptionOptions,
          grantedScopes: ['instagram_manage_insights'],
        }),
      ).resolves.toBeUndefined();
      await expect(unsubscribeInstagramWebhookFields(subscriptionOptions)).resolves.toBeUndefined();
    });

    test("a direct message and a private reply post Meta's recipient and message shapes to /messages as JSON", async () => {
      const sentMessageContractSchema = z.object({
        recipient_id: z.string().regex(/^\d+$/),
        message_id: z.string().min(1),
      });
      sentMessageContractSchema.parse(messagesSuccessFixture);
      const directMessage = {
        recipient: { id: messagesSuccessFixture.recipient_id },
        message: {
          text: 'Pick one to continue!',
          quick_replies: [{ content_type: 'text' as const, title: 'Prices', payload: 'prices' }],
        },
      };
      const privateReply = {
        recipient: { comment_id: '17865800000000001' },
        message: { text: 'Check your messages!' },
      };
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`, directMessage)
        .query(appSecretProofQuery())
        .matchHeader('content-type', 'application/json')
        .reply(200, messagesSuccessFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`, privateReply)
        .query(appSecretProofQuery())
        .matchHeader('content-type', 'application/json')
        .reply(200, messagesSuccessFixture);
      const sender = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
      };

      const expectedSentMessage = {
        messageId: messagesSuccessFixture.message_id,
        recipientId: messagesSuccessFixture.recipient_id,
      };
      await expect(sendInstagramMessage({ ...sender, ...directMessage })).resolves.toEqual(
        expectedSentMessage,
      );
      await expect(sendInstagramMessage({ ...sender, ...privateReply })).resolves.toEqual(
        expectedSentMessage,
      );
    });

    test("a follow ask posts Meta's button template — its text, one web_url to the sending account's profile, one postback — to /messages as JSON (fix-profile-button-link R3, AC-6)", async () => {
      // Meta's documented button template (decisions M1): `template_type: 'button'`, a text of at
      // most 640 characters, 1–3 buttons of `web_url` (title + url) or `postback` (title + payload).
      const buttonTemplateContractSchema = z.object({
        attachment: z.object({
          type: z.literal('template'),
          payload: z.object({
            template_type: z.literal('button'),
            text: z.string().min(1).max(640),
            buttons: z
              .array(
                z.discriminatedUnion('type', [
                  z.object({
                    type: z.literal('web_url'),
                    title: z.string().min(1).max(AUTOMATION_BUTTON_TITLE_MAX_LENGTH),
                    url: z.url({ protocol: /^https$/ }),
                  }),
                  z.object({
                    type: z.literal('postback'),
                    title: z.string().min(1).max(AUTOMATION_BUTTON_TITLE_MAX_LENGTH),
                    payload: z.string().min(1),
                  }),
                ]),
              )
              .min(1)
              .max(3),
          }),
        }),
      });
      const composed = composeInstagramMessage({
        message: {
          message_type: 'follow_request',
          message_number: null,
          message_kind: 'text',
          version_number: null,
          wording_number: null,
        },
        steps: {
          follow: {
            on: true,
            versions: [
              {
                text: 'Follow us first, {name}',
                profile_button_title: 'Our profile',
                following_button_title: "I'm following",
              },
            ],
          },
          messages: [],
        },
        contactName: 'Riya',
        accountUsername: 'acme.shop',
        buttonPayload: 'aut_aaaaaaaaaaaaaaaaaaaaa::run_bbbbbbbbbbbbbbbbbbbbb',
        newestMediaId: null,
        translate: (key) => key,
      });
      if (composed.kind !== 'send') throw new Error(`follow ask not composed: ${composed.reason}`);
      // The parsed copy is the plain JSON Meta receives; nock matches the request body against it.
      const followAsk = {
        recipient: { id: messagesSuccessFixture.recipient_id },
        message: buttonTemplateContractSchema.parse(composed.build(null)),
      };
      expect(followAsk.message).toEqual({
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text: 'Follow us first, Riya',
            buttons: [
              { type: 'web_url', title: 'Our profile', url: 'https://www.instagram.com/acme.shop' },
              {
                type: 'postback',
                title: "I'm following",
                payload: 'aut_aaaaaaaaaaaaaaaaaaaaa::run_bbbbbbbbbbbbbbbbbbbbb',
              },
            ],
          },
        },
      });
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`, followAsk)
        .query(appSecretProofQuery())
        .matchHeader('content-type', 'application/json')
        .reply(200, messagesSuccessFixture);

      await expect(
        sendInstagramMessage({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          recipient: followAsk.recipient,
          message: composed.build(null),
        }),
      ).resolves.toEqual({
        messageId: messagesSuccessFixture.message_id,
        recipientId: messagesSuccessFixture.recipient_id,
      });
    });

    test('the team inbox posts a sender action, a reaction, an unreact and a reply_to to /messages as JSON (feat-instagram-inbox R8, ⚠️ owner test I1)', async () => {
      const recipient = { id: messagesSuccessFixture.recipient_id };
      for (const body of [
        { recipient, sender_action: 'typing_on' },
        { recipient, sender_action: 'mark_seen' },
        { recipient, sender_action: 'react', payload: { message_id: 'mid.her', reaction: 'love' } },
        { recipient, sender_action: 'unreact', payload: { message_id: 'mid.her' } },
        { recipient, message: { text: 'Yes!', reply_to: { mid: 'mid.her' } } },
      ]) {
        graphWithAccountToken()
          .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`, body)
          .query(appSecretProofQuery())
          .matchHeader('content-type', 'application/json')
          .reply(200, messagesSuccessFixture);
      }
      const sender = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        recipientInstagramUserId: recipient.id,
      };
      await expect(
        sendInstagramSenderAction({ ...sender, action: 'typing_on' }),
      ).resolves.toBeUndefined();
      await expect(
        sendInstagramSenderAction({ ...sender, action: 'mark_seen' }),
      ).resolves.toBeUndefined();
      await expect(
        sendInstagramReaction({ ...sender, metaMessageId: 'mid.her', reaction: 'love' }),
      ).resolves.toBeUndefined();
      await expect(
        sendInstagramReaction({ ...sender, metaMessageId: 'mid.her', reaction: null }),
      ).resolves.toBeUndefined();
      await expect(
        sendInstagramMessage({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          recipient,
          message: { text: 'Yes!', reply_to: { mid: 'mid.her' } },
        }),
      ).resolves.toMatchObject({ messageId: messagesSuccessFixture.message_id });
    });

    test("a message file is uploaded once to /message_attachments as a reusable URL attachment and Meta's attachment_id is read (SN20)", async () => {
      z.object({ attachment_id: z.string().regex(/^\d+$/) }).parse(
        messageAttachmentsSuccessFixture,
      );
      const fileUrl =
        'https://files.example.test/message-media/org_x/voice.m4a?X-Amz-Signature=abc';
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/message_attachments`, {
          platform: 'instagram',
          message: { attachment: { type: 'audio', payload: { url: fileUrl, is_reusable: true } } },
        })
        .query(appSecretProofQuery())
        .matchHeader('content-type', 'application/json')
        .reply(200, messageAttachmentsSuccessFixture);

      await expect(
        uploadInstagramMessageAttachment({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          type: 'audio',
          url: fileUrl,
        }),
      ).resolves.toEqual({ attachmentId: messageAttachmentsSuccessFixture.attachment_id });
    });

    test('an attachment upload answered without attachment_id is a malformed answer (outage), never a kept id', async () => {
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/message_attachments`)
        .query(appSecretProofQuery())
        .reply(200, {});

      const rejection = await uploadInstagramMessageAttachment({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        type: 'image',
        url: 'https://files.example.test/message-media/org_x/photo.png',
      }).catch((error: unknown) => error);
      expect(rejection).toBeInstanceOf(MetaGraphApiError);
      expect((rejection as MetaGraphApiError).errorClass).toBe('outage');
    });

    test('an attachment_id longer than its column is a malformed answer (outage), never a failed save', async () => {
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/message_attachments`)
        .query(appSecretProofQuery())
        .reply(200, { attachment_id: '1'.repeat(INSTAGRAM_OPAQUE_ID_MAX_LENGTH + 1) });

      const rejection = await uploadInstagramMessageAttachment({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        type: 'image',
        url: 'https://files.example.test/message-media/org_x/photo.png',
      }).catch((error: unknown) => error);
      expect(rejection).toBeInstanceOf(MetaGraphApiError);
      expect((rejection as MetaGraphApiError).errorClass).toBe('outage');
    });

    test('a public comment reply posts the message to /{comment_id}/replies and returns the reply id', async () => {
      z.object({ id: z.string().regex(/^\d+$/) }).parse(commentRepliesSuccessFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/17865800000000001/replies`, { message: 'Sent you a message!' })
        .query(appSecretProofQuery())
        .matchHeader('content-type', 'application/json')
        .reply(200, commentRepliesSuccessFixture);

      const commentReply = await replyToInstagramComment({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramCommentId: '17865800000000001',
        text: 'Sent you a message!',
      });

      expect(commentReply).toEqual({ instagramCommentReplyId: commentRepliesSuccessFixture.id });
    });

    test('the comment inbox hides, unhides and deletes a comment (feat-instagram-engage IC3)', async () => {
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/17865800000000002`)
        .query({ ...appSecretProofQuery(), hide: 'true' })
        .reply(200, { success: true });
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/17865800000000002`)
        .query({ ...appSecretProofQuery(), hide: 'false' })
        .reply(200, { success: true });
      graphWithAccountToken()
        .delete(`${GRAPH_VERSION_PATH}/17865800000000002`)
        .query(appSecretProofQuery())
        .reply(200, { success: true });
      const target = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramCommentId: '17865800000000002',
      };

      await expect(hideInstagramComment(target)).resolves.toBeUndefined();
      await expect(unhideInstagramComment(target)).resolves.toBeUndefined();
      await expect(deleteInstagramComment(target)).resolves.toBeUndefined();
    });

    test('a comment delete answered without success: true is a malformed answer (outage)', async () => {
      graphWithAccountToken()
        .delete(`${GRAPH_VERSION_PATH}/17865800000000003`)
        .query(appSecretProofQuery())
        .reply(200, { ok: 1 });

      const rejection = await deleteInstagramComment({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramCommentId: '17865800000000003',
      }).catch((error: unknown) => error);

      expect(rejection).toBeInstanceOf(MetaGraphApiError);
      expect((rejection as MetaGraphApiError).errorClass).toBe('outage');
    });
  });

  describe("Instagram's error answers (IA4 classes)", () => {
    test('190 / 463 is auth → expired, and the token reaches neither a log line nor the error', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorTokenExpiredFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query(true)
        .reply(400, graphErrorTokenExpiredFixture);
      const readLoggedText = recordLoggedText();

      const rejection = await readInstagramAccountProfile({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
      }).catch((error: unknown) => error);

      expect(rejection).toBeInstanceOf(MetaGraphApiError);
      expect(rejection).toMatchObject({
        errorClass: 'auth',
        connectionStatus: 'expired',
        status: 400,
        instagramErrorCode: 190,
        instagramErrorSubcode: 463,
        instagramErrorType: 'OAuthException',
        fbtraceId: graphErrorTokenExpiredFixture.error.fbtrace_id,
        countsAsCircuitFailure: false,
      });
      expect(readLoggedText()).toContain('outbound.call.failed');
      expect(readLoggedText()).not.toContain(ACCOUNT_ACCESS_TOKEN);
      expect(describeRejection(rejection)).not.toContain(ACCOUNT_ACCESS_TOKEN);
    });

    test('190 with another subcode (460) is auth → error, and neither the token nor the secret is logged', async () => {
      const environment = getEnv();
      const shortLivedAccessToken = ACCOUNT_ACCESS_TOKEN;
      GraphErrorEnvelopeContractSchema.parse(graphErrorTokenInvalidatedFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/me`)
        .query(true)
        .reply(400, graphErrorTokenInvalidatedFixture);
      const readLoggedText = recordLoggedText();

      const rejection = await readMetaBusinessIdentity({
        encryptedAccessToken: encryptedAccountAccessToken,
      }).catch((error: unknown) => error);

      expect(rejection).toMatchObject({
        errorClass: 'auth',
        connectionStatus: 'error',
        instagramErrorCode: 190,
        instagramErrorSubcode: 460,
        countsAsCircuitFailure: false,
      });
      const appSecret = String(environment.META_APP_SECRET);
      for (const text of [readLoggedText(), describeRejection(rejection)]) {
        expect(text).not.toContain(shortLivedAccessToken);
        expect(text).not.toContain(appSecret);
      }
    });

    test('a throttle (code 4) waits the Retry-After Instagram named, or one minute when it names none', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorApplicationThrottledFixture);
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/media`)
        .query(true)
        .reply(429, graphErrorApplicationThrottledFixture, { 'Retry-After': '120' });
      // Graph usually answers code 4 with HTTP 400 and no Retry-After: the code alone decides.
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/media`)
        .query(true)
        .reply(400, graphErrorApplicationThrottledFixture);
      const listOptions = {
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        limit: 25,
      };

      await expect(listInstagramMedia(listOptions)).rejects.toMatchObject({
        errorClass: 'throttled',
        status: 429,
        retryAfterMs: 120_000,
        instagramErrorCode: 4,
        countsAsCircuitFailure: false,
      });
      await expect(listInstagramMedia(listOptions)).rejects.toMatchObject({
        errorClass: 'throttled',
        status: 400,
        retryAfterMs: INSTAGRAM_THROTTLE_DEFAULT_RETRY_AFTER_MS,
      });
    });

    test('the business messaging throttle (code 80002) is a throttle too (D53), and a long Retry-After is cut to 15 minutes (D56)', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorBusinessThrottledFixture);
      const send = () =>
        sendInstagramMessage({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
          recipient: { id: messagesSuccessFixture.recipient_id },
          message: { text: 'Hello!' },
        });
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`)
        .query(appSecretProofQuery())
        .reply(400, graphErrorBusinessThrottledFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`)
        .query(appSecretProofQuery())
        .reply(400, graphErrorBusinessThrottledFixture, { 'Retry-After': '86400' });

      await expect(send()).rejects.toMatchObject({
        errorClass: 'throttled',
        connectionStatus: null,
        status: 400,
        retryAfterMs: INSTAGRAM_THROTTLE_DEFAULT_RETRY_AFTER_MS,
        instagramErrorCode: 80002,
        instagramErrorSubcode: 2446079,
        countsAsCircuitFailure: false,
      });
      await expect(send()).rejects.toMatchObject({
        errorClass: 'throttled',
        retryAfterMs: INSTAGRAM_THROTTLE_MAX_RETRY_AFTER_MS,
      });
    });

    test('a plain refusal (code 100, no matching user) is refused — not a quick-reply refusal', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorRecipientNotFoundFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`)
        .query(appSecretProofQuery())
        .reply(400, graphErrorRecipientNotFoundFixture);

      const rejection = await sendInstagramMessage({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        recipient: { id: '7311000000000099' },
        message: { text: 'Hello!' },
      }).catch((error: unknown) => error);

      expect(rejection).toMatchObject({
        errorClass: 'refused',
        connectionStatus: null,
        status: 400,
        instagramErrorCode: 100,
        instagramErrorSubcode: 2534014,
        countsAsCircuitFailure: false,
      });
    });

    test('a direct message outside the 24-hour messaging window (10 / 2534022) is refused — only that send fails, the account is not marked broken (D32)', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorOutsideMessagingWindowFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`)
        .query(appSecretProofQuery())
        .reply(400, graphErrorOutsideMessagingWindowFixture);

      const rejection = await sendInstagramMessage({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        recipient: { id: messagesSuccessFixture.recipient_id },
        message: { text: 'Thanks for your message!' },
      }).catch((error: unknown) => error);

      expect(rejection).toBeInstanceOf(MetaGraphApiError);
      expect(rejection).toMatchObject({
        errorClass: 'refused',
        connectionStatus: null,
        status: 400,
        instagramErrorCode: 10,
        instagramErrorSubcode: INSTAGRAM_OUTSIDE_MESSAGING_WINDOW_SUBCODE,
        countsAsCircuitFailure: false,
      });
    });

    test('the old email / phone quick-reply refusal (100 / 2534015) is a plain refusal — those buttons are no longer sent (fix F2)', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorQuickReplyRefusedFixture);
      graphWithAccountToken()
        .post(`${GRAPH_VERSION_PATH}/${APP_USER_ID}/messages`)
        .query(appSecretProofQuery())
        .reply(400, graphErrorQuickReplyRefusedFixture);

      const rejection = await sendInstagramMessage({
        encryptedAccessToken: encryptedAccountAccessToken,
        instagramUserId: APP_USER_ID,
        recipient: { id: messagesSuccessFixture.recipient_id },
        message: { text: 'Please share your phone number to continue!' },
      }).catch((error: unknown) => error);

      expect(rejection).toMatchObject({
        errorClass: 'refused',
        instagramErrorCode: 100,
        instagramErrorSubcode: 2534015,
        countsAsCircuitFailure: false,
      });
    });

    test('a 5xx is an outage; five of them open the meta circuit and the next call never leaves', async () => {
      GraphErrorEnvelopeContractSchema.parse(graphErrorUnexpectedFixture);
      const failureThreshold = 5;
      graphWithAccountToken()
        .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
        .query(true)
        .times(failureThreshold)
        .reply(500, graphErrorUnexpectedFixture);
      recordLoggedText();
      const readProfile = () =>
        readInstagramAccountProfile({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
        });

      for (let attempt = 0; attempt < failureThreshold; attempt += 1) {
        await expect(readProfile()).rejects.toMatchObject({
          errorClass: 'outage',
          category: 'http_5xx',
          status: 500,
          instagramErrorCode: 2,
          countsAsCircuitFailure: true,
        });
      }
      expect(await metaGraphCircuit.getState()).toBe('OPEN');

      // No interceptor is left and the network is closed: only the open circuit can answer.
      const rejection = await readProfile().catch((error: unknown) => error);
      expect(rejection).toMatchObject({ errorClass: 'outage', category: 'circuit_open' });
      expect(rejection).toHaveProperty('retryAfterMs', expect.any(Number));
    });

    test('a burst of dead tokens, throttles and refusals never opens the meta circuit', async () => {
      const refusalFixtures = [
        graphErrorTokenExpiredFixture,
        graphErrorTokenInvalidatedFixture,
        graphErrorApplicationThrottledFixture,
        graphErrorRecipientNotFoundFixture,
        graphErrorQuickReplyRefusedFixture,
        graphErrorOutsideMessagingWindowFixture,
        graphErrorTokenExpiredFixture,
      ];
      for (const refusalFixture of refusalFixtures) {
        graphWithAccountToken()
          .get(`${GRAPH_VERSION_PATH}/${APP_USER_ID}`)
          .query(true)
          .reply(400, refusalFixture);
      }
      recordLoggedText();

      for (let attempt = 0; attempt < refusalFixtures.length; attempt += 1) {
        const rejection = await readInstagramAccountProfile({
          encryptedAccessToken: encryptedAccountAccessToken,
          instagramUserId: APP_USER_ID,
        }).catch((error: unknown) => error);
        expect(rejection).toBeInstanceOf(MetaGraphApiError);
        expect(rejection).toHaveProperty('countsAsCircuitFailure', false);
      }

      expect(await metaGraphCircuit.getState()).toBe('CLOSED');
    });
  });
});
