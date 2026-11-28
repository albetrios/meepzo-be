import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse, successResponse } from '@/shared/utils/http/response.util.js';
import {
  getActingUserPublicId,
  getRequestIdentifier,
  requireOrganizationScope,
  requirePrincipal,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import {
  buildAuditActorFields,
  recordScopedAuditEvent,
} from '@/shared/utils/infrastructure/audit-request-context.util.js';
import { SAVED_REPLY_AUDIT_RESOURCE_TYPE } from './saved-reply.constants.js';
import type { SavedReplyService } from './saved-reply.service.js';
import type { SavedReplyCaller } from './saved-reply.types.js';
import {
  validateCreateSavedReplyBody,
  validateListSavedRepliesQuery,
  validateUpdateSavedReplyBody,
} from './saved-reply.validator.js';

/** A request on one saved reply (routes 172–174). */
type SavedReplyRequest = FastifyRequest<{ Params: { saved_reply_id: string } }>;

/** The `{saved_reply_id}` path id, validated. */
function savedReplyPublicIdOf(request: SavedReplyRequest): string {
  return validatePublicIdParam({
    value: request.params.saved_reply_id,
    fieldName: 'saved_reply_id',
  });
}

/** The caller of a write route: the verified organization scope and the acting user (`usr_…`). */
function savedReplyCallerOf(request: FastifyRequest): SavedReplyCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? '',
  };
}

/**
 * Builds the handler map for the saved-reply routes (routes-final § 3 — routes 170–174): reads the
 * organization scope, validates the query, path id or body, calls {@link SavedReplyService} and
 * shapes the answer.
 *
 * @remarks
 * Audit (3.10), each after the commit, best-effort, public ids and field names only — never the
 * title or text: `app.saved_reply.create` (INFO), `app.saved_reply.update` (INFO, `changed_fields`,
 * only when something changed) and `app.saved_reply.delete` (WARNING). The reads write none.
 */
export function createSavedReplyController(service: SavedReplyService) {
  /** One audit entry of a saved-reply route (resource `saved_reply`). */
  async function recordSavedReplyAudit({
    request,
    action,
    severity,
    metadata,
  }: {
    request: FastifyRequest;
    action: string;
    severity: 'INFO' | 'WARNING';
    metadata: Record<string, unknown>;
  }): Promise<void> {
    await recordScopedAuditEvent({
      request,
      input: {
        ...buildAuditActorFields(requirePrincipal(request)),
        action,
        resource_type: SAVED_REPLY_AUDIT_RESOURCE_TYPE,
        organizationPublicId: requireOrganizationScope(request).organizationPublicId,
        severity,
        metadata,
      },
    });
  }

  return {
    listSavedReplies: async (request: FastifyRequest, _reply: FastifyReply) => {
      const page = await service.listSavedReplies({
        scope: requireOrganizationScope(request),
        query: validateListSavedRepliesQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: {
          per_page: page.limit,
          next: page.next_cursor,
          has_more: page.has_more,
          ...(page.total === null ? {} : { estimated_total: page.total }),
        },
      });
    },
    getSavedReply: async (request: SavedReplyRequest, _reply: FastifyReply) => {
      const data = await service.getSavedReply({
        scope: requireOrganizationScope(request),
        savedReplyPublicId: savedReplyPublicIdOf(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    createSavedReply: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.createSavedReply({
        caller: savedReplyCallerOf(request),
        input: validateCreateSavedReplyBody(request.body),
      });
      await recordSavedReplyAudit({
        request,
        action: 'app.saved_reply.create',
        severity: 'INFO',
        metadata: { saved_reply_public_id: data.id },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    updateSavedReply: async (request: SavedReplyRequest, _reply: FastifyReply) => {
      const result = await service.updateSavedReply({
        caller: savedReplyCallerOf(request),
        savedReplyPublicId: savedReplyPublicIdOf(request),
        input: validateUpdateSavedReplyBody(request.body),
      });
      if (result.changedFields.length > 0) {
        await recordSavedReplyAudit({
          request,
          action: 'app.saved_reply.update',
          severity: 'INFO',
          metadata: {
            saved_reply_public_id: result.savedReply.id,
            changed_fields: result.changedFields,
          },
        });
      }
      return successResponse({
        data: result.savedReply,
        request_id: getRequestIdentifier(request),
      });
    },
    deleteSavedReply: async (request: SavedReplyRequest, reply: FastifyReply) => {
      const { savedReplyPublicId } = await service.deleteSavedReply({
        caller: savedReplyCallerOf(request),
        savedReplyPublicId: savedReplyPublicIdOf(request),
      });
      await recordSavedReplyAudit({
        request,
        action: 'app.saved_reply.delete',
        severity: 'WARNING',
        metadata: { saved_reply_public_id: savedReplyPublicId },
      });
      return reply.code(204).send();
    },
  };
}
