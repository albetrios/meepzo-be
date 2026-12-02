Status: ready
Kind: flow
Depends on: comment-trace

## Stories
- As an owner I want to be told when Meta's Business Agent or another app owns my conversations so that I know why DMs stopped.

## Rules
- Only what Instagram sends is recorded (N-D8); 2534037 is its own reason, counted once (`data.routing-reason`); one alert per episode (`background.routing-problem`).

## Acceptance criteria
- AC-5, AC-6 — intake-files/BRIEF.md:40–41

## Work items
- `data.routing-reason`, `data.handoff-facts`, `background.routing-problem`, `notifications.routing-alert`, `integrations.routing-webhooks`, `operations.routing-visible`, `data.one-reason-vocabulary`
