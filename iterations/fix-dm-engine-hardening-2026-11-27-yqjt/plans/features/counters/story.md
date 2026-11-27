# Step 1: counts in the right period, without hot rows

Status: ready
Kind: flow
Depends on: see-it

## Stories
- As an owner I want my DM quota to reset with my billing period so that it matches what I pay for.
- As the platform I want counts that never deadlock so that intake stays fast during a viral post.

## Rules
- `data.quota-period`
- `data.quota-cutover`
- `data.count-deltas`
- `operations.resets-on-period`
- `operations.segment-count-stale`
- `integrations.stripe-period-roll-forward`
- `integrations.meta-usage-meter`
- `integrations.meta-top-caller-brake`
- `notifications.period-notice-once`
- `background.fold-duty`

## Acceptance criteria
- see `BRIEF.md:102` (plans/acceptance.md)
- see `BRIEF.md:109` (plans/acceptance.md)
- see `BRIEF.md:110` (plans/acceptance.md)

## Work items
- `data.quota-period`
- `data.quota-cutover`
- `data.count-deltas`
- `operations.resets-on-period`
- `operations.segment-count-stale`
- `integrations.stripe-period-roll-forward`
- `integrations.meta-usage-meter`
- `integrations.meta-top-caller-brake`
- `notifications.period-notice-once`
- `background.fold-duty`
