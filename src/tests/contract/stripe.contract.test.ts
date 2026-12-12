import Stripe from 'stripe';
import { toClientFacingStripeError } from '@/infrastructure/payment/stripe-error.util.js';
import { describe, expect, test } from 'vitest';

import {
  cancelStripeSubscription,
  createStripeCustomer,
  createStripeSubscription,
  getStripeCustomer,
  listRecentStripeEvents,
  previewStripeSubscriptionPriceChange,
  releaseStripeSubscriptionSchedule,
  scheduleStripeSubscriptionPriceChange,
  resumeStripeSubscription,
  retrieveStripeSubscriptionSnapshot,
  updateStripeSubscription,
  updateStripeSubscriptionQuantity,
  updateStripeSubscriptionScheduleQuantity,
} from '@/infrastructure/payment/stripe.client.js';
import { stripeCircuit } from '@/infrastructure/resilience/circuit-breaker.js';
import { STRIPE_SUBSCRIPTION_QUANTITY } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';

import customerCreateRequestSubset from './fixtures/stripe/customer.create.request.fields.json' with {
  type: 'json',
};
import customerCreateFixtureResponse from './fixtures/stripe/customer.create.response.json' with {
  type: 'json',
};
import invoiceCreatePreviewFixtureResponse from './fixtures/stripe/invoice.create-preview.response.json' with {
  type: 'json',
};
import subscriptionCancelFixtureResponse from './fixtures/stripe/subscription.cancel.response.json' with {
  type: 'json',
};
import subscriptionCreateRequestSubset from './fixtures/stripe/subscription.create.request.fields.json' with {
  type: 'json',
};
import subscriptionCreateFixtureResponse from './fixtures/stripe/subscription.create.response.json' with {
  type: 'json',
};
import subscriptionRetrieveFixtureResponse from './fixtures/stripe/subscription.retrieve.response.json' with {
  type: 'json',
};
import subscriptionUpdateCancelFixtureResponse from './fixtures/stripe/subscription.update.cancel-at-period-end.response.json' with {
  type: 'json',
};
import subscriptionUpdateFixtureRequestSubset from './fixtures/stripe/subscription.update.request.fields.json' with {
  type: 'json',
};
import subscriptionUpdateFixtureResponse from './fixtures/stripe/subscription.update.response.json' with {
  type: 'json',
};
import subscriptionResumeFixtureResponse from './fixtures/stripe/subscription.update.resume.response.json' with {
  type: 'json',
};
import {
  assertStripeEncodedFormContainsExpectedFields,
  decodeStripeEncodedForm,
} from './helpers/stripe-form.js';
import { registerThirdPartyContractTestIsolationHooks } from './helpers/register-contract-test-hooks.js';
import {
  StripeCustomerApiResponseContractSchema,
  StripeInvoicePreviewResponseContractSchema,
  StripeSubscriptionApiResponseContractSchema,
} from './schemas/stripe.schemas.js';

import nock from 'nock';

registerThirdPartyContractTestIsolationHooks();

const stripeOutboundApiHostname = 'https://api.stripe.com';

