# Feature — no-dm-limit (jobs 1, 2)

Status: ready
Kind: module (backend only; no screen)
Depends on: plan-switches
ROUTE: R1 (tolerant plan reads, override rows), R2 (every reader of the DM limit goes)

## Stories

- As a creator I want my DMs never to stop mid-conversation because of a monthly count so that no follower is left
  without an answer.
- As an organization owner I want to see how many DMs went out this month, without a limit or a warning, so that I
  know my activity.
- As an automation editor I want going live and resuming to never fail for the month so that a launch is never
  blocked by a counter.

## Rules

- Nothing refuses, delays, holds or stops a send for the month: no lane, no retry, no background job, no broadcast,
  no go-live or resume (`operations.send-never-blocked-by-month`, `operations.go-live-no-month-check`,
  `operations.broadcast-send-no-month-check`).
- DMs are still counted on every send, in today's period, kept 13 months (`data.month-count-kept`).
- The usage read reports `used` and `resets_on` only (`operations.usage-read-used-only`).
- The 80 % and 100 % notices, their backup check and the kind `direct_message_limit` go; the type
  `billing.usage_threshold` and stored rows stay; the weekly summary says "N DMs"
  (`background.month-notices-removed`, `notifications.direct-message-limit-kind-removed`).
- Nothing writes `plan_limit` again; lanes still held by it are drained by the month wake, kept only for release 1
  (`data.history-values-kept`, `background.month-wake-drains`).
- Routes and jobs whose only gate was the month limit declare themselves open (`access.plan-gates-open`).
- Every reader goes before the key leaves stored plans: release 1 reads plans with or without the two limit keys and
  ignores them; release 2 strips them; overrides on the two keys are soft-deleted (`data.plan-limit-keys-tolerated`,
  `data.override-rows-removed-keys`, `quality.two-release-deploy`).
- Edits in Developer A's folders are the minimal ones listed in the route review (`quality.developer-a-minimal-edits`).

## Acceptance criteria

- AC-10 — No send, broadcast, retry, background job, go-live or resume is refused or held for a monthly DM count —
  intake-files/BRIEF.md:74
- AC-11 — DMs are still counted, in today's period, kept 13 months — intake-files/BRIEF.md:75, intake-files/BRIEF.md:55
- AC-12 — Go-live and resume never report `month_limit_reached` or `resets_on`; other checks unchanged —
  intake-files/BRIEF.md:17, intake-files/BRIEF.md:63
- AC-13 — A broadcast send is never refused with `message_month_limit_reached` — intake-files/BRIEF.md:12
- AC-14 — The usage read returns used and `resets_on` only, no limit, no "nearly" / "reached" — intake-files/BRIEF.md:76
- AC-15 — The dead notification kinds are removed per the owner's decisions; the weekly summary has no limit —
  intake-files/BRIEF.md:85
- AC-16 — Nothing is newly stopped for the month; `plan_limit` stays readable as history — intake-files/BRIEF.md:12
- AC-17 — Tolerant reads during the rollout: old and new code read every plan and override — intake-files/BRIEF.md:56
- AC-18 — Overrides on the two limit keys are soft-deleted and cannot be set again — intake-files/BRIEF.md:16

## Work items

- `operations.send-never-blocked-by-month`
- `operations.go-live-no-month-check`
- `operations.broadcast-send-no-month-check`
- `operations.usage-read-used-only`
- `data.month-count-kept`
- `data.plan-limit-keys-tolerated`
- `data.override-rows-removed-keys`
- `data.history-values-kept`
- `access.plan-gates-open`
- `background.month-notices-removed`
- `background.month-wake-drains`
- `notifications.direct-message-limit-kind-removed`
- `quality.two-release-deploy`
- `quality.developer-a-minimal-edits`
