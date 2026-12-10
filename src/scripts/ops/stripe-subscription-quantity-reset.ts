/**
 * Runbook-as-code: the one-off Stripe quantity reset (pnpm ops:stripe:quantity-reset) —
 * change-flowdm-no-limits SB11, D15, D30, WC-13. Runbook:
 * `docs/deployment/runbooks/stripe-subscription-quantity-reset.md`.
 *
 * Before release 1, create billed the team's member count as the Stripe quantity; a plan is now a
 * flat price billed once (`STRIPE_SUBSCRIPTION_QUANTITY`, SB2). This sets every Stripe subscription
 * still billed above one seat to one seat, with no proration:
 *
 * - lists every subscription in the connected Stripe account (`status: 'all'`, pages of 100),
 *   skipping `canceled` and `incomplete_expired`;
 * - takes each whose one item has a quantity above 1 — one with more than one item above 1 is
 *   reported and never changed;
 * - without a schedule: quantity 1 through `updateStripeSubscriptionQuantity`
 *   (`proration_behavior: 'none'`); with a schedule (a move down, waiting or already in effect):
 *   every phase from the current one on rewritten at quantity 1, no proration
 *   (`updateStripeSubscriptionScheduleQuantity`). Each write carries the Stripe idempotency key
 *   `quantity-reset:<run id>:<subscription id>` (the schedule's with the client's
 *   `:schedule-update` suffix) — a new run id each run, so a rerun after a failure is not answered
 *   with the failure Stripe keeps for a key (24 h), while Stripe's retries within a run stay keyed.
 *
 * DRY-RUN SAFE: the default writes nothing anywhere — it prints the list. Pass `--apply` to write
 * to Stripe. It never writes locally: the database is read only for the organization of each
 * subscription, for Finance's list (subscription, customer, organization, old and new quantity);
 * Finance decides any credit (D15). A rerun finds nothing to change (a subscription at one seat is
 * not taken). One failure is reported and the rest go on; any failure exits 1.
 *
 * Runs once, after the release-1 deploy is live (before it, a new create could still bill the
 * member count): first against Stripe test mode, then as a dry run in production, then with
 * `--apply` only on the owner's word.
 *
 * Usage:
 *   pnpm ops:stripe:quantity-reset           # dry run: the list, nothing written
 *   pnpm ops:stripe:quantity-reset --apply   # set each to one seat in Stripe (mutates)
 */
