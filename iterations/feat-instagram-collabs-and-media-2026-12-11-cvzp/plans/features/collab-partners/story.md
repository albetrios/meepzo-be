Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member building an automation I want to see which posts are collabs, and with whom, so that I pick the right post.

## Rules
- Partners only for posts we created; never for stories (`integrations.collaborators-read`).
- A missing permission or a Meta refusal gives `[]`, never an error (`access.collaborators-permission`).
- The connection says whether partners can be read (`has_collaborators_access`).

## Acceptance criteria
- The picker returns `collaborators[]`, and `[]` when Meta refuses — intake-files/BRIEF.md:69
- `pages_read_engagement` is optional; old connections still work — intake-files/BRIEF.md:70

## Work items
- `operations.picker-collaborators`, `integrations.collaborators-read`, `data.media-collaborators`, `access.collaborators-permission`, `integrations.owner-meta-test`
