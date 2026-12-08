# Requirements — Integrations — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).

Outside systems: the payment provider (Stripe). Meta, mail and storage are unchanged.

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT`. "Source" is a line of
`intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `integrations.stripe-quantity-one` | CHANGED | Every Stripe subscription is billed for a quantity of 1. A new subscription is created with 1, a scheduled plan change carries 1, and nothing changes the quantity when members join or leave. Existing subscriptions billed for more than 1 are reset once after the deploy (`background.stripe-quantity-reset`). | D15; BRIEF:29-30, BRIEF:80 | R4 |
| `integrations.stripe-no-new-trial` | CHANGED | No Stripe subscription is created with a trial. Trials already running at Stripe continue and end as today: Stripe's trialing state is still understood, and a move down during a running trial keeps that trial's end. Release 2 removes this trial handling. | D6; BRIEF:27-28, BRIEF:78 | R6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.stripe-quantity-one` | a new subscription is billed for the member count (active and invited, at least 1); a scheduled plan change copies the current quantity; the seat sync updates it on member changes | always 1; nothing syncs it | D15 |
| `integrations.stripe-no-new-trial` | `is_trial: true` creates the Stripe subscription with a 7-day trial that cancels if no payment method is added | no Stripe trial is ever created; running ones end as today | D6; BRIEF:27 |
