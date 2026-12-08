Status: ready
Kind: screen
Depends on: none

## Stories
- As an automation builder I want to give a copy its own public reply lines so that Instagram never sees the same replies twice.

## Rules
- Optional new lines replace the copied ones; validated like a save (`operations.duplicate-fresh-lines`).

## Acceptance criteria
- AC-11: with `public_reply_texts` the copy stores them; without, the source's lines — intake-files/BRIEF.md:77

## Work items
- `operations.duplicate-fresh-lines`
