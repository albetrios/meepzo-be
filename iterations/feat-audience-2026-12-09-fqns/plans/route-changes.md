# Route changes — feat-audience-2026-12-09-fqns

MODE brief · Baseline none · Intake hash `9024149e1fe1` · 2026-12-09 · drafted from the design spec (§ 3 Routes) and `plans/decisions.md`; the route review (`plans/routes-final.md`, final 2026-12-09) states each route in full; the `Built` column records each row's build. "Route 18" and similar are the route numbers of today's routes in the earlier route review the research cites.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Contacts | 0 | 3 | 0 |
| Contact properties | 5 | 0 | 0 |
| Contact bulk actions | 1 | 1 | 0 |
| Contact exports | 2 | 0 | 0 |
| Broadcasts | 0 | 4 (6 routes — RC-21 groups three) | 0 |
| Broadcast segments | 0 | 6 | 0 |
| **Total** | **8** | **14 (16 routes)** | **0** |

Every route is under `/api/v1/app`, for team organizations only, with a token or an API key; success is 200 (DELETE 204). App routes go from 106 to 114, all routes from 253 to 261. Unchanged on purpose: `GET /api/v1/app/contact-tags`, `DELETE /api/v1/app/contacts/{contact_id}` (its behaviour; the bulk delete reuses its erasure), every other broadcast route and the conversation list. No export download route and no export list: the download link rides on the status read (a redirect would need a 303, which the status policy allows only for the Apple callback), and one export runs per requester and account (AU-A19).

## Contacts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-9 | CHANGED (route 18) | GET | `/api/v1/app/contacts` | contact · read | list contacts — + `conditions` (the shared tree), `tags_match`, `followers_min`, `followers_max`, `is_in_automation`, `is_unread`, `assignee`, `is_window_open`, `is_followed_by_account`; each contact + `current_automation`, `is_followed_by_account`, `properties` | BRIEF.md:7–13, BRIEF.md:29; AU-D6, AU-D7, AU-D8 | R1: `conditions`; R2: `is_in_automation`, `current_automation`; R3: `is_unread`, `assignee`, `is_window_open`; R5: `tags_match`, `followers_min`, `followers_max`; R8: `is_followed_by_account` (filter and field); R7: `properties`, the `property` condition |
| RC-10 | CHANGED (route 19) | GET | `/api/v1/app/contacts/{contact_id}` | contact · read | read one contact — + `counts`, `current_automation`, `is_followed_by_account`, `properties` | BRIEF.md:14, BRIEF.md:29; AU-D13 | R2: `current_automation`; R6: `counts`; R8: `is_followed_by_account`; R7: `properties` |
| RC-11 | CHANGED (route 20) | PATCH | `/api/v1/app/contacts/{contact_id}` | contact · update | change a contact — + `properties`; answers the detail | BRIEF.md:18, BRIEF.md:29 | R2: `current_automation` in the answer; R6: `counts` in the answer; R8: `is_followed_by_account` in the answer; R7: `properties` in the body and the answer |

## Contact properties

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | NEW | GET | `/api/v1/app/contact-properties` | contact · read | list one channel account's properties (`channel_account_id` required), at most 20, by creation | BRIEF.md:18, BRIEF.md:29; AU-D19 | R7 |
| RC-2 | NEW | POST | `/api/v1/app/contact-properties` | contact · update | create a property — key, label, type, options; idempotency key required | BRIEF.md:18; AU-D19 | R7 |
| RC-3 | NEW | GET | `/api/v1/app/contact-properties/{contact_property_id}` | contact · read | read one property | BRIEF.md:18 | R7 |
| RC-4 | NEW | PATCH | `/api/v1/app/contact-properties/{contact_property_id}` | contact · update | change a property's label or options (key and type never change) | BRIEF.md:18; AU-D21, AU-A17 | R7 |
| RC-5 | NEW | DELETE | `/api/v1/app/contact-properties/{contact_property_id}` | contact · update | delete a property and its values; refused while a saved segment uses it | BRIEF.md:18; AU-D21, AU-A16 | R7 |

