# health-problems

Status: ready
Kind: screen
Depends on: automation-outcomes

## Stories

- As an owner I want each automation to say healthy, degraded or stopped and why, so that I know where to look first.
- As an owner, admin or editor I want one alert when something breaks, and another only if it breaks again, so that I hear before my customers do.

## Rules

- A status follows the open problems, never set by hand (data.health-state).
- One alert per episode; none where a check already notified (notifications.health-alerts).

## Acceptance criteria

- Status changes with a reason and back to healthy — BRIEF.md:63 (AC-2).
- One alert per new problem, a repeat only when it returns — BRIEF.md:69 (AC-5).

## Work items

- data.health-problems, data.health-state, operations.automation-health, operations.problem-list, background.health-evaluation, background.retention, notifications.health-alerts, access.health-reads, quality.no-edit-conflicts, quality.no-personal-data, quality.rls
