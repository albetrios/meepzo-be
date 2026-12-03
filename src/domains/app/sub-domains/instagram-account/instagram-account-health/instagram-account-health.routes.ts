import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import { createInstagramAccountHealthController } from './instagram-account-health.controller.js';
import type { InstagramAccountDiagnosticsService } from './instagram-account-diagnostics.service.js';
import { instagramAccountDiagnosticsQueryDto } from './instagram-account-health.dto.js';
import type { InstagramAccountHealthService } from './instagram-account-health.service.js';

/**
 * Returns the Fastify plugin of one Instagram account's health (feat-automation-health
 * routes-final § 3.7 — ROUTE row R3, route 7) and its support diagnostics (feat-never-silent
 * § 4 — route 4), mounted under `/api/v1/app`.
 *
 * @remarks
 * Gate (§ 3.4, SD4): `instagram-account:read`; reads only (K3), so no idempotency and the global
 * limiter.
 */
export function instagramAccountHealthRoutes({
  service,
  diagnosticsService,
}: {
  service: InstagramAccountHealthService;
  diagnosticsService: InstagramAccountDiagnosticsService;
}): FastifyPluginAsync {
  const controller = createInstagramAccountHealthController({ service, diagnosticsService });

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
    zodApplication.get<{ Params: { channel_account_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/diagnostics',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: "Get an Instagram account's support diagnostics",
          description:
            "Everything support needs to answer why an Instagram account's automations are not working, in one read and without anyone's personal data: generated_at, the account's health (the account health route's object, unchanged), its open problems (the account's, its automations' and its connection's), its funnel for today and the last 7 days (the organization's days: triggered, sent, unknown, replied, and ignored, skipped, failed and expired with their reasons and counts), and — with instagram_comment_id, a comment of this account — that comment's trace without the comment's text. Ids, counts, reason codes, Meta's numeric codes and times only: no message or comment text, no usernames, names or pictures. Nothing is stored; never calls Instagram. 400 on a malformed id or an unknown query field; 404 channel_account_not_found when it is not this organization's Instagram account; 404 instagram_comment_not_found when the comment is not one of the account's. Team organizations only (a personal one: 404 team_organization_required). Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: instagramAccountDiagnosticsQueryDto,
        },
      },
      controller.getInstagramAccountDiagnostics,
    );
  };
}
