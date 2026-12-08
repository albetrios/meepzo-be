import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import { validateListInstagramMediaQuery } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.validator.js';
import type { InstagramMentionService } from './instagram-mention.service.js';
import type { InstagramMentionPage } from './instagram-mention.types.js';
import { validateListInstagramMentionsQuery } from './instagram-mention.validator.js';

/** A page as the list envelope: `meta.pagination` = `{ per_page, next, has_more }`, no total. */
function toListResponse<TItem>({
  page,
  request,
}: {
  page: InstagramMentionPage<TItem>;
  request: FastifyRequest;
}) {
  return paginatedResponse({
    data: page.items,
    request_id: getRequestIdentifier(request),
    pagination: { per_page: page.limit, next: page.next_cursor, has_more: page.has_more },
  });
}

/** A request with the `{channel_account_id}` path parameter (routes 180–181). */
type AccountMentionRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/**
 * Builds the handler map for the mention list and the tagged media (feat-instagram-engage
 * routes-final § 2 — routes 180–181): reads the organization scope and the account's id, validates the
 * query, calls {@link InstagramMentionService} and shapes the page. Reads only — no audit entry.
 */
export function createInstagramMentionController(service: InstagramMentionService) {
  return {
    listInstagramMentions: async (request: AccountMentionRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const page = await service.listMentions({
        scope: requireOrganizationScope(request),
        channelAccountPublicId,
        query: validateListInstagramMentionsQuery(request.query),
      });
      return toListResponse({ page, request });
    },
    listInstagramTaggedMedia: async (request: AccountMentionRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const { limit, after } = validateListInstagramMediaQuery(request.query);
      const page = await service.listTaggedMedia({
        scope: requireOrganizationScope(request),
        channelAccountPublicId,
        limit,
        after,
        requestId: getRequestIdentifier(request),
      });
      return toListResponse({ page, request });
    },
  };
}
