Status: ready
Kind: screen
Depends on: keyword-match-modes

## Stories
- As a builder I want "this post and every newer one" so that new posts are covered without editing the automation.
- As a builder I want "any ad" so that one automation answers all my ads, and a boosted post's ad comments are answered like the post's.

## Rules
- `from_post` (`data.from-post-target`, `operations.from-post`)
- Any ad (`data.any-ad`, `operations.any-ad`); boosted post (`integrations.boosted-post`)

## Acceptance criteria
- `from_post` matches the picked post and newer posts, never older ones — intake-files/BRIEF.md:83
- `ad_id: null` matches any ad for `ad_comment` and `ad_message`; a specific ad wins over it — intake-files/BRIEF.md:84
- A comment on a boosted post's ad starts the comment automation that targets the post — intake-files/BRIEF.md:85

## Work items
- `data.from-post-target`, `operations.from-post`, `data.any-ad`, `operations.any-ad`, `integrations.boosted-post`
