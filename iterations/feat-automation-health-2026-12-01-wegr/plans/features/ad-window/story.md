# ad-window

Status: ready
Kind: screen
Depends on: none

## Stories

- As an owner running Click-to-Direct ads I want automations to follow up for up to 7 days, as Meta allows, so that ad leads are not lost after 24 hours.

## Rules

- One window rule everywhere (quality.one-window-rule).
- Only the standard window; comment rules unchanged.

## Acceptance criteria

- An ad-started conversation stays open up to 7 days; others 24 h — BRIEF.md:71 (AC-6).

## Work items

- data.ad-conversation-start, operations.ad-window, integrations.meta-window, quality.one-window-rule
