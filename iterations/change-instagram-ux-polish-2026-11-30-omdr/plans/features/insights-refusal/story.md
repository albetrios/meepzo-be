# Feature 2 — insights refusal and reconnect (U2)

Status: ready
Kind: screen
Depends on: none

## Stories

- As an owner whose account Meta refused the insights permission, I want the insights screens to ask me to reconnect
  so that I am not left looking at an empty chart.
- As an owner who reconnects with the permission granted, I want insights back without anything else to do.

## Rules

- Only a permission refusal that is not a token expiry is recorded, on the account's own permission list; a repeat
  changes nothing (`data.insights-refusal`).
- Route 153 then names `insights` as needing a reconnect, its answer's shape unchanged (`access.insights-reconnect`,
  `quality.additive-api`).
- The hourly snapshot sweep stops tasking a refused account until a reconnect grants the permission
  (`access.insights-reconnect`).
- A reconnect lets the new login's permissions stand: granted clears the refusal, not granted keeps it
  (`data.insights-refusal`).
- Only Meta's token expiry (190) breaks the whole account, as today (`access.insights-reconnect`).
- Another organization's accounts are never touched (`quality.rls-unchanged`).

## Acceptance criteria

- AC-2.1 — After Meta refuses `instagram_manage_insights` (not code 190), the refusal is recorded once and route 153
  reports `insights` as needing a reconnect — intake-files/BRIEF.md:64
- AC-2.2 — The hourly sweep no longer tasks that account — intake-files/BRIEF.md:64
- AC-2.3 — A reconnect with the permission clears it and route 153 allows `insights` again; a reconnect without it
  still says reconnect — intake-files/BRIEF.md:64, intake-files/BRIEF.md:49
- AC-2.4 — Meta's code 190 still breaks the whole account; another organization's account is untouched — intake-files/BRIEF.md:49

## Work items

- `data.insights-refusal`, `access.insights-reconnect`, `quality.additive-api`, `quality.rls-unchanged`
