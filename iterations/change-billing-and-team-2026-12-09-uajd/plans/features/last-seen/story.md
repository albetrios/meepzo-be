Status: ready
Kind: screen
Depends on: none

## Stories
- As a workspace owner I want to see when each member was last active so that I can tidy up inactive members.

## Rules
- Written on sign-in refresh, at most once per five minutes (`data.user-last-active`, `quality.last-seen-throttle`).
- Seen only by members who can read the member list (`access.member-last-seen`).

## Acceptance criteria
- AC-10, AC-11 — `intake-files/BRIEF.md` Acceptance criterion 8.

## Work items
- `data.user-last-active`, `operations.member-last-seen`, `access.member-last-seen`, `quality.last-seen-throttle`
