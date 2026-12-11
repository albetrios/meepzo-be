Status: ready
Kind: screen
Depends on: filter-language

## Stories

- As an Owner, Admin or Editor I want to define custom properties for an account's contacts so that I can keep what matters to my business on each contact.
- As an Owner, Admin or Editor I want to set a contact's property values with a check for each type so that the values stay clean.
- As a team member I want to filter the contact list and segments by property values so that I can find and target people by them.

## Rules

- Definitions belong to one channel account, at most 20 each, typed text, number, yes-no, date or one-of list (at most 50 options) (`data.contact-properties`; AU-D19).
- The key and the type never change; keys and labels are unique in the account; a key may not be one of the export's fixed column names (`data.contact-properties`, `operations.contact-properties`).
- Values are checked against their type; a null clears one; only set values are returned on the contact (`data.contact-property-values`, `operations.contact-properties`).
- Deleting a property deletes its values, refused while a saved segment — or a live broadcast — names it; removing an option deletes the values holding it, refused the same way (`data.contact-properties`; AU-D21, AU-A16, AU-A17).
- Each type has its own filter operators, as conditions of the shared tree on the list and in segments; every negative includes contacts with no value (`data.condition-tree`, `operations.contact-properties`; AU-D20).
- Reading needs `contact:read`, writing `contact:update` (`access.contact-properties`).
- Definitions and values belong to one organization, with forced row-level security (`access.tenant-isolation-new-tables`; AU-D22).
- Erasing a contact deletes her values (`data.contact-erasure`).

## Acceptance criteria

- AC-18 — properties can be created, changed, deleted, set on a contact with a typed check, filtered in lists and segments, and read on the contact — intake-files/BRIEF.md:52
- AC-21 — definitions and values are organization-scoped with forced row-level security, proved by the isolation tests — intake-files/BRIEF.md:52

## Work items

- `data.contact-properties`
- `data.contact-property-values`
- `data.contact-erasure`
- `data.condition-tree`
- `access.contact-properties`
- `access.tenant-isolation-new-tables`
- `operations.contact-properties`
