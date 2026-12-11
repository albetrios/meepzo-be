Status: ready
Kind: screen
Depends on: filter-language

## Stories

- As a team member I want to filter the Audience by "in a flow" and see which automation each contact is in so that I don't interrupt people in the middle of an automation.
- As an Owner, Admin or Editor I want "in a flow" as a segment condition so that I can save that audience and count it.

## Rules

- "In a flow" means she holds any open run, read from the existing open-run record; no new check (`operations.contact-list-filters`, `data.condition-tree`; BRIEF.md:35).
- `current_automation` is the automation of her newest open run, on the list and the detail, or nothing without one (`operations.contact-current-automation`; AU-A4).
- Segments accept `in_automation`; their audience count and its cache stay right for trees that use it (`data.condition-tree`).

## Acceptance criteria

- AC-5 — `is_in_automation` filters by "holds an open run"; contacts carry `current_automation`; segments accept `in_automation` — intake-files/BRIEF.md:8
- AC-7 — segments with `in_automation` count right, cache included — intake-files/BRIEF.md:46

## Work items

- `operations.contact-list-filters`
- `operations.contact-current-automation`
- `data.condition-tree`
