# Data — feat-audience-2026-12-09-fqns

Answers: what is stored, owned by whom, related how, kept how long, removed how. The diagrams and the
per-table sections live in [db-changes.md](../db-changes.md); each requirement links its table sections
there instead of repeating them. Who may read and write which rows is [access.md](access.md); how long an
export lives is [files.md](files.md).

How to read the sources: `BRIEF.md:<line>` points into `../../intake-files/BRIEF.md`; `AU-D…` (answered)
and `AU-A…` (safe defaults, still open) are rows of [decisions.md](../decisions.md). "Before" is what the
platform does today (Baseline none).

- `data.condition-tree` — CHANGED: one condition tree describes contacts for the contact list, saved
  segments, a broadcast's own conditions, the bulk actions and the export. It holds 21 fields: today's
  eight segment fields; the twins of today's list-only filters (has an email, has a phone, follows the
  account, opted out, automations paused, first seen between two moments, came in via) plus "ran this
  automation" (any stored run, no look-back) (AU-A10); in a flow; has unread; chat window open; followers
  range; followed by the account; a custom property. At most two levels, 20 conditions and 4,000
  characters of JSON, saved trees included (AU-A11). Every negative includes contacts with no data. Search
  text and assignee are never conditions — they stay list-only, because assignee depends on who is looking
  (AU-D8). The tree stays open for the other developer's "clicked a link" field (BRIEF.md:40). No table
  or field: segments and broadcasts store the wider trees as today, now capped at 4,000 characters
  ([segment](../db-changes.md#segment), [broadcast](../db-changes.md#broadcast-r1-part)). Sources: BRIEF.md:7, BRIEF.md:9, BRIEF.md:12,
  BRIEF.md:13, BRIEF.md:18; AU-D6, AU-D8, AU-D20.
- `data.contact-properties` — NEW: property definitions, one set per channel account (like tags and
  segments), at most 20 per account. Each has a key (fixed once made, unique in the account, never one of
  the export's fixed column names), a label (unique in the account in any letter case), a type fixed once
  made — text, number, yes-no, date or one-of list — and, for a one-of list only, 1–50 options whose values
  and labels are each unique. Who made and who last changed it is kept. Listed in the order they were made
  (AU-A18). Owned by the organization through the channel account and deleted with the account. Deleting a
  definition deletes its values with it, but is refused while a saved segment — or a broadcast that is not
  done or cancelled — names it (AU-D21, AU-A16); removing an option deletes the values holding it, refused
  the same way while that option is named (AU-A17). Table:
  [contact_property](../db-changes.md#contact_property). Sources: BRIEF.md:18; AU-D19, AU-D21, AU-D22.
- `data.contact-property-values` — NEW: at most one value per contact and property, typed by its
  definition: text of 1–500 characters; a finite number with at most four decimals and an absolute value
  below 10^14; yes or no; a real calendar date; or one of the property's option values. A value always has
  its property's type. Who last wrote it is kept. Owned by the organization; deleted when the contact is
  erased, when the property is deleted and when the channel account is deleted. Table:
  [contact_property_value](../db-changes.md#contact_property_value). Sources: BRIEF.md:18; AU-D19, AU-D22.
- `data.contact-exports` — NEW: one row per export request — who asked (the only one who may read it),
  which channel account, what was chosen (chosen contacts, a filter, or the whole account — AU-A22), its
  status (pending → processing → completed or failed, with why it failed: lost after three attempts,
  selection no longer readable, storage failed, build failed), the attempts made, the rows written, whether
  it was cut at 100,000 rows, the stored file's name and size, when it completed or failed, and when it
  expires. At most one pending or processing export per requester and account (AU-A19). Kept 24 hours,
  then the file and the row are deleted whatever the status; a deleted requester's export becomes
  unreadable and is deleted at its expiry. Table: [contact_export](../db-changes.md#contact_export).
  Sources: BRIEF.md:17; AU-D16, AU-D17, AU-D18, AU-D22.
- `data.contact-followed-by-account` — NEW: each contact keeps whether the channel account follows her —
  yes, no, or never read (AU-A24). Written only by the profile read (new contacts and later reads), never
  blanked when Meta says nothing, never back-filled; cleared when she is erased; returned on every contact
  (list and detail) and in the export. Table: [contact](../db-changes.md#contact). Sources: BRIEF.md:19;
  AU-D23.
- `data.contact-erasure` — CHANGED: erasing a contact — one at a time or in bulk — also deletes her custom
  property values and clears "followed by the account"; everything the single delete clears today stays
  exactly the same. An export file built before the erase may still hold her for at most its 24 hours; the
  data lifecycle reference says so. Tables: [contact](../db-changes.md#contact),
  [contact_property_value](../db-changes.md#contact_property_value). Sources: BRIEF.md:16, BRIEF.md:18, BRIEF.md:19;
  AU-D15, AU-D21, AU-D23.
- `data.broadcast-skip-in-automation` — NEW: each broadcast keeps whether it skips people who are in an
  automation (`skip_in_automation`): on by default for a new broadcast; on for every existing draft and off
  for every other existing broadcast; changed only while the broadcast is a draft. Table:
  [broadcast (R4 part)](../db-changes.md#broadcast-r4-part). Sources: BRIEF.md:10; AU-D12.
- `data.broadcast-cancel-reasons` — CHANGED: a broadcast may also be cancelled because its stored audience
  can no longer be read (`audience_invalid`) — a stored tree that fails the strict read, or names a
  property that is gone; a gone automation keeps today's `automation_gone`. Table:
  [broadcast (R1 part)](../db-changes.md#broadcast-r1-part). Sources: BRIEF.md:34; AU-A2, AU-A12.
- `data.broadcast-recipient-reasons` — CHANGED: a recipient may also be skipped because she was in an
  automation when the audience was built (`in_automation`); she still counts in the broadcast's matched
  and skipped numbers. One more allowed reason value; no structural change. Table:
  [broadcast_recipient](../db-changes.md#broadcast_recipient). Sources: BRIEF.md:10; AU-D10.
- `data.contact-bulk-action-kinds` — CHANGED: a bulk action may also be a delete, which carries no tag;
  bulk action rows are still kept 90 days. Table: [contact_bulk_action (R10
  part)](../db-changes.md#contact_bulk_action-r10-part). Sources: BRIEF.md:16; AU-D15.
- `data.contact-bulk-selection` — CHANGED: a bulk action stores its selection exactly as the request sent
  it — chosen contacts, or the list filter with the condition tree — and, for a delete, the moment of the
  selection, so contacts who arrive later are never erased (AU-A21). Rows written before this change are
  not read back: the branch is unreleased (AU-A25). Table: [contact_bulk_action (R1
  part)](../db-changes.md#contact_bulk_action-r1-part). Sources: BRIEF.md:7, BRIEF.md:34; AU-D9, AU-A6.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.condition-tree` | segments speak eight condition fields; the list speaks its own flat filters, defined apart | one tree of 21 fields for the list, segments, broadcasts, bulk actions and the export; every flat list filter means exactly its twin condition | BRIEF.md:7, BRIEF.md:34, AU-D8, AU-D20 |
| `data.contact-erasure` | the erase clears her personal fields, activity, tags, tag events, conversation, runs, waiting messages and waiting recipients | the same, plus her custom property values and "followed by the account" | AU-D15, AU-D21, AU-D23 |
| `data.broadcast-cancel-reasons` | owner, plan feature off, organization off, automation gone | the same, plus `audience_invalid` | AU-A2, AU-A12 |
| `data.broadcast-recipient-reasons` | today's skip reasons | the same, plus `in_automation` | AU-D10 |
| `data.contact-bulk-action-kinds` | add tag, remove tag, pause automations, resume automations | the same, plus delete (no tag) | AU-D15 |
| `data.contact-bulk-selection` | a hand-copied part of the filter is stored; unknown filter keys are silently dropped | the request's filter is stored verbatim (the tree included), plus the moment of a delete's selection | AU-D9, AU-A6, AU-A21 |
