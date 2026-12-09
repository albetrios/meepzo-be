Status: ready
Kind: screen
Depends on: keyword-match-modes

## Stories
- As a builder I want to test my keywords before saving so that I see what will match while I type.

## Rules
- Same gate, limits and scoping as the saved test; no writes (`access.keyword-test`, `operations.draft-keyword-test`)

## Acceptance criteria
- `POST /app/automations/keyword-test` answers like the saved test without saving — intake-files/BRIEF.md:86

## Work items
- `access.keyword-test`, `operations.draft-keyword-test`
