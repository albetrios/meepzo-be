# automation-outcomes

Status: ready
Kind: screen
Depends on: none

## Stories

- As an owner I want to see, per automation, how many people were reached, skipped or failed and why, so that I can trust it is working.
- As a team member I want to look up one contact or one comment and see what each automation did with it, so that I can answer "why didn't I get the DM?".

## Rules

- Counts ride the source commit (quality.counts-in-commit).
- The lookup shows each source's window (operations.contact-lookup).

## Acceptance criteria

- The funnel survives after raw rows are dropped — BRIEF.md:61 (AC-1).
- The lookup lists every automation that considered her — BRIEF.md:66 (AC-3).

## Work items

- data.delivery-counts, operations.contact-lookup, operations.comment-lookup, background.outcome-counting, background.one-time-fill, quality.counts-in-commit, quality.contention
