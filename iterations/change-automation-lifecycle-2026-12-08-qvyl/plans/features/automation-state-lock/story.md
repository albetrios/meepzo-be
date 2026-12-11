Status: ready
Kind: screen
Depends on: newest-wins (same go-live code path)

## Stories
- As an automation builder I want a double click on go-live or pause to be refused for a few seconds so that an automation never flips twice by accident.

## Rules
- A real status change by go-live or pause records when it happened (`data.automation-state-changed-at`).
- Within 10 s another real status change is refused with the seconds left; a repeat that changes nothing succeeds (`operations.state-change-lock`).
- The database clock, under the row lock (`quality.lock-database-clock`).

## Acceptance criteria
- AC-5: go-live then pause within 10 s → 409 `automation_recently_changed` with `retry_after_seconds` ≥ 1; after 10 s it succeeds; a no-op repeat → 200 — intake-files/BRIEF.md:70

## Work items
- `data.automation-state-changed-at`, `operations.state-change-lock`, `quality.lock-database-clock`
