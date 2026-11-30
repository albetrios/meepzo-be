# Feature 7 — paced live reads (U9)

Status: ready
Kind: screen
Depends on: none

## Stories

- As an owner, I want browsing the post, story and tagged-media pickers to respect Meta's pace so that heavy browsing
  cannot slow the DMs my automations send.

## Rules

- Routes 13, 14 and 181 record Meta's usage from every answer and check the account's pace before each page
  (`integrations.live-read-pace`).
- At the wait level the read makes no Meta call and answers busy with a time to retry — never a server error; a failed
  usage reading lets the read go on (`quality.pace-fails-soft`).
- The answers' shapes stay as built (`quality.additive-api`).

## Acceptance criteria

- AC-7.1 — Route 181 and the post and story pickers record Meta usage from Meta's answers — intake-files/BRIEF.md:73
- AC-7.2 — When the pace says wait, the read makes no Meta call and answers with a retry-after, never a server error — intake-files/BRIEF.md:73, intake-files/BRIEF.md:56
- AC-7.3 — A usage reading that fails still answers the page — intake-files/BRIEF.md:56

## Work items

- `integrations.live-read-pace`, `quality.pace-fails-soft`, `quality.additive-api`
