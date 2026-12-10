Status: ready
Kind: screen
Depends on: filter-language, engagement-counts, you-follow-them, custom-properties

## Stories

- As an Owner or Admin I want to export an account's contacts to a CSV so that I can use them in a spreadsheet or another tool.
- As the person who asked I want the export built in the background and a download link once it is ready so that I don't have to keep the screen open while it builds.

## Rules

- It needs `contact:export` — Owner and Admin; only the requester reads the export and gets its link (`access.contact-export`; AU-D18).
- The selection is chosen contacts, a filter (the list's, condition tree included) or the whole account; one export runs per requester and account at a time (`operations.contact-export`; AU-A19, AU-A22).
- Built in the background, at most 100,000 rows, marked truncated beyond (`background.contact-export-build`, `data.contact-exports`; AU-D17).
- The columns are AU-D16's, then one per custom property; the note, the Instagram user identifier and the picture link are never in it (`files.contact-export-csv`; AU-D16, AU-A14).
- The link is valid 15 minutes, a fresh one on each status read; the file is kept 24 hours, then deleted with its row (`files.contact-export-retention`, `integrations.object-storage-contact-export`, `background.contact-export-cleanup`; AU-D17).
- A lost export restarts on the requester's next status read, at most three attempts (`background.contact-export-requeue`; AU-A15).
- No notification — the screen polls the status (AU-D18).
- Exports belong to one organization, with forced row-level security (`access.tenant-isolation-new-tables`).

## Acceptance criteria

- AC-16 — the export builds in the background with the AU-D16 columns and at most 100,000 rows; the requester's status read returns a fresh 15-minute link; the file is gone after 24 hours; nobody else can read it — intake-files/BRIEF.md:50
- AC-4 — an export by filter has exactly the listed rows; an unreadable selection fails, never widens — intake-files/BRIEF.md:17
- AC-21 — exports are organization-scoped with forced row-level security — intake-files/BRIEF.md:38

## Work items

- `data.contact-exports`
- `access.contact-export`
- `access.tenant-isolation-new-tables`
- `operations.contact-export`
- `background.contact-export-build`
- `background.contact-export-requeue`
- `background.contact-export-cleanup`
- `integrations.object-storage-contact-export`
- `files.contact-export-csv`
- `files.contact-export-retention`
