# Feature — no-account-cap (job 3)

Status: ready
Kind: module (backend only; no screen)
Depends on: no-dm-limit
ROUTE: R3

## Stories

- As a creator on any plan I want to connect as many Instagram accounts as I run so that I never have to choose which
  account to drop.
- As an organization owner moving to a cheaper plan I want every account to keep working so that I am not asked
  which accounts to keep.

## Rules

- Connecting is never refused for a count; no answer reports `plan_room` or `is_in_plan`
  (`operations.connect-no-account-cap`).
- Changing plan takes no account picker; a move down holds no account for a count and still turns off the features
  the new plan lacks (`operations.change-plan-no-picker`).
- The "activate this held account" action goes (`operations.activate-route-removed`).
- `keep_channel_account_ids` is accepted and ignored for one release; a plan change queued with it still runs
  (`quality.removed-request-fields-ignored`).
- Nothing writes `plan_downgrade` again; it stays readable as history (`data.history-values-kept`).
- Connecting declares itself open once the account cap is gone (`access.plan-gates-open`).
- The account limit key leaves every answer and every reader; stored plans keep it until release 2
  (`data.plan-limit-keys-tolerated`).
- The retired-plan notice is a different thing and stays (`notifications.plan-choice-required-kept`).

## Acceptance criteria

- AC-19 — Connecting is never refused for a count; no `plan_room`, no `is_in_plan` — intake-files/BRIEF.md:77,
  intake-files/BRIEF.md:19
- AC-20 — Changing plan takes no picker; `keep_channel_account_ids` is accepted and ignored —
  intake-files/BRIEF.md:77, intake-files/BRIEF.md:20
- AC-21 — A move down holds no account for a count; features the new plan lacks still turn off —
  intake-files/BRIEF.md:20
- AC-22 — The "activate this held account" action is gone — plans/decisions.md D13
- AC-23 — A plan change queued by the old code with kept accounts still runs, ignoring the list —
  plans/decisions.md D12, D13
- AC-24 — Account statuses and the token check are unchanged — intake-files/BRIEF.md:64
- AC-25 — `billing.plan_choice_required` is unchanged — intake-files/BRIEF.md:47, plans/decisions.md D22

## Work items

- `operations.connect-no-account-cap`
- `operations.change-plan-no-picker`
- `operations.activate-route-removed`
- `quality.removed-request-fields-ignored`
- `data.history-values-kept`
- `data.plan-limit-keys-tolerated`
- `access.plan-gates-open`
- `notifications.plan-choice-required-kept`
