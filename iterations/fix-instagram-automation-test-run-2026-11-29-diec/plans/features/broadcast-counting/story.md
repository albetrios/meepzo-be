# Broadcasts count every delivery and every reply

Status: ready
Kind: flow
Depends on: prompt-sending

## Stories
- As the owner I want a broadcast's numbers and its next message right even when a send was first unclear.
- As the owner I want replies and taps counted while automations are switched off.
- As the owner I never want a broadcast stuck in sending because one queue add was lost.

## Rules
- `background.proved-sent`
- `background.broadcast-on-skip`
- `background.audience-recovery`
- `quality.no-double-count`

## Acceptance criteria
- AC-8 N1: a DM proved sent after unknown counts for its broadcast, saves message 2, appears in the thread and in `dms_sent` — intake-files/BRIEF.md:100
- AC-10 N3: with automations off, a broadcast reply, tap and chat-open are counted — intake-files/BRIEF.md:102

## Work items
- `background.proved-sent`
- `background.broadcast-on-skip`
- `background.audience-recovery`
- `quality.no-double-count`
