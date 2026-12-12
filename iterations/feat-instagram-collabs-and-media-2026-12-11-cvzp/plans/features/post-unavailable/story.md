Status: ready
Kind: flow
Depends on: collab-partners

## Stories
- As a team I want to be told when the post an automation answers was deleted so that I pick another post or pause it.

## Rules
- Only the missed-comment check marks a post gone; a gone post is re-read every 6 hours (`background.post-unavailable-fact`, `background.gone-post-backoff`).
- Degrades, never stops; resolves on its own; one notice per episode (`notifications.post-unavailable`).

## Acceptance criteria
- A deleted targeted post raises `post_unavailable` on its live automations, and it resolves — intake-files/BRIEF.md:75

## Work items
- `data.media-unavailable`, `data.health-kind`, `background.post-unavailable-fact`, `background.gone-post-backoff`, `background.fail-open`, `notifications.post-unavailable`, `integrations.meta-not-found`
