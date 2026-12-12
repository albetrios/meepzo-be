Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want to filter the post picker to Reels or carousels so that I find the post faster.
- As a team member I want a carousel to show a picture so that I recognise it.

## Rules
- At most 3 Meta calls per filtered page; no matched post skipped; never more than `limit` (`quality.filter-call-cap`).

## Acceptance criteria
- `kind=reel` and `media_type=carousel_album` filter the picker; ≤ 3 Meta calls per page — intake-files/BRIEF.md:72
- Carousels show the first child's picture — intake-files/BRIEF.md:73

## Work items
- `operations.picker-filters`, `quality.filter-call-cap`, `operations.carousel-thumbnail`
