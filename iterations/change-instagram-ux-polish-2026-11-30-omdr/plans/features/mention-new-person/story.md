# Feature 4 — a mention from a new person (U4)

Status: ready
Kind: flow
Depends on: none

## Stories

- As an owner with a `mention` automation, I want a mention from someone who never wrote to us to start it so that
  the automation does not look broken for new people.
- As a team member, I want that person to appear once in our contacts so that her mentions and messages stay together.

## Rules

- The author's Instagram user id is read with the mention; with it, one contact — existing or new — is linked; without
  it, the mention is stored as today with no new contact (`data.mention-contact`).
- Exactly one contact per person, also under concurrent events (`quality.one-contact-per-mention`).
- Her "came in via" is written by her first run only (`data.mention-contact`, [U-D19](../../decisions.md)).
- The run follows today's rules: the trigger gated by owner test EO1; a caption mention needs her open 24-hour window
  and a mention opens none; a comment mention takes the private reply (`operations.mention-run-new-person`).
- Another organization's contacts are never touched (`quality.rls-unchanged`).

## Acceptance criteria

- AC-4.1 — A mention from a person who is not a contact creates one contact — one also under two concurrent events —
  and starts the `mention` automation when the trigger's gate is open (a comment mention) — intake-files/BRIEF.md:68, intake-files/BRIEF.md:53
- AC-4.2 — A caption mention from a new person starts no message (no open window); a mention without the author's id is
  stored as today, with no contact — intake-files/BRIEF.md:68
- AC-4.3 — The new contact's "came in via" is empty until her first run writes it — intake-files/BRIEF.md:53

## Work items

- `data.mention-contact`, `operations.mention-run-new-person`, `quality.one-contact-per-mention`,
  `quality.rls-unchanged`
