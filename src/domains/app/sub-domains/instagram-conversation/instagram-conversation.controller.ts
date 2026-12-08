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
import { INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE } from './instagram-conversation.constants.js';
import type { InstagramConversationService } from './instagram-conversation.service.js';
import type { InstagramConversationCaller } from './instagram-conversation.types.js';
import {
  validateEmptyInstagramConversationActionBody,
  validateInstagramConversationChangesQuery,
  validateListInstagramConversationsQuery,
  validateMarkInstagramConversationReadBody,
  validateUpdateInstagramConversationBody,
} from './instagram-conversation.validator.js';

/** A request on one conversation (routes 158–162). */
type InstagramConversationRequest = FastifyRequest<{
  Params: { instagram_conversation_id: string };
}>;

/** The `{instagram_conversation_id}` path id, validated (`igcv_…`). */
function conversationPublicIdOf(request: InstagramConversationRequest): string {
  return validatePublicIdParam({
    value: request.params.instagram_conversation_id,
    fieldName: 'instagram_conversation_id',
  });
}

/** The caller: the verified organization scope and the acting user (`usr_…`, `null` for a key). */
function conversationCallerOf(request: FastifyRequest): InstagramConversationCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? null,
  };
}

/** One audit entry of a conversation route (resource `instagram_conversation`). */
async function recordConversationAudit({
  request,
  action,
  metadata,
}: {
  request: FastifyRequest;
  action: string;
  metadata: Record<string, unknown>;
}): Promise<void> {
  await recordScopedAuditEvent({
    request,
    input: {
      ...buildAuditActorFields(requirePrincipal(request)),
      action,
      resource_type: INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE,
      organizationPublicId: requireOrganizationScope(request).organizationPublicId,
      severity: 'INFO',
      metadata,
    },
  });
}

/** The read handlers: list (155), counts (156), changes (157), one conversation (158). */
function createInstagramConversationReadHandlers(service: InstagramConversationService) {
  return {
    listInstagramConversations: async (request: FastifyRequest, _reply: FastifyReply) => {
      const page = await service.listConversations({
        caller: conversationCallerOf(request),
        query: validateListInstagramConversationsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
      });
    },
    getInstagramConversationCounts: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.getCounts({ caller: conversationCallerOf(request) });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    listInstagramConversationChanges: async (request: FastifyRequest, _reply: FastifyReply) => {
      const { since } = validateInstagramConversationChangesQuery(request.query);
      const changes = await service.listChanges({ caller: conversationCallerOf(request), since });
      return successResponse({
        data: changes.items,
        request_id: getRequestIdentifier(request),
        extraMeta: {
          next_since: changes.next_since,
          is_full_reload_needed: changes.is_full_reload_needed,
        },
      });
    },
    getInstagramConversation: async (
      request: InstagramConversationRequest,
      _reply: FastifyReply,
    ) => {
      const data = await service.getConversation({
        caller: conversationCallerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}

/** The write handlers: update (159), take (160), release (161), mark read (162). */
function createInstagramConversationWriteHandlers(service: InstagramConversationService) {
  return {
    updateInstagramConversation: async (
      request: InstagramConversationRequest,
      _reply: FastifyReply,
    ) => {
      const result = await service.updateConversation({
        caller: conversationCallerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
        input: validateUpdateInstagramConversationBody({ data: request.body, now: new Date() }),
      });
      if (result.changedFields.length > 0) {
        await recordConversationAudit({
          request,
          action: 'app.instagram_conversation.update',
          metadata: {
            instagram_conversation_public_id: result.conversation.id,
            changed_fields: result.changedFields,
          },
        });
      }
      return successResponse({
        data: result.conversation,
        request_id: getRequestIdentifier(request),
      });
    },
    takeInstagramConversation: async (
      request: InstagramConversationRequest,
      _reply: FastifyReply,
    ) => {
      validateEmptyInstagramConversationActionBody(request.body);
      const result = await service.takeConversation({
        caller: conversationCallerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
      });
      if (result.isChanged) {
        await recordConversationAudit({
          request,
          action: 'app.instagram_conversation.take',
          metadata: { instagram_conversation_public_id: result.conversation.id },
        });
      }
      return successResponse({
        data: result.conversation,
        request_id: getRequestIdentifier(request),
      });
    },
    releaseInstagramConversation: async (
      request: InstagramConversationRequest,
      _reply: FastifyReply,
    ) => {
      validateEmptyInstagramConversationActionBody(request.body);
      const data = await service.releaseConversation({
        caller: conversationCallerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
      });
      await recordConversationAudit({
        request,
        action: 'app.instagram_conversation.release',
        metadata: { instagram_conversation_public_id: data.id },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    markInstagramConversationRead: async (
      request: InstagramConversationRequest,
      _reply: FastifyReply,
    ) => {
      const { upToMessagePublicId } = validateMarkInstagramConversationReadBody(request.body);
      const data = await service.markConversationRead({
        caller: conversationCallerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
        upToMessagePublicId,
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}

/**
 * Builds the handler map for the conversation routes (feat-instagram-inbox routes-final § 2.A —
 * routes 155–162): reads the organization scope, validates the query, path id or body, calls
 * {@link InstagramConversationService} and shapes the answer.
 *
 * @remarks
 * Audit, each after the commit, best-effort, public ids and field names only (never message text,
 * K2): `app.instagram_conversation.update` (INFO, `changed_fields`, only when something changed),
 * `app.instagram_conversation.take` (INFO, only when it changed hands) and
 * `app.instagram_conversation.release` (INFO). The reads, the poll and mark read write none.
 */
export function createInstagramConversationController(service: InstagramConversationService) {
  return {
    ...createInstagramConversationReadHandlers(service),
    ...createInstagramConversationWriteHandlers(service),
  };
}
