# Feature — no-trial (job 7)

Status: ready
Kind: module (backend only; no screen)
Depends on: no-seats
ROUTE: R6

## Stories

- As the owner of FlowDM I want no paid trial offered any more so that plans are simple: Free, or pay.
- As an organization on a trial today I want it to end exactly as promised so that nothing changes under me.

## Rules

- Starting a subscription never starts a trial: no Stripe trial, no trial record (`operations.subscribe-no-trial`,
  `integrations.stripe-no-new-trial`, `data.trial-records-frozen`).
- `is_trial` is accepted and ignored for one release (`quality.removed-request-fields-ignored`).
- A subscription made without Stripe starts active and is audited as a plain start (`operations.subscribe-no-trial`).
- A trial that started before release 1 ends as today: reminders 3 days and 1 day before, the move to Free when
  unpaid, the move-down steps (`background.trial-end-kept`, `notifications.trial-ending-kept`).
- Release 2 removes the trial code and drops the trial records (`data.trial-records-frozen`).

## Acceptance criteria

- AC-31 — Starting a subscription takes no trial and writes no trial record; `is_trial` is accepted and ignored —
  intake-files/BRIEF.md:78, intake-files/BRIEF.md:27
- AC-32 — A subscription made without Stripe starts active and is audited as a plain start — plans/decisions.md D20
- AC-33 — Trials running at the deploy end exactly as today — plans/decisions.md D6
- AC-34 — After the last running trial ends, no trial record or trial-ending notification is created —
  intake-files/BRIEF.md:78

## Work items

- `operations.subscribe-no-trial`
- `integrations.stripe-no-new-trial`
- `data.trial-records-frozen`
- `background.trial-end-kept`
- `notifications.trial-ending-kept`
- `quality.removed-request-fields-ignored`
