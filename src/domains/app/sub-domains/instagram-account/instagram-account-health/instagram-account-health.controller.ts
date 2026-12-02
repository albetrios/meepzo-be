import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import type { InstagramAccountDiagnosticsService } from './instagram-account-diagnostics.service.js';
import type { InstagramAccountHealthService } from './instagram-account-health.service.js';
import { validateInstagramAccountDiagnosticsQuery } from './instagram-account-health.validator.js';

/** Route 7's request: the `{channel_account_id}` path parameter. */
type AccountHealthRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/**
 * The handlers of route 7 (feat-automation-health § 3.7) and route 4, the diagnostics
 * (feat-never-silent § 4): the scope, the validated id (and query), the service.
 */
export function createInstagramAccountHealthController({
  service,
  diagnosticsService,
}: {
  service: InstagramAccountHealthService;
  diagnosticsService: InstagramAccountDiagnosticsService;
}) {
  return {
    getInstagramAccountHealth: async (request: AccountHealthRequest, _reply: FastifyReply) => {
      const data = await service.getAccountHealth({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    getInstagramAccountDiagnostics: async (request: AccountHealthRequest, _reply: FastifyReply) => {
      const { commentPublicId } = validateInstagramAccountDiagnosticsQuery(request.query);
      const data = await diagnosticsService.getAccountDiagnostics({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: validateChannelAccountIdParam(request.params.channel_account_id),
        commentPublicId,
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
