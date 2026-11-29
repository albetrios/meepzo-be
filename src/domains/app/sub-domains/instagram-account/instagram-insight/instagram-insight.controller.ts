import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse, successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import { CHANNEL_FEATURE_REFUSAL_FIXES } from '@/domains/app/sub-domains/channel-account/channel-account-capabilities.constants.js';
import type { InstagramInsightsStatus } from './instagram-insight.constants.js';
import type { InstagramInsightService } from './instagram-insight.service.js';
import {
  validateInstagramInsightRangeQuery,
  validateInstagramMediaInsightParams,
  validateListInstagramMediaInsightsQuery,
} from './instagram-insight.validator.js';

/**
 * The insight routes' `meta` beside the data (routes-final § 2.5): the account's `insights_status`,
 * and `fix: reconnect` when the login never granted the permission.
 */
export function insightsStatusMeta(insightsStatus: InstagramInsightsStatus): {
  insights_status: InstagramInsightsStatus;
  fix: string | null;
} {
  return {
    insights_status: insightsStatus,
    fix:
      insightsStatus === 'available' ? null : CHANNEL_FEATURE_REFUSAL_FIXES.permission_not_granted,
  };
}

/** A request with the `{channel_account_id}` path parameter (routes 185–186). */
type AccountInsightRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/** A request with the account and one post's Meta media id (route 187). */
type MediaInsightRequest = FastifyRequest<{
  Params: { channel_account_id: string; instagram_media_id: string };
}>;

/**
 * Builds the handler map for Meta's numbers (feat-instagram-insights routes-final § 2 — routes
 * 185–187): reads the organization scope and the path, validates the query, calls
 * {@link InstagramInsightService} and shapes the answer with `meta.insights_status`. Reads only — no
 * audit entry.
 */
export function createInstagramInsightController(service: InstagramInsightService) {
  return {
    getAccountInsights: async (request: AccountInsightRequest, _reply: FastifyReply) => {
      const insights = await service.getAccountInsights({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
        query: validateInstagramInsightRangeQuery(request.query),
      });
      return successResponse({
        data: insights,
        request_id: getRequestIdentifier(request),
        extraMeta: insightsStatusMeta(insights.insights_status),
      });
    },
    listMediaInsights: async (request: AccountInsightRequest, _reply: FastifyReply) => {
      const page = await service.listMediaInsights({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
        query: validateListInstagramMediaInsightsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
        extraMeta: insightsStatusMeta(page.insights_status),
      });
    },
    getMediaInsight: async (request: MediaInsightRequest, _reply: FastifyReply) => {
      const params = validateInstagramMediaInsightParams(request.params);
      const { insights_status: insightsStatus, ...detail } = await service.getMediaInsight({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(params.channelAccountPublicId),
        instagramMediaId: params.instagramMediaId,
        query: validateInstagramInsightRangeQuery(request.query),
      });
      return successResponse({
        data: detail,
        request_id: getRequestIdentifier(request),
        extraMeta: insightsStatusMeta(insightsStatus),
      });
    },
  };
}