import '@/shared/config/load-env-files.js';
import {
  MAINTENANCE_SCOPE,
  withMaintenanceDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import type Stripe from 'stripe';
import {
  getStripeClient,
  isStripeConfigured,
  updateStripeSubscriptionQuantity,
  updateStripeSubscriptionScheduleQuantity,
} from '@/infrastructure/payment/stripe.client.js';
import { closeDatabase } from '@/infrastructure/database/connection.js';
import { subscriptions } from '@/domains/billing/sub-domains/subscription/subscription.schema.js';
import { STRIPE_SUBSCRIPTION_QUANTITY } from '@/domains/billing/sub-domains/subscription/subscription.constants.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { isMain, parseCommandLine } from '@tooling/setup/common/script.js';

/** Page size for the Stripe subscriptions list endpoint (max allowed by the API). */
const STRIPE_LIST_PAGE_SIZE = 100;

/** Stripe statuses the reset leaves alone: the subscription bills nothing any more. */
const SKIPPED_STRIPE_STATUSES: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

/** A Stripe subscription billed above one seat, as the reset reports it. */
export interface QuantityResetEntry {
  subscriptionId: string;
  customerId: string | null;
  /** The subscription's schedule — a waiting move down — or `null`. */
  scheduleId: string | null;
  /** Each item's quantity, in Stripe's order: one item for a reset, more for a reported skip. */
  quantities: number[];
}

/** What the reset does with one listed subscription. */
export type QuantityResetSelection =
  | { kind: 'reset'; entry: QuantityResetEntry }
  | { kind: 'several_items'; entry: QuantityResetEntry }
  | { kind: 'unchanged' };

/** The id of an expandable Stripe field (an id or, expanded, the object), or `null`. */
function stripeObjectId(value: string | { id: string } | null): string | null {
  if (value === null) return null;
  return typeof value === 'string' ? value : value.id;
}

/**
 * Whether one listed Stripe subscription is reset, reported or left alone (SB11).
 *
 * @remarks
 * - **Algorithm:** `canceled` and `incomplete_expired` are left alone; so is one with no item
 *   above one seat (an item with no quantity counts as one). One item above one seat is reset;
 *   more than one item, any above one seat, is reported and left alone — the reset cannot tell
 *   which item is the plan.
 * - **Failure modes:** none — pure.
 */
export function selectQuantityReset(subscription: Stripe.Subscription): QuantityResetSelection {
  if (SKIPPED_STRIPE_STATUSES.has(subscription.status)) return { kind: 'unchanged' };
  const quantities = subscription.items.data.map((item) => item.quantity ?? 1);
  if (!quantities.some((quantity) => quantity > STRIPE_SUBSCRIPTION_QUANTITY)) {
    return { kind: 'unchanged' };
  }
  const entry: QuantityResetEntry = {
    subscriptionId: subscription.id,
    customerId: stripeObjectId(subscription.customer),
    scheduleId: stripeObjectId(subscription.schedule),
    quantities,
  };
  return { kind: quantities.length === 1 ? 'reset' : 'several_items', entry };
}

/** One line of Finance's list. */
export interface QuantityResetOutcome extends QuantityResetEntry {
  /** The organization through the local `billing.subscriptions` row; `null` — no local row. */
  organizationPublicId: string | null;
  /** The quantity it was (or, on a dry run, would be) set to — `null` for a reported skip. */
  newQuantity: number | null;
  result: 'would_set' | 'set' | 'failed' | 'several_items';
  /** Why the write failed (`result: 'failed'` only). */
  failure?: string;
}

/** What one run did — or, on a dry run, would do. */
export interface QuantityResetReport {
  apply: boolean;
  /** The subscriptions taken, in Stripe's list order. */
  resets: QuantityResetOutcome[];
  /** The subscriptions with more than one item above one seat: reported, never changed. */
  severalItems: QuantityResetOutcome[];
  failedCount: number;
}

/**
 * Runs the reset over the listed subscriptions: selects, reads each organization, and with
 * `apply` writes each one, one at a time.
 *
 * @remarks
 * - **Algorithm:** {@link selectQuantityReset} over every listed subscription (Stripe's pages are
 *   read as they come); one local read of the organizations of the subscriptions taken or
 *   reported; then, with `apply`, `resetQuantity` per subscription taken, in list order. Without
 *   `apply` nothing is written: each is `would_set`.
 * - **Failure modes:** a failed listing or local read propagates (nothing was written); a failed
 *   write is recorded on its line (`failed`, with the message) and the next one goes on.
 * - **Side effects:** only `resetQuantity`'s, and only with `apply`.
 * - **Notes:** idempotent — after a full run nothing is above one seat, so a rerun takes nothing.
 *   The collaborators are parameters so the selection and the dry run run against fakes in the
 *   unit test.
 */
export async function runStripeQuantityReset({
  stripeSubscriptions,
  readOrganizationPublicIds,
  resetQuantity,
  apply,
}: {
  stripeSubscriptions: AsyncIterable<Stripe.Subscription> | Iterable<Stripe.Subscription>;
  /** Stripe subscription id → organization public id, from the local rows. */
  readOrganizationPublicIds: (subscriptionIds: string[]) => Promise<ReadonlyMap<string, string>>;
  /** Sets one subscription to one seat in Stripe (called only with `apply`). */
  resetQuantity: (entry: QuantityResetEntry) => Promise<void>;
  apply: boolean;
}): Promise<QuantityResetReport> {
  const taken: QuantityResetEntry[] = [];
  const reported: QuantityResetEntry[] = [];
  for await (const subscription of stripeSubscriptions) {
    const selection = selectQuantityReset(subscription);
    if (selection.kind === 'reset') taken.push(selection.entry);
    else if (selection.kind === 'several_items') reported.push(selection.entry);
  }
  const subscriptionIds = [...taken, ...reported].map((entry) => entry.subscriptionId);
  const organizationBySubscription =
    subscriptionIds.length === 0
      ? new Map<string, string>()
      : await readOrganizationPublicIds(subscriptionIds);
  const organizationOf = (entry: QuantityResetEntry) =>
    organizationBySubscription.get(entry.subscriptionId) ?? null;

  const resets: QuantityResetOutcome[] = [];
  for (const entry of taken) {
    const outcome: QuantityResetOutcome = {
      ...entry,
      organizationPublicId: organizationOf(entry),
      newQuantity: STRIPE_SUBSCRIPTION_QUANTITY,
      result: 'would_set',
    };
    if (apply) {
      try {
        await resetQuantity(entry);
        outcome.result = 'set';
      } catch (error) {
        outcome.result = 'failed';
        outcome.failure = error instanceof Error ? error.message : String(error);
      }
    }
    resets.push(outcome);
  }
  const severalItems = reported.map(
    (entry): QuantityResetOutcome => ({
      ...entry,
      organizationPublicId: organizationOf(entry),
      newQuantity: null,
      result: 'several_items',
    }),
  );
  const failedCount = resets.filter((outcome) => outcome.result === 'failed').length;
  return { apply, resets, severalItems, failedCount };
}

/**
 * Sets one subscription to one seat in Stripe — the reset's write (`--apply` only).
 *
 * @remarks
 * - **Algorithm:** with a schedule (a move down), every phase from the current one on at one seat
 *   (`updateStripeSubscriptionScheduleQuantity`); else its item (`updateStripeSubscriptionQuantity`);
 *   both with no proration and the Stripe idempotency key `quantity-reset:<run id>:<subscription id>`.
 * - **Failure modes:** a Stripe error propagates (the run records it on the subscription's line).
 * - **Side effects:** Stripe writes only.
 */
export async function resetStripeSubscriptionQuantity(options: {
  entry: QuantityResetEntry;
  /** This run's id: one per run, so a rerun is never answered with a stored result. */
  runId: string;
}): Promise<void> {
  const { entry, runId } = options;
  const idempotencyKey = `quantity-reset:${runId}:${entry.subscriptionId}`;
  if (entry.scheduleId === null) {
    await updateStripeSubscriptionQuantity({
      subscriptionId: entry.subscriptionId,
      quantity: STRIPE_SUBSCRIPTION_QUANTITY,
      options: { idempotencyKey },
    });
    return;
  }
  await updateStripeSubscriptionScheduleQuantity({
    scheduleId: entry.scheduleId,
    quantity: STRIPE_SUBSCRIPTION_QUANTITY,
    idempotencyKey,
  });
}

/** Stripe subscription id → organization public id, read under the retention maintenance arm. */
async function readLocalOrganizationPublicIds(
  subscriptionIds: string[],
): Promise<ReadonlyMap<string, string>> {
  return withMaintenanceDatabaseContext({
    scope: MAINTENANCE_SCOPE.GLOBAL_RETENTION_CLEANUP,
    callback: async (databaseHandle) => {
      const rows = await databaseHandle
        .select({
          providerSubscriptionId: subscriptions.provider_subscription_id,
          organizationPublicId: organizations.public_id,
        })
        .from(subscriptions)
        .innerJoin(organizations, eq(organizations.id, subscriptions.organization_id))
        .where(inArray(subscriptions.provider_subscription_id, subscriptionIds));
      return new Map(
        rows.flatMap((row) =>
          row.providerSubscriptionId === null
            ? []
            : [[row.providerSubscriptionId, row.organizationPublicId] as const],
        ),
      );
    },
  });
}

/** One line of Finance's list. */
function formatOutcome(outcome: QuantityResetOutcome): string {
  const fields = [
    `stripe_subscription=${outcome.subscriptionId}`,
    `customer=${outcome.customerId ?? 'unknown'}`,
    `organization=${outcome.organizationPublicId ?? 'unknown'}`,
    outcome.quantities.length === 1
      ? `old_quantity=${outcome.quantities[0]}`
      : `item_quantities=${outcome.quantities.join(',')}`,
    `new_quantity=${outcome.newQuantity ?? 'unchanged'}`,
    `schedule=${outcome.scheduleId ?? 'none'}`,
    `result=${outcome.result}`,
  ];
  if (outcome.failure !== undefined) fields.push(`failure=${JSON.stringify(outcome.failure)}`);
  return `  - ${fields.join(' ')}`;
}

/** Prints Finance's list and the summary; returns the exit code (1 on any failed write). */
function printQuantityResetReport(report: QuantityResetReport): number {
  const mode = report.apply ? 'apply' : 'dry run — nothing is written; pass --apply to write';
  console.log(
    `Stripe quantity reset (${mode}): ${report.resets.length} subscription(s) above ${STRIPE_SUBSCRIPTION_QUANTITY} seat.`,
  );
  for (const outcome of report.resets) console.log(formatOutcome(outcome));
  if (report.severalItems.length > 0) {
    console.log(
      `\n[several_items] ${report.severalItems.length} subscription(s) with more than one item — reported, not changed:`,
    );
    for (const outcome of report.severalItems) console.log(formatOutcome(outcome));
  }
  if (!report.apply) {
    console.log('\nDry run: nothing was changed in Stripe or written locally.');
    return 0;
  }
  const setCount = report.resets.length - report.failedCount;
  console.log(
    `\nApplied: ${setCount} set, ${report.failedCount} failed. Nothing was written locally; a rerun takes only what is still above one seat.`,
  );
  return report.failedCount > 0 ? 1 : 0;
}

async function main(): Promise<void> {
  const { values } = parseCommandLine({
    args: process.argv.slice(2),
    options: { apply: { type: 'boolean' } },
  });
  if (!isStripeConfigured()) {
    console.error('STRIPE_SECRET_KEY is not configured — cannot reset the quantities.');
    process.exitCode = 1;
    return;
  }

  const runId = randomUUID();
  console.log(`Run ${runId}`);
  try {
    const report = await runStripeQuantityReset({
      stripeSubscriptions: getStripeClient().subscriptions.list({
        status: 'all',
        limit: STRIPE_LIST_PAGE_SIZE,
      }),
      readOrganizationPublicIds: readLocalOrganizationPublicIds,
      resetQuantity: (entry) => resetStripeSubscriptionQuantity({ entry, runId }),
      apply: values.apply === true,
    });
    process.exitCode = printQuantityResetReport(report);
  } finally {
    await closeDatabase();
  }
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error('stripe-subscription-quantity-reset failed:', error);
    process.exitCode = 1;
  });
}
