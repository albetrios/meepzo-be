Status: ready
Kind: screen
Depends on: none

## Stories
- As a creator I want the hello to wait a moment so that the automation feels less robotic.

## Rules
- now / 30–90 s / 5 min, added to the account's extra delay (`operations.hello-wait`, `background.hello-wait-timing`)

## Acceptance criteria
- `human` and `slow` delay the hello by 30–90 s and 5 min; `now` and absent change nothing — intake-files/BRIEF.md:88

## Work items
- `operations.hello-wait`, `background.hello-wait-timing`
