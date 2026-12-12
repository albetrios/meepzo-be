/** OpenAPI success responses — billing. */
import type { ResponseDefinition } from '@tooling/openapi/response-map/building-blocks.js';
import { wrapSuccess } from '@tooling/openapi/response-map/building-blocks.js';
import * as schemas from '@tooling/openapi/response-map/resource-schemas.js';

export const billingRouteResponses: Record<string, ResponseDefinition> = {
  'GET /api/v1/billing/plans': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.planSchema }, [
      {
        ...schemas.planExample,
        id: 'pln_free123',
        name: 'Free',
        description: 'For individuals and small projects',
        price_monthly: '0.00',
        price_yearly: null,
        price_yearly_per_month: null,
        billing_cycles: ['monthly'],
        prices: [],
      },
      schemas.planExample,
      {
        ...schemas.planExample,
        id: 'pln_ent456',
        name: 'Enterprise',
        description: 'For large organizations with custom needs',
        price_monthly: '99.00',
        price_yearly: '990.00',
        price_yearly_per_month: '82.50',
        prices: [
          { currency: 'USD', billing_cycle: 'monthly', amount: '99.00', amount_per_month: '99.00' },
          { currency: 'USD', billing_cycle: 'yearly', amount: '990.00', amount_per_month: '82.50' },
        ],
      },
    ]),
    example: null,
  },
  'GET /api/v1/billing/plans/{plan_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.planSchema, schemas.planExample),
    example: null,
  },

  // ── Subscriptions ──
  'GET /api/v1/billing/subscriptions': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.subscriptionSchema }, [
      schemas.subscriptionExample,
    ]),
    example: null,
  },
  'GET /api/v1/billing/subscriptions/{subscription_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.subscriptionSchema, schemas.subscriptionExample),
    example: null,
  },
  'POST /api/v1/billing/subscriptions': {
    statusCode: 200,
    schema: wrapSuccess(schemas.subscriptionSchema, schemas.subscriptionExample),
    example: null,
  },
  'POST /api/v1/billing/subscriptions/{subscription_id}/change-plan': {
    statusCode: 200,
    schema: wrapSuccess(schemas.subscriptionSchema, {
      ...schemas.subscriptionExample,
      plan_id: 'pln_ent456',
    }),
    example: null,
  },
  'GET /api/v1/billing/subscriptions/{subscription_id}/change-plan/preview': {
    statusCode: 200,
    schema: wrapSuccess(schemas.changePlanPreviewSchema, schemas.changePlanPreviewExample),
    example: null,
  },
  'POST /api/v1/billing/subscriptions/{subscription_id}/cancel': {
    statusCode: 200,
    schema: wrapSuccess(schemas.subscriptionSchema, {
      ...schemas.subscriptionExample,
      status: 'CANCELLED',
      cancel_at_period_end: true,
    }),
    example: null,
  },
  'POST /api/v1/billing/subscriptions/{subscription_id}/resume': {
    statusCode: 200,
    schema: wrapSuccess(schemas.subscriptionSchema, {
      ...schemas.subscriptionExample,
      cancel_at_period_end: false,
    }),
    example: null,
  },

  // ── Cards (routes-final § 8.C — routes 104–106) ──
  'GET /api/v1/billing/payment-methods': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.paymentMethodSchema }, [
      schemas.paymentMethodExample,
    ]),
    example: null,
  },
  'DELETE /api/v1/billing/payment-methods/{payment_method_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'POST /api/v1/billing/payment-methods/{payment_method_id}/default': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.paymentMethodSchema }, [
      schemas.paymentMethodExample,
      {
        ...schemas.paymentMethodExample,
        id: 'pm_1QExampleCardE5f6G7h8',
        last4: '1881',
        is_default: false,
      },
    ]),
    example: null,
  },

  // ── Entitlements (plan-gating close, P271) ──
  'GET /api/v1/billing/entitlements': {
    statusCode: 200,
    schema: wrapSuccess(schemas.entitlementsSchema, schemas.entitlementsExample),
    example: null,
  },

  // ── Entitlement overrides (plan-gating close, P270 — global admin) ──
  'GET /api/v1/billing/entitlement-overrides': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.entitlementOverrideSchema }, [
      schemas.entitlementOverrideExample,
    ]),
    example: null,
  },
  'POST /api/v1/billing/entitlement-overrides': {
    statusCode: 200,
    schema: wrapSuccess(schemas.entitlementOverrideSchema, schemas.entitlementOverrideExample),
    example: null,
  },
  'DELETE /api/v1/billing/entitlement-overrides/{entitlement_override_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── Stripe webhook (protocol-owned 200) ──
  'POST /api/v1/billing/webhook': {
    statusCode: 200,
    schema: wrapSuccess(schemas.webhookReceivedSchema, schemas.webhookReceivedExample),
    example: null,
  },
};
