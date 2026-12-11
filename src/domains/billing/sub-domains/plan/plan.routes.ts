import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { PUBLIC_READ_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import type { PlanService } from './plan.service.js';
import { createPlanController } from './plan.controller.js';
import { getPlanParamsDto } from './plan.dto.js';

/**
 * Fastify plugin factory that registers the public plan catalog endpoints
 * (`GET /plans`, `GET /plans/:plan_id`) backed by {@link PlanService}.
 */
export function planRoutes(service: PlanService): FastifyPluginAsync {
  const controller = createPlanController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/plans',
      {
        config: { ...PUBLIC_READ_RATE_LIMIT.config },
        schema: {
          summary: 'List available plans',
          description:
            'Returns the active plans, cheapest first, with prices (the yearly price also per month) and typed features: priority support and one on / off switch per feature. `prices` lists every offered price per currency (INR, USD) and interval; the single price fields are the USD ones. No authentication required.',
          tags: ['Plan'],
        },
      },
      controller.listPlans,
    );
    zodApplication.get<{ Params: { plan_id: string } }>(
      '/plans/:plan_id',
      {
        config: { ...PUBLIC_READ_RATE_LIMIT.config },
        schema: {
          summary: 'Get plan details',
          description:
            'Returns one active plan with its prices — `prices` per currency (INR, USD) and interval — and typed features; a switched-off plan answers 404. No authentication required.',
          tags: ['Plan'],
          params: getPlanParamsDto,
        },
      },
      controller.getPlan,
    );
  };
}
