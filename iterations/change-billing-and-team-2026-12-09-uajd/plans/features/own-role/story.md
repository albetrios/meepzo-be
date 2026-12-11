Status: ready
Kind: screen
Depends on: none

## Stories
- As a workspace owner I want members unable to raise their own role so that only someone else can grant it.

## Rules
- A member's own role list cannot change through their own request; the owner's extra roles are the exception (`access.own-role-fixed`).

## Acceptance criteria
- AC-9 — `intake-files/BRIEF.md` Acceptance criterion 7.

## Work items
- `access.own-role-fixed`