## Contact bulk actions

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | NEW | POST | `/api/v1/app/contacts/bulk-deletions` | contact · delete | delete many contacts — 1 to 500 contact ids or a filter (the list filter, `conditions` included) of up to 100,000 contacts; erased like the single delete, in the background; idempotency key required | BRIEF.md:16; AU-D15 | R10: `POST /api/v1/app/contacts/bulk-deletions`; R3: the same three in `filter`; R5: the same in `filter`; R8: `is_followed_by_account` in `filter` |
| RC-12 | CHANGED (route 21) | POST | `/api/v1/app/contacts/bulk-actions` | contact · update | the bulk tag and pause actions — the filter takes every new list filter, `conditions` included; the four actions unchanged | BRIEF.md:37; AU-D9 | R1: filter kept as sent + `conditions`, re-read strictly; R10: refuses `delete`; R3: the same three in `filter`, `assignee=me` per piece (CB2); R5: `tags_match`, follower range in `filter`; R8: `is_followed_by_account` in `filter` |

## Contact exports

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-7 | NEW | POST | `/api/v1/app/contact-exports` | contact · export (new: Owner, Admin) | start a CSV export of one channel account — contact ids (1–500 distinct — CEQ1 in the route review), a filter, or neither for the whole account; answers the caller's running export if there is one; idempotency key required | BRIEF.md:17, BRIEF.md:29; AU-D16, AU-D17, AU-D18 | R11 |
| RC-8 | NEW | GET | `/api/v1/app/contact-exports/{contact_export_id}` | contact · export (new: Owner, Admin) — the requester only | read an export's status, with a fresh 15-minute download link once it is completed and not yet expired | BRIEF.md:17, BRIEF.md:29; AU-D17, AU-D18 | R11 |

## Broadcasts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-19 | CHANGED | POST | `/api/v1/app/broadcasts` | automation · create | create a broadcast — + `skip_in_automation`; its own `conditions` take the 21 fields | BRIEF.md:10; AU-D12 | R1: stored tree re-read strictly, `conditions_invalid`; R4: `skip_in_automation` |
| RC-20 | CHANGED (route 73) | PATCH | `/api/v1/app/broadcasts/{broadcast_id}` | automation · update | change a draft broadcast — + `skip_in_automation` | BRIEF.md:10; AU-D12 | R1: stored tree re-read strictly, `conditions_invalid`; R4: `skip_in_automation` |
| RC-21 | CHANGED | GET, GET, POST | `/api/v1/app/broadcasts`, `/api/v1/app/broadcasts/{broadcast_id}`, `/api/v1/app/broadcasts/{broadcast_id}/cancel` | automation · read (the two reads), automation · update (cancel) | the Broadcast object in their answers — + `skip_in_automation`; a new cancel reason | AU-D12, AU-A12 | R1: stored tree re-read strictly, `conditions_invalid`; R4: `skip_in_automation` |
| RC-22 | CHANGED (route 75) | POST | `/api/v1/app/broadcasts/{broadcast_id}/send` | automation · update | send a broadcast — the stored audience is read again strictly before it is used | BRIEF.md:34; AU-A2, AU-D10, AU-D11 | R1: stored tree re-read strictly, `conditions_invalid`; R4: `skip_in_automation`; R7: a deleted property → `conditions_invalid` (AU-D30) |

