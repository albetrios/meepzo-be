# Acceptance — feat-automation-triggers-2026-12-09-kgvj

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| A-1 All 4 match modes work in matching, the go-live check and both keyword tests; existing automations match as before | `intake-files/BRIEF.md:78` | | |
| A-2 `dm_keyword` with `any` goes live and answers every DM with text, ranked below keyword matches | `intake-files/BRIEF.md:80` | | |
| A-3 Date windows on every trigger: no run before the start or after the end; the read shows the state | `intake-files/BRIEF.md:81` | | |
| A-4 `window_order`, `window_too_short`, `window_ended` block go-live for `between` and the active window | `intake-files/BRIEF.md:82` | | |
| A-5 `from_post` matches the picked post and newer, never older | `intake-files/BRIEF.md:83` | | |
| A-6 `ad_id: null` matches any ad for `ad_comment` and `ad_message`; a specific ad wins | `intake-files/BRIEF.md:84` | | |
| A-7 A boosted post's ad comment starts the comment automation targeting the post | `intake-files/BRIEF.md:85` | | |
| A-8 `POST /app/automations/keyword-test` answers like the saved test without saving | `intake-files/BRIEF.md:86` | | |
| A-9 The `keyword_shared` warning accounts for `keyword_match` | `intake-files/BRIEF.md:87` | | |
| A-10 A shared story in the DM starts a `story_repost` automation | `intake-files/BRIEF.md:88` | | |
| A-11 Ads, cards, quick replies, mark-seen, story repost off the untested lists; Live and mention stay | `intake-files/BRIEF.md:89` | | |
| A-12 Tests, `docs/routes.txt`, OpenAPI and locale keys updated | `intake-files/BRIEF.md:90` | | |
