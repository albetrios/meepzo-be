Status: ready
Kind: screen
Depends on: collab-partners

## Stories
- As a team member I want to see collab posts another creator owns, greyed out, so that I know why I can't automate them.

## Rules
- Never automatable: `is_automatable: false`, `not_automatable_reason: not_owner` (`operations.collaborative-media-list`).
- Live from Meta, nothing stored (`integrations.collaborative-media-read`).

## Acceptance criteria
- `GET …/collaborative-media` lists other creators' collab posts as not automatable — intake-files/BRIEF.md:71

## Work items
- `operations.collaborative-media-list`, `integrations.collaborative-media-read`, `access.unchanged-gates`
