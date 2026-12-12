Status: ready
Kind: screen
Depends on: filter-language

## Stories

- As an Owner or Admin I want to delete many contacts at once — chosen ones, or all that match a filter — so that I can clean up an account's audience without deleting them one by one.

## Rules

- Each contact gets the same irreversible erasure as the single delete; her property values and "followed by the account" go too (`operations.contact-bulk-delete`, `data.contact-erasure`; AU-D15).
- It needs `contact:delete` — Owner and Admin (`access.contact-bulk-delete`).
- Up to 500 chosen contacts, or a filter (the list's, condition tree included) matching up to 100,000; contacts who arrive after the selection are never erased (`operations.contact-bulk-delete`, `data.contact-bulk-selection`; AU-A21).
- It runs in the background in pieces, lowers the tag counts by what each piece removed, skips contacts already erased, and is resumed if it stalls (`background.contact-bulk-action`, `data.contact-bulk-action-kinds`).
- It has its own route; the bulk tag action keeps its four actions and refuses a delete action (`quality.bulk-tag-unchanged`; AU-D15, BRIEF.md:37).
- One audit entry per request; an idempotency key is required (`operations.contact-bulk-delete`).

## Acceptance criteria

- AC-14 — bulk delete erases the chosen contacts exactly like the single delete, keeps the tag counts right and writes one audit entry — intake-files/BRIEF.md:49
- AC-15 — the bulk tag action behaves as before and refuses a delete action — intake-files/BRIEF.md:37
- AC-4 — a delete by filter acts on exactly the listed set — intake-files/BRIEF.md:16

## Work items

- `operations.contact-bulk-delete`
- `access.contact-bulk-delete`
- `data.contact-bulk-action-kinds`
- `data.contact-bulk-selection`
- `data.contact-erasure`
- `background.contact-bulk-action`
- `quality.bulk-tag-unchanged`
