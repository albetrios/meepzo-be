import type Stripe from 'stripe';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stripeWrites = vi.hoisted(() => ({
  updateStripeSubscriptionQuantity: vi.fn(async () => ({})),
  updateStripeSubscriptionScheduleQuantity: vi.fn(async () => ({})),
}));

vi.mock('@/infrastructure/payment/stripe.client.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...stripeWrites,
}));

const { resetStripeSubscriptionQuantity, runStripeQuantityReset, selectQuantityReset } =
  await import('@/scripts/ops/stripe-subscription-quantity-reset.js');

/** A listed Stripe subscription with the fields the reset reads. */
function subscription(options: {
  id: string;
  quantities: Array<number | undefined>;
  status?: Stripe.Subscription.Status;
  customer?: string | { id: string };
  schedule?: string | { id: string } | null;
}): Stripe.Subscription {
  return {
    id: options.id,
    object: 'subscription',
    status: options.status ?? 'active',
    customer: options.customer ?? `cus_${options.id}`,
    schedule: options.schedule ?? null,
    items: {
      object: 'list',
      data: options.quantities.map((quantity, index) => ({
        id: `si_${options.id}_${index}`,
        quantity,
      })),
    },
  } as unknown as Stripe.Subscription;
}

/** Stripe's list as the script reads it: pages that arrive one after the other. */
async function* listed(...pages: Stripe.Subscription[][]): AsyncGenerator<Stripe.Subscription> {
  for (const page of pages) {
    for (const row of page) yield row;
  }
}

/**
 * The one-off Stripe quantity reset (change-flowdm-no-limits SB11, D15, D30; WC-13): which
 * subscriptions it takes, that the default dry run writes nothing, that `--apply` writes each one
 * (its schedule's phases when a move down waits) and goes on past a failure, and that a rerun takes
 * nothing.
 */
