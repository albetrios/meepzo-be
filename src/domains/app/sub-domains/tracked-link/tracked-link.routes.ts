import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { TRACKED_LINK_REDIRECT_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { createTrackedLinkController } from './tracked-link.controller.js';
import { trackedLinkCodeParamsDto } from './tracked-link.dto.js';
import type { TrackedLinkService } from './tracked-link.service.js';

/**
 * Returns the Fastify plugin of the public tracked-link redirect (feat-notifications-links-tags-and-
 * inbox routes-final § 1.7, TL1–TL8), registered at the server root — `GET /l/{tracked_link_code}`
 * (Fastify adds `HEAD`), the one route outside `/api/v1` (TL3).
 *
 * @remarks
 * PUBLIC — no `app.authenticate`: the 12-character random code is the capability (§ 1.4). Answers
 * 302 with `Location` (the second named exception to the method→status policy, TL2), outside the
 * `{ data, meta }` envelope (`raw_response`). Abuse cap 3,000 / min per address
 * ({@link TRACKED_LINK_REDIRECT_RATE_LIMIT}); the click record's soft limit is the service's.
 */
export function trackedLinkRoutes(service: TrackedLinkService): FastifyPluginAsync {
  const controller = createTrackedLinkController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get<{ Params: { tracked_link_code: string } }>(
      '/l/:tracked_link_code',
      {
        config: {
          ...TRACKED_LINK_REDIRECT_RATE_LIMIT.config,
          raw_response: true,
          planGate: { open: PLAN_GATE_OPEN_REASON.TRACKED_LINK },
        },
        schema: {
          summary: 'Open a tracked link',
          description:
            "Public: a person tapped a link we sent in an automation or broadcast message (owner-typed http(s) URLs go out as <LINK_REDIRECT_BASE_URL>/l/<code>, since Instagram reports no tap on a web_url button). Answers 302 with Location set to the URL stored when the message was sent — never anything from the request — and Cache-Control: no-store, Referrer-Policy: no-referrer, X-Robots-Tag: noindex, no body. The person's first open counts the link as clicked; later opens, HEAD requests and link-preview crawlers (facebookexternalhit, meta-externalagent, Facebot, Twitterbot, Slackbot, WhatsApp, TelegramBot, Discordbot, LinkedInBot, bingbot, Googlebot) are stored but never counted; past 300 opens per minute from one address the redirect still happens but nothing is stored. A code that is not 12 of [a-z0-9], or no link's, answers 404 tracked_link_not_found; the link unreadable (database down) 503 tracked_link_unavailable; past 3,000 opens per minute from one address 429. Recording a click never blocks the redirect.",
          tags: ['Tracked link'],
          params: trackedLinkCodeParamsDto,
        },
      },
      controller.openTrackedLink,
    );
  };
}
