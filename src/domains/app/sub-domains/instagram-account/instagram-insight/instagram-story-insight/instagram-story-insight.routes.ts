import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import type { InstagramStoryInsightService } from './instagram-story-insight.service.js';
import { createInstagramStoryInsightController } from './instagram-story-insight.controller.js';
import { listInstagramStoryInsightsQueryDto } from './instagram-story-insight.dto.js';

/**
 * Returns the Fastify plugin that registers the ended stories' numbers (feat-instagram-insights
 * routes-final § 2.B — route 188), mounted under `/api/v1/app`:
 * `GET /social/instagram/accounts/{channel_account_id}/insights/stories` — stored from Meta's
 * `story_insights` webhook, never read from Meta.
 *
 * @remarks
 * Gate: `instagram-account:read` — Owner, Admin, Editor and Viewer (IN7). Rides the global limiter.
 * The query is strict.
 */
export function instagramStoryInsightRoutes(
  service: InstagramStoryInsightService,
): FastifyPluginAsync {
  const controller = createInstagramStoryInsightController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/insights/stories',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List Instagram story insights',
          description:
            "Returns one page of the named Instagram account's ended stories with their final numbers, newest first — Meta's story id, the permalink, type and posting time when we stored the story, the metrics as Meta's story_insights webhook sent them (reach and replies — Meta's current story metrics; any other number Meta sends is kept as it came; the webhook payload is unverified until owner test NO1) and when they arrived. Only stories that end after the account subscribed story_insights have numbers. Never calls Meta. Kept 13 months. Paging: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. Without the instagram_manage_insights permission the page is empty and meta.insights_status is permission_not_granted with meta.fix reconnect. A revoked account still reads its stored numbers. 404 channel_account_not_found for another organization's or a non-Instagram account. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: listInstagramStoryInsightsQueryDto,
        },
      },
      controller.listStoryInsights,
    );
  };
}
