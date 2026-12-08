# Step 3: nothing stays stuck

Status: ready
Kind: flow
Depends on: fence

## Stories
- As an owner I want a broadcast or bulk action to always finish so that nothing sits half-done.

## Rules
- `background.resume-duties`
- `data.bulk-action-row`
- `data.broadcast-cursor`
- `operations.bulk-action-resumable`
- `background.organization-first`
- `quality.enqueue-backed`

## Acceptance criteria
- see `BRIEF.md:107` (plans/acceptance.md)

## Work items
- `background.resume-duties`
- `data.bulk-action-row`
- `data.broadcast-cursor`
- `operations.bulk-action-resumable`
- `background.organization-first`
- `quality.enqueue-backed`