describe('Stripe outbound SDK contract (`stripe.client`)', () => {
  test('createStripeCustomer encodes predictable fields and maps the Stripe customer response', async () => {
    nock(stripeOutboundApiHostname)
      .post('/v1/customers', (encodedOutboundBodyUnknown) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: encodedOutboundBodyUnknown,
          expectedStripeFields: customerCreateRequestSubset as Record<string, string>,
        });
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .reply(200, customerCreateFixtureResponse);

    const createdStripeCustomerOutbound = await createStripeCustomer({
      email: customerCreateRequestSubset.email,
      name: customerCreateRequestSubset.name,
      metadata: {
        user_tag: customerCreateRequestSubset['metadata[user_tag]'],
      },
    });

    StripeCustomerApiResponseContractSchema.parse(createdStripeCustomerOutbound);
    expect(createdStripeCustomerOutbound.id).toBe(customerCreateFixtureResponse.id);
    expect(createdStripeCustomerOutbound.email).toBe(customerCreateFixtureResponse.email);
  });

  test('createStripeCustomer forwards the idempotency-key header when provided', async () => {
    const outboundIdempotencyKeyForCustomerCreateFixture = `idem-contract-customer-create-${Date.now().toFixed(0)}`;

    // nock only matches (and replies 200) if the Idempotency-Key header is present with this value;
    // without the fix the header is absent, nock does not match, and the request fails.
    nock(stripeOutboundApiHostname)
      .post('/v1/customers')
      .matchHeader('authorization', /^Bearer /)
      .matchHeader('idempotency-key', outboundIdempotencyKeyForCustomerCreateFixture)
      .reply(200, customerCreateFixtureResponse);

    const createdStripeCustomerOutbound = await createStripeCustomer({
      email: customerCreateRequestSubset.email,
      name: customerCreateRequestSubset.name,
      idempotencyKey: outboundIdempotencyKeyForCustomerCreateFixture,
    });

    StripeCustomerApiResponseContractSchema.parse(createdStripeCustomerOutbound);
    expect(createdStripeCustomerOutbound.id).toBe(customerCreateFixtureResponse.id);
  });

  test('createStripeSubscription sends idempotency header, the quantity of one and maps subscription payload', async () => {
    const outboundIdempotencyKeyForSubscriptionCreateFixture = `idem-contract-subscription-create-${Date.now().toFixed(0)}`;

    nock(stripeOutboundApiHostname)
      .post('/v1/subscriptions', (encodedOutboundBodyUnknown) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: encodedOutboundBodyUnknown,
          expectedStripeFields: {
            ...(subscriptionCreateRequestSubset as Record<string, string>),
            // One, whatever the team's size: nothing bills per seat (change-flowdm-no-limits SB2).
            'items[0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
          },
        });
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .matchHeader('idempotency-key', outboundIdempotencyKeyForSubscriptionCreateFixture)
      .reply(200, subscriptionCreateFixtureResponse);

    // The subscription bills the plan's flat price once: the quantity is the constant.
    const createdStripeSubscriptionOutbound = await createStripeSubscription({
      customerId: subscriptionCreateRequestSubset.customer,
      priceId: subscriptionCreateRequestSubset['items[0][price]'],
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: outboundIdempotencyKeyForSubscriptionCreateFixture,
    });

    StripeSubscriptionApiResponseContractSchema.parse(createdStripeSubscriptionOutbound);
    expect(createdStripeSubscriptionOutbound.id).toBe(subscriptionCreateFixtureResponse.id);
    expect(createdStripeSubscriptionOutbound.status).toBe(subscriptionCreateFixtureResponse.status);
  });

  test('createStripeSubscription never asks Stripe for a trial: the first invoice waits for its payment (change-flowdm-no-limits SB5)', async () => {
    let sentFields: Record<string, string> = {};
    nock(stripeOutboundApiHostname)
      .post('/v1/subscriptions', (encodedOutboundBodyUnknown) => {
        sentFields = decodeStripeEncodedForm(encodedOutboundBodyUnknown);
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionCreateFixtureResponse);

    const created = await createStripeSubscription({
      customerId: subscriptionCreateRequestSubset.customer,
      priceId: subscriptionCreateRequestSubset['items[0][price]'],
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
    });

    StripeSubscriptionApiResponseContractSchema.parse(created);
    expect(created.status).toBe('incomplete');
    expect(sentFields.payment_behavior).toBe('default_incomplete');
    // No trial of any kind, and none of the no-card trial's settings (D6).
    expect(
      Object.keys(sentFields).filter(
        (field) => field.startsWith('trial_') || field.startsWith('payment_settings['),
      ),
    ).toEqual([]);
  });

  test('scheduleStripeSubscriptionPriceChange creates a schedule from the subscription and sets the next phase (BL5, P77)', async () => {
    const subscriptionIdentifier = subscriptionRetrieveFixtureResponse.id;
    // A subscription still billed for four seats from before change-flowdm-no-limits: the current
    // phase keeps what was billed, the next phase bills one (SB2).
    const billedQuantity = 4;
    const [retrievedItem] = subscriptionRetrieveFixtureResponse.items.data;
    const retrievedSubscription = {
      ...subscriptionRetrieveFixtureResponse,
      items: {
        ...subscriptionRetrieveFixtureResponse.items,
        data: [{ ...retrievedItem, quantity: billedQuantity }],
      },
    };
    const currentPhase = {
      start_date: 1_780_000_000,
      end_date: 1_782_592_000,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_a', quantity: billedQuantity }],
    };
    const schedule = {
      id: 'sub_sched_fixture_contract',
      object: 'subscription_schedule',
      end_behavior: 'release',
      subscription: subscriptionIdentifier,
      phases: [currentPhase],
    };

    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscriptions/${subscriptionIdentifier}`))
      .matchHeader('authorization', /^Bearer /)
      .reply(200, retrievedSubscription);
    nock(stripeOutboundApiHostname)
      .post('/v1/subscription_schedules', (body) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: body,
          expectedStripeFields: { from_subscription: subscriptionIdentifier },
        });
        return true;
      })
      .matchHeader('idempotency-key', 'idem-contract-move-down:schedule-create')
      .reply(200, schedule);
    nock(stripeOutboundApiHostname)
      .post(`/v1/subscription_schedules/${schedule.id}`, (body) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: body,
          expectedStripeFields: {
            end_behavior: 'release',
            'phases[0][items][0][price]': 'price_fixture_contract_plan_a',
            'phases[0][items][0][quantity]': String(billedQuantity),
            'phases[0][start_date]': String(currentPhase.start_date),
            'phases[0][end_date]': String(currentPhase.end_date),
            'phases[1][items][0][price]': 'price_fixture_contract_plan_b',
            'phases[1][items][0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
            'phases[1][proration_behavior]': 'none',
          },
        });
        return true;
      })
      .matchHeader('idempotency-key', 'idem-contract-move-down:schedule-update')
      .reply(200, {
        ...schedule,
        phases: [
          currentPhase,
          { ...currentPhase, start_date: currentPhase.end_date, end_date: 1_785_270_400 },
        ],
      });

    const updated = await scheduleStripeSubscriptionPriceChange({
      subscriptionId: subscriptionIdentifier,
      priceId: 'price_fixture_contract_plan_b',
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: 'idem-contract-move-down',
    });
    expect(updated.id).toBe(schedule.id);
    expect(updated.phases).toHaveLength(2);
  });

  test('releaseStripeSubscriptionSchedule releases the subscription’s schedule, and calls nothing without one', async () => {
    const subscriptionIdentifier = subscriptionRetrieveFixtureResponse.id;
    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscriptions/${subscriptionIdentifier}`))
      .reply(200, {
        ...subscriptionRetrieveFixtureResponse,
        schedule: 'sub_sched_fixture_contract',
      });
    nock(stripeOutboundApiHostname)
      .post('/v1/subscription_schedules/sub_sched_fixture_contract/release')
      .reply(200, {
        id: 'sub_sched_fixture_contract',
        object: 'subscription_schedule',
        status: 'released',
        phases: [],
      });
    await expect(
      releaseStripeSubscriptionSchedule({ subscriptionId: subscriptionIdentifier }),
    ).resolves.toBe(true);

    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscriptions/${subscriptionIdentifier}`))
      .reply(200, subscriptionRetrieveFixtureResponse);
    await expect(
      releaseStripeSubscriptionSchedule({ subscriptionId: subscriptionIdentifier }),
    ).resolves.toBe(false);
  });

  test('updateStripeSubscription issues retrieve followed by predictable price swap fields', async () => {
    const subscriptionFixtureIdentifierOutbound = subscriptionRetrieveFixtureResponse.id;
    const subscriptionResourceGetPathPrefixOutbound = `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`;

    nock(stripeOutboundApiHostname)
      .get((requestPathOutbound) =>
        requestPathOutbound.startsWith(subscriptionResourceGetPathPrefixOutbound),
      )
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionRetrieveFixtureResponse);

    nock(stripeOutboundApiHostname)
      .post(
        `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`,
        (encodedOutboundBodyUnknown) => {
          assertStripeEncodedFormContainsExpectedFields({
            stripeOutboundRequestBody: encodedOutboundBodyUnknown,
            expectedStripeFields: {
              ...(subscriptionUpdateFixtureRequestSubset as Record<string, string>),
              payment_behavior: 'error_if_incomplete',
            },
          });
          return true;
        },
      )
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionUpdateFixtureResponse);

    const patchedStripeSubscriptionOutbound = await updateStripeSubscription({
      subscriptionId: subscriptionFixtureIdentifierOutbound,
      options: {
        priceId: subscriptionUpdateFixtureRequestSubset['items[0][price]'],
        metadata: {
          next_sync: subscriptionUpdateFixtureRequestSubset['metadata[next_sync]'],
        },
        paymentBehavior: 'error_if_incomplete',
      },
    });

    StripeSubscriptionApiResponseContractSchema.parse(patchedStripeSubscriptionOutbound);
    expect(patchedStripeSubscriptionOutbound.id).toBe(subscriptionRetrieveFixtureResponse.id);
  });

  test('previewStripeSubscriptionPriceChange asks for the invoice of the item moved to the new price, prorated now, and maps the amount due (change-billing-and-team SB3)', async () => {
    const subscriptionId = subscriptionRetrieveFixtureResponse.id;
    const itemId = subscriptionRetrieveFixtureResponse.items.data[0]!.id;
    const secondsBefore = Math.floor(Date.now() / 1000);
    let prorationDate = 0;

    nock(stripeOutboundApiHostname)
      .get((requestPath) => requestPath.startsWith(`/v1/subscriptions/${subscriptionId}`))
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionRetrieveFixtureResponse);
    nock(stripeOutboundApiHostname)
      .post('/v1/invoices/create_preview', (encodedOutboundBodyUnknown) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: encodedOutboundBodyUnknown,
          expectedStripeFields: {
            subscription: subscriptionId,
            // The existing line item moves to the new price — never a second item.
            'subscription_details[items][0][id]': itemId,
            'subscription_details[items][0][price]': 'price_fixture_contract_plan_b',
            'subscription_details[proration_behavior]': 'create_prorations',
          },
        });
        prorationDate = Number(
          decodeStripeEncodedForm(encodedOutboundBodyUnknown)[
            'subscription_details[proration_date]'
          ],
        );
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .reply(200, invoiceCreatePreviewFixtureResponse);

    const invoice = await previewStripeSubscriptionPriceChange({
      subscriptionId,
      priceId: 'price_fixture_contract_plan_b',
    });

    StripeInvoicePreviewResponseContractSchema.parse(invoice);
    expect(invoice.amount_due).toBe(invoiceCreatePreviewFixtureResponse.amount_due);
    // Prorated as of now, the moment the swap would happen.
    expect(prorationDate).toBeGreaterThanOrEqual(secondsBefore);
    expect(prorationDate).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  test('previewStripeSubscriptionPriceChange surfaces a provider 5xx after one attempt — the preview is never retried', async () => {
    const subscriptionId = subscriptionRetrieveFixtureResponse.id;
    let previewCalls = 0;
    nock(stripeOutboundApiHostname)
      .get((requestPath) => requestPath.startsWith(`/v1/subscriptions/${subscriptionId}`))
      .reply(200, subscriptionRetrieveFixtureResponse);
    nock(stripeOutboundApiHostname)
      .post('/v1/invoices/create_preview')
      .reply(() => {
        previewCalls += 1;
        return [
          503,
          { error: { type: 'api_error', message: 'Temporary provider outage' } },
          { 'stripe-should-retry': 'true' },
        ];
      });

    const error = await previewStripeSubscriptionPriceChange({
      subscriptionId,
      priceId: 'price_fixture_contract_plan_b',
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(Stripe.errors.StripeAPIError);
    expect(toClientFacingStripeError(error)?.statusCode).toBe(503);
    expect(previewCalls).toBe(1);
  });

  test('updateStripeSubscriptionQuantity sets the existing item to one seat with no proration, under the reset’s key (change-flowdm-no-limits SB11)', async () => {
    const subscriptionFixtureIdentifierOutbound = subscriptionRetrieveFixtureResponse.id;
    const subscriptionResourceGetPathPrefixOutbound = `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`;
    // The one-off quantity reset's key (`pnpm ops:stripe:quantity-reset --apply`).
    const outboundIdempotencyKeyForQuantityReset = `quantity-reset:${subscriptionFixtureIdentifierOutbound}`;

    nock(stripeOutboundApiHostname)
      .get((requestPathOutbound) =>
        requestPathOutbound.startsWith(subscriptionResourceGetPathPrefixOutbound),
      )
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionRetrieveFixtureResponse);

    nock(stripeOutboundApiHostname)
      .post(
        `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`,
        (encodedOutboundBodyUnknown) => {
          assertStripeEncodedFormContainsExpectedFields({
            stripeOutboundRequestBody: encodedOutboundBodyUnknown,
            expectedStripeFields: {
              // The quantity is applied to the EXISTING line item (no second item), and the
              // change credits and charges nothing mid-period (D15: Finance decides any credit).
              'items[0][id]': subscriptionRetrieveFixtureResponse.items.data[0]!.id,
              'items[0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
              proration_behavior: 'none',
            },
          });
          return true;
        },
      )
      .matchHeader('authorization', /^Bearer /)
      .matchHeader('idempotency-key', outboundIdempotencyKeyForQuantityReset)
      .reply(200, subscriptionUpdateFixtureResponse);

    const patchedStripeSubscriptionOutbound = await updateStripeSubscriptionQuantity({
      subscriptionId: subscriptionFixtureIdentifierOutbound,
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      options: { idempotencyKey: outboundIdempotencyKeyForQuantityReset },
    });

    StripeSubscriptionApiResponseContractSchema.parse(patchedStripeSubscriptionOutbound);
    expect(patchedStripeSubscriptionOutbound.id).toBe(subscriptionRetrieveFixtureResponse.id);
  });

  test('updateStripeSubscriptionScheduleQuantity rewrites both phases of a waiting move down at one seat, no proration (change-flowdm-no-limits SB11, D30)', async () => {
    const subscriptionIdentifier = subscriptionRetrieveFixtureResponse.id;
    // A move down scheduled before release 1: both phases still bill the four seats it copied.
    const oldQuantity = 4;
    const currentPhase = {
      start_date: 1_780_000_000,
      end_date: 1_782_592_000,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_a', quantity: oldQuantity }],
    };
    const nextPhase = {
      start_date: currentPhase.end_date,
      end_date: 1_785_270_400,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_b', quantity: oldQuantity }],
    };
    const schedule = {
      id: 'sub_sched_fixture_contract',
      object: 'subscription_schedule',
      end_behavior: 'release',
      subscription: subscriptionIdentifier,
      phases: [currentPhase, nextPhase],
    };

    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscription_schedules/${schedule.id}`))
      .matchHeader('authorization', /^Bearer /)
      .reply(200, schedule);
    nock(stripeOutboundApiHostname)
      .post(`/v1/subscription_schedules/${schedule.id}`, (body) => {
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: body,
          expectedStripeFields: {
            'phases[0][items][0][price]': 'price_fixture_contract_plan_a',
            'phases[0][items][0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
            'phases[0][start_date]': String(currentPhase.start_date),
            'phases[0][end_date]': String(currentPhase.end_date),
            'phases[1][items][0][price]': 'price_fixture_contract_plan_b',
            'phases[1][items][0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
            'phases[1][end_date]': String(nextPhase.end_date),
            'phases[1][proration_behavior]': 'none',
            // The current phase's change credits and charges nothing either.
            proration_behavior: 'none',
          },
        });
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .matchHeader('idempotency-key', `quantity-reset:${subscriptionIdentifier}:schedule-update`)
      .reply(200, {
        ...schedule,
        phases: [currentPhase, nextPhase].map((phase) => ({
          ...phase,
          items: phase.items.map((item) => ({ ...item, quantity: STRIPE_SUBSCRIPTION_QUANTITY })),
        })),
      });

    const updated = await updateStripeSubscriptionScheduleQuantity({
      scheduleId: schedule.id,
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: `quantity-reset:${subscriptionIdentifier}`,
    });
    expect(updated.id).toBe(schedule.id);
    expect(updated.phases.flatMap((phase) => phase.items.map((item) => item.quantity))).toEqual([
      STRIPE_SUBSCRIPTION_QUANTITY,
      STRIPE_SUBSCRIPTION_QUANTITY,
    ]);
  });

  test('updateStripeSubscriptionScheduleQuantity leaves out a phase that has ended: a move down that already took effect is rewritten from its current phase (change-flowdm-no-limits SB11, review fix)', async () => {
    const subscriptionIdentifier = subscriptionRetrieveFixtureResponse.id;
    // A move down that took effect before release 1: its schedule stays until the new-price phase
    // ends, so `phases` still holds the ended phase first.
    const oldQuantity = 4;
    const endedPhase = {
      start_date: 1_780_000_000,
      end_date: 1_782_592_000,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_a', quantity: oldQuantity }],
    };
    const currentPhase = {
      start_date: endedPhase.end_date,
      end_date: 1_814_128_000,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_b', quantity: oldQuantity }],
    };
    const schedule = {
      id: 'sub_sched_fixture_contract',
      object: 'subscription_schedule',
      end_behavior: 'release',
      subscription: subscriptionIdentifier,
      current_phase: { start_date: currentPhase.start_date, end_date: currentPhase.end_date },
      phases: [endedPhase, currentPhase],
    };
    let sentFields: Record<string, string> = {};

    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscription_schedules/${schedule.id}`))
      .reply(200, schedule);
    nock(stripeOutboundApiHostname)
      .post(`/v1/subscription_schedules/${schedule.id}`, (body) => {
        sentFields = decodeStripeEncodedForm(body);
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: body,
          expectedStripeFields: {
            'phases[0][items][0][price]': 'price_fixture_contract_plan_b',
            'phases[0][items][0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
            'phases[0][start_date]': String(currentPhase.start_date),
            'phases[0][end_date]': String(currentPhase.end_date),
            proration_behavior: 'none',
          },
        });
        return true;
      })
      .matchHeader(
        'idempotency-key',
        `quantity-reset:run:${subscriptionIdentifier}:schedule-update`,
      )
      .reply(200, {
        ...schedule,
        phases: [
          endedPhase,
          {
            ...currentPhase,
            items: [
              { price: 'price_fixture_contract_plan_b', quantity: STRIPE_SUBSCRIPTION_QUANTITY },
            ],
          },
        ],
      });

    await updateStripeSubscriptionScheduleQuantity({
      scheduleId: schedule.id,
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: `quantity-reset:run:${subscriptionIdentifier}`,
    });
    // The ended phase is not sent: one phase only, the current one.
    expect(Object.keys(sentFields).filter((key) => key.startsWith('phases[1]'))).toEqual([]);
  });

  test('scheduleStripeSubscriptionPriceChange on a schedule whose first phase has ended keeps the current phase, not the ended one (BL5, review fix)', async () => {
    const subscriptionIdentifier = subscriptionRetrieveFixtureResponse.id;
    // A second move down after the first took effect: the schedule still lists the ended phase.
    const endedPhase = {
      start_date: 1_780_000_000,
      end_date: 1_782_592_000,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_a', quantity: 1 }],
    };
    const currentPhase = {
      start_date: endedPhase.end_date,
      end_date: 1_785_270_400,
      trial_end: null,
      items: [{ price: 'price_fixture_contract_plan_b', quantity: 1 }],
    };
    const schedule = {
      id: 'sub_sched_fixture_contract',
      object: 'subscription_schedule',
      end_behavior: 'release',
      subscription: subscriptionIdentifier,
      current_phase: { start_date: currentPhase.start_date, end_date: currentPhase.end_date },
      phases: [endedPhase, currentPhase],
    };
    let sentFields: Record<string, string> = {};

    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscriptions/${subscriptionIdentifier}`))
      .reply(200, { ...subscriptionRetrieveFixtureResponse, schedule: schedule.id });
    nock(stripeOutboundApiHostname)
      .get((path) => path.startsWith(`/v1/subscription_schedules/${schedule.id}`))
      .reply(200, schedule);
    nock(stripeOutboundApiHostname)
      .post(`/v1/subscription_schedules/${schedule.id}`, (body) => {
        sentFields = decodeStripeEncodedForm(body);
        assertStripeEncodedFormContainsExpectedFields({
          stripeOutboundRequestBody: body,
          expectedStripeFields: {
            'phases[0][items][0][price]': 'price_fixture_contract_plan_b',
            'phases[0][start_date]': String(currentPhase.start_date),
            'phases[0][end_date]': String(currentPhase.end_date),
            'phases[1][items][0][price]': 'price_fixture_contract_plan_c',
            'phases[1][items][0][quantity]': String(STRIPE_SUBSCRIPTION_QUANTITY),
          },
        });
        return true;
      })
      .matchHeader('idempotency-key', 'idem-contract-second-move-down:schedule-update')
      .reply(200, schedule);

    await scheduleStripeSubscriptionPriceChange({
      subscriptionId: subscriptionIdentifier,
      priceId: 'price_fixture_contract_plan_c',
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      idempotencyKey: 'idem-contract-second-move-down',
    });
    // Two phases sent: the current one and the new price — the ended phase is left out.
    expect(Object.keys(sentFields).filter((key) => key.startsWith('phases[2]'))).toEqual([]);
  });

  test('cancelStripeSubscription with cancel-at-period-end issues POST cancellation flags', async () => {
    const subscriptionFixtureIdentifierOutbound = subscriptionUpdateCancelFixtureResponse.id;

    nock(stripeOutboundApiHostname)
      .post(
        `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`,
        (encodedOutboundBodyUnknown) => {
          assertStripeEncodedFormContainsExpectedFields({
            stripeOutboundRequestBody: encodedOutboundBodyUnknown,
            expectedStripeFields: { cancel_at_period_end: 'true' },
          });
          return true;
        },
      )
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionUpdateCancelFixtureResponse);

    const canceledStripeSubscriptionOutbound = await cancelStripeSubscription({
      subscriptionId: subscriptionFixtureIdentifierOutbound,
      cancelAtPeriodEnd: true,
    });

    StripeSubscriptionApiResponseContractSchema.parse(canceledStripeSubscriptionOutbound);
    expect(canceledStripeSubscriptionOutbound.cancel_at_period_end).toBe(true);
  });

  test('resumeStripeSubscription issues cancel-at-period-end false form body', async () => {
    const subscriptionFixtureIdentifierOutbound = subscriptionResumeFixtureResponse.id;

    nock(stripeOutboundApiHostname)
      .post(
        `/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`,
        (encodedOutboundBodyUnknown) => {
          assertStripeEncodedFormContainsExpectedFields({
            stripeOutboundRequestBody: encodedOutboundBodyUnknown,
            expectedStripeFields: { cancel_at_period_end: 'false' },
          });
          return true;
        },
      )
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionResumeFixtureResponse);

    const resumedStripeSubscriptionOutbound = await resumeStripeSubscription({
      subscriptionId: subscriptionFixtureIdentifierOutbound,
    });

    StripeSubscriptionApiResponseContractSchema.parse(resumedStripeSubscriptionOutbound);
    expect(resumedStripeSubscriptionOutbound.cancel_at_period_end).toBe(false);
  });

  test('cancelStripeSubscription with immediate termination issues DELETE verb', async () => {
    const subscriptionFixtureIdentifierOutbound = subscriptionCancelFixtureResponse.id;

    nock(stripeOutboundApiHostname)
      .delete(`/v1/subscriptions/${subscriptionFixtureIdentifierOutbound}`)
      .matchHeader('authorization', /^Bearer /)
      .reply(200, subscriptionCancelFixtureResponse);

    const immediateCanceledStripeSubscriptionOutbound = await cancelStripeSubscription({
      subscriptionId: subscriptionFixtureIdentifierOutbound,
      cancelAtPeriodEnd: false,
    });

    StripeSubscriptionApiResponseContractSchema.parse(immediateCanceledStripeSubscriptionOutbound);
    expect(immediateCanceledStripeSubscriptionOutbound.status).toBe('canceled');
  });

  test('listRecentStripeEvents sends created[gte]+limit and maps the events.list page data', async () => {
    const createdGteSeconds = 1_700_000_000;
    let capturedQuery: Record<string, string> | undefined;

    nock(stripeOutboundApiHostname)
      .get('/v1/events')
      .query((actualQuery) => {
        capturedQuery = actualQuery as Record<string, string>;
        return true;
      })
      .matchHeader('authorization', /^Bearer /)
      .reply(200, {
        object: 'list',
        has_more: false,
        data: [
          { id: 'evt_catchup_1', object: 'event', type: 'customer.subscription.updated' },
          { id: 'evt_catchup_2', object: 'event', type: 'customer.subscription.deleted' },
        ],
      });

    const events = await listRecentStripeEvents({ createdGteSeconds, limit: 100 });

    expect(events.map((event) => event.id)).toEqual(['evt_catchup_1', 'evt_catchup_2']);
    // The SDK serializes range filters as created[gte] and forwards the page limit.
    expect(capturedQuery?.['created[gte]']).toBe(String(createdGteSeconds));
    expect(capturedQuery?.limit).toBe('100');
  });

  test('a run of not-found customer lookups never opens the stripe circuit', async () => {
    // One more lookup than the circuit's failure threshold (5): counted as failures, they would
    // open it — the last lookup would throw CircuitBreakerOpenError instead of returning null, and
    // every other billing call would be refused for 30 seconds.
    const lookupCount = 6;
    nock(stripeOutboundApiHostname)
      .get('/v1/customers/cus_missing')
      .times(lookupCount)
      .reply(404, {
        error: {
          type: 'invalid_request_error',
          code: 'resource_missing',
          message: "No such customer: 'cus_missing'",
          param: 'id',
        },
      });

    for (let lookup = 0; lookup < lookupCount; lookup += 1) {
      await expect(getStripeCustomer({ customerId: 'cus_missing' })).resolves.toBeNull();
    }
    expect(await stripeCircuit.getState()).toBe('CLOSED');
  });
  test('snapshot retrieval exposes provider 5xx after one bounded SDK attempt', async () => {
    let calls = 0;
    nock(stripeOutboundApiHostname)
      .get('/v1/subscriptions/sub_snapshot_failure')
      .reply(() => {
        calls += 1;
        return [
          503,
          { error: { type: 'api_error', message: 'Temporary provider outage' } },
          { 'stripe-should-retry': 'true' },
        ];
      });
    const error = await retrieveStripeSubscriptionSnapshot('sub_snapshot_failure').catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(Stripe.errors.StripeAPIError);
    expect(toClientFacingStripeError(error)?.statusCode).toBe(503);
    expect(calls).toBe(1);
  });

  test('snapshot connection reset remains visible without an unbounded SDK retry', async () => {
    nock(stripeOutboundApiHostname)
      .get('/v1/subscriptions/sub_snapshot_reset')
      .replyWithError(Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }));
    const error = await retrieveStripeSubscriptionSnapshot('sub_snapshot_reset').catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(Stripe.errors.StripeConnectionError);
    expect(toClientFacingStripeError(error)?.statusCode).toBe(503);
  });

  test('rate limiting preserves the provider error instead of returning a customer', async () => {
    nock(stripeOutboundApiHostname)
      .post('/v1/customers')
      .reply(
        429,
        { error: { type: 'rate_limit_error', message: 'Account rate limited' } },
        { 'retry-after': '2', 'stripe-should-retry': 'false' },
      );
    const error = await createStripeCustomer({
      email: 'rate-limit@example.com',
      name: 'Rate limit',
      idempotencyKey: 'contract-rate-limit',
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Stripe.errors.StripeRateLimitError);
    expect(toClientFacingStripeError(error)?.statusCode).toBe(503);
  });

  test('a retried create reuses the same key after the provider accepted the first request', async () => {
    const key = 'contract-accepted-response-lost';
    const accepted = new Map<string, typeof customerCreateFixtureResponse>();
    let calls = 0;
    nock(stripeOutboundApiHostname)
      .post('/v1/customers')
      .matchHeader('idempotency-key', key)
      .twice()
      .reply(() => {
        calls += 1;
        if (!accepted.has(key)) accepted.set(key, customerCreateFixtureResponse);
        return calls === 1
          ? [
              503,
              { error: { type: 'api_error', message: 'Response lost after acceptance' } },
              { 'stripe-should-retry': 'true' },
            ]
          : [200, accepted.get(key)!];
      });
    const customer = await createStripeCustomer({
      email: 'retry@example.com',
      name: 'Retry',
      idempotencyKey: key,
    });
    expect(customer.id).toBe(customerCreateFixtureResponse.id);
    expect(calls).toBe(2);
    expect(accepted.size).toBe(1);
  });

  test('a declined subscription is a caller-visible payment refusal and does not open the circuit', async () => {
    nock(stripeOutboundApiHostname)
      .post('/v1/subscriptions')
      .reply(402, {
        error: {
          type: 'card_error',
          code: 'card_declined',
          decline_code: 'generic_decline',
          message: 'Card declined',
        },
      });
    const error = await createStripeSubscription({
      customerId: subscriptionCreateRequestSubset.customer,
      priceId: subscriptionCreateRequestSubset['items[0][price]'],
      idempotencyKey: 'contract-declined-subscription',
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(Stripe.errors.StripeCardError);
    expect(toClientFacingStripeError(error)?.statusCode).toBe(422);
    expect(await stripeCircuit.getState()).toBe('CLOSED');
  });
});
