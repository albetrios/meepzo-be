Status: ready
Kind: screen
Depends on: none

## Stories
- As an automation builder I want to choose exact, contains, similar or any so that the automation answers only the messages I mean.
- As a builder I want "any" on a DM keyword automation so that every DM gets an answer without listing words.

## Rules
- Modes and backfill (`data.keyword-match`, `operations.keyword-match-modes`)
- Keyword match before any, then newest (`operations.clash-ranking`)
- The clash warning reads the mode (`operations.clash-warning-by-mode`)

## Acceptance criteria
- All 4 match modes work in matching, the go-live check and both keyword tests; existing automations match as before — intake-files/BRIEF.md:78
- `dm_keyword` with `any` goes live and answers every DM with text, ranked below keyword matches — intake-files/BRIEF.md:80
- The `keyword_shared` warning accounts for `keyword_match` — intake-files/BRIEF.md:87

## Work items
- `data.keyword-match`, `operations.keyword-match-modes`, `operations.clash-ranking`, `operations.clash-warning-by-mode`, `quality.backward-compatible`, `quality.hot-path-cost`
