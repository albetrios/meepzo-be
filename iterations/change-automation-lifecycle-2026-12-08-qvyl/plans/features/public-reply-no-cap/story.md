Status: ready
Kind: screen
Depends on: none

## Stories
- As a high-volume account I want "no cap" on an automation's public replies so that busy posts are answered without waiting hours.

## Rules
- `0` = no per-automation cap (`data.public-reply-hour-limit-no-cap`); the account gap and the 80 % slow-down stay (`background.reply-pacing-no-cap`, `integrations.meta-reply-limits`).
- The ≥ 3 lines rule stays; the 20 % random skip is documented (`quality.reply-like-person-docs`).

## Acceptance criteria
- AC-8: `public_reply_hour_limit: 0` saves; no per-automation box, the 20 s gap kept — intake-files/BRIEF.md:74

## Work items
- `data.public-reply-hour-limit-no-cap`, `background.reply-pacing-no-cap`, `integrations.meta-reply-limits`, `quality.reply-like-person-docs`
