# Step 4: sweeps that keep up at any scale

Status: ready
Kind: flow
Depends on: resume

## Stories
- As the platform I want expiry and comment checks to keep up with 10k accounts so that stale flows never resume.

## Rules
- `background.end-run`
- `background.expiry-keeps-up`
- `background.due-date-sweep`
- `background.flood-window`
- `background.unsend`
- `background.erased-skip`
- `background.dedupe-lock`
- `background.database-clock`
- `background.partition-safety`
- `background.cleanup-new-tables`
- `data.comment-check-due`
- `data.payload-retention`
- `data.partitions-ahead`
- `access.replay-operator-only`
- `notifications.default-part-alert`
- `quality.load-proof`

## Acceptance criteria
- see `BRIEF.md:103` (plans/acceptance.md)
- see `BRIEF.md:108` (plans/acceptance.md)

## Work items
- `background.end-run`
- `background.expiry-keeps-up`
- `background.due-date-sweep`
- `background.flood-window`
- `background.unsend`
- `background.erased-skip`
- `background.dedupe-lock`
- `background.database-clock`
- `background.partition-safety`
- `background.cleanup-new-tables`
- `data.comment-check-due`
- `data.payload-retention`
- `data.partitions-ahead`
- `access.replay-operator-only`
- `notifications.default-part-alert`
- `quality.load-proof`
