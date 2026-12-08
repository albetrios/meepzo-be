import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import { automationIdParamsDto } from '@/domains/app/sub-domains/automation/automation.dto.js';
import { broadcastIdParamsDto } from '@/domains/app/sub-domains/broadcast/broadcast.dto.js';
import type { InstagramAnalyticsService } from './instagram-analytics.service.js';
import { createInstagramAnalyticsController } from './instagram-analytics.controller.js';
import { instagramAnalyticsQueryDto } from './instagram-analytics.dto.js';

/**
 * Returns the Fastify plugin that registers our own analytics (feat-instagram-insights routes-final
 * § 1 — routes 182–184), mounted under `/api/v1/app`: `GET /analytics/channel-accounts/{channel_account_id}`,
 * `/analytics/automations/{automation_id}` and `/analytics/broadcasts/{broadcast_id}`.
 *
 * @remarks
 * Gate: `instagram-account:read` on all three (N-D6) — Owner, Admin, Editor and Viewer. No plan gate
 * (N-D1). Each sums up to 13 months of day counts, so each carries the organization-scoped limit (100 a minute per member). The query is strict.
 */
export function instagramAnalyticsRoutes(service: InstagramAnalyticsService): FastifyPluginAsync {
  const controller = createInstagramAnalyticsController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/analytics/channel-accounts/:channel_account_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: 'Get Instagram account analytics',
          description:
            "Returns our own numbers of the named Instagram account for a range of its organization's days — DMs sent, replies received, links tapped, emails and phones collected, new contacts, team responses and their average seconds — as totals and one series entry per day, week (from Monday) or month, zeros included. Read from the pre-aggregated day counts only; never calls Meta. A revoked account's history still reads until retention (13 months) drops it. Query: from and to (YYYY-MM-DD, the organization's time zone, to included; default the last 30 days), group_by = day, week or month (default day). 400 invalid_field for from after to, a range past 13 months back or into the future, an unknown group_by. 404 channel_account_not_found for another organization's or a non-Instagram account. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram analytics'],
          params: channelAccountIdParamsDto,
          querystring: instagramAnalyticsQueryDto,
        },
      },
      controller.readChannelAccountAnalytics,
    );
    zodApplication.get(
      '/analytics/automations/:automation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: 'Get automation analytics',
          description:
            "Returns our own numbers of the named automation for a range of its organization's days — the DMs its runs sent, the taps, emails and phones its runs collected — as totals and one series entry per day, week (from Monday) or month, zeros included (the automation detail's results panel). Read from the pre-aggregated day counts only; never calls Meta. A deleted automation still reads until it is purged. Query: from and to (YYYY-MM-DD, to included; default the last 30 days), group_by = day, week or month (default day). 400 invalid_field for a bad range or group_by. 404 automation_not_found for another organization's automation. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram analytics'],
          params: automationIdParamsDto,
          querystring: instagramAnalyticsQueryDto,
        },
      },
      controller.readAutomationAnalytics,
    );
    zodApplication.get(
      '/analytics/broadcasts/:broadcast_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: 'Get broadcast analytics',
          description:
            "Returns our own numbers of the named broadcast for a range of its organization's days — the DMs it sent — as totals and one series entry per day, week (from Monday) or month, zeros included. Read from the pre-aggregated day counts only; never calls Meta. Query: from and to (YYYY-MM-DD, to included; default the last 30 days), group_by = day, week or month (default day). 400 invalid_field for a bad range or group_by. 404 broadcast_not_found for another organization's or a deleted broadcast. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram analytics'],
          params: broadcastIdParamsDto,
          querystring: instagramAnalyticsQueryDto,
        },
      },
      controller.readBroadcastAnalytics,
    );
  };
}
