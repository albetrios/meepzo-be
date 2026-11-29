import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import type { InstagramAnalyticsService } from './instagram-analytics.service.js';
import type { InstagramAnalyticsTarget } from './instagram-analytics.types.js';
import { validateInstagramAnalyticsQuery } from './instagram-analytics.validator.js';

/** Route 182's request: the `{channel_account_id}` path parameter. */
type AccountAnalyticsRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/** Route 183's request: the `{automation_id}` path parameter. */
type AutomationAnalyticsRequest = FastifyRequest<{ Params: { automation_id: string } }>;

/** Route 184's request: the `{broadcast_id}` path parameter. */
type BroadcastAnalyticsRequest = FastifyRequest<{ Params: { broadcast_id: string } }>;

/**
 * Builds the handler map of our own analytics (feat-instagram-insights routes-final § 1 — routes
 * 182–184): reads the organization scope and the subject's public id, validates the query, calls
 * {@link InstagramAnalyticsService.readAnalytics} and wraps the analytics object. Reads only — no
 * audit entry.
 */
export function createInstagramAnalyticsController(service: InstagramAnalyticsService) {
  const read = async ({
    request,
    target,
  }: {
    request: FastifyRequest;
    target: InstagramAnalyticsTarget;
  }) => {
    const data = await service.readAnalytics({
      scope: requireOrganizationScope(request),
      target,
      query: validateInstagramAnalyticsQuery(request.query),
    });
    return successResponse({ data, request_id: getRequestIdentifier(request) });
  };

  return {
    readChannelAccountAnalytics: async (request: AccountAnalyticsRequest, _reply: FastifyReply) =>
      read({
        request,
        target: {
          kind: 'channel_account',
          channelAccountPublicId: validatePublicIdParam({
            value: request.params.channel_account_id,
            fieldName: 'channel_account_id',
          }),
        },
      }),
    readAutomationAnalytics: async (request: AutomationAnalyticsRequest, _reply: FastifyReply) =>
      read({
        request,
        target: {
          kind: 'automation',
          automationPublicId: validatePublicIdParam({
            value: request.params.automation_id,
            fieldName: 'automation_id',
          }),
        },
      }),
    readBroadcastAnalytics: async (request: BroadcastAnalyticsRequest, _reply: FastifyReply) =>
      read({
        request,
        target: {
          kind: 'broadcast',
          broadcastPublicId: validatePublicIdParam({
            value: request.params.broadcast_id,
            fieldName: 'broadcast_id',
          }),
        },
      }),
  };
}
