import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import { ListInstagramMediaQueryDto } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.dto.js';
import type { InstagramMentionService } from './instagram-mention.service.js';
import { createInstagramMentionController } from './instagram-mention.controller.js';
import { listInstagramMentionsQueryDto } from './instagram-mention.dto.js';

/**
 * Returns the Fastify plugin that registers the mention list and the tagged media
 * (feat-instagram-engage routes-final § 2 — routes 180–181), mounted under `/api/v1/app`:
 * `GET /social/instagram/accounts/{channel_account_id}/mentions` (stored) and `…/tagged-media`
 * (read live from Meta).
 *
 * @remarks
 * Gate: `instagram-account:read` on both — Owner, Admin, Editor and Viewer. Both ride the global
 * limiter, as every plain authenticated read does. Both queries are strict.
 */
export function instagramMentionRoutes(service: InstagramMentionService): FastifyPluginAsync {
  const controller = createInstagramMentionController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/mentions',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List Instagram mentions',
          description:
            "Returns one page of the named Instagram account's @mentions in other accounts' captions and comments, newest first, as the webhook stored them — source (caption or comment), the media's id, permalink and type, the comment's id, who mentioned it (username and contact id when already a contact), the text when Meta answered the read (is_text_read false keeps the row with no text), when, and the automation run it started. Never calls Meta. Kept 90 days. Filter: source = caption, comment or any (default any). Paging: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: listInstagramMentionsQueryDto,
        },
      },
      controller.listInstagramMentions,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/tagged-media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List Instagram tagged media',
          description:
            "Returns one page of the posts the named Instagram account is tagged in, read live from Meta with its connection's token — the media's id, the owner's username, caption, type, media and thumbnail links, permalink and publish time. Stores nothing. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token; 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage, so browsing never uses up the budget DMs need. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramMediaQueryDto,
        },
      },
      controller.listInstagramTaggedMedia,
    );
  };
}
