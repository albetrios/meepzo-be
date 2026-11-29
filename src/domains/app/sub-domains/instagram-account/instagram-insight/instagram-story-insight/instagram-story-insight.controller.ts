import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import { insightsStatusMeta } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.controller.js';
import type { InstagramStoryInsightService } from './instagram-story-insight.service.js';
import { validateListInstagramStoryInsightsQuery } from './instagram-story-insight.validator.js';

/** A request with the `{channel_account_id}` path parameter (route 188). */
type AccountStoryInsightRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/**
 * Builds the handler map for the ended stories' numbers (feat-instagram-insights routes-final § 2.B —
 * route 188): reads the organization scope and the account's id, validates the query, calls
 * {@link InstagramStoryInsightService} and shapes the page with `meta.insights_status`. Reads only.
 */
export function createInstagramStoryInsightController(service: InstagramStoryInsightService) {
  return {
    listStoryInsights: async (request: AccountStoryInsightRequest, _reply: FastifyReply) => {
      const page = await service.listStoryInsights({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
        query: validateListInstagramStoryInsightsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
        extraMeta: insightsStatusMeta(page.insights_status),
      });
    },
  };
}
