import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import type { InstagramAccountHealthService } from './instagram-account-health.service.js';

/** Route 7's request: the `{channel_account_id}` path parameter. */
type AccountHealthRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/** Route 7's handler (feat-automation-health § 3.7): the scope, the validated id, the service. */
export function createInstagramAccountHealthController(service: InstagramAccountHealthService) {
  return {
    getInstagramAccountHealth: async (request: AccountHealthRequest, _reply: FastifyReply) => {
      const data = await service.getAccountHealth({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
