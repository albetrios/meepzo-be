# Worker changes — change-flowdm-no-limits-2026-12-08-rmdc

Iteration `change-flowdm-no-limits-2026-12-08-rmdc` · MODE initial (Baseline none) · Intake `brief`,
hash `2b4577f1a75b` · 2026-12-08 · **release 1 of 2** (D12).

Everything that happens without a user. WHAT, never HOW: kickoff names the queues, jobs and workers and
records them in `AS-BUILT.md`. The rules all background work follows are in
[`requirements/background.md`](requirements/background.md).

| Change | Count |
| --- | --- |
| NEW (one-off, after the release-1 deploy) | 1 |
| CHANGED | 7 |
| REMOVED | 4 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | REMOVED | tell the automation editors the workspace reached 80 % / 100 % of its monthly DMs | after a send that crossed the line | notifications | — | — (was: the automation editors, in-app + email) | `background.month-notices-removed` | `BRIEF.md:12`; D7 | R2: notice service moved to `_to_delete`; nothing sends it (AS-BUILT R2) |
| WC-2 | REMOVED | backup check for the month notices WC-1 missed | every minute (no longer scheduled) | notifications | work already queued at the deploy ends without doing anything (release 1 only) | — | `background.month-notices-removed` | D7, D34 | R2: processor moved out; job name `check-month-limit-notices` kept, the webhook worker answers it `{ skipped: true }` (D34) (AS-BUILT R2) |
| WC-3 | CHANGED | claim a send (every DM, every lane: fast, slow, reply, broadcast) | each send | the monthly DM count | unchanged (retried) | nobody | `operations.send-never-blocked-by-month` | `BRIEF.md:12` | R2: the claim counts only — no month guard, lock or limit, never writes `plan_limit` (AS-BUILT R2); R3 part: the send jobs' gate `SEND_CLAIM_PLAN_GATE` = `{ open: PLAN_GATE_OPEN_REASON.SENDING }` (intake, lane-turn, fast-message, `broadcast-audience`, `retry-failed`, …) (AS-BUILT R3) |
| WC-4 | CHANGED — kept in release 1 only | wake lanes that the month limit stopped | every minute | send stops, lanes | retried; safe to repeat (a lane already running is skipped) | nobody | `background.month-wake-drains` | D14 | R2: the repair wakes with `isMonthTurned: false` — a held `plan_limit` ends at the next run, any day (AS-BUILT R2) |
| WC-5 | CHANGED | apply a plan change to the workspace's accounts | when the plan changes (up, down, ends, trial ends) | account stops, lanes | retried; safe to repeat | nobody | `operations.change-plan-no-picker` | `BRIEF.md:19`; D13 | `plan-change` (`INSTAGRAM_PLAN_CHANGE_JOB_NAME`) — every live account takes the organization's stop, no pick; `keptChannelAccountPublicIds` stays in the job schema, written `null`, ignored (AS-BUILT R3) |
| WC-6 | CHANGED | repair stops that should have been lifted (plan-stop backup); in release 1 it also releases the accounts the old account cap holds | every 15 minutes (unchanged) | account stops, lanes | retried; safe to repeat (one task per organization per run) | nobody (accounts simply resume) | `background.held-accounts-released` | D14, D27 | R2 part: the repair SQL wakes only accounts with no plan stop; `plan_downgrade` release is R7 (AS-BUILT R2); R2 part: the repair SQL wakes only accounts with no plan stop (AS-BUILT R2); R7 part: `repair-plan-stops` (queue `instagram-sending-repair`, every 15 min) lists the `plan_ended` holders, then the `plan_downgrade` ones (each reason its own keyset pages, one budget), and adds one `plan-change` (`backup`) task per organization on `instagram-database-tasks` (AS-BUILT R7) |
| WC-7 | CHANGED | give up on a send waiting more than 7 days | when a send has waited 7 days (unchanged) | waiting sends | retried | the owner-problem email when due (unchanged) | `data.history-values-kept` | D21 | R2 part: a wait past 7 days under a plan stop ends `expired`; the watch reads any plan stop as endless (AS-BUILT R2); R3 part: `repair-expiry` — a wait behind a stored `plan_downgrade` ends `expired` too (AS-BUILT R3) |
| WC-8 | CHANGED | the weekly summary | weekly (unchanged) | notifications | retried; never doubled (unchanged) | members who opted in | `notifications.direct-message-limit-kind-removed` | D7, D9 | R2: the weekly summary's month line and its locale key gone (AS-BUILT R2) |
| WC-9 | REMOVED | sync the member count to Stripe as seats | after a member joins, leaves, is restored | Stripe subscription quantity | — | — | `background.seat-sync-removed` | `BRIEF.md:29`; D15 | removed (AS-BUILT R4) |
| WC-10 | REMOVED | hourly seat reconcile (already switched off) | hourly | Stripe subscription quantity | — | — | `background.seat-sync-removed` | D15 | removed (AS-BUILT R4) |
| WC-11 | CHANGED | the plan-state check (trial ending, grace ended, retired plan) | every 15 minutes (unchanged) | subscriptions, notifications | retried; never doubled (unchanged) | holders of subscription · manage (unchanged) | `background.trial-end-kept` | D6, D22 | R3 part: a move down it starts trims no account — the `plan-change` task holds none (AS-BUILT R3); R6 part: `check-subscription-plan-state` (queue `subscription-plan-state-check`) unchanged for trials — its trial-ending notices (`TRIAL_NOTICE_DAYS` [3, 1]) serve only a trial started before release 1 (AS-BUILT R6) |
| WC-13 | NEW — one-off | set every Stripe subscription billed for more than one seat to one seat, no proration | once, after the release-1 deploy (operations runs it, after a dry run) | Stripe subscription quantity | one failure is reported and the rest continue (exit 1 if any failed); safe to run again (a subscription at 1 is skipped) | operations (a report: subscription, old quantity, new quantity); Finance decides any credit | `background.stripe-quantity-reset` | D15 | `pnpm ops:stripe:quantity-reset [--apply]` (`src/scripts/ops/stripe-subscription-quantity-reset.ts`): dry run by default; `--apply` sets each Stripe subscription whose one item is above one seat to 1, no proration (its item, or every schedule phase), key `quantity-reset:<subscription id>`; a failure is reported and the rest continue, exit 1 (AS-BUILT R7) |

