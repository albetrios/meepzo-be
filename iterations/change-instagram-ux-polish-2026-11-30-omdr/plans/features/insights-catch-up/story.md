# Feature 3 — insights catch-up (U3)

Status: ready
Kind: flow
Depends on: insights-refusal

## Stories

- As an owner, I want a day Meta was down or busy to be filled in later so that my account chart has no holes.
- As an owner, I want a day Meta can no longer give to show "no data" so that a gap is never mistaken for zero.

## Rules

- The account's missed days within the 7 ended days before today are read on a later day, after its first snapshot
  only, each at most once a day (`background.insights-catch-up`).
- A day Meta answers with no numbers stores nothing and shows "no data"; a post's missed day stays "no data"
  (`background.insights-catch-up`).
- The catch-up runs at the lowest priority, records its Meta usage and stops at 80 % (`quality.bounded-repairs`).
- A refused account is not read at all (`access.insights-reconnect`).

## Acceptance criteria

- AC-3.1 — A day the account's snapshot failed is read on a later day's sweep and the chart's day is filled — intake-files/BRIEF.md:66
- AC-3.2 — When Meta returns nothing for that day, nothing is stored and the day shows "no data"; a post's missed day
  shows "no data" — intake-files/BRIEF.md:66
- AC-3.3 — The catch-up stops at 80 % Meta usage, reads no day before the account's first snapshot or more than 7 ended
  days back, and tries a day at most once a day — intake-files/BRIEF.md:51

## Work items

- `background.insights-catch-up`, `quality.bounded-repairs`
