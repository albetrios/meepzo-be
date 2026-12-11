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
import { INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';
import type { InstagramConversationMessageService } from './instagram-conversation-message.service.js';
import {
  validateEmptyInstagramTypingBody,
  validateListInstagramConversationMessagesQuery,
  validateReactToInstagramMessageBody,
  validateRetryInstagramTeamReplyBody,
  validateSendInstagramTeamReplyBody,
} from './instagram-conversation-message.validator.js';

/** A request on one conversation (routes 163–165). */
type ConversationRequest = FastifyRequest<{ Params: { instagram_conversation_id: string } }>;

/** A request on one message (route 166, A4's route 7). */
type MessageRequest = FastifyRequest<{
  Params: { instagram_conversation_id: string; instagram_conversation_message_id: string };
}>;

/** The `{instagram_conversation_id}` path id, validated (`igcv_…`). */
function conversationPublicIdOf(request: ConversationRequest | MessageRequest): string {
  return validatePublicIdParam({
    value: request.params.instagram_conversation_id,
    fieldName: 'instagram_conversation_id',
  });
}

/** The `{instagram_conversation_message_id}` path id, validated (`igcm_…`). */
function messagePublicIdOf(request: MessageRequest): string {
  return validatePublicIdParam({
    value: request.params.instagram_conversation_message_id,
    fieldName: 'instagram_conversation_message_id',
  });
}

/** The caller: the verified organization scope and the acting user (`usr_…`, `null` for a key). */
function callerOf(request: FastifyRequest): InstagramConversationCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? null,
  };
}

/**
 * Builds the handler map for the conversation message routes (feat-instagram-inbox routes-final §
 * 2.B — routes 163–166): validates the path ids, query and body, calls
 * {@link InstagramConversationMessageService} and shapes the answer.
 *
 * @remarks
 * Audit, after the reply's save, best-effort, public ids only (never the text, K2):
 * `app.instagram_conversation.reply` (INFO, the conversation's and the message's public ids and the
 * send status), and `app.instagram_conversation.reply_retry` for a retried reply (A4 route 7, the
 * same fields). The thread read, the reaction and the typing indicator write none.
 */
export function createInstagramConversationMessageController(
  service: InstagramConversationMessageService,
) {
  return {
    listInstagramConversationMessages: async (
      request: ConversationRequest,
      _reply: FastifyReply,
    ) => {
      const page = await service.listMessages({
        scope: requireOrganizationScope(request),
        conversationPublicId: conversationPublicIdOf(request),
        query: validateListInstagramConversationMessagesQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
      });
    },
    sendInstagramTeamReply: async (request: ConversationRequest, _reply: FastifyReply) => {
      const conversationPublicId = conversationPublicIdOf(request);
      const data = await service.sendTeamReply({
        caller: callerOf(request),
        conversationPublicId,
        input: validateSendInstagramTeamReplyBody(request.body),
      });
      await recordScopedAuditEvent({
        request,
        input: {
          ...buildAuditActorFields(requirePrincipal(request)),
          action: 'app.instagram_conversation.reply',
          resource_type: INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE,
          organizationPublicId: requireOrganizationScope(request).organizationPublicId,
          severity: 'INFO',
          metadata: {
            instagram_conversation_public_id: conversationPublicId,
            instagram_conversation_message_public_id: data.id,
            send_status: data.send_status,
          },
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    reactToInstagramMessage: async (request: MessageRequest, _reply: FastifyReply) => {
      const data = await service.reactToMessage({
        caller: callerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
        messagePublicId: messagePublicIdOf(request),
        input: validateReactToInstagramMessageBody(request.body),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    retryInstagramTeamReply: async (request: MessageRequest, _reply: FastifyReply) => {
      const conversationPublicId = conversationPublicIdOf(request);
      const data = await service.retryTeamReply({
        caller: callerOf(request),
        conversationPublicId,
        messagePublicId: messagePublicIdOf(request),
        input: validateRetryInstagramTeamReplyBody(request.body),
      });
      await recordScopedAuditEvent({
        request,
        input: {
          ...buildAuditActorFields(requirePrincipal(request)),
          action: 'app.instagram_conversation.reply_retry',
          resource_type: INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE,
          organizationPublicId: requireOrganizationScope(request).organizationPublicId,
          severity: 'INFO',
          metadata: {
            instagram_conversation_public_id: conversationPublicId,
            instagram_conversation_message_public_id: data.id,
            send_status: data.send_status,
          },
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    sendInstagramTyping: async (request: ConversationRequest, _reply: FastifyReply) => {
      validateEmptyInstagramTypingBody(request.body);
      await service.sendTyping({
        caller: callerOf(request),
        conversationPublicId: conversationPublicIdOf(request),
      });
      return successResponse({
        data: { is_sent: true },
        request_id: getRequestIdentifier(request),
      });
    },
  };
}
