Status: ready
Kind: screen
Depends on: filter-language

## Stories

- As a team member I want to filter contacts by a follower count range so that I can find larger or smaller accounts.
- As a team member I want tags to match any, all or none of the chosen tags so that I can include or exclude tagged people.

## Rules

- The followers range is inclusive; a contact whose followers are unknown never matches; a minimum above the maximum is refused (`operations.contact-list-filters`, `data.condition-tree`).
- The tag mode defaults to all — today's behaviour; any and none are added; a tag mode without tags is refused; segments already have any, all and none, and the list's tag filter now shares their definition (`operations.contact-list-filters`, `data.condition-tree`; AU-D8).

## Acceptance criteria

- AC-8 — `followers_min` / `followers_max` filter inclusively; unknown followers never match — intake-files/BRIEF.md:12
- AC-9 — `tags_match` all, any or none with `tags` filters the list; all by default — intake-files/BRIEF.md:13

## Work items

- `operations.contact-list-filters`
- `data.condition-tree`
