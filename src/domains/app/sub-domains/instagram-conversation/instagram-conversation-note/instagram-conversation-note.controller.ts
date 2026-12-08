import type { FastifyReply, FastifyRequest } from 'fastify';
import { hasOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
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
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { INSTAGRAM_CONVERSATION_AUDIT_RESOURCE_TYPE } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';
import type { InstagramConversationNoteService } from './instagram-conversation-note.service.js';
import {
  validateAddInstagramConversationNoteBody,
  validateListInstagramConversationNotesQuery,
} from './instagram-conversation-note.validator.js';

/** A request on one conversation (routes 167, 168). */
type ConversationRequest = FastifyRequest<{ Params: { instagram_conversation_id: string } }>;

/** A request on one note (route 169). */
type NoteRequest = FastifyRequest<{
  Params: { instagram_conversation_id: string; instagram_conversation_note_id: string };
}>;

/** The `{instagram_conversation_id}` path id, validated (`igcv_…`). */
function conversationPublicIdOf(request: ConversationRequest | NoteRequest): string {
  return validatePublicIdParam({
    value: request.params.instagram_conversation_id,
    fieldName: 'instagram_conversation_id',
  });
}

/** The caller: the verified organization scope and the acting user (`usr_…`, `null` for a key). */
function callerOf(request: FastifyRequest): InstagramConversationCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? null,
  };
}

/** One audit entry of a note route (resource `instagram_conversation`) — public ids only (K2). */
async function recordNoteAudit({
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

/**
 * Builds the handler map for the conversation note routes (feat-instagram-inbox routes-final §
 * 2.C — routes 167–169): validates the path ids, query and body, calls
 * {@link InstagramConversationNoteService} and shapes the answer.
 *
 * @remarks
 * Route 169 reads whether the caller holds `contact:delete` (`hasOrganizationPermission` — the
 * delete WIDENS to another member's note with it; the route's own gate is `contact:update`). Audit,
 * after the commit, best-effort, public ids only (never the text, K2):
 * `app.instagram_conversation.note_add` and `app.instagram_conversation.note_delete` (both INFO).
 * The list writes none.
 */
export function createInstagramConversationNoteController(
  service: InstagramConversationNoteService,
) {
  return {
    listInstagramConversationNotes: async (request: ConversationRequest, _reply: FastifyReply) => {
      const page = await service.listNotes({
        scope: requireOrganizationScope(request),
        conversationPublicId: conversationPublicIdOf(request),
        query: validateListInstagramConversationNotesQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
      });
    },
    addInstagramConversationNote: async (request: ConversationRequest, _reply: FastifyReply) => {
      const conversationPublicId = conversationPublicIdOf(request);
      const data = await service.addNote({
        caller: callerOf(request),
        conversationPublicId,
        input: validateAddInstagramConversationNoteBody(request.body),
      });
      await recordNoteAudit({
        request,
        action: 'app.instagram_conversation.note_add',
        metadata: {
          instagram_conversation_public_id: conversationPublicId,
          instagram_conversation_note_public_id: data.id,
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    deleteInstagramConversationNote: async (request: NoteRequest, reply: FastifyReply) => {
      const conversationPublicId = conversationPublicIdOf(request);
      const notePublicId = validatePublicIdParam({
        value: request.params.instagram_conversation_note_id,
        fieldName: 'instagram_conversation_note_id',
      });
      await service.deleteNote({
        caller: {
          ...callerOf(request),
          canDeleteAnyNote: await hasOrganizationPermission({
            request,
            permissionCode: APP_PERMISSIONS.CONTACT_DELETE,
          }),
        },
        conversationPublicId,
        notePublicId,
      });
      await recordNoteAudit({
        request,
        action: 'app.instagram_conversation.note_delete',
        metadata: {
          instagram_conversation_public_id: conversationPublicId,
          instagram_conversation_note_public_id: notePublicId,
        },
      });
      return reply.code(204).send();
    },
  };
}
