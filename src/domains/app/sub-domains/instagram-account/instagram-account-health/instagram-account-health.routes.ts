import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import { createInstagramAccountHealthController } from './instagram-account-health.controller.js';
import type { InstagramAccountHealthService } from './instagram-account-health.service.js';

/**
 * Returns the Fastify plugin of one Instagram account's health (feat-automation-health
 * routes-final § 3.7 — ROUTE row R3, route 7), mounted under `/api/v1/app`.
 *
 * @remarks
 * Gate (§ 3.4): `instagram-account:read`; a read only (K3), so no idempotency and the global
 * limiter.
 */
export function instagramAccountHealthRoutes(
  service: InstagramAccountHealthService,
): FastifyPluginAsync {
  const controller = createInstagramAccountHealthController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get<{ Params: { channel_account_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/health',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: "Get an Instagram account's health",
          description:
            "One Instagram account's health in one read: its connection (status and since when, the token's end and the days left, the last check and its error as a code — never Instagram's message), its permissions (granted, needed by its live automations, missing, and the fix — reconnect), its webhooks (subscribed since, the last event received — stamped at most every 5 minutes — the last and missing messages webhook, and silent_since: comments Instagram had that never arrived as webhooks), its message access, its conversation routing (owned_elsewhere_since — while Instagram says Meta's Business Agent or another app owns her conversations and no message got through since — the last hand-off notice's last_handoff_reason, and the fix — check_conversation_routing), the sending status of the sending-status route (null while the account is not connected), Meta's usage of the connection (percent, band normal below 80, slow 80–94, wait from 95, and until when to wait), Meta's own state for every account (stop_reason instagram_down or app_limit and until — Meta's, never the account's), and its open problems with its automations' and its connection's. A disconnected or revoked account still answers. Reads what the checks last recorded; never calls Instagram. 400 channel_account_id when it is not a cha_ id; 404 channel_account_not_found when it is not this organization's Instagram account. Team organizations only (a personal one: 404 team_organization_required). Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
        },
      },
      controller.getInstagramAccountHealth,
    );
  };
}
