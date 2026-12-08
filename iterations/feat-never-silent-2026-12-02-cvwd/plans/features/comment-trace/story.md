Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want to see why a comment did or did not get a DM so that I can fix the automation instead of guessing.
- As a team member I want one contact's recent traces so that I can answer "I commented and got nothing".

## Rules
- Built only from stored rows; past 90 days it says so (`data.trace-from-records`).
- A comment no automation matched is recorded so the trace can say it (`data.no-match-log`).

## Acceptance criteria
- AC-1, AC-2, AC-3 — intake-files/BRIEF.md:36–38

## Work items
- `operations.comment-trace`, `operations.contact-trace`, `data.trace-from-records`, `data.no-match-log`, `access.trace-scope`
