# Feature 5 — mention text re-read (U5)

Status: ready
Kind: flow
Depends on: mention-new-person

## Stories

- As a team member, I want a mention stored without its text to get it later so that the mention list has no blank
  rows.

## Rules

- At most 3 more reads, about 15 minutes, 2 hours and 24 hours after intake, within the 90-day keep; then the mention
  keeps no text (`background.mention-text-reread`).
- A re-read fills the text and the author, links an existing contact, but creates no contact and starts no run
  (`background.mention-text-reread`).
- A usage wait postpones a read without counting it; the reads run at the lowest priority, recorded against Meta usage
  (`quality.bounded-repairs`).
- Mentions stored before this change get the same reads; an erased person's mention is never refilled
  (`background.mention-text-reread`).
- The new mention fields come in forward migrations; row-level security as built (`quality.forward-migrations`,
  `quality.rls-unchanged`).

## Acceptance criteria

- AC-5.1 — A mention stored without text gets its text from a later repair read; the read starts no run and creates no
  contact — intake-files/BRIEF.md:70
- AC-5.2 — It is read at most the configured number of tries (3), spaced, then given up; a usage wait postpones a read
  without counting it — intake-files/BRIEF.md:70, intake-files/BRIEF.md:51
- AC-5.3 — Mentions stored before the change are re-read too; an erased person's mention is never refilled; another
  organization's mentions are untouched — intake-files/BRIEF.md:70, intake-files/BRIEF.md:58

## Work items

- `background.mention-text-reread`, `quality.bounded-repairs`, `quality.forward-migrations`, `quality.rls-unchanged`
