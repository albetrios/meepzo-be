Status: ready
Kind: flow
Depends on: message-versions, no-reply-condition

## Stories
- As a creator I want broadcast messages with versions so that I can A/B test a broadcast per recipient.

## Rules
- One draw per recipient, used for every message; fewer versions → version 1 (`operations.broadcast-versions`, M-D21)

## Acceptance criteria
- A broadcast message with versions sends one version per recipient; Developer B told of the recipient change — intake-files/BRIEF.md:83

## Work items
- `operations.broadcast-versions`, `data.run-version-draw`
