import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { automationIdParamsDto } from '@/domains/app/sub-domains/automation/automation.dto.js';
import { createHealthProblemController } from './health-problem.controller.js';
import { listHealthProblemsQueryDto } from './health-problem.dto.js';
import type { HealthProblemService } from './health-problem.service.js';

/**
 * Returns the Fastify plugin of the health reads (feat-automation-health routes-final § 2.7 — ROUTE
 * row R2), mounted under `/api/v1/app`: the organization's problems (route 3) and one automation's
 * health (route 4).
 *
 * @remarks
 * Gates (§ 2.4): `automation:read` on both; reads only (K3), so no idempotency and the global
 * limiter.
 */
export function healthProblemRoutes(service: HealthProblemService): FastifyPluginAsync {
  const controller = createHealthProblemController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/health/problems',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: "List the organization's health problems",
          description:
            "The organization's health problems, newest first: each problem episode of an automation (delivery_failing — at least 20 messages ended in the last 24 hours and a quarter or more failed; delivery_stopped — runs started but nothing sent; post_unavailable — the post it answers was deleted on Instagram), an Instagram account (account_disconnected, insights_refused, webhooks_silent, conversation_routing — Instagram said Meta's Business Agent or another app owns its conversations and no message got through since) or a connection (token_expiring — within 7 days, token_expired, permission_missing), with its detail (counts, Meta codes, permission names), when it opened, was last seen and resolved, and when the team was told. The health evaluation opens, refreshes and resolves them every few minutes from what the checks record; a fixed problem that returns is a new episode. meta.totals counts the live automations by health status (healthy, degraded, stopped). Filters: state (open — default, resolved, all), subject, kind (comma-separated), automation_id, channel_account_id. Cursor paging (limit 1–100, default 25, after). Changes nothing and never calls Instagram. 400 on an unknown value or a malformed id. Team organizations only (a personal one: 404 team_organization_required). Requires AUTOMATION_READ permission.",
          tags: ['Health problems'],
          querystring: listHealthProblemsQueryDto,
        },
      },
      controller.listHealthProblems,
    );
    zodApplication.get<{ Params: { automation_id: string } }>(
      '/automations/:automation_id/health',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.AUTOMATION_READ)],
        config: { ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config },
        schema: {
          summary: "Get an automation's health",
          description:
            "One automation's health: status (health_status healthy, degraded or stopped — null while it is not live — with the deciding problem kind and since when, and its last delivered and last failed message times), its funnel for today, the last 7 days and the last 30 days in the organization's time zone (triggered, ignored, sent, unknown, skipped, failed, expired, replied — ignored, skipped, failed and expired split by reason), and its open problems with those of its Instagram account and connection. The status follows the open problems and is never set by hand. Changes nothing and never calls Instagram. 404 automation_not_found when it is not this organization's or was deleted. Team organizations only. Requires AUTOMATION_READ permission.",
          tags: ['Health problems'],
          params: automationIdParamsDto,
        },
      },
      controller.getAutomationHealth,
    );
  };
}