describe('Stripe quantity reset (change-flowdm-no-limits SB11)', () => {
  beforeEach(() => {
    stripeWrites.updateStripeSubscriptionQuantity.mockClear();
    stripeWrites.updateStripeSubscriptionScheduleQuantity.mockClear();
  });

  describe('the selection', () => {
    it('takes a subscription whose one item is billed above one seat, with its customer and schedule ids', () => {
      expect(
        selectQuantityReset(
          subscription({
            id: 'sub_a',
            quantities: [4],
            customer: { id: 'cus_expanded' },
            schedule: 'sub_sched_a',
          }),
        ),
      ).toEqual({
        kind: 'reset',
        entry: {
          subscriptionId: 'sub_a',
          customerId: 'cus_expanded',
          scheduleId: 'sub_sched_a',
          quantities: [4],
        },
      });
    });

    it('takes it in any status but canceled and incomplete_expired', () => {
      for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'] as const) {
        expect(
          selectQuantityReset(subscription({ id: 'sub_b', quantities: [2], status })).kind,
        ).toBe('reset');
      }
      for (const status of ['canceled', 'incomplete_expired'] as const) {
        expect(selectQuantityReset(subscription({ id: 'sub_c', quantities: [5], status }))).toEqual(
          {
            kind: 'unchanged',
          },
        );
      }
    });

    it('leaves one seat alone (an item with no quantity counts as one) — a rerun finds nothing', () => {
      expect(selectQuantityReset(subscription({ id: 'sub_d', quantities: [1] })).kind).toBe(
        'unchanged',
      );
      expect(selectQuantityReset(subscription({ id: 'sub_e', quantities: [undefined] })).kind).toBe(
        'unchanged',
      );
      expect(selectQuantityReset(subscription({ id: 'sub_f', quantities: [1, 1] })).kind).toBe(
        'unchanged',
      );
    });

    it('reports a subscription with more than one item above one seat and never takes it', () => {
      expect(selectQuantityReset(subscription({ id: 'sub_g', quantities: [3, 1] }))).toEqual({
        kind: 'several_items',
        entry: {
          subscriptionId: 'sub_g',
          customerId: 'cus_sub_g',
          scheduleId: null,
          quantities: [3, 1],
        },
      });
    });
  });

  describe('the run', () => {
    const stripeSubscriptions = () =>
      listed(
        [
          subscription({ id: 'sub_one', quantities: [3] }),
          subscription({ id: 'sub_seat', quantities: [1] }),
          subscription({ id: 'sub_gone', quantities: [6], status: 'canceled' }),
        ],
        [
          subscription({ id: 'sub_moving_down', quantities: [5], schedule: 'sub_sched_down' }),
          subscription({ id: 'sub_two_items', quantities: [2, 2] }),
        ],
      );
    const organizations = new Map([
      ['sub_one', 'org_aaaaaaaaaaaaaaaaaaaaa'],
      ['sub_two_items', 'org_bbbbbbbbbbbbbbbbbbbbb'],
    ]);

    it('a dry run (the default) writes nothing and lists each one for Finance with its organization, old and new quantity', async () => {
      const resetQuantity = vi.fn(async () => undefined);
      const readOrganizationPublicIds = vi.fn(async () => organizations);

      const report = await runStripeQuantityReset({
        stripeSubscriptions: stripeSubscriptions(),
        readOrganizationPublicIds,
        resetQuantity,
        apply: false,
      });

      expect(resetQuantity).not.toHaveBeenCalled();
      expect(readOrganizationPublicIds).toHaveBeenCalledOnce();
      expect(readOrganizationPublicIds).toHaveBeenCalledWith([
        'sub_one',
        'sub_moving_down',
        'sub_two_items',
      ]);
      expect(report).toEqual({
        apply: false,
        failedCount: 0,
        resets: [
          {
            subscriptionId: 'sub_one',
            customerId: 'cus_sub_one',
            scheduleId: null,
            quantities: [3],
            organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa',
            newQuantity: 1,
            result: 'would_set',
          },
          {
            subscriptionId: 'sub_moving_down',
            customerId: 'cus_sub_moving_down',
            scheduleId: 'sub_sched_down',
            quantities: [5],
            organizationPublicId: null,
            newQuantity: 1,
            result: 'would_set',
          },
        ],
        severalItems: [
          {
            subscriptionId: 'sub_two_items',
            customerId: 'cus_sub_two_items',
            scheduleId: null,
            quantities: [2, 2],
            organizationPublicId: 'org_bbbbbbbbbbbbbbbbbbbbb',
            newQuantity: null,
            result: 'several_items',
          },
        ],
      });
    });

    it('--apply writes each one in list order, records a failure and goes on with the next', async () => {
      const resetQuantity = vi.fn(async (entry: { subscriptionId: string }) => {
        if (entry.subscriptionId === 'sub_one') throw new Error('Stripe said no');
      });

      const report = await runStripeQuantityReset({
        stripeSubscriptions: stripeSubscriptions(),
        readOrganizationPublicIds: async () => organizations,
        resetQuantity,
        apply: true,
      });

      expect(resetQuantity.mock.calls.map(([entry]) => entry.subscriptionId)).toEqual([
        'sub_one',
        'sub_moving_down',
      ]);
      expect(report.resets.map((outcome) => [outcome.subscriptionId, outcome.result])).toEqual([
        ['sub_one', 'failed'],
        ['sub_moving_down', 'set'],
      ]);
      expect(report.resets[0]?.failure).toBe('Stripe said no');
      expect(report.failedCount).toBe(1);
      expect(report.severalItems.map((outcome) => outcome.result)).toEqual(['several_items']);
    });

    it('a rerun after the reset takes nothing and reads nothing locally', async () => {
      const resetQuantity = vi.fn(async () => undefined);
      const readOrganizationPublicIds = vi.fn(async () => organizations);

      const report = await runStripeQuantityReset({
        stripeSubscriptions: listed([
          subscription({ id: 'sub_one', quantities: [1] }),
          subscription({ id: 'sub_moving_down', quantities: [1], schedule: 'sub_sched_down' }),
        ]),
        readOrganizationPublicIds,
        resetQuantity,
        apply: true,
      });

      expect(report).toEqual({ apply: true, resets: [], severalItems: [], failedCount: 0 });
      expect(resetQuantity).not.toHaveBeenCalled();
      expect(readOrganizationPublicIds).not.toHaveBeenCalled();
    });
  });

  describe('the write', () => {
    it('sets a subscription with no schedule on its item, under the key quantity-reset:<run id>:<subscription id>', async () => {
      await resetStripeSubscriptionQuantity({
        entry: {
          subscriptionId: 'sub_one',
          customerId: 'cus_one',
          scheduleId: null,
          quantities: [3],
        },
        runId: 'run_one',
      });

      expect(stripeWrites.updateStripeSubscriptionQuantity).toHaveBeenCalledWith({
        subscriptionId: 'sub_one',
        quantity: 1,
        options: { idempotencyKey: 'quantity-reset:run_one:sub_one' },
      });
      expect(stripeWrites.updateStripeSubscriptionScheduleQuantity).not.toHaveBeenCalled();
    });

    it('sets a subscription with a move down through its schedule, under the same key', async () => {
      await resetStripeSubscriptionQuantity({
        entry: {
          subscriptionId: 'sub_moving_down',
          customerId: 'cus_moving_down',
          scheduleId: 'sub_sched_down',
          quantities: [5],
        },
        runId: 'run_one',
      });

      expect(stripeWrites.updateStripeSubscriptionScheduleQuantity).toHaveBeenCalledWith({
        scheduleId: 'sub_sched_down',
        quantity: 1,
        idempotencyKey: 'quantity-reset:run_one:sub_moving_down',
      });
      expect(stripeWrites.updateStripeSubscriptionQuantity).not.toHaveBeenCalled();
    });
  });
});
