# Operations — feat-audience-2026-12-09-fqns

Answers: what users can do — create, change, cancel, list, search, filter, sort. The proposed routes are
[route-changes.md](../route-changes.md) (`RC-…` rows); who may do each is [access.md](access.md). Sources:
`BRIEF.md:<line>` in `../../intake-files/BRIEF.md`; `AU-D…` / `AU-A…` rows of
[decisions.md](../decisions.md).

- `operations.contact-list-filters` — CHANGED: the contact list (RC-9) takes, besides today's filters,
  the condition tree as URL-encoded JSON of at most 4,000 characters (AU-D6), a tag mode (`tags_match`:
  all — the default and today's behaviour — any or none; refused without tags), a followers range
  (`followers_min`, `followers_max`: whole numbers, inclusive, the minimum not above the maximum, unknown
  followers never match), in a flow (`is_in_automation`), unread (`is_unread`), assignee (`me` or `none`),
  window open (`is_window_open`) and followed by the account (`is_followed_by_account`). Everything
  combines with AND. Each flat filter that describes the contact selects exactly what its twin condition
  selects, and today's flat filters keep selecting exactly what they select today. The list shows everyone
  who matches — no opted-out, paused or recent-broadcast exclusion (AU-D7). `assignee=me` means the
  conversations the caller has taken through her active membership; an API key, or a caller without a
  membership, gets an empty page; `none` means no conversation or nobody took it. Not unread, window
  closed and unassigned include contacts with no conversation. "In a flow" reads the existing open-run
  record; no new check (BRIEF.md:35). A page cursor made under another filter restarts at the first page; a
  tree too slow to answer gets the existing time-out answer; the first page's total stays capped as today.
  Sources: BRIEF.md:7, BRIEF.md:8, BRIEF.md:11, BRIEF.md:12, BRIEF.md:13, BRIEF.md:19; AU-D6, AU-D7,
  AU-D8, AU-A5.
- `operations.contact-current-automation` — NEW: each contact on the list (RC-9) and the contact detail
  (RC-10) shows `current_automation` — the automation (public identifier and name) of her newest open run
  (AU-A4) — or nothing when she holds no open run. Read from the existing open-run record; no new check.
  Sources: BRIEF.md:8, BRIEF.md:35.
- `operations.contact-engagement-counts` — NEW: the contact detail (RC-10) and the answer to a contact
  change (RC-11) carry `counts`: `messages_sent` — automation, broadcast and team replies actually sent,
  including what the team typed in the Instagram app (AU-A13), over the 12 months messages are kept;
  `comments` — the existing lifetime comment count (the top-level count stays, AU-A23);
  `automations_triggered` — every stored run of any status, over the roughly three to six months runs are
  kept. Whole numbers, never empty; read from the stored rows when asked, never kept as running counters;
  nothing changes in the other developer's areas. The object stays open for a later `link_clicks`
  (BRIEF.md:40). Sources: BRIEF.md:14, BRIEF.md:48; AU-D13.
- `operations.contact-properties` — NEW: property definitions per channel account — list (every
  definition of the account, in the order made, no paging), create, read, change and delete (RC-1 … RC-5);
  a change may set the label and the options but never the key or the type, and may carry the
  last-seen change time so a stale edit is refused (`record_changed`). Refusals with their codes: key taken
  (`contact_property_key_taken`), label taken (`contact_property_label_taken`), more than 20
  (`resource_limit_reached`), in use by a saved segment or a live broadcast (`contact_property_in_use`), a
  key equal to one of the export's fixed column names. A contact change (RC-11) sets 1–20 values at once,
  each checked against its property's type (`contact_property_value_invalid`) and its account
  (`contact_property_not_found`); a null value clears it. Every contact on the list and the detail carries
  `properties` — only the values that are set, keyed by property key. Filters per type, as `property`
  conditions in the tree: text — is, is not, contains, is set, is not set; number — equals, not equals,
  greater than, at least, less than, at most, between, is set, is not set; yes-no — is, is set, is not
  set; date — on, before, after, between, within the last days, is set, is not set; one-of list — is any
  of, is none of, is set, is not set. Every negative includes contacts with no value; an operator or value
  that does not fit the property's type is refused. Sources: BRIEF.md:18, BRIEF.md:52; AU-D19, AU-D20,
  AU-D21, AU-A16, AU-A17, AU-A18.
- `operations.contact-bulk-filter` — CHANGED: "select all matching" on the bulk tag action (RC-12) and on
  bulk delete uses exactly the list's filter — every filter, the condition tree included; `assignee=me`
  means the person who asked. A stored filter that no longer reads, or names an automation or property that
  is gone, ends the action failed — it never acts on a wider set. Sources: BRIEF.md:7, BRIEF.md:34;
  AU-D9, AU-A6.
- `operations.contact-bulk-delete` — NEW: delete many contacts of one account at once (RC-6): up to 500
  chosen contacts, or a filter (the list's, condition tree included) matching up to 100,000
  (`contact_bulk_too_many` beyond); each contact gets the same irreversible erasure as the single delete;
  the answer comes at once with the matched number and "queued"; an idempotency key is required; one audit
  entry records who asked, which account, how many and whether by chosen contacts or by filter. The bulk
  tag action keeps its four actions and refuses a delete action. Sources: BRIEF.md:16, BRIEF.md:49;
  AU-D15, AU-A21.
- `operations.contact-export` — NEW: ask for a CSV export of one account's contacts (RC-7) — chosen
  contacts, a filter (the list's, condition tree included) or the whole account (AU-A22); a second request
  while one is pending or processing answers the running one (AU-A19); an idempotency key is required; the
  request is audited. Read its status (RC-8): once completed and unexpired it carries a download link valid
  15 minutes, a fresh one on every read, each one audited. There is no list of exports and no separate
  download route. Sources: BRIEF.md:17, BRIEF.md:29, BRIEF.md:50; AU-D16, AU-D17, AU-D18.
- `operations.segment-audience-count` — CHANGED: the audience preview (RC-18) also returns
  `skipped_in_automation` — the part of "can receive now" that holds an open run, exactly what a broadcast
  sent now would skip; empty while the count is still running. The count accepts every field of the tree.
  Sources: BRIEF.md:10, BRIEF.md:47; AU-D10.
- `operations.broadcast-skip-in-automation` — CHANGED: creating a broadcast (RC-19) takes
  `skip_in_automation` (optional, on by default); changing one (RC-20) takes it too, it counts as a field
  for "change at least one field", and it changes only while the broadcast is a draft
  (`broadcast_not_draft`); every broadcast read (RC-21) returns it. The send's description says what it
  does per mode: sent now or scheduled — people in an automation are skipped when the audience is built;
  when the chat opens — today's wait until her runs end, whatever the flag (AU-D11). Sources: BRIEF.md:10;
  AU-D10, AU-D11, AU-D12.
- `operations.broadcast-send-tree-check` — CHANGED: the send (RC-22) reads the tree it copies — the
  segment's or the broadcast's own — strictly and checks its references; a tree that fails is refused with
  `broadcast_incomplete`, naming the conditions with the reason `conditions_invalid`; a deleted automation
  keeps today's answer. Sources: BRIEF.md:34; AU-A2.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.contact-list-filters` | twelve flat filters (search text, tags holding all, has an email, has a phone, follows the account, opted out, automations paused, came in via, first automation, first seen from and to, ran an automation), each defined apart | the same twelve, built by their twin conditions, plus the condition tree, tag mode, followers range, in a flow, unread, assignee, window open and followed by the account | BRIEF.md:7–13, BRIEF.md:19, AU-D6, AU-D8 |
| `operations.contact-bulk-filter` | "select all matching" silently drops filter keys the background job does not copy | every filter honoured; an unreadable stored filter fails the action | AU-D9, AU-A6 |
| `operations.segment-audience-count` | matched, can receive now, counting, counted at | the same, plus `skipped_in_automation` | BRIEF.md:10, AU-D10 |
| `operations.broadcast-skip-in-automation` | no way to keep people who are in an automation out of a broadcast | `skip_in_automation` on create, change (draft only) and every read | BRIEF.md:10, AU-D12 |
| `operations.broadcast-send-tree-check` | the send takes the stored tree as it is | the send reads it strictly and refuses an unreadable one | AU-A2 |
