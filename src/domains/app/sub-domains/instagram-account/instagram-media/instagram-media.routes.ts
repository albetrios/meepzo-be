import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import type { InstagramMediaService } from './instagram-media.service.js';
import { createInstagramMediaController } from './instagram-media.controller.js';
import { ListInstagramMediaQueryDto, ListInstagramPostsQueryDto } from './instagram-media.dto.js';

/**
 * Returns the Fastify plugin that registers the post and story pickers (routes-final § 2.C —
 * routes 13–14) and the collaborative-media list (feat-instagram-collabs-and-media route 3),
 * mounted under `/api/v1/app`: `GET /social/instagram/accounts/{channel_account_id}/media`,
 * `…/stories` and `…/collaborative-media`, each read live from Meta for the named account (IA15,
 * P47) behind a 60 s cache (IM7).
 *
 * @remarks
 * Gate: `instagram-account:read` on all three (2.C.4) — Owner, Admin, Editor and Viewer. All ride
 * the global limiter, as every plain authenticated read does. The query is Meta's own paging
 * (`limit` 1–50, `after`), strict; the post picker adds the optional `kind` and `media_type`
 * filters (IM4).
 */
export function instagramMediaRoutes(service: InstagramMediaService): FastifyPluginAsync {
  const controller = createInstagramMediaController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List Instagram posts and reels',
          description:
            "Returns one page of the named Instagram account's posts and reels, read live from Meta with its connection's token for the post picker — kind (post, reel, ad_post), type, product type, caption, media link (falling back to the thumbnail, then the permalink), thumbnail link (a carousel without one shows its first item's picture), permalink, publish time, comment and like counts, a carousel's items (each with its thumbnail link), and the post's collaborators (up to 5, each with username and invite status accepted or pending — empty when the post has none, the connection lacks pages_read_engagement, or Meta refuses the read). Optional filters kind (post, reel, ad_post) and media_type (image, video, carousel_album) may combine; Meta has no filter, so a filtered page reads up to 3 Meta pages and may hold fewer than limit items while has_more is true. Stores nothing; the same answer is served from a 60-second cache, cleared when the connection breaks, reconnects, disconnects or its accounts change. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 400 for a kind or media_type outside its list. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token (the connection and its accounts then need a reconnect); 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage, so browsing never uses up the budget DMs need. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramPostsQueryDto,
        },
      },
      controller.listInstagramMedia,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/stories',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List live Instagram stories',
          description:
            "Returns one page of the named Instagram account's stories that are live now, read live from Meta with its connection's token for the story picker — type, media and thumbnail links, permalink, publish time, and when each ends (24 hours after it was published). Stores nothing; the same answer is served from a 60-second cache, cleared when the connection breaks, reconnects, disconnects or its accounts change. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token; 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage, so browsing never uses up the budget DMs need. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramMediaQueryDto,
        },
      },
      controller.listInstagramStories,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/collaborative-media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List collab posts other creators own',
          description:
            "Returns one page of the collab posts other Instagram creators own that the named account was invited to, read live from Meta with its connection's token — read-only. Each item has the post's fields Meta gives (kind, type, product type, caption, media and thumbnail links, permalink, publish time, comment and like counts), the owner's username, and is_automatable false with not_automatable_reason not_owner: only a post's owner can reply to, hide or delete its comments, so these posts can never be an automation's target. Stores nothing; the same answer is served from a 60-second cache, cleared when the connection breaks, reconnects, disconnects or its accounts change. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token; 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramMediaQueryDto,
        },
      },
      controller.listInstagramCollaborativeMedia,
    );
  };
}
