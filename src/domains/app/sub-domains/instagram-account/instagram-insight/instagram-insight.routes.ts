import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import type { InstagramInsightService } from './instagram-insight.service.js';
import { createInstagramInsightController } from './instagram-insight.controller.js';
import {
  instagramInsightRangeQueryDto,
  instagramMediaInsightParamsDto,
  listInstagramMediaInsightsQueryDto,
} from './instagram-insight.dto.js';

/**
 * Returns the Fastify plugin that registers Meta's numbers of an Instagram account
 * (feat-instagram-insights routes-final § 2 — routes 185–187), mounted under `/api/v1/app`:
 * `GET /social/instagram/accounts/{channel_account_id}/insights`, `…/insights/media` and
 * `…/insights/media/{instagram_media_id}` — read from the daily snapshots, never from Meta.
 *
 * @remarks
 * Gate: `instagram-account:read` on all three — Owner, Admin, Editor and Viewer (IN7). Routes 185 and
 * 187 ride the global limiter, as every plain authenticated read does; route 186 ranks up to 1,000
 * posts per request, so it carries the organization-scoped limit (100 a minute per member). The
 * queries are strict.
 */
export function instagramInsightRoutes(service: InstagramInsightService): FastifyPluginAsync {
  const controller = createInstagramInsightController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/insights',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'Get Instagram account insights',
          description:
            "Returns the named Instagram account's Meta numbers from the daily snapshots — the newest snapshot of the range (snapshot_date, metrics, demographics when Meta sends them) and the daily series — as Meta answered them (metric names unverified until owner test NO1). Never calls Meta: numbers are as of the last snapshot, taken after the organization's day ends. Range: from and to are dates of the organization's time zone, to included; default the last 30 days, at most 13 months back and never past today (400 invalid_field otherwise). Without the instagram_manage_insights permission the data is empty and meta.insights_status is permission_not_granted with meta.fix reconnect. A revoked account still reads its stored numbers. 404 channel_account_not_found for another organization's or a non-Instagram account. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: instagramInsightRangeQueryDto,
        },
      },
      controller.getAccountInsights,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/insights/media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: 'List Instagram media insights',
          description:
            "Returns the named Instagram account's posts and reels ranked over the range — sort = dms_started (default: the DMs our automations started from the post, from our day counts), reach or views (Meta's numbers in the post's newest snapshot of the range) — each with the post (Meta's media id, permalink, thumbnail, type, publish time when stored), its newest metrics, its DMs started and the value it ranks by (null when the post has no snapshot: it ranks last). Snapshotted posts are the last 30 days' posts and reels plus any with a live automation. Never calls Meta. Range as the account insights. Paging: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. Without the instagram_manage_insights permission the page is empty and meta.insights_status is permission_not_granted with meta.fix reconnect. 400 invalid_field for an unknown sort or a bad range; 404 channel_account_not_found. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: listInstagramMediaInsightsQueryDto,
        },
      },
      controller.listMediaInsights,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'Get Instagram media insight',
          description:
            "Returns one of the named Instagram account's posts or reels — instagram_media_id is Meta's media id (digits) — with its daily snapshots of the range (metrics as Meta answered them) beside the DMs our automations started from it each day (our day counts). Never calls Meta. Range as the account insights. Without the instagram_manage_insights permission both series are empty and meta.insights_status is permission_not_granted with meta.fix reconnect. 400 invalid_field for a bad range or a media id that is not digits; 404 instagram_media_not_found when the account has no such stored post; 404 channel_account_not_found. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: instagramMediaInsightParamsDto,
          querystring: instagramInsightRangeQueryDto,
        },
      },
      controller.getMediaInsight,
    );
  };
}