## Broadcast segments

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-13 | CHANGED | GET | `/api/v1/app/segments` | contact · read (was automation · read) | list segments | BRIEF.md:15; AU-D14 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields) |
| RC-14 | CHANGED (route 78) | POST | `/api/v1/app/segments` | contact · update (was automation · create) | create a segment — the 21 condition fields | BRIEF.md:9, BRIEF.md:15; AU-D14, AU-D20 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields) |
| RC-15 | CHANGED | GET | `/api/v1/app/segments/{segment_id}` | contact · read (was automation · read) | read one segment | BRIEF.md:15; AU-D14 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields) |
| RC-16 | CHANGED (route 80) | PATCH | `/api/v1/app/segments/{segment_id}` | contact · update (was automation · update) | change a segment — the 21 condition fields | BRIEF.md:9, BRIEF.md:15; AU-D14, AU-D20 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields) |
| RC-17 | CHANGED | DELETE | `/api/v1/app/segments/{segment_id}` | contact · update (was automation · delete) | delete a segment | BRIEF.md:15; AU-D14 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields) |
| RC-18 | CHANGED (route 82) | POST | `/api/v1/app/segments/audience-count` | contact · read (was automation · read) | count an audience — + `skipped_in_automation`; the 21 condition fields | BRIEF.md:10, BRIEF.md:15, BRIEF.md:47; AU-D14 | R9: gate → `contact:*` (AS-BUILT R9); R1: the 15-field tree, 4,000-character cap; R2: `in_automation` (16 fields); R3: `has_unread`, `window_open` (18 fields); R5: `followers` (19 fields); R8: `followed_by_account` (20 fields); R7: `property` (21 fields); R4: `skipped_in_automation` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-9 | `GET /api/v1/app/contacts` | input, output, behaviour | 12 flat filters, each with its own query; the list and segments speak two filter languages | + `conditions` (URL-encoded JSON of the shared tree, at most 4,000 characters) and eight more flat filters (`tags_match` all \| any \| none, the followers range, in a flow, unread, assignee `me` \| `none`, window open, "you follow them"); every flat filter is built by its twin condition, so a chip means the same on the list and in a segment; no broadcast exclusions on the list; each contact gains `current_automation`, `is_followed_by_account`, `properties`; the 2-second timeout also applies with `conditions` | BRIEF.md:7; AU-D6, AU-D7, AU-D8 |
| RC-10 | `GET /api/v1/app/contacts/{contact_id}` | output | `open_run_count`, `comment_count`, `instagram_conversation` | + `counts` (`messages_sent`, `comments`, `automations_triggered`, read from stored rows), `current_automation`, `is_followed_by_account`, `properties` | BRIEF.md:14; AU-D13 |
| RC-11 | `PATCH /api/v1/app/contacts/{contact_id}` | input, output | `note`, `add_tags`, `remove_tags`, `is_automations_paused`, `expected_updated_at` | + `properties` (1 to 20 entries, `null` deletes a value, each value checked against its type; a wrong value or an unknown key → 422); the answer is the detail, `counts` included | BRIEF.md:18 |
| RC-12 | `POST /api/v1/app/contacts/bulk-actions` | input, behaviour | the list filters copied by hand into the background work, unknown keys silently dropped | every list filter, `conditions` included, kept as sent and read again strictly for every piece; the four actions unchanged; `delete` refused (400) — it has its own route (RC-6) | AU-D9, AU-D15 |
| RC-13 | `GET /api/v1/app/segments` | access | automation · read | contact · read (the same people: Viewers read) | AU-D14 |
| RC-14 | `POST /api/v1/app/segments` | access, input | automation · create; 8 condition fields | contact · update; 21 fields, a tree of at most 4,000 characters | AU-D14, AU-D20, AU-A11 |
| RC-15 | `GET /api/v1/app/segments/{segment_id}` | access | automation · read | contact · read | AU-D14 |
| RC-16 | `PATCH /api/v1/app/segments/{segment_id}` | access, input | automation · update; 8 condition fields | contact · update; 21 fields, a tree of at most 4,000 characters | AU-D14, AU-D20, AU-A11 |
| RC-17 | `DELETE /api/v1/app/segments/{segment_id}` | access | automation · delete | contact · update (the same people: Editors manage) | AU-D14 |
| RC-18 | `POST /api/v1/app/segments/audience-count` | access, input, output | automation · read; `matched`, `can_receive_now`, `is_counting`, `counted_at`; 8 condition fields | contact · read; + `skipped_in_automation` (the part of `can_receive_now` holding an open run; empty while counting); 21 fields | BRIEF.md:10; AU-D10, AU-D14 |
| RC-19 | `POST /api/v1/app/broadcasts` | input, output | no skip setting; 8 condition fields in its own `conditions` | + `skip_in_automation` (optional, yes by default); 21 fields | BRIEF.md:10; AU-D12 |
| RC-20 | `PATCH /api/v1/app/broadcasts/{broadcast_id}` | input, output | no skip setting | + `skip_in_automation` (counts toward "at least one field"); a draft only, otherwise today's 409 `broadcast_not_draft` | AU-D12 |
| RC-21 | the broadcast list, the broadcast read and the cancel | output | the Broadcast object; four cancel reasons | + `skip_in_automation`; `cancel_reason` may also be `audience_invalid` | AU-D12, AU-A12 |
| RC-22 | `POST /api/v1/app/broadcasts/{broadcast_id}/send` | behaviour | the copied tree is used as stored | read again strictly, with its references; a tree that no longer reads → 422 `broadcast_incomplete` (item `conditions`, reason `conditions_invalid`); the description says what `skip_in_automation` does for each mode (nothing for "when the chat opens") | AU-A2, AU-D10, AU-D11 |
