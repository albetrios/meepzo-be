Status: ready
Kind: screen
Depends on: message-versions

## Stories
- As a creator I want a follow-up to go only if they didn't answer so that I don't nag people who already replied.

## Rules
- A reply = a DM, story reply or tap; reactions and "seen" don't count (`background.replied-skip`, M-D9)
- Not allowed on the first message (`operations.no-reply-condition`); a skip moves on, never ends the run (`data.replied-reason`)

## Acceptance criteria
- Skipped `replied` after her DM or tap, sent when she stayed silent; a reaction does not skip; refused on the first message — intake-files/BRIEF.md:86

## Work items
- `operations.no-reply-condition`, `background.replied-skip`, `data.replied-reason`
