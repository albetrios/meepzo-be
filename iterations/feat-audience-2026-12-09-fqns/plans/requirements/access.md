# Access — feat-audience-2026-12-09-fqns

Answers: which role may see or do what, scoped to what. Every route this iteration adds or changes is for
team organizations only, scoped to the active organization and to one channel account; another
organization's or another account's record is never found. Sources: `BRIEF.md:<line>` in
`../../intake-files/BRIEF.md`; `AU-D…` / `AU-A…` rows of [decisions.md](../decisions.md).

- `access.segment-permissions` — CHANGED: listing and reading segments and the audience count need
  `contact:read`; creating, changing and deleting segments need `contact:update` — the same people as
  today (Owner, Admin and Editor manage; Viewer reads). No new permission code and no seed change; the
  segments plan feature stays as it is (AU-A26). Sources: BRIEF.md:15, BRIEF.md:51; AU-D14.
- `access.contact-export` — NEW: a new permission `contact:export`, granted to Owner and Admin (seeded,
  and given to every existing Owner and Admin role); Editors and Viewers never hold it. Only the person who
  asked for an export may read it and get its link — anyone else, another member or another organization,
  sees it as not found. Open on every plan (AU-A26). Sources: BRIEF.md:17, BRIEF.md:50; AU-D18.
- `access.contact-bulk-delete` — NEW: deleting contacts in bulk needs `contact:delete` (Owner and Admin) —
  the same permission as deleting one contact; the bulk tag action keeps `contact:update`. Open on every
  plan (AU-A26). Sources: BRIEF.md:16; AU-D15.
- `access.contact-properties` — NEW: reading property definitions needs `contact:read`; creating,
  changing and deleting definitions, and setting a contact's values, need `contact:update` (Viewers read,
  Editors manage). Definitions belong to one channel account; another account's or another organization's
  property is not found. Open on every plan (AU-A26). Sources: BRIEF.md:18; AU-D19.
- `access.tenant-isolation-new-tables` — NEW: property definitions, property values and exports belong to
  one organization; forced row-level security checks both what is read and what is written; a record
  points only at records of its own organization; the hourly clean-up is the only reader across
  organizations, and only to delete expired exports. Sources: BRIEF.md:38, BRIEF.md:52; AU-D22.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.segment-permissions` | segments use the automation permissions (`automation:read`, `automation:create`, `automation:update`, `automation:delete`) | `contact:read` to list, read and count; `contact:update` to create, change and delete — the same people | BRIEF.md:15, AU-D14 |