Kept unchanged in release 1 (D6): the end of a running trial from Stripe — the move to Free, the
trial-ending reminder 3 days and 1 day before — and the trial's plan change. Release 2 removes them.

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-3 | claim a send | refusal, lock, stop | refused at the monthly limit (holding the lane until the month turns), a short month lock, and the whole workspace stopped as `plan_limit` | counted, never refused or stopped for the month | `BRIEF.md:12` |
| WC-4 | the month wake | purpose, timing | lifts `plan_limit` stops when the month turns | lifts every remaining `plan_limit` stop at once (to drain what release 1 leaves); removed in release 2 | D12, D14 |
| WC-5 | apply a plan change | which accounts stop | a move down keeps the accounts the owner picked (up to the new cap) and stops the rest as `plan_downgrade`; a plan at its month limit stops as `plan_limit` | the plan's stop (if any) applies to every account alike; no pick, no `plan_downgrade`, no `plan_limit`; an old queued task with kept accounts is accepted and its list ignored | D13 |
| WC-6 | plan-stop repair | stops it repairs | `plan_ended` | release 1: `plan_ended` and `plan_downgrade` (the held accounts are released within 15 minutes of the deploy); release 2: `plan_ended` only | D12, D14, D27 |
| WC-7 | 7-day send expiry | reason written | `plan_limit` for a send the month limit held | never `plan_limit` | D21 |
| WC-8 | weekly summary | the DM line | "N of LIMIT DMs this month" | "N DMs this month so far" | D7, D9 |
| WC-11 | plan-state check | retired-plan move down | could trim accounts to the new cap | never trims accounts | D13 |

WC-12 (a one-off release of held accounts and lanes) was retired in planning: WC-4 and WC-6 do it (D27).
