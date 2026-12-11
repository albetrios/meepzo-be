Status: ready
Kind: flow
Depends on: filter-language, in-a-flow, chat-filters, broadcast-skip, followers-and-tag-modes, engagement-counts, segment-permissions, bulk-delete, csv-export, custom-properties, you-follow-them

## Stories

- As an Owner I want the Audience screen's whole path to hold together — properties set, chips filtering the list, the same tree saved as a segment, a broadcast that skips people in a flow, an export and bulk actions by the same filter — so that every step acts on the same people.
- As the owner of this branch I want each work item's own tests named and run after my yes, and the route catalog, the OpenAPI description and the translations kept in step, so that the shared branch stays clean for both developers.

## Rules

- One account end to end: the list's total under a tree equals the segment's audience count plus the broadcast exclusions; `skipped_in_automation` is its in-flow part; "add a tag to all matching" touches exactly the listed set; a broadcast sent now skips the in-flow contact and its numbers equal the preview; an export of the same filter has exactly the listed rows; a bulk delete by the filter erases them and leaves the tag counts right; a Viewer reads the segment (`quality.one-filter-definition`).
- The erase clears "followed by the account" and her property values (`data.contact-erasure`).
- Nothing changes in the sending lane, the automation areas or the automation validator; the other developer's areas are read or joined only, except AU-D23's profile field — checked at the Close (`quality.sending-lane-untouched`).
- Tests are named and run per work item after the owner's yes; the Close gates are asked the same way (`quality.tests-per-row`; AU-D5).
- Every route keeps the API contract; the route catalog, OpenAPI and locale keys (English and Spanish) are updated (`quality.catalog-and-locales`).

## Acceptance criteria

- AC-1 — one tree selects the same contacts on the list and as a segment, end to end — intake-files/BRIEF.md:44
- AC-4 — bulk actions and the export act on exactly the listed set — intake-files/BRIEF.md:44
- AC-10 — the broadcast skips the in-flow contact and its numbers equal the preview — intake-files/BRIEF.md:47
- AC-14 — the bulk delete by filter erases the listed contacts and keeps the tag counts right — intake-files/BRIEF.md:49
- AC-16 — the export of the same filter has exactly the listed rows — intake-files/BRIEF.md:50
- AC-18 — properties set and filtered end to end — intake-files/BRIEF.md:52
- AC-20 — the other developer's areas and the automation validator are unchanged — intake-files/BRIEF.md:61
- AC-22 — every new and changed route keeps the API contract — intake-files/BRIEF.md:39
- AC-25 — tests, the route catalog and locale keys are updated; only the named tests run; the Close gates pass — intake-files/BRIEF.md:54

## Work items

- `quality.tests-per-row`
- `quality.catalog-and-locales`
- `quality.one-filter-definition`
- `quality.sending-lane-untouched`
- `data.contact-erasure`
