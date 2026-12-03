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
import { INSTAGRAM_COMMENT_AUDIT_RESOURCE_TYPE } from './instagram-comment.constants.js';
import type { InstagramCommentService } from './instagram-comment.service.js';
import type { InstagramCommentCaller, InstagramCommentTarget } from './instagram-comment.types.js';
import {
  validateEmptyInstagramCommentActionBody,
  validateListInstagramCommentsQuery,
  validateReplyToInstagramCommentBody,
} from './instagram-comment.validator.js';

/** A request on one account (route 175). */
type AccountRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/** A request on one comment (routes 176–179). */
type CommentRequest = FastifyRequest<{
  Params: { channel_account_id: string; instagram_comment_id: string };
}>;

/** The `{channel_account_id}` path id, validated (`cha_…`). */
function channelAccountPublicIdOf(request: AccountRequest | CommentRequest): string {
  return validatePublicIdParam({
    value: request.params.channel_account_id,
    fieldName: 'channel_account_id',
  });
}

/** The account and the `{instagram_comment_id}` path id (`igco_…`), validated. */
function targetOf(request: CommentRequest): InstagramCommentTarget {
  return {
    channelAccountPublicId: channelAccountPublicIdOf(request),
    commentPublicId: validatePublicIdParam({
      value: request.params.instagram_comment_id,
      fieldName: 'instagram_comment_id',
    }),
  };
}

/** The caller: the verified organization scope and the acting user (`usr_…`, `null` for a key). */
function callerOf(request: FastifyRequest): InstagramCommentCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? null,
    requestId: getRequestIdentifier(request),
  };
}

/** One audit entry of a comment write (resource `instagram_comment`) — public ids only (K2). */
async function recordCommentAudit({
  request,
  action,
  target,
}: {
  request: FastifyRequest;
  action: string;
  target: InstagramCommentTarget;
}): Promise<void> {
  await recordScopedAuditEvent({
    request,
    input: {
      ...buildAuditActorFields(requirePrincipal(request)),
      action,
      resource_type: INSTAGRAM_COMMENT_AUDIT_RESOURCE_TYPE,
      organizationPublicId: requireOrganizationScope(request).organizationPublicId,
      severity: action === 'app.instagram_comment.delete' ? 'WARNING' : 'INFO',
      metadata: {
        channel_account_public_id: target.channelAccountPublicId,
        instagram_comment_public_id: target.commentPublicId,
      },
    },
  });
}

/**
 * Builds the handler map for the comment inbox routes (feat-instagram-engage routes-final § 1 —
 * routes 175–179): validates the path ids, query and body, calls {@link InstagramCommentService}
 * and shapes the answer.
 *
 * @remarks
 * Audit, after the write, best-effort, public ids only (never the text, K2):
 * `app.instagram_comment.reply`, `.hide`, `.unhide` (`INFO`) and `.delete` (`WARNING`); none when a
 * repeat changed nothing. The list writes none. Route 179 answers `204`.
 */
export function createInstagramCommentController(service: InstagramCommentService) {
  return {
    listInstagramComments: async (request: AccountRequest, _reply: FastifyReply) => {
      const page = await service.listComments({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: channelAccountPublicIdOf(request),
        query: validateListInstagramCommentsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
      });
    },
    listInstagramCommentAutomationOutcomes: async (
      request: CommentRequest,
      _reply: FastifyReply,
    ) => {
      const data = await service.listCommentAutomationOutcomes({
        scope: requireOrganizationScope(request),
        target: targetOf(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    getInstagramCommentTrace: async (request: CommentRequest, _reply: FastifyReply) => {
      const data = await service.traceComment({
        scope: requireOrganizationScope(request),
        target: targetOf(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    replyToInstagramComment: async (request: CommentRequest, _reply: FastifyReply) => {
      const target = targetOf(request);
      const result = await service.replyToComment({
        caller: callerOf(request),
        target,
        input: validateReplyToInstagramCommentBody(request.body),
      });
      if (result.changed) {
        await recordCommentAudit({ request, action: 'app.instagram_comment.reply', target });
      }
      return successResponse({ data: result.comment, request_id: getRequestIdentifier(request) });
    },
    hideInstagramComment: async (request: CommentRequest, _reply: FastifyReply) => {
      const target = targetOf(request);
      validateEmptyInstagramCommentActionBody(request.body);
      const result = await service.hideComment({ caller: callerOf(request), target });
      if (result.changed) {
        await recordCommentAudit({ request, action: 'app.instagram_comment.hide', target });
      }
      return successResponse({ data: result.comment, request_id: getRequestIdentifier(request) });
    },
    unhideInstagramComment: async (request: CommentRequest, _reply: FastifyReply) => {
      const target = targetOf(request);
      validateEmptyInstagramCommentActionBody(request.body);
      const result = await service.unhideComment({ caller: callerOf(request), target });
      if (result.changed) {
        await recordCommentAudit({ request, action: 'app.instagram_comment.unhide', target });
      }
      return successResponse({ data: result.comment, request_id: getRequestIdentifier(request) });
    },
    deleteInstagramComment: async (request: CommentRequest, reply: FastifyReply) => {
      const target = targetOf(request);
      await service.deleteComment({ caller: callerOf(request), target });
      await recordCommentAudit({ request, action: 'app.instagram_comment.delete', target });
      return reply.code(204).send();
    },
  };
}
