# Step 2: every DM once, or a duplicate caught

Status: ready
Kind: flow
Depends on: counters

## Stories
- As a person messaging a business I want one opening DM, never two.
- As the team I want every duplicate counted and alerted so that a rare one never goes unseen.

## Rules
- `background.send-fence`
- `background.facts-unfenced`
- `background.duplicate-nets`
- `background.settle-by-facts`
- `background.drain`
- `data.attempt-facts`
- `data.held-echoes`
- `files.attachment-before-claim`
- `integrations.meta-private-reply-unknown`
- `notifications.duplicate-alert`
- `quality.incompatible-release`
- `quality.duplicate-detected`

## Acceptance criteria
- see `BRIEF.md:100` (plans/acceptance.md)
- see `BRIEF.md:105` (plans/acceptance.md)
- see `BRIEF.md:106` (plans/acceptance.md)

## Work items
- `background.send-fence`
- `background.facts-unfenced`
- `background.duplicate-nets`
- `background.settle-by-facts`
- `background.drain`
- `data.attempt-facts`
- `data.held-echoes`
- `files.attachment-before-claim`
- `integrations.meta-private-reply-unknown`
- `notifications.duplicate-alert`
- `quality.incompatible-release`
- `quality.duplicate-detected`
