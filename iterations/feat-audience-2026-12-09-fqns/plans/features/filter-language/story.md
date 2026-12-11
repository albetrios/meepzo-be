Status: ready
Kind: screen
Depends on: none

## Stories

- As a team member I want every Audience filter chip to mean the same thing on the live contact list and in a saved segment so that what I see is what a broadcast reaches.
- As a team member I want to send the screen's chips to the contact list as one condition tree, alongside the filters that already exist, so that any combination of chips works on the list.
- As an Owner, Admin or Editor I want "select all matching" to act on exactly the contacts the list shows so that a bulk action never touches more people than I chose.

## Rules

- One condition tree of 21 fields; the list takes it as URL-encoded JSON of at most 4,000 characters, and every existing list filter keeps working and combines with it (`data.condition-tree`, `operations.contact-list-filters`; AU-D6, AU-D8, AU-A10).
- One definition per filter, shared by the list, segments, broadcasts, the bulk actions and the export; each flat filter is proved to select exactly what it selects today (`quality.one-filter-definition`; AU-A1).
- Under a tree the list shows everyone who matches — no opted-out, paused or recent-broadcast exclusion; broadcasts keep their own exclusions (`operations.contact-list-filters`; AU-D7).
- An unknown field or key is refused; a stored tree is read again strictly before it is used and never matches everyone — the send is refused, the audience build cancels the broadcast `audience_invalid` (`quality.condition-unknown-field-guard`, `operations.broadcast-send-tree-check`, `data.broadcast-cancel-reasons`, `background.broadcast-audience-build`; AU-A2, AU-A12).
- A bulk action keeps the request's filter verbatim and reads it again at every piece; a filter that no longer reads ends the action failed, never wider (`operations.contact-bulk-filter`, `data.contact-bulk-selection`, `background.contact-bulk-action`; AU-D9, AU-A6, AU-A25).
- The bulk tag action keeps its four actions and its effects while its filter handling changes (`quality.bulk-tag-unchanged`).
- The tree stays open for the other developer's "clicked a link" field (`data.condition-tree`; BRIEF.md:40).

## Acceptance criteria

- AC-1 — the same tree selects the same contacts on the list and as a saved segment, for every field — intake-files/BRIEF.md:44
- AC-2 — the tree reaches the list as URL-encoded JSON of at most 4,000 characters; bad trees are refused; existing filters combine with it — intake-files/BRIEF.md:7
- AC-3 — under a tree the list includes opted-out, paused and recently broadcast contacts — intake-files/BRIEF.md:7
- AC-4 — "select all matching" acts on exactly the listed set; an unreadable stored filter fails, never widens — intake-files/BRIEF.md:44
- AC-23 — a stored tree never matches everyone — intake-files/BRIEF.md:34
- AC-24 — the "clicked a link" field fits without a breaking change — intake-files/BRIEF.md:7

## Work items

- `data.condition-tree`
- `data.contact-bulk-selection`
- `data.broadcast-cancel-reasons`
- `operations.contact-list-filters`
- `operations.contact-bulk-filter`
- `operations.broadcast-send-tree-check`
- `background.contact-bulk-action`
- `background.broadcast-audience-build`
- `quality.one-filter-definition`
- `quality.condition-unknown-field-guard`
- `quality.bulk-tag-unchanged`
