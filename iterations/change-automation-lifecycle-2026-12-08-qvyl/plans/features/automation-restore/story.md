Status: ready
Kind: screen
Depends on: none

## Stories
- As an automation builder I want to undo a delete so that a mistake costs nothing.

## Rules
- Draft stays draft; live or paused comes back paused; never live (`operations.restore-automation`).
- Works until the 180-day purge; clears the delete reason and note (`data.automation-restore`, `operations.delete-reason-optional`).
- Same permission as delete, own organization only (`access.restore-automation`); audited; idempotent (`quality.restore-audit`, `quality.restore-idempotent`).

## Acceptance criteria
- AC-1: delete then restore → 200; live comes back paused, draft comes back draft — intake-files/BRIEF.md:66
- AC-2: not deleted, purged, or another organization's → 404 `automation_not_found` — intake-files/BRIEF.md:67
- AC-3: a taken ref code → a free one and `ref_code_changed` — intake-files/BRIEF.md:68
- AC-4: a restored automation cannot skip the go-live checks — intake-files/BRIEF.md:69

## Work items
- `data.automation-restore`, `operations.restore-automation`, `operations.delete-reason-optional`, `access.restore-automation`, `quality.restore-audit`, `quality.restore-idempotent`
