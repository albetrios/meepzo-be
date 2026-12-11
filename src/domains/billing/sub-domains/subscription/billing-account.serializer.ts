import type Stripe from 'stripe';

/**
 * A provider amount in the currency's minor unit (cents, paise) as the API's money string — two
 * places in the major unit (`1999` → `19.99`, change-billing-and-team K1); `0.00` when absent.
 */
export function moneyFromCents(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '0.00';
  return (cents / 100).toFixed(2);
}

function toIsoSeconds(epochSeconds: number | null | undefined): string | null {
  if (epochSeconds === null || epochSeconds === undefined) return null;
  return new Date(epochSeconds * 1000).toISOString();
}

/**
 * Public wire shapes for Stripe-proxied billing account resources (invoices, payment methods).
 * Provider object ids (`in_*`, `pm_*`) are exposed because there is no local invoice/PM table —
 * clients need them only for display keys and opening hosted invoice URLs returned inline.
 */
export const BillingAccountSerializer = {
  invoice(row: Stripe.Invoice) {
    return {
      id: row.id,
      invoice_number: row.number ?? null,
      // Widen to `string`: the public wire shape is a plain status string, and
      // keeping Stripe's `Invoice.Status` union here leaks an unnameable type
      // into callers' inferred return types (TS2883).
      status: (row.status ?? 'draft') as string,
      amount_due: moneyFromCents(row.amount_due),
      amount_paid: moneyFromCents(row.amount_paid),
      currency: row.currency,
      created_at: toIsoSeconds(row.created) ?? new Date(0).toISOString(),
      due_date: toIsoSeconds(row.due_date),
      hosted_invoice_url: row.hosted_invoice_url ?? null,
      invoice_pdf: row.invoice_pdf ?? null,
    };
  },
  invoices(rows: readonly Stripe.Invoice[]) {
    return rows.map((row) => BillingAccountSerializer.invoice(row));
  },
  paymentMethod({ row, is_default }: { row: Stripe.PaymentMethod; is_default: boolean }) {
    const card = row.card;
    return {
      id: row.id,
      brand: card?.brand ?? 'card',
      last4: card?.last4 ?? '????',
      exp_month: card?.exp_month ?? 0,
      exp_year: card?.exp_year ?? 0,
      is_default,
    };
  },
  paymentMethods({
    rows,
    default_payment_method_id,
  }: {
    rows: readonly Stripe.PaymentMethod[];
    default_payment_method_id: string | null;
  }) {
    return rows.map((row) =>
      BillingAccountSerializer.paymentMethod({
        row,
        is_default: default_payment_method_id !== null && row.id === default_payment_method_id,
      }),
    );
  },
};
