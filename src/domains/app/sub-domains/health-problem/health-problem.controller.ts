import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse, successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import type { HealthProblemService } from './health-problem.service.js';
import { validateListHealthProblemsQuery } from './health-problem.validator.js';

/** Route 4's request: the `{automation_id}` path parameter. */
type AutomationHealthRequest = FastifyRequest<{ Params: { automation_id: string } }>;

/**
 * The health routes' handlers (feat-automation-health routes 3–4): they coordinate — the scope, the
 * validated query or path id, the service, the response shape.
 */
export function createHealthProblemController(service: HealthProblemService) {
  return {
    listHealthProblems: async (request: FastifyRequest, _reply: FastifyReply) => {
      const page = await service.listProblems({
        scope: requireOrganizationScope(request),
        query: validateListHealthProblemsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
        extraMeta: { totals: page.totals },
      });
    },
    getAutomationHealth: async (request: AutomationHealthRequest, _reply: FastifyReply) => {
      const data = await service.getAutomationHealth({
        scope: requireOrganizationScope(request),
        automationPublicId: validatePublicIdParam({
          value: request.params.automation_id,
          fieldName: 'automation_id',
        }),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
