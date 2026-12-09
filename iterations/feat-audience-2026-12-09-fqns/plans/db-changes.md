# Database changes — feat-audience-2026-12-09-fqns

MODE brief · Baseline none · Intake hash `9024149e1fe1` · 2026-12-09 · drafted from the design spec (§ 2 Tables) and `plans/decisions.md`; where the new tables live was chosen by the owner (AU-D22); the route review (`plans/routes-final.md`) has not run yet

| Change | Count |
| --- | --- |
| NEW tables | 3 — `app.contact_properties`, `app.contact_property_values`, `app.contact_exports` |
| CHANGED tables | 7 — `app.contacts`, `app.broadcasts`, `app.segments` (the stored tree only), `app.contact_bulk_actions`, `app.broadcast_recipients` (one more allowed reason), and the permission catalog `tenancy.permissions` + `tenancy.role_permissions` (rows only, no structure change) |
| REMOVED tables | 0 |
| Migrations | 7, in R1, R4, R7, R8, R10 and R11 (two) — named at build |

Every new table is organization-scoped with forced row-level security, one policy with both USING and WITH CHECK (BRIEF.md:38, AU-D22). Read or joined only, never changed: the automation runs and their open-run keys, the conversations and their messages, the contact activity row.

```mermaid
erDiagram
  organization["organization · EXISTING · tenancy.organizations"]
  user["user · EXISTING · auth.users"]
  channel_account["channel_account · EXISTING · app.channel_accounts"]
  contact["contact · CHANGED · app.contacts"]
  contact_activity["contact_activity · EXISTING · app.contact_activities"]
  automation_run_open_key["automation_run_open_key · EXISTING · app.automation_run_open_keys"]
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"]
  contact_property["contact_property · NEW · app.contact_properties"]
  contact_property_value["contact_property_value · NEW · app.contact_property_values"]
  contact_export["contact_export · NEW · app.contact_exports"]
  contact_bulk_action["contact_bulk_action · CHANGED · app.contact_bulk_actions"]
  segment["segment · CHANGED · app.segments"]
  broadcast["broadcast · CHANGED · app.broadcasts"]
  broadcast_recipient["broadcast_recipient · CHANGED · app.broadcast_recipients"]
  permission["permission · CHANGED · tenancy.permissions"]
  role_permission["role_permission · CHANGED · tenancy.role_permissions"]
  organization ||--o{ channel_account : "owns"
  channel_account ||--o{ contact : "knows"
  contact ||--o| contact_activity : "has activity"
  contact ||--o{ automation_run_open_key : "holds open runs"
  contact ||--o| instagram_conversation : "chats in"
  channel_account ||--o{ contact_property : "ADDED: defines"
  contact_property ||--o{ contact_property_value : "ADDED: is set through"
  contact ||--o{ contact_property_value : "ADDED: holds"
  channel_account ||--o{ contact_export : "ADDED: is exported through"
  user |o--o{ contact_export : "ADDED: requests"
  channel_account ||--o{ contact_bulk_action : "runs"
  channel_account ||--o{ segment : "saves"
  channel_account ||--o{ broadcast : "sends"
  segment |o--o{ broadcast : "targets"
  broadcast ||--o{ broadcast_recipient : "reaches"
  contact ||--o{ broadcast_recipient : "receives"
  permission ||--o{ role_permission : "is granted through"
```

Build stages follow the ROUTE order: Lane A R9 → R1 → R10 → R2 → R3 → R5 → R6 → R8 → R7; Lane B R4 (after R3) → R11 (after R7); then R12 → R13. A table that changes in two rows has one section in each.

## R9 — segment permissions (Lane A, first)

No table change. The segment routes move from the automation permissions to `contact:read` / `contact:update`, codes that already exist and are already granted to the same people — no new permission row, no seed change (AU-D14).

## R1 — one filter language (Lane A)

### segment

