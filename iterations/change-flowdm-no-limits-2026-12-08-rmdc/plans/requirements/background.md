# Requirements — Background — change-flowdm-no-limits-2026-12-08-rmdc

Mode **initial** (Baseline none) · Intake `brief` (hash `2b4577f1a75b`) · 2026-12-08 · **release 1 of 2**
(D12). Decisions: [`../decisions.md`](../decisions.md). Agreed design: [`../routes-final.md`](../routes-final.md).

**The list of background work — what runs, when, on failure, who is told, and its before → after — is
[`../worker-changes.md`](../worker-changes.md).** This file keeps only the rules that background work follows.

## Rules every piece of background work follows

1. **Never block on a count.** No background work refuses, delays, holds or stops anything because of a DM,
   account or seat count. DMs are still counted on every send (`data.month-count-kept`).
2. **Nothing new is held for a limit.** No background work writes the stop reasons `plan_limit` or
   `plan_downgrade`; both stay readable as history (`data.history-values-kept`).
3. **Work queued before the deploy still runs.** Work the old code queued before release 1 and that release 1
   still does (a plan change carrying a list of accounts to keep) is accepted and runs; the obsolete part of it is
   ignored. Work queued for something release 1 removes (a month-limit notice check, a seat sync) ends without doing
   it: it sends no removed notice and never changes a payment-provider quantity.
4. **Every job still declares its plan gate**, and none names a removed limit (`access.plan-gates-open`).
5. **One-off steps after the deploy are safe to repeat.** Each one is tried first as a dry run that lists what it
   would change, runs once, changes nothing on a second run, and its result is recorded in `AS-BUILT.md`.
6. **Running trials are left alone.** Nothing in release 1 shortens, ends or changes a trial that started before
   it (D6).

## Requirements

Kind is against what the platform does today: `NEW`, `CHANGED`, `REMOVED`, or `KEPT`. "Source" is a line of
`intake-files/BRIEF.md` (`BRIEF:<line>`).

| Id | Kind | What must be true | Rests on | ROUTE |
| --- | --- | --- | --- | --- |
| `background.month-notices-removed` | REMOVED | No one is told that the organization has used 80 % or 100 % of its monthly DMs, and the every-minute backup check for those notices no longer runs. | D7; BRIEF:14-15 | R2 |
| `background.month-wake-drains` | CHANGED | Until release 2 removes it, the wake-up that restarted lanes stopped by the month limit when the month turned lifts every such stop still open, straight away, so held messages go out. Nothing is stopped for the month any more, so once drained it has nothing left to do. | D12, D14 | R2 |
| `background.seat-sync-removed` | REMOVED | Nothing updates the payment provider's quantity when a member joins, leaves, is reactivated or restored, and the hourly seat reconcile no longer exists. | D15; BRIEF:29-30, BRIEF:80 | R4 |
| `background.held-accounts-released` | NEW | Once, right after the release-1 deploy, every account held by the account cap (`plan_downgrade`) is released and every lane held by the month limit (`plan_limit`) is drained. A released account then follows only its organization's plan state: it sends again when the plan is live, and stays stopped when the plan has ended. From then on the backup repair of plan stops finds no such hold (it keeps listing `plan_downgrade` every 15 minutes through release 1, D27); release 2 drops that listing. | D14, D21 | R7 |
| `background.stripe-quantity-reset` | NEW | Once, after the release-1 deploy, every existing payment-provider subscription billed for more than one seat is set to one, with no proration. The step reports each subscription it changed with its old and new quantity, so finance can decide any credit. | D15 | R7 |
| `background.trial-end-kept` | KEPT | A trial that started before release 1 ends exactly as today: the reminder 3 days and 1 day before its end, the move to Free when it ends unpaid, and the move-down steps that follow. The plan-state check keeps its other duties (grace ended, retired plan) unchanged. Release 2 removes the trial handling once no trial can still be running. | D6, D22 | R6 |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.month-notices-removed` | after a send crosses 80 % or 100 % of the month limit, the organization's automation editors are told (in-app and email); a backup check runs every minute | no such notice; no backup check | D7 |
| `background.month-wake-drains` | lifts the month-limit stops when the organization's counting period turns | lifts every remaining month-limit stop at once; removed in release 2 | D12, D14 |
| `background.seat-sync-removed` | each member change, and an hourly reconcile behind a switch that is off, sets the payment provider's quantity to the member count | nothing syncs seats | D15 |
