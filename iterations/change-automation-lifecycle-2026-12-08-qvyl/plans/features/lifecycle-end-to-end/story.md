Status: ready
Kind: flow
Depends on: newest-wins, automation-state-lock, automation-restore, public-reply-no-cap, automation-tags, automation-duplicate

## Stories
- As an automation builder I want delete → restore → go live → pause → duplicate to behave as one consistent lifecycle.

## Rules
- Docs, routes catalog, OpenAPI and locales move with every change (`quality.docs-and-locales`).

## Acceptance criteria
- AC-12: DELETE text no longer says "cannot be restored"; the 20 % skip is documented — intake-files/BRIEF.md:78
- AC-13: tests, `docs/routes.txt`, OpenAPI copy and locale keys (en + es) updated — intake-files/BRIEF.md:79

## Work items
- `quality.docs-and-locales`