- **Holds:** a saved audience — a named condition tree for one channel account.
- **Table:** `app.segments` (existing).
- **Sources:** BRIEF.md:7, BRIEF.md:9; AU-D8, AU-D20, AU-A10, AU-A11; requirement `data.condition-tree`.
- **Changed:** the stored tree grows from 8 fields to 21 over R1–R8 — R1 adds the seven twins of today's list filters (`has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused`, `first_seen`, `came_in_via`) and the `ran` state of `automation` (15 fields); R2 `in_automation`; R3 `has_unread`, `window_open`; R5 `followers`; R8 `followed_by_account`; R7 `property`. A saved tree is at most 4,000 characters of JSON. The structure does not change; only the allowed shape of the stored value does.
- **Replaced:** today an unknown field in a stored tree matches every contact; after R1 every stored tree is read again strictly, and an unknown field never selects anyone (AU-A2).
- **Open:** AU-A10 (the twins also as segment conditions) and AU-A11 (the 4,000-character cap on saved trees) — safe defaults until the owner confirms.

```mermaid
erDiagram
  segment["segment · CHANGED · app.segments"] {
    id id PK
    id channel_account_id FK
    json conditions "CHANGED: the shared tree, 8 fields become 21 over R1 to R8, at most 4,000 characters"
  }
  channel_account["channel_account · EXISTING · app.channel_accounts"] {
    id id PK
  }
  channel_account ||--o{ segment : "saves"
```

### broadcast (R1 part)

