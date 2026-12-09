import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type Stripe from 'stripe';
import {
  StripeWebhookService,
  type StripeWebhookEntitlementService,
} from '@/domains/billing/sub-domains/stripe-webhook/stripe-webhook.service.js';
import {
  StripeWebhookEventAbandonedError,
  StripeWebhookPermanentError,
  StripeWebhookRetryLaterError,
} from '@/domains/billing/sub-domains/stripe-webhook/stripe-webhook.types.js';
import { STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS } from '@/shared/constants/billing.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { SubscriptionService } from '@/domains/billing/sub-domains/subscription/subscription.service.js';
import type { StripeWebhookEventRepository } from '@/domains/billing/sub-domains/stripe-webhook/stripe-webhook-event.repository.js';
import type { PlanRepository } from '@/domains/billing/sub-domains/plan/plan.repository.js';

const orderingMocks = vi.hoisted(() => ({
  findOrdering: vi.fn().mockResolvedValue(null),
  retrieveSnapshot: vi.fn(),
}));
vi.mock(
  '@/domains/billing/sub-domains/subscription/subscription.repository.js',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/domains/billing/sub-domains/subscription/subscription.repository.js')
    >()),
    createWorkerSubscriptionRepository: vi.fn(() => ({
      findStripeProviderOrderingState: orderingMocks.findOrdering,
      databaseHandle: {},
    })),
  }),
);
vi.mock('@/infrastructure/payment/stripe.client.js', () => ({
  retrieveStripeSubscriptionSnapshot: orderingMocks.retrieveSnapshot,
}));

const queueMocks = vi.hoisted(() => ({
  enqueueStripeWebhook: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/domains/billing/sub-domains/stripe-webhook/queues/stripe-webhook.queue.js', () => ({
  enqueueStripeWebhook: queueMocks.enqueueStripeWebhook,
}));

vi.mock('@/domains/billing/sub-domains/stripe-webhook/stripe-webhook-organization.util.js', () => ({
  runStripeWebhookHandlerWithOrganizationContext: vi.fn(
    async ({
      event: _event,
      repository: _repository,
      handler,
    }: {
      event: Stripe.Event;
      repository: unknown;
      handler: (databaseHandle: unknown) => Promise<void>;
    }) => handler({} as never),
  ),
}));

// audit-#13: spy captureMessage (keep all other sentry exports real) so the
// plan↔Stripe drift alert can be asserted.
vi.mock('@/infrastructure/observability/sentry/sentry.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/infrastructure/observability/sentry/sentry.js')>()),
  captureMessage: vi.fn(),
}));
import { captureMessage } from '@/infrastructure/observability/sentry/sentry.js';

/**
 * Mutation-hardened to ~97% (Stryker, scoped). The one residual survivor is an equivalent
 * mutant: emptying the `statusMap` object literal cannot change behaviour, because every key
 * maps to exactly its own `.toUpperCase()` and the lookup already falls back to
 * `status.toUpperCase()` — so `statusMap[x] ?? x.toUpperCase()` and `{} [x] ?? x.toUpperCase()`
 * produce identical output for every Stripe status. Not worth contorting the map to kill.
 */

