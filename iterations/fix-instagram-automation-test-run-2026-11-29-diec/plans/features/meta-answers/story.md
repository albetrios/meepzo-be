# Every Meta answer is read by its real shape

Status: ready
Kind: flow
Depends on: none

## Stories
- As the team I want no false subscription alarm.
- As the team I want every Meta reader tested against Meta's real answer.

## Rules
- `background.subscription-check`
- `notifications.subscription-alarm-true`
- `integrations.subscribed-apps-shape`
- `integrations.mention-readers`
- `integrations.meta-fixtures`

## Acceptance criteria
- AC-4 T4: two 10-minute checks, no `webhook_subscription_lost`, no `POST subscribed_apps` — intake-files/BRIEF.md:96
- AC-18 N6: each listed reader has a fixture of Meta's documented answer; an undocumented field is marked unverified — intake-files/BRIEF.md:110

## Work items
- `background.subscription-check`
- `notifications.subscription-alarm-true`
- `integrations.subscribed-apps-shape`
- `integrations.mention-readers`
- `integrations.meta-fixtures`