- **Holds:** one message sent to an audience — a segment or its own tree, the mode, the status and the numbers.
- **Table:** `app.broadcasts` (existing).
- **Sources:** BRIEF.md:7, BRIEF.md:34; AU-A2, AU-A11, AU-A12; requirements `data.broadcast-cancel-reasons`, `data.condition-tree`.
- **Changed:** `cancel_reason` gains `audience_invalid` — an audience build that can no longer read its stored tree, or that names a deleted property, cancels the broadcast instead of reaching a wider audience; a deleted automation keeps today's `automation_gone`. The broadcast's own `conditions` take the same 21 fields and the same 4,000-character cap as a segment.
- **Replaced:** nothing in the brief; the new reason comes from the unknown-field guard (AU-A2).
- **Open:** AU-A12 (a new reason rather than reusing `automation_gone`).

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    id channel_account_id FK
    id segment_id FK
    json conditions "CHANGED: the shared tree, 21 fields, at most 4,000 characters"
    choice cancel_reason "CHANGED: adds audience_invalid"
  }
  segment["segment · CHANGED · app.segments"] {
    id id PK
  }
  segment |o--o{ broadcast : "targets"
```

### contact_bulk_action (R1 part)

- **Holds:** one "select all matching" bulk action — the selection, the action and its progress.
- **Table:** `app.contact_bulk_actions` (existing).
- **Sources:** BRIEF.md:7, BRIEF.md:16; AU-D9, AU-A6, AU-A25; requirement `data.contact-bulk-selection`.
- **Changed:** `selection` stores the request's filter exactly as sent (the list filter, `conditions` included) instead of a hand-made copy that silently dropped the keys it did not know; every piece reads it again strictly, and a filter that no longer reads ends the action `failed`.
- **Replaced:** the hand-made filter copy.
- **Open:** AU-A25 — rows written before R1 are not read back (the branch is unreleased).

```mermaid
erDiagram
  contact_bulk_action["contact_bulk_action · CHANGED · app.contact_bulk_actions"] {
    id id PK
    id channel_account_id FK
    json selection "CHANGED: the request's filter kept as sent, conditions included, read again strictly for every piece"
  }
  channel_account["channel_account · EXISTING · app.channel_accounts"] {
    id id PK
  }
  channel_account ||--o{ contact_bulk_action : "runs"
```

## R10 — bulk delete (Lane A)

### contact_bulk_action (R10 part)

- **Holds:** as in R1; now also a bulk delete.
- **Table:** `app.contact_bulk_actions` (existing).
- **Sources:** BRIEF.md:16, BRIEF.md:37; AU-D15, AU-A21; requirements `data.contact-bulk-action-kinds`, `data.contact-erasure`.
- **Changed:** `action` gains `delete` (the four actions of today plus `delete`); `tag` stays empty for `delete`, as for pause and resume; a delete's `selection` also keeps the moment of the click, so a contact who arrives later is never erased. Each chosen contact is erased exactly as the single delete erases one, and the tag counts are corrected once per piece.
- **Replaced:** BRIEF.md:29 put bulk delete on the bulk-actions route; AU-D15 gives it its own route. The row still lives in this table, and the four existing actions behave as today.
- **Open:** AU-A21 (pieces of 100 under a lock, the click-time snapshot).

```mermaid
erDiagram
  contact_bulk_action["contact_bulk_action · CHANGED · app.contact_bulk_actions"] {
    id id PK
    choice action "CHANGED: adds delete"
    text tag "CHANGED: empty for delete too, as for pause and resume"
    json selection "CHANGED: a delete also keeps the moment of the click"
  }
```

## R2, R3, R5, R6 — no table change; R2 replaces one index (Lane A)

- **R2 "in a flow":** reads the open-run keys (`app.automation_run_open_keys`); the stored tree gains `in_automation`. **Index (built, AU-D26):** Developer A's `idx_automation_run_open_keys_contact (organization_id, contact_id)` → `idx_automation_run_open_keys_contact_started_run (organization_id, contact_id, automation_run_started_at DESC, automation_run_id DESC)` — so the newest open run is read with no sort; no column or row change (migration `20261209100320`, built and dropped CONCURRENTLY).
- **R3 chat filters:** reads the conversation (unread count, who took it) and the activity row (whether the chat window is open) by join only; the stored tree gains `has_unread` and `window_open`.
- **R5 followers and tag modes:** reads the contact's existing follower count and tags; the stored tree gains `followers`.
- **R6 engagement counts:** read at request time from the stored runs, the sent messages and today's comment count (AU-D13) — no counter field.

## R8 — "you follow them" (Lane A, before R7)

### contact

- **Holds:** one person who wrote to or commented on a channel account — her profile, how she came in, her tags and flags.
- **Table:** `app.contacts` (existing).
- **Sources:** BRIEF.md:19; AU-D23, AU-A24; requirements `data.contact-followed-by-account`, `data.contact-erasure`.
- **Added:** `is_followed_by_account` — whether the account follows her; empty until a profile read fills it (new contacts and later profile reads), never filled for older contacts, never blanked when Meta says nothing. Erasing a contact clears it, so the erased-contact rule lists it with the other personal fields.
- **Replaced:** nothing.
- **Open:** AU-A24 (a yes/no that may be empty — empty means never read, as `is_following_account` already does); Meta's live answer is still unverified — if a live read proves the field missing, the row is parked and the field is not added.

```mermaid
erDiagram
  contact["contact · CHANGED · app.contacts"] {
    id id PK
    id organization_id FK
    id channel_account_id FK
    boolean is_followed_by_account "ADDED: the account follows her, empty until a profile read, cleared on erase"
  }
  channel_account["channel_account · EXISTING · app.channel_accounts"] {
    id id PK
  }
  channel_account ||--o{ contact : "knows"
```

## R7 — custom properties (Lane A, last)

### contact_property

- **Holds:** a property a channel account defines for its contacts — its key, label, type and, for a one-of list, its options.
- **Table:** `app.contact_properties` (AU-D22), nested under the contact sub-domain.
- **Sources:** BRIEF.md:18, BRIEF.md:38; AU-D19, AU-D21, AU-D22; requirements `data.contact-properties`, `access.tenant-isolation-new-tables`.
- **Added:** per channel account, at most 20 (AU-D19); types `text`, `number`, `yes_no`, `date`, `one_of` (at most 50 options); the key and the type never change; the label is unique in the account whatever its case; a key may not be one of the export's fixed column names.
- **Replaced:** "per-account definitions" (BRIEF.md:18) is read as per channel account, like tags and segments (AU-D19).
- **Open:** AU-A16 and AU-A17 (when deleting a property or removing an option is refused), AU-A18 (ordered by creation, no position field).

```mermaid
erDiagram
  contact_property["contact_property · NEW · app.contact_properties"] {
    id id PK
    id public_id UK "cprop_ followed by 21 characters"
    id organization_id FK
    id channel_account_id FK
    text property_key "API field key, lowercase, at most 40 characters, never changes"
    text label "1 to 50 characters, unique in the account whatever its case"
    choice property_type "API field type: text, number, yes_no, date, one_of, never changes"
    json options "one_of only: 1 to 50 options of value and label"
    id created_by_user_id FK "→ user"
    id updated_by_user_id FK "→ user"
    datetime created_at
    datetime updated_at
  }
  channel_account["channel_account · EXISTING · app.channel_accounts"] {
    id id PK
  }
  channel_account ||--o{ contact_property : "ADDED: defines"
```

### contact_property_value

- **Holds:** one contact's value for one property, stored in the field that matches the property's type.
- **Table:** `app.contact_property_values` (AU-D22), nested under the contact sub-domain.
- **Sources:** BRIEF.md:18, BRIEF.md:38; AU-D21, AU-D22; requirements `data.contact-property-values`, `data.contact-erasure`, `access.tenant-isolation-new-tables`.
- **Added:** exactly one value field is set, the one for the property's type (the type is copied from the definition and kept equal to it); deleting a property deletes its values (AU-D21); erasing a contact deletes her values (the contact row stays, so the erase removes them itself); deleting the channel account removes both tables' rows.
- **Replaced:** nothing.
- **Open:** AU-A24 (`is_yes` is empty only when the row holds another type); value lookups by type wait until a measured slow list asks for them (risk K2).

```mermaid
erDiagram
  contact_property_value["contact_property_value · NEW · app.contact_property_values"] {
    id organization_id PK, FK
    id contact_id PK, FK
    id contact_property_id PK, FK
    choice property_type "copied from the property and kept equal to it"
    text value_text "text value, 1 to 500 characters"
    number value_number "number value, at most 4 decimals"
    boolean is_yes "yes_no value"
    date value_date "date value, no time zone"
    text value_option "one_of value, one of the property's option values"
    id updated_by_user_id FK "→ user"
    datetime created_at
    datetime updated_at
  }
  contact_property["contact_property · NEW · app.contact_properties"] {
    id id PK
  }
  contact["contact · CHANGED · app.contacts"] {
    id id PK
  }
  contact_property ||--o{ contact_property_value : "ADDED: is set through"
  contact ||--o{ contact_property_value : "ADDED: holds"
```

## R4 — broadcast skip (Lane B, after R3)

### broadcast (R4 part)

- **Holds:** as in R1; now also whether people in an automation are skipped.
- **Table:** `app.broadcasts` (existing).
- **Sources:** BRIEF.md:10, BRIEF.md:47; AU-D10, AU-D11, AU-D12; requirement `data.broadcast-skip-in-automation`.
- **Added:** `skip_in_automation` — yes by default for a new broadcast; the migration sets drafts to yes and every other broadcast to no; it can change only while the broadcast is a draft. It acts when the audience is built for `now` and `scheduled` broadcasts; "when the chat opens" broadcasts keep today's wait whatever it says (AU-D11).
- **Replaced:** nothing.
- **Open:** none (AU-D12 answered).

```mermaid
erDiagram
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
    boolean skip_in_automation "ADDED: yes by default, drafts yes and every other broadcast no at the migration"
  }
```

### broadcast_recipient

- **Holds:** one person's place in a broadcast — waiting, sent or skipped, with the reason.
- **Table:** `app.broadcast_recipients` (existing).
- **Sources:** BRIEF.md:10, BRIEF.md:47; AU-D10; requirement `data.broadcast-recipient-reasons`.
- **Changed:** `reason` gains `in_automation` — a matched contact who holds an open run when the audience is built is written down as skipped, with no message, so the totals match the preview. No migration: the reason's check is a shape, not a list.
- **Replaced:** nothing.
- **Open:** none.

```mermaid
erDiagram
  broadcast_recipient["broadcast_recipient · CHANGED · app.broadcast_recipients"] {
    id id PK
    id broadcast_id FK
    id contact_id FK
    choice reason "CHANGED: adds in_automation"
  }
  broadcast["broadcast · CHANGED · app.broadcasts"] {
    id id PK
  }
  contact["contact · CHANGED · app.contacts"] {
    id id PK
  }
  automation_run_open_key["automation_run_open_key · EXISTING · app.automation_run_open_keys"] {
    id contact_id FK
    id automation_id FK
    id automation_run_id FK
  }
  broadcast ||--o{ broadcast_recipient : "reaches"
  contact ||--o{ broadcast_recipient : "receives"
  contact ||--o{ automation_run_open_key : "holds open runs"
```

## R11 — CSV export (Lane B, after R7)

### contact_export

- **Holds:** one CSV export a member asked for — what to export, its progress, the stored file and when it is deleted.
- **Table:** `app.contact_exports` (AU-D22), nested under the contact sub-domain.
- **Sources:** BRIEF.md:17, BRIEF.md:38; AU-D16, AU-D17, AU-D18, AU-D22; requirements `data.contact-exports`, `files.contact-export-retention`, `access.tenant-isolation-new-tables`.
- **Added:** only the requester reads it (AU-D18); at most 100,000 rows, a bigger export is cut and marked truncated; the file and the row are kept 24 hours (AU-D17); the download link is not stored — a fresh 15-minute link is made on each status read; one export running per requester and account; no selection means the whole account.
- **Replaced:** BRIEF.md:29 named a download route; the link rides on the status read instead (no stored link, no extra route).
- **Open:** AU-A14 (the CSV's header wording and cell formats), AU-A19 (one running export per requester and account), AU-A22 (no selection = the whole account); an erased contact may stay in a file for up to 24 hours (risk K7).

```mermaid
erDiagram
  contact_export["contact_export · NEW · app.contact_exports"] {
    id id PK
    id public_id UK "cexp_ followed by 21 characters"
    id organization_id FK
    id channel_account_id FK
    id requested_by_user_id FK "the requester and only reader, empty once that user is deleted → user"
    json selection "contact ids, a filter, or neither for the whole account"
    choice status "pending, processing, completed, failed"
    number attempt_count "builds started, at most 3"
    datetime processing_started_at "start of the current build"
    number row_count "rows written, at most 100,000"
    boolean is_truncated "the 100,000-row cap was reached"
    file s3_key "the stored CSV"
    text file_name "the download name"
    number byte_size "the file size"
    choice error_code "export_stuck, selection_invalid, storage_failed, build_failed"
    datetime expires_at "24 hours after creation, then 24 hours after completion"
    datetime completed_at
    datetime failed_at
    datetime created_at
    datetime updated_at
  }
  channel_account["channel_account · EXISTING · app.channel_accounts"] {
    id id PK
  }
  user["user · EXISTING · auth.users"] {
    id id PK
  }
  channel_account ||--o{ contact_export : "ADDED: is exported through"
  user |o--o{ contact_export : "ADDED: requests"
```

### permission · role_permission

- **Holds:** the permission catalog and each role's grants.
- **Table:** `tenancy.permissions`, `tenancy.role_permissions` (existing).
- **Sources:** BRIEF.md:17; AU-D18; requirement `access.contact-export`.
- **Changed:** rows only — the catalog gains `contact:export` (category contacts), granted to every live role that holds `contact:delete` (Owner and Admin); Editor and Viewer never get it.
- **Replaced:** nothing.
- **Open:** whether the permission keeps its own migration (the precedent) or joins the export table's migration, if "one migration per row" is strict.

```mermaid
erDiagram
  permission["permission · CHANGED · tenancy.permissions"] {
    text code PK "CHANGED: new row contact:export, category contacts"
  }
  role_permission["role_permission · CHANGED · tenancy.role_permissions"] {
    id role_id FK
    text permission_code FK "CHANGED: contact:export granted to Owner and Admin → permission"
  }
  permission ||--o{ role_permission : "is granted through"
```

## R12, R13 — no table change

The end-to-end flows and the Close add no table change.