describe('StripeWebhookService', () => {
  const subscriptionService = {
    syncFromStripeProviderSubscription: vi.fn(),
    markCanceledByStripeProviderSubscriptionId: vi.fn(),
    emitSubscriptionEvent: vi.fn().mockResolvedValue(undefined),
    findStripeSubscriptionPublicState: vi.fn().mockResolvedValue(null),
    createFromStripeWebhookEvent: vi.fn(),
    // audit-#1: deletion tombstone insert used when a `.deleted` event has no local row.
    insertCanceledTombstoneFromStripeWebhookEvent: vi.fn(),
    // sec-B finding #5: existence check used by the webhook service to distinguish
    // stale-event from race-condition when sync returns null.
    existsByStripeProviderSubscriptionId: vi.fn().mockResolvedValue(false),
    // Entitlement loss → logged once the event commits.
    logEntitlementLossAfterCommit: vi.fn().mockResolvedValue(undefined),
  } as unknown as SubscriptionService;

  const stripeWebhookEventRepository = {
    tryClaimEvent: vi.fn(),
    markProcessed: vi.fn(),
    markFailed: vi.fn(),
    markAbandoned: vi.fn(),
    // BILL-03: deletion-watermark tombstone methods.
    findSubscriptionDeletionTombstone: vi.fn().mockResolvedValue(null),
    recordSubscriptionDeletionTombstone: vi.fn().mockResolvedValue(undefined),
  } as unknown as StripeWebhookEventRepository;

  const planRepository = {
    findByStripePriceId: vi.fn(),
  } as unknown as PlanRepository;

  const service = new StripeWebhookService(
    subscriptionService,
    stripeWebhookEventRepository,
    planRepository,
    // The plan-state cases' entitlement read (EN7) — not reached here. Stub for type safety only.
    { resolve: vi.fn() } as never,
  );

  const stripeEventCreatedAtSeconds = 1_700_000_000;
  const periodStartSeconds = 1_700_000_500;
  const periodEndSeconds = 1_700_086_900;

  let infoSpy: ReturnType<typeof vi.spyOn>;
  let warnSpy: ReturnType<typeof vi.spyOn>;

  function buildSubscription(overrides: Record<string, unknown> = {}): Stripe.Subscription {
    return {
      id: 'sub_123',
      status: 'active',
      cancel_at_period_end: false,
      canceled_at: null,
      items: {
        data: [
          {
            current_period_start: periodStartSeconds,
            current_period_end: periodEndSeconds,
            price: { id: 'price_default_test' },
          },
        ],
      },
      ...overrides,
    } as unknown as Stripe.Subscription;
  }

  // Stripe.Event is a large discriminated union; tests build minimal shapes, so accept a loose
  // override bag and widen through `unknown` rather than fighting the union per event type.
  function buildEvent(overrides: Record<string, unknown> = {}): Stripe.Event {
    return {
      id: 'evt_1',
      type: 'customer.subscription.updated',
      created: stripeEventCreatedAtSeconds,
      data: { object: buildSubscription() },
      ...overrides,
    } as unknown as Stripe.Event;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    orderingMocks.findOrdering.mockResolvedValue(null);
    vi.mocked(stripeWebhookEventRepository.tryClaimEvent).mockResolvedValue('claimed');
    // sec-new-D2: markProcessed returns whether a row was updated; markFailed returns the row's
    // attempt count (null when no row matched).
    vi.mocked(stripeWebhookEventRepository.markProcessed).mockResolvedValue(true as never);
    vi.mocked(stripeWebhookEventRepository.markFailed).mockResolvedValue({ attemptCount: 1 });
    vi.mocked(stripeWebhookEventRepository.markAbandoned).mockResolvedValue(true);
    vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(subscriptionService.markCanceledByStripeProviderSubscriptionId).mockResolvedValue({
      id: 9,
    } as never);
    vi.mocked(stripeWebhookEventRepository.findSubscriptionDeletionTombstone).mockResolvedValue(
      null as never,
    );
    vi.mocked(stripeWebhookEventRepository.recordSubscriptionDeletionTombstone).mockResolvedValue(
      undefined as never,
    );
    infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => logger as never);
    warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('same-second provider reconciliation', () => {
    it('uses current provider truth when event seconds tie a millisecond local watermark', async () => {
      const ordering = {
        version: '42',
        watermark: new Date(stripeEventCreatedAtSeconds * 1000 + 800),
        status: 'INCOMPLETE',
      };
      orderingMocks.findOrdering.mockResolvedValue(ordering);
      orderingMocks.retrieveSnapshot.mockResolvedValue(buildSubscription({ status: 'active' }));
      await service.handleEvent({
        event: buildEvent({ data: { object: buildSubscription({ status: 'incomplete' }) } }),
      });
      expect(orderingMocks.retrieveSnapshot).toHaveBeenCalledWith('sub_123');
      expect(subscriptionService.syncFromStripeProviderSubscription).toHaveBeenCalledWith({
        provider_subscription_id: 'sub_123',
        data: expect.objectContaining({ status: 'ACTIVE' }),
        stripe_event_created_at: new Date(stripeEventCreatedAtSeconds * 1000),
        repositoryOverride: expect.anything(),
        reconciliation: ordering,
      });
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_1');
    });
    it.each(['CANCELED', 'INCOMPLETE_EXPIRED'])(
      'does not fetch or resurrect terminal %s state',
      async (status) => {
        orderingMocks.findOrdering.mockResolvedValue({
          version: '42',
          watermark: new Date(stripeEventCreatedAtSeconds * 1000),
          status,
        });
        await service.handleEvent({ event: buildEvent() });
        expect(orderingMocks.retrieveSnapshot).not.toHaveBeenCalled();
      },
    );
    it('keeps older-second events on the existing stale-event guard', async () => {
      orderingMocks.findOrdering.mockResolvedValue({
        version: '42',
        watermark: new Date((stripeEventCreatedAtSeconds + 1) * 1000),
        status: 'ACTIVE',
      });
      await service.handleEvent({ event: buildEvent() });
      expect(orderingMocks.retrieveSnapshot).not.toHaveBeenCalled();
    });
    it('retries a concurrent database change without marking the event processed', async () => {
      orderingMocks.findOrdering.mockResolvedValue({
        version: '42',
        watermark: new Date(stripeEventCreatedAtSeconds * 1000),
        status: 'INCOMPLETE',
      });
      orderingMocks.retrieveSnapshot.mockResolvedValue(buildSubscription());
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue(null);
      await expect(service.handleEvent({ event: buildEvent() })).rejects.toThrow(
        StripeWebhookRetryLaterError,
      );
      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });
    it('rejects a provider snapshot for a different subscription', async () => {
      orderingMocks.findOrdering.mockResolvedValue({
        version: '42',
        watermark: new Date(stripeEventCreatedAtSeconds * 1000),
        status: 'INCOMPLETE',
      });
      orderingMocks.retrieveSnapshot.mockResolvedValue(buildSubscription({ id: 'sub_other' }));
      await expect(service.handleEvent({ event: buildEvent() })).rejects.toThrow(
        StripeWebhookRetryLaterError,
      );
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });
    it('records provider read failures for retry instead of silently accepting the stale payload', async () => {
      orderingMocks.findOrdering.mockResolvedValue({
        version: '42',
        watermark: new Date(stripeEventCreatedAtSeconds * 1000),
        status: 'INCOMPLETE',
      });
      orderingMocks.retrieveSnapshot.mockRejectedValue(new Error('provider unavailable'));
      await expect(service.handleEvent({ event: buildEvent() })).rejects.toThrow(
        StripeWebhookRetryLaterError,
      );
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });
  });

  describe('event claim / idempotency', () => {
    it('claims the event id with its type, created timestamp, and request id', async () => {
      await service.handleEvent({
        event: buildEvent({ id: 'evt_claim' }),
        context: { requestId: 'req_42' },
      });

      expect(stripeWebhookEventRepository.tryClaimEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          stripe_event_id: 'evt_claim',
          event_type: 'customer.subscription.updated',
          stripe_created_at: new Date(stripeEventCreatedAtSeconds * 1000),
          request_id: 'req_42',
        }),
      );
    });

    it('skips processing and never marks processed when the event was already handled', async () => {
      vi.mocked(stripeWebhookEventRepository.tryClaimEvent).mockResolvedValue(
        'processed_duplicate',
      );

      await service.handleEvent({ event: buildEvent({ id: 'evt_dupe' }) });

      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt_dupe' }),
        'stripe.webhook.duplicate_skipped',
      );
    });

    it('retries later — without a page — when another worker holds the lease', async () => {
      vi.mocked(stripeWebhookEventRepository.tryClaimEvent).mockResolvedValue(
        'still_processing_within_lease',
      );

      const error = await service
        .handleEvent({ event: buildEvent({ id: 'evt_inflight' }) })
        .catch((e) => e);
      expect(error).toBeInstanceOf(StripeWebhookRetryLaterError);
      // If that worker died, the reclaim sweep picks the row up — so this needs no page.
      expect((error as StripeWebhookRetryLaterError).expectedFinalFailure).toBe(true);
      expect((error as Error).message).toContain('evt_inflight');
      // Thrown before the processing try/catch, so it must not touch the ledger as failed.
      expect(stripeWebhookEventRepository.markFailed).not.toHaveBeenCalled();
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
    });

    it('skips an abandoned event — only an operator retry runs it again', async () => {
      vi.mocked(stripeWebhookEventRepository.tryClaimEvent).mockResolvedValue('abandoned');

      await service.handleEvent({ event: buildEvent({ id: 'evt_abandoned' }) });

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt_abandoned' }),
        'stripe.webhook.abandoned_skipped',
      );
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });

    it('processes (and logs) a reclaimed event rather than skipping it', async () => {
      vi.mocked(stripeWebhookEventRepository.tryClaimEvent).mockResolvedValue('reclaimed');

      await service.handleEvent({ event: buildEvent({ id: 'evt_reclaimed' }) });

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt_reclaimed' }),
        'stripe.webhook.reclaimed',
      );
      expect(subscriptionService.syncFromStripeProviderSubscription).toHaveBeenCalledTimes(1);
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_reclaimed');
    });
  });

  describe('event dispatch', () => {
    it('routes customer.subscription.created through the update handler', async () => {
      await service.handleEvent({ event: buildEvent({ type: 'customer.subscription.created' }) });

      expect(subscriptionService.syncFromStripeProviderSubscription).toHaveBeenCalledTimes(1);
      expect(subscriptionService.markCanceledByStripeProviderSubscriptionId).not.toHaveBeenCalled();
    });

    it('ignores unhandled event types but still marks the ledger processed', async () => {
      await service.handleEvent({
        event: buildEvent({ type: 'customer.subscription.trial_will_end' as Stripe.Event['type'] }),
      });

      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(subscriptionService.markCanceledByStripeProviderSubscriptionId).not.toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'customer.subscription.trial_will_end' }),
        'stripe.webhook.unhandled_event',
      );
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_1');
    });
  });

  describe('subscription updated', () => {
    it('maps a known Stripe status and parses both period boundaries from epoch seconds', async () => {
      await service.handleEvent({ event: buildEvent() });

      expect(subscriptionService.syncFromStripeProviderSubscription).toHaveBeenCalledWith({
        provider_subscription_id: 'sub_123',
        data: expect.objectContaining({
          status: 'ACTIVE',
          current_period_start: new Date(periodStartSeconds * 1000),
          current_period_end: new Date(periodEndSeconds * 1000),
        }),
        stripe_event_created_at: new Date(stripeEventCreatedAtSeconds * 1000),
        repositoryOverride: expect.objectContaining({ databaseHandle: expect.anything() }),
      });
      // A normally-claimed event must NOT emit the reclaimed log — guards the
      // `claimResult === 'reclaimed'` condition against being forced always-true.
      expect(infoSpy).not.toHaveBeenCalledWith(expect.anything(), 'stripe.webhook.reclaimed');
    });

    it('a quantity-only update emits nothing: the quantity never reaches the sync (change-flowdm-no-limits SW2, SW4)', async () => {
      await service.handleEvent({ event: buildEvent() });
      const baselineSync = vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mock
        .calls[0]?.[0].data;
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockClear();

      // The same subscription, its item's quantity reset (R7) — the only change.
      await service.handleEvent({
        event: buildEvent({
          id: 'evt_quantity_only',
          data: {
            object: buildSubscription({
              items: {
                data: [
                  {
                    current_period_start: periodStartSeconds,
                    current_period_end: periodEndSeconds,
                    price: { id: 'price_default_test' },
                    quantity: 5,
                  },
                ],
              },
            }),
          },
        }),
      });

      const quantityOnlySync = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]?.[0].data;
      // Nothing of the quantity is written, so the synced customer-visible state equals the stored
      // one and the emit (which compares exactly that state) sends nothing.
      expect(quantityOnlySync).toEqual(baselineSync);
      expect(quantityOnlySync).not.toHaveProperty('seats');
      expect(quantityOnlySync).not.toHaveProperty('quantity');
    });

    it('upper-cases an unmapped status rather than dropping it', async () => {
      await service.handleEvent({
        event: buildEvent({
          data: { object: buildSubscription({ status: 'some_future_status' }) },
        }),
      });

      const [{ data: payload }] = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]!;
      expect((payload as { status: string }).status).toBe('SOME_FUTURE_STATUS');
    });

    it('converts a numeric canceled_at to a Date in epoch milliseconds', async () => {
      const canceledAtSeconds = 1_700_050_000;
      await service.handleEvent({
        event: buildEvent({
          data: { object: buildSubscription({ canceled_at: canceledAtSeconds }) },
        }),
      });

      const [{ data: payload }] = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]!;
      expect((payload as { canceled_at?: Date }).canceled_at).toEqual(
        new Date(canceledAtSeconds * 1000),
      );
    });

    it('supports period boundaries from an older Stripe webhook API version', async () => {
      await service.handleEvent({
        event: buildEvent({
          data: {
            object: buildSubscription({
              current_period_start: periodStartSeconds,
              current_period_end: periodEndSeconds,
              items: { data: [{ id: 'si_legacy' }] },
            }),
          },
        }),
      });
      expect(subscriptionService.syncFromStripeProviderSubscription).toHaveBeenCalledWith({
        provider_subscription_id: 'sub_123',
        data: expect.objectContaining({
          current_period_start: new Date(periodStartSeconds * 1000),
          current_period_end: new Date(periodEndSeconds * 1000),
        }),
        stripe_event_created_at: expect.anything(),
        repositoryOverride: expect.anything(),
      });
    });
    it.each([
      { label: 'missing boundaries', item: { id: 'si_bad' } },
      {
        label: 'reversed boundaries',
        item: { current_period_start: periodEndSeconds, current_period_end: periodStartSeconds },
      },
      {
        // chk_subs_period requires end > start; reject before the CHECK turns it into retries.
        label: 'equal boundaries',
        item: { current_period_start: periodStartSeconds, current_period_end: periodStartSeconds },
      },
      {
        label: 'timestamps beyond Date range',
        item: { current_period_start: 9_000_000_000_000, current_period_end: 9_000_000_000_001 },
      },
    ])('abandons $label before passing Invalid Dates to the database', async ({ item }) => {
      await expect(
        service.handleEvent({
          event: buildEvent({ data: { object: buildSubscription({ items: { data: [item] } }) } }),
        }),
      ).rejects.toThrow(StripeWebhookEventAbandonedError);
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markAbandoned).toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });

    it('rejects a missing subscription item instead of inventing a billing period', async () => {
      await expect(
        service.handleEvent({
          event: buildEvent({ data: { object: buildSubscription({ items: { data: [] } }) } }),
        }),
      ).rejects.toThrow(StripeWebhookEventAbandonedError);
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markAbandoned).toHaveBeenCalled();
    });

    it('logs subscription_synced when the local row was updated', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue({
        id: 5,
      } as never);

      await service.handleEvent({ event: buildEvent() });

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123', status: 'ACTIVE' }),
        'stripe.webhook.subscription_synced',
      );
      // sec-B #5 split the prior "not_found_or_stale" warning into two distinct logs;
      // neither should fire on the happy sync path.
      expect(warnSpy).not.toHaveBeenCalledWith(
        expect.anything(),
        'stripe.webhook.subscription_not_found_will_retry',
      );
      expect(infoSpy).not.toHaveBeenCalledWith(
        expect.anything(),
        'stripe.webhook.subscription_event_stale_skipped',
      );
    });

    it('emits subscription.updated for a synced row, and subscription.cancelled once it is CANCELED', async () => {
      const synced = { id: 5, public_id: 'sub_local', organization_id: 9, status: 'ACTIVE' };
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue(
        synced as never,
      );
      await service.handleEvent({ event: buildEvent() });
      expect(subscriptionService.emitSubscriptionEvent).toHaveBeenCalledWith({
        type: 'subscription.updated',
        subscription: synced,
        repositoryOverride: expect.objectContaining({ databaseHandle: expect.anything() }),
        previous: null,
        // The Stripe job must retry rather than lose the event when the fan-out fails.
        propagateFailure: true,
      });

      vi.mocked(subscriptionService.emitSubscriptionEvent).mockClear();
      // A Dashboard cancel arrives as `.updated` carrying status canceled.
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue({
        ...synced,
        status: 'CANCELED',
      } as never);
      await service.handleEvent({ event: buildEvent() });
      expect(subscriptionService.emitSubscriptionEvent).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'subscription.cancelled' }),
      );
    });

    it('emits nothing for a stale event the watermark refused', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue(
        null as never,
      );
      vi.mocked(subscriptionService.existsByStripeProviderSubscriptionId).mockResolvedValue(
        true as never,
      );

      await service.handleEvent({ event: buildEvent() });

      expect(subscriptionService.emitSubscriptionEvent).not.toHaveBeenCalled();
    });

    it('skips silently when sync returns null AND the row exists (stale event — newer watermark already wins) — sec-B #5', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue(
        null as never,
      );
      vi.mocked(subscriptionService.existsByStripeProviderSubscriptionId).mockResolvedValue(
        true as never,
      );

      await service.handleEvent({ event: buildEvent() });

      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123' }),
        'stripe.webhook.subscription_event_stale_skipped',
      );
      // The ledger is still marked processed — a stale event is not a processing failure.
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_1');
    });

    it('throws when sync returns null AND no row exists for a non-`.created` event (race — BullMQ retries) — sec-B #5', async () => {
      // Prior behaviour: warn + silently advance the ledger to processed. That dropped
      // `.updated` events arriving ahead of `.created`, permanently shadowing newer state.
      // Fix: throw so BullMQ retries with backoff; the late `.created` will eventually
      // INSERT the row and the next `.updated` will apply correctly.
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValue(
        null as never,
      );
      vi.mocked(subscriptionService.existsByStripeProviderSubscriptionId).mockResolvedValue(
        false as never,
      );

      await expect(service.handleEvent({ event: buildEvent() })).rejects.toThrow(
        /subscription_local_row_missing/,
      );

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123' }),
        'stripe.webhook.subscription_not_found_will_retry',
      );
      // The ledger is NOT marked processed — the BullMQ retry will reclaim it.
      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalledWith(
        'evt_1',
        expect.any(String),
      );
    });

    // sec-B7: handler used to map status / cancel_at_period_end / period
    // boundaries but never the price → plan id. A plan change made directly
    // in Stripe Dashboard would leave local `subscriptions.plan_id` pinned
    // to the old plan; entitlement checks against `plan.features` would
    // therefore continue serving the OLD feature set forever (or until a
    // checkout flow rebuilt the row). Resolve the new price id to a local
    // plan id and include it in the sync payload.
    it('resolves the local plan id from items.data[0].price.id and includes it in the sync payload (sec-B7)', async () => {
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce({
        id: 42,
        matchedPrice: {
          currency: 'USD',
          billing_cycle: 'MONTHLY',
          stripe_price_id: 'price_pro_monthly',
        },
      } as never);

      await service.handleEvent({
        event: buildEvent({
          data: {
            object: buildSubscription({
              items: {
                data: [
                  {
                    current_period_start: periodStartSeconds,
                    current_period_end: periodEndSeconds,
                    price: { id: 'price_pro_monthly' },
                  },
                ],
              },
            }),
          },
        }),
      });

      expect(planRepository.findByStripePriceId).toHaveBeenCalledWith('price_pro_monthly');
      const [{ data: payload }] = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]!;
      expect((payload as { plan_id?: number }).plan_id).toBe(42);
      expect((payload as { billing_cycle?: string }).billing_cycle).toBe('MONTHLY');
    });

    it("writes the interval of Stripe's price, in any currency (change-billing-and-team WC-1)", async () => {
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce({
        id: 42,
        matchedPrice: {
          currency: 'INR',
          billing_cycle: 'YEARLY',
          stripe_price_id: 'price_pro_yearly_inr',
        },
      } as never);

      await service.handleEvent({
        event: buildEvent({
          data: {
            object: buildSubscription({
              items: {
                data: [
                  {
                    current_period_start: periodStartSeconds,
                    current_period_end: periodEndSeconds,
                    price: { id: 'price_pro_yearly_inr' },
                  },
                ],
              },
            }),
          },
        }),
      });

      const [{ data: payload }] = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]!;
      expect(payload).toMatchObject({ plan_id: 42, billing_cycle: 'YEARLY' });
    });

    it('omits plan_id from the sync payload when the price id does not match any catalog row', async () => {
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce(null as never);

      await service.handleEvent({
        event: buildEvent({
          data: {
            object: buildSubscription({
              items: {
                data: [
                  {
                    current_period_start: periodStartSeconds,
                    current_period_end: periodEndSeconds,
                    price: { id: 'price_unknown' },
                  },
                ],
              },
            }),
          },
        }),
      });

      const [{ data: payload }] = vi.mocked(subscriptionService.syncFromStripeProviderSubscription)
        .mock.calls[0]!;
      // No match → keep the existing plan_id untouched (omit from UPDATE SET).
      // A drift-tracking metric is fine here; silently clobbering plan_id
      // to NULL would corrupt every cached entitlement.
      expect((payload as Record<string, unknown>).plan_id).toBeUndefined();
      // …and the interval with it: an unknown price names no interval.
      expect((payload as Record<string, unknown>).billing_cycle).toBeUndefined();
      // audit-#13: the drift is surfaced as a Sentry alert with the offending ids,
      // not just a log line, so operators can reconcile the catalog.
      expect(vi.mocked(captureMessage)).toHaveBeenCalledWith({
        message: 'stripe.webhook.plan_id_resolution_miss',
        options: expect.objectContaining({
          level: 'warning',
          extra: expect.objectContaining({ stripePriceId: 'price_unknown' }),
        }),
      });
    });

    it('does not resolve a plan or write a subscription for an empty item list', async () => {
      await expect(
        service.handleEvent({
          event: buildEvent({ data: { object: buildSubscription({ items: { data: [] } }) } }),
        }),
      ).rejects.toThrow(StripeWebhookEventAbandonedError);
      expect(planRepository.findByStripePriceId).not.toHaveBeenCalled();
      expect(subscriptionService.syncFromStripeProviderSubscription).not.toHaveBeenCalled();
    });
  });

  // sec-B9: when `customer.subscription.created` arrives before the local
  // row has been inserted (B2 race — Stripe answers our checkout faster
  // than our HTTP create commits), the handler's UPDATE matches zero rows
  // and the event silently advances to `processed`. The local row never
  // appears and the user's first payment cycle is invisible to entitlement.
  // Fix: on a null sync for `created` ONLY, fall back to INSERT via the
  // service's createFromStripeWebhookEvent path with the resolved plan id.
  describe('subscription created — fallback INSERT (sec-B9)', () => {
    it('inserts via createFromStripeWebhookEvent when sync returns null and event is .created', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValueOnce(
        null as never,
      );
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce({
        id: 42,
        matchedPrice: {
          currency: 'USD',
          billing_cycle: 'MONTHLY',
          stripe_price_id: 'price_pro_monthly',
        },
      } as never);
      vi.mocked(subscriptionService.createFromStripeWebhookEvent).mockResolvedValueOnce({
        id: 99,
      } as never);

      await service.handleEvent({
        event: buildEvent({
          type: 'customer.subscription.created',
          data: {
            object: buildSubscription({
              items: {
                data: [
                  {
                    current_period_start: periodStartSeconds,
                    current_period_end: periodEndSeconds,
                    price: { id: 'price_pro_monthly' },
                  },
                ],
              },
            }),
          },
        }),
      });

      expect(subscriptionService.createFromStripeWebhookEvent).toHaveBeenCalledOnce();
      const [args] =
        vi.mocked(subscriptionService.createFromStripeWebhookEvent).mock.calls[0] ?? [];
      expect(args).toMatchObject({
        providerSubscriptionId: 'sub_123',
        planId: 42,
      });
      // The fallback INSERT was logged as a recovery, not a normal sync.
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123' }),
        'stripe.webhook.subscription_inserted_on_created',
      );
    });

    it('does NOT fall back to INSERT when sync returns null for .updated (only created races deserve recovery)', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValueOnce(
        null as never,
      );
      // sec-B #5: .updated arriving ahead of .created → throw to retry. The fallback
      // INSERT remains wired to .created only (the only case where we have enough fields
      // to safely materialise a new row).
      vi.mocked(subscriptionService.existsByStripeProviderSubscriptionId).mockResolvedValueOnce(
        false as never,
      );

      await expect(
        service.handleEvent({ event: buildEvent({ type: 'customer.subscription.updated' }) }),
      ).rejects.toThrow(/subscription_local_row_missing/);

      expect(subscriptionService.createFromStripeWebhookEvent).not.toHaveBeenCalled();
    });

    it('skips the fallback INSERT on .created when plan_id cannot be resolved (catalog drift)', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValueOnce(
        null as never,
      );
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce(null as never);
      // No plan_id ⇒ the fallback INSERT for .created refuses (insert_skipped_no_plan).
      // The subsequent existsByStripeProviderSubscriptionId check then throws because no
      // row exists. The behaviour the test cares about is: createFromStripeWebhookEvent
      // is NOT called, and the warning is emitted.
      vi.mocked(subscriptionService.existsByStripeProviderSubscriptionId).mockResolvedValueOnce(
        false as never,
      );

      await expect(
        service.handleEvent({ event: buildEvent({ type: 'customer.subscription.created' }) }),
      ).rejects.toThrow(/subscription_local_row_missing/);

      // Without a local plan id, inserting would violate the NOT NULL FK on
      // billing.subscriptions.plan_id. Log a structured warning so an operator
      // can backfill the price → plan mapping; do not insert a half-broken row.
      expect(subscriptionService.createFromStripeWebhookEvent).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123' }),
        'stripe.webhook.subscription_created_insert_skipped_no_plan',
      );
    });
  });

  describe('subscription deleted', () => {
    const deletedEvent = (
      object: Record<string, unknown> = {
        id: 'sub_456',
        canceled_at: null,
        customer: 'cus_123',
        items: {
          data: [
            {
              current_period_start: periodStartSeconds,
              current_period_end: periodEndSeconds,
              price: { id: 'price_pro_monthly' },
            },
          ],
        },
      },
    ): Stripe.Event =>
      ({
        id: 'evt_del',
        type: 'customer.subscription.deleted',
        created: stripeEventCreatedAtSeconds,
        data: { object },
      }) as unknown as Stripe.Event;

    it('emits subscription.cancelled for the canceled row', async () => {
      const canceled = { id: 6, public_id: 'sub_local', organization_id: 9, status: 'CANCELED' };
      vi.mocked(subscriptionService.markCanceledByStripeProviderSubscriptionId).mockResolvedValue(
        canceled as never,
      );

      await service.handleEvent({ event: deletedEvent() });

      expect(subscriptionService.emitSubscriptionEvent).toHaveBeenCalledWith({
        type: 'subscription.cancelled',
        subscription: canceled,
        repositoryOverride: expect.objectContaining({ databaseHandle: expect.anything() }),
        propagateFailure: true,
      });
    });

    it('cancels the subscription with the event created timestamp', async () => {
      await service.handleEvent({ event: deletedEvent() });

      expect(subscriptionService.markCanceledByStripeProviderSubscriptionId).toHaveBeenCalledWith({
        provider_subscription_id: 'sub_456',
        stripe_event_created_at: new Date(stripeEventCreatedAtSeconds * 1000),
        repositoryOverride: expect.objectContaining({ databaseHandle: expect.anything() }),
      });
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_456' }),
        'stripe.webhook.subscription_canceled',
      );
    });

    // BILL-03 + audit-#1: a deletion with no local row records a deletion watermark
    // in stripe_subscription_tombstones AND writes a CANCELED tombstone in billing.subscriptions
    // so any later out-of-order created/updated cannot resurrect the subscription as ACTIVE.
    it('records a deletion tombstone and inserts a CANCELED subscription row when no row matched (delete-before-create)', async () => {
      vi.mocked(subscriptionService.markCanceledByStripeProviderSubscriptionId).mockResolvedValue(
        null as never,
      );
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce({
        id: 42,
        matchedPrice: {
          currency: 'USD',
          billing_cycle: 'MONTHLY',
          stripe_price_id: 'price_pro_monthly',
        },
      } as never);
      vi.mocked(
        subscriptionService.insertCanceledTombstoneFromStripeWebhookEvent,
      ).mockResolvedValueOnce({ id: 77 } as never);

      await service.handleEvent({ event: deletedEvent() });

      expect(stripeWebhookEventRepository.recordSubscriptionDeletionTombstone).toHaveBeenCalledWith(
        'sub_456',
        new Date(stripeEventCreatedAtSeconds * 1000),
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_456' }),
        'stripe.webhook.subscription_cancel_stale_or_missing_tombstoned',
      );
      expect(
        subscriptionService.insertCanceledTombstoneFromStripeWebhookEvent,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          providerSubscriptionId: 'sub_456',
          providerCustomerId: 'cus_123',
          planId: 42,
          billingCycle: 'MONTHLY',
          stripeEventCreatedAt: new Date(stripeEventCreatedAtSeconds * 1000),
        }),
      );
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_456' }),
        'stripe.webhook.subscription_cancel_tombstone_inserted',
      );
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_del');
    });

    // The tombstone needs a NOT-NULL plan_id. When the price cannot be resolved we
    // must NOT silently mark the event processed — throw so BullMQ retries.
    it('throws (retries) when no row matched and the tombstone plan cannot be resolved', async () => {
      vi.mocked(subscriptionService.markCanceledByStripeProviderSubscriptionId).mockResolvedValue(
        null as never,
      );
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce(null as never);

      await expect(service.handleEvent({ event: deletedEvent() })).rejects.toThrow(
        /subscription_cancel_local_row_missing/,
      );

      expect(
        subscriptionService.insertCanceledTombstoneFromStripeWebhookEvent,
      ).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_456' }),
        'stripe.webhook.subscription_cancel_no_row_will_retry',
      );
      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalledWith(
        'evt_del',
        expect.any(String),
      );
    });

    // Concurrency: a `.created` fallback inserted the row first, so the tombstone insert
    // loses the unique race. The handler re-runs the cancel against the now-present row.
    it('re-cancels against a concurrently-inserted row when the tombstone loses the unique race', async () => {
      vi.mocked(subscriptionService.markCanceledByStripeProviderSubscriptionId)
        .mockResolvedValueOnce(null as never)
        .mockResolvedValueOnce({ id: 88 } as never);
      vi.mocked(planRepository.findByStripePriceId).mockResolvedValueOnce({
        id: 42,
        matchedPrice: {
          currency: 'USD',
          billing_cycle: 'MONTHLY',
          stripe_price_id: 'price_pro_monthly',
        },
      } as never);
      vi.mocked(
        subscriptionService.insertCanceledTombstoneFromStripeWebhookEvent,
      ).mockResolvedValueOnce(null as never);

      await service.handleEvent({ event: deletedEvent() });

      expect(subscriptionService.markCanceledByStripeProviderSubscriptionId).toHaveBeenCalledTimes(
        2,
      );
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_456' }),
        'stripe.webhook.subscription_canceled',
      );
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_del');
    });

    it('BILL-03: does not record a tombstone when the deletion canceled an existing row', async () => {
      await service.handleEvent({ event: deletedEvent() });
      expect(
        stripeWebhookEventRepository.recordSubscriptionDeletionTombstone,
      ).not.toHaveBeenCalled();
    });
  });

  // BILL-03: a stale customer.subscription.created/.updated arriving after a
  // delete-before-create tombstone must NOT resurrect entitlement.
  describe('subscription create/update superseded by deletion tombstone (BILL-03)', () => {
    it('refuses the .created fallback INSERT when a tombstone covers the event timestamp', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValueOnce(
        null as never,
      );
      // Deletion watermark is at-or-after this create event (delete arrived first at Stripe).
      vi.mocked(
        stripeWebhookEventRepository.findSubscriptionDeletionTombstone,
      ).mockResolvedValueOnce({
        deleted_event_created_at: new Date(stripeEventCreatedAtSeconds * 1000),
      } as never);

      await service.handleEvent({ event: buildEvent({ type: 'customer.subscription.created' }) });

      expect(subscriptionService.createFromStripeWebhookEvent).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ providerSubscriptionId: 'sub_123' }),
        'stripe.webhook.subscription_event_superseded_by_deletion',
      );
      // It is handled (not a processing failure): ledger advances to processed.
      expect(stripeWebhookEventRepository.markProcessed).toHaveBeenCalledWith('evt_1');
      expect(stripeWebhookEventRepository.markFailed).not.toHaveBeenCalled();
    });

    it('does NOT block a strictly-newer event than the tombstone (genuine later state)', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockResolvedValueOnce(
        null as never,
      );
      // Tombstone is OLDER than this event → must not block; falls through to the
      // normal not-found/retry path (existsByStripeProviderSubscriptionId=false).
      vi.mocked(
        stripeWebhookEventRepository.findSubscriptionDeletionTombstone,
      ).mockResolvedValueOnce({
        deleted_event_created_at: new Date((stripeEventCreatedAtSeconds - 60) * 1000),
      } as never);

      await expect(
        service.handleEvent({ event: buildEvent({ type: 'customer.subscription.updated' }) }),
      ).rejects.toThrow(/subscription_local_row_missing/);
    });
  });

  describe('failure handling', () => {
    it('marks the ledger row failed and throws a retry-later error the ledger will reclaim', async () => {
      const cause = new Error('database unavailable');
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockRejectedValue(cause);

      const error = await service
        .handleEvent({ event: buildEvent({ id: 'evt_fail' }) })
        .catch((e) => e);

      expect(error).toBeInstanceOf(StripeWebhookRetryLaterError);
      expect((error as Error).message).toContain('database unavailable');
      expect((error as Error).cause).toBe(cause);
      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalledWith(
        'evt_fail',
        'database unavailable',
      );
      expect(stripeWebhookEventRepository.markAbandoned).not.toHaveBeenCalled();
      expect(stripeWebhookEventRepository.markProcessed).not.toHaveBeenCalled();
    });

    it('abandons the event when its last attempt fails — one alert, no more reclaims', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockRejectedValue(
        new Error('handler keeps failing'),
      );
      vi.mocked(stripeWebhookEventRepository.markFailed).mockResolvedValue({
        attemptCount: STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS,
      });

      const error = await service
        .handleEvent({ event: buildEvent({ id: 'evt_last' }) })
        .catch((e) => e);

      expect(error).toBeInstanceOf(StripeWebhookEventAbandonedError);
      expect(stripeWebhookEventRepository.markAbandoned).toHaveBeenCalledWith(
        'evt_last',
        'handler keeps failing',
      );
    });

    it('abandons a permanent failure at once, without counting it as a failed attempt', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockRejectedValue(
        new StripeWebhookPermanentError('mismatched organization metadata'),
      );

      const error = await service
        .handleEvent({ event: buildEvent({ id: 'evt_permanent' }) })
        .catch((e) => e);

      expect(error).toBeInstanceOf(StripeWebhookEventAbandonedError);
      expect(stripeWebhookEventRepository.markAbandoned).toHaveBeenCalledWith(
        'evt_permanent',
        'mismatched organization metadata',
      );
      expect(stripeWebhookEventRepository.markFailed).not.toHaveBeenCalled();
    });

    it('stringifies a non-Error throw value when recording the failure reason', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockRejectedValue(
        'plain string failure',
      );

      await expect(
        service.handleEvent({ event: buildEvent({ id: 'evt_fail_str' }) }),
      ).rejects.toThrow('plain string failure');

      expect(stripeWebhookEventRepository.markFailed).toHaveBeenCalledWith(
        'evt_fail_str',
        'plain string failure',
      );
    });

    // sec-new-D2: markProcessed returns a boolean and markFailed null so the caller can detect and
    // warn when the ledger row was unexpectedly absent (no row updated).
    it('emits mark_processed.no_row warning when markProcessed returns false (sec-new-D2)', async () => {
      vi.mocked(stripeWebhookEventRepository.markProcessed).mockResolvedValueOnce(false as never);

      await service.handleEvent({ event: buildEvent({ id: 'evt_no_row' }) });

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt_no_row' }),
        'stripe.webhook.mark_processed.no_row',
      );
    });

    it('emits mark_failed.no_row warning when markFailed returns false (sec-new-D2)', async () => {
      vi.mocked(subscriptionService.syncFromStripeProviderSubscription).mockRejectedValue(
        new Error('transient error'),
      );
      vi.mocked(stripeWebhookEventRepository.markFailed).mockResolvedValueOnce(null);

      await expect(
        service.handleEvent({ event: buildEvent({ id: 'evt_fail_no_row' }) }),
      ).rejects.toThrow('transient error');

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ eventId: 'evt_fail_no_row' }),
        'stripe.webhook.mark_failed.no_row',
      );
    });
  });
});

