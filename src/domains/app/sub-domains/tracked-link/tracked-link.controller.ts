import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TrackedLinkService } from './tracked-link.service.js';
import type { TrackedLinkCodeParams } from './tracked-link.dto.js';

/** The redirect's status (TL2) — the second named exception to the method→status policy. */
export const TRACKED_LINK_REDIRECT_STATUS = 302;

/**
 * Creates the tracked-link controller: the public redirect `GET /l/{tracked_link_code}` (TL1–TL8)
 * answers 302 to the stored URL, with no cache, no referrer and no index.
 */
export function createTrackedLinkController(service: TrackedLinkService) {
  return {
    openTrackedLink: async (
      request: FastifyRequest<{ Params: TrackedLinkCodeParams }>,
      reply: FastifyReply,
    ) => {
      const { targetUrl } = await service.openTrackedLink({
        code: request.params.tracked_link_code,
        isHeadRequest: request.method === 'HEAD',
        userAgent: request.headers['user-agent'],
        ipAddress: request.ip,
      });
      return reply
        .code(TRACKED_LINK_REDIRECT_STATUS)
        .header('location', targetUrl)
        .header('cache-control', 'no-store')
        .header('referrer-policy', 'no-referrer')
        .header('x-robots-tag', 'noindex')
        .send();
    },
  };
}
