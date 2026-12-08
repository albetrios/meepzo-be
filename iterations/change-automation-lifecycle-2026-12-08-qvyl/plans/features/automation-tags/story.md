Status: ready
Kind: screen
Depends on: none

## Stories
- As an automation builder I want my tags cleaned when I save so that " VIP " and "vip" never become two tags.

## Rules
- Trim, collapse spaces, drop case-only duplicates keeping the first spelling (`data.automation-tags-clean`).
- `when` = `sent`, default on read (`data.automation-tags-when`).

## Acceptance criteria
- AC-9: `[" VIP ", "vip", "new  lead"]` → `["VIP", "new lead"]` — intake-files/BRIEF.md:75
- AC-10: `steps.tags.when` accepts `sent` and defaults to `sent` — intake-files/BRIEF.md:76

## Work items
- `data.automation-tags-clean`, `data.automation-tags-when`