describe('StripeWebhookService.ingestEvent', () => {
  const recordAtIngress = vi.fn();
  const tryClaimEvent = vi.fn();
  const repository = { recordAtIngress, tryClaimEvent } as unknown as StripeWebhookEventRepository;
  const service = new StripeWebhookService(
    {} as SubscriptionService,
    repository,
    {} as PlanRepository,
    {} as StripeWebhookEntitlementService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    recordAtIngress.mockResolvedValue('recorded');
    queueMocks.enqueueStripeWebhook.mockResolvedValue(undefined);
  });

  function buildIngressEvent(overrides: Record<string, unknown> = {}): Stripe.Event {
    return {
      id: 'evt_ingress',
      type: 'customer.subscription.updated',
      created: 1_750_000_000,
      ...overrides,
    } as unknown as Stripe.Event;
  }

  it('records durably to Postgres FIRST, then enqueues to BullMQ (ordering invariant)', async () => {
    // sec-B finding #6: the ledger row is the durability commit; it MUST land before the BullMQ
    // enqueue so a Redis-side loss between ingress and worker pickup cannot drop the event.
    const event = buildIngressEvent({ id: 'evt_1' });
    const result = await service.ingestEvent({ event, context: { requestId: 'req-1' } });

    expect(recordAtIngress).toHaveBeenCalledWith({
      stripe_event_id: 'evt_1',
      event_type: 'customer.subscription.updated',
      stripe_created_at: new Date(1_750_000_000 * 1000),
      request_id: 'req-1',
    });
    expect(queueMocks.enqueueStripeWebhook).toHaveBeenCalledWith({ event, requestId: 'req-1' });
    expect(recordAtIngress.mock.invocationCallOrder[0]!).toBeLessThan(
      queueMocks.enqueueStripeWebhook.mock.invocationCallOrder[0]!,
    );
    expect(result).toBe('recorded');
  });

  it("never claims: claiming is the worker's, or a redelivery would stall the first run", async () => {
    await service.ingestEvent({
      event: buildIngressEvent({ id: 'evt_never_claims' }),
      context: {
        requestId: 'req-n',
      },
    });
    expect(tryClaimEvent).not.toHaveBeenCalled();
  });

  it('re-enqueues a redelivered event still waiting for its run (the job id dedupes it)', async () => {
    recordAtIngress.mockResolvedValueOnce('already_recorded');
    await service.ingestEvent({
      event: buildIngressEvent({ id: 'evt_redelivered' }),
      context: { requestId: 'req-2' },
    });
    expect(queueMocks.enqueueStripeWebhook).toHaveBeenCalledTimes(1);
  });

  it('skips the enqueue when the event is already processed (processed_duplicate)', async () => {
    recordAtIngress.mockResolvedValueOnce('processed_duplicate');
    const result = await service.ingestEvent({
      event: buildIngressEvent({ id: 'evt_dup' }),
      context: {
        requestId: 'req-3',
      },
    });
    expect(queueMocks.enqueueStripeWebhook).not.toHaveBeenCalled();
    expect(result).toBe('processed_duplicate');
  });

  it('skips the enqueue when the event was abandoned', async () => {
    recordAtIngress.mockResolvedValueOnce('abandoned');
    await service.ingestEvent({
      event: buildIngressEvent({ id: 'evt_abandoned' }),
      context: { requestId: 'req-4' },
    });
    expect(queueMocks.enqueueStripeWebhook).not.toHaveBeenCalled();
  });

  it('rethrows enqueue failures so Stripe retries the delivery (no swallowing)', async () => {
    queueMocks.enqueueStripeWebhook.mockRejectedValueOnce(new Error('redis unavailable'));
    await expect(
      service.ingestEvent({
        event: buildIngressEvent({ id: 'evt_fail' }),
        context: { requestId: 'req-5' },
      }),
    ).rejects.toThrow('redis unavailable');
  });

  it('forwards the request id to the queue helper for replay correlation', async () => {
    const event = buildIngressEvent({ id: 'evt_corr' });
    await service.ingestEvent({ event, context: { requestId: 'correlate-me' } });
    expect(queueMocks.enqueueStripeWebhook).toHaveBeenCalledWith({
      event,
      requestId: 'correlate-me',
    });
  });

  it('passes the verified event through to the queue without mutation', async () => {
    const event = buildIngressEvent({ id: 'evt_identity', type: 'customer.subscription.deleted' });
    await service.ingestEvent({ event, context: { requestId: 'req-6' } });
    const [{ event: passedEvent }] = queueMocks.enqueueStripeWebhook.mock.calls[0]!;
    expect(passedEvent).toBe(event);
  });
});
