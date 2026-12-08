# Feature 6 — unconfirmed comment reply (U6)

Status: ready
Kind: screen
Depends on: none

## Stories

- As a team member, I want a public reply Meta did not answer to show as unconfirmed so that I neither think it is lost
  nor post it twice.
- As a team member, I want it to settle on its own to sent or not posted so that I know whether to reply again.

## Rules

- A reply sent with no answer from Meta is kept on the comment as unconfirmed; the comment shows it and the inbox can
  filter on it (`data.comment-reply-unconfirmed`, `operations.comment-reply-unconfirmed`).
- Another reply on that comment is refused while it is unconfirmed; the same request repeated answers as the first
  (`operations.comment-reply-unconfirmed`, `quality.reply-never-resent`).
- Up to 3 reads of the comment's replies over about 15 minutes settle it: found → sent, not found → back to its earlier
  state; Meta's failures are not counted, capped at one hour (`background.comment-reply-settle`,
  `quality.bounded-repairs`).
- Meepzo never re-sends the reply (`quality.reply-never-resent`).
- The new answer values and fields only add (`quality.additive-api`); the new refusal's message is a translation key
  (`quality.i18n-messages`).
- The new comment fields come in forward migrations; row-level security as built (`quality.forward-migrations`,
  `quality.rls-unchanged`).

## Acceptance criteria

- AC-6.1 — A public reply with no answer from Meta answers with the comment `unconfirmed`; the same request replayed
  answers the same, Meta called once — intake-files/BRIEF.md:71, intake-files/BRIEF.md:55
- AC-6.2 — A new reply on that comment is refused while it is unconfirmed, before any Meta call — intake-files/BRIEF.md:71
- AC-6.3 — After the next reads it settles: found → `sent` (the team's reply, with its sender); not found three times →
  not posted (`failed`), back to its earlier state; Meta down → not counted, settled within one hour; the comment gone →
  deleted; the reply is never re-sent — intake-files/BRIEF.md:71, intake-files/BRIEF.md:55
- AC-6.4 — The comment inbox shows `unconfirmed` with the reply's text and time and filters on it; another
  organization's comment is not found — intake-files/BRIEF.md:71

## Work items

- `data.comment-reply-unconfirmed`, `operations.comment-reply-unconfirmed`, `background.comment-reply-settle`,
  `quality.reply-never-resent`, `quality.bounded-repairs`, `quality.additive-api`, `quality.i18n-messages`,
  `quality.forward-migrations`, `quality.rls-unchanged`
