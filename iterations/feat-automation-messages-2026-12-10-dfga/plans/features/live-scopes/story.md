Status: ready
Kind: screen
Depends on: none

## Stories
- As a creator I want an automation for my next Live, or every Live, so that commenters get my link while I'm on air.

## Rules
- `any_live` (default, stored rows) or `next_live`, locked to the first Live after go-live (`operations.live-scopes`, `data.live-scopes`, M-D13, M-D16)
- No wait before the first DM of a Live run (`integrations.live-private-reply-rule`, M-D12); Live replies after the Live end through the existing watch (`background.live-end-reuse`, M-D17)
- Live comments leave the untested list (`integrations.untested-lists`); "they follow you" is out (`integrations.no-follow-event`)

## Acceptance criteria
- `any_live` and `next_live` match as described; existing Live automations keep matching; a wait before the first DM is refused; a queued first reply after the Live ends is skipped `live_ended`; `live_comment` is off the untested list — intake-files/BRIEF.md:91

## Work items
- `operations.live-scopes`, `data.live-scopes`, `integrations.live-private-reply-rule`, `background.live-end-reuse`, `integrations.untested-lists`, `integrations.no-follow-event`
