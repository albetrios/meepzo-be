# Frontend route map — feat-audience-2026-12-09-fqns

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map feat-audience-2026-12-09-fqns` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

No header, authentication or envelope change, and no route is removed. This iteration adds **8 routes** and changes
**16** — 14 rows, RC-9 … RC-22, where RC-21 is the three broadcast routes that only answer the Broadcast object — so app
routes go from 106 to 114 and all routes from 253 to 261 ([route-changes.md](route-changes.md),
[routes-final.md](routes-final.md)). Backend only ([AU-D1](decisions.md)): meepzo-fe builds the Audience screen
(formerly Contacts) from this map, and the API keeps the `contacts` name. Paths go after `/api/v1`; `RC-n` is the
route's number in [route-changes.md](route-changes.md). As built: [AS-BUILT.md](../AS-BUILT.md) rows R1–R12. The exact
request and answer shapes are in the OpenAPI document; every `reason` is listed with its status in
[`docs/reference/api/response-codes.md`](../../../docs/reference/api/response-codes.md).

### 1.1 Basics

| Topic | Rule |
| --- | --- |
| As before | Team organizations only; `channel_account_id` (`cha_…`) is required on the lists and in every create body; success is `200`, or `204` for a `DELETE`; snake_case fields; a `PATCH` takes the optional `expected_updated_at` (`409 record_changed` when the record changed since it was read) |
| New ids | `cprop_…` — a contact property (`:contact_property_id`; `property_id` inside a `property` condition). `cexp_…` — a contact export (`:contact_export_id`) |
| Idempotency | `X-Idempotency-Key` is required on the three new `POST`s — `/app/contact-properties`, `/app/contacts/bulk-deletions`, `/app/contact-exports` — and, as before, on the bulk actions, segment create, the audience count and broadcast create, cancel and send (the `Idem` column of section 3) |
| Plan gates | None new ([AU-A3](decisions.md), [AU-A26](decisions.md)): every new filter, the custom properties, bulk delete and the export are open on every plan. Segment save, change and count keep `feature:segments` (`403 plan_lacks_feature`); broadcasts keep theirs |
| Live updates | None. Poll the export's status (no notification — [AU-D18](decisions.md)); reload the list after a bulk action (no progress route) |

### 1.2 Permissions

Custom roles stay off, so the four fixed roles decide. Show each button by its code in `GET /auth/me/context` ›
`my_permissions`; a missing code answers `403 missing_permission`.

| Permission code | Allows now | Change | Held by |
| --- | --- | --- | --- |
| `contact:read` | the contact list and detail, the property list and one property; **the segment list, one segment and the audience count** | segments move here from `automation:read` ([AU-D14](decisions.md)) | Owner, Admin, Editor, Viewer |
| `contact:update` | change a contact and her property values, bulk tag and pause; **create, change and delete properties; save, change and delete segments** | segments move here from `automation:create` / `:update` / `:delete` (AU-D14) | Owner, Admin, Editor |
| `contact:delete` | delete one contact; **bulk delete** (new route) | — ([AU-D15](decisions.md)) | Owner, Admin |
| `contact:export` | **start an export and read its status and link — the requester's own export only** | **new code** ([AU-D18](decisions.md)) | Owner, Admin |

Moving the segments changes no one's access: Viewers still read and count, Editors still manage. Broadcasts keep the
`automation:*` codes.

### 1.3 One filter language — the condition tree `conditions`

The segments' condition tree is now the filter language of the whole Audience screen ([AU-D6](decisions.md),
[AU-D8](decisions.md)): a chip means the same on the list, in a saved segment, in a broadcast's own audience, in "select
all matching" and in the export.

- **Shape**: a group `{ "op": "and" | "or", "items": [...] }` of conditions and groups of conditions — at most **2
  levels**, at most **20 conditions** in all and at most **4,000 characters** of JSON. No NOT operator: each negative is
  its own value (`false`, `is_not`, `is_none_of`, `is_not_set`).
- **Where it goes**: `GET /app/contacts?conditions=<URL-encoded JSON>` (2–4,000 characters, RC-9); `conditions` in the
  body of `POST /app/segments` and `PATCH /app/segments/:segment_id` (RC-14, RC-16), of the audience count (RC-18) and of
  `POST /app/broadcasts` and `PATCH /app/broadcasts/:broadcast_id` (RC-19, RC-20); `filter.conditions` in the bulk
  actions, bulk deletions and export bodies (RC-12, RC-6, RC-7). The 4,000-character cap on saved trees means every
  saved segment can be opened on the list.
- **On the list, the tree leaves nobody out** ([AU-D7](decisions.md)): opted-out, paused and recently broadcast
  contacts are listed. A broadcast audience (and the audience count's `matched`) always leaves out opted-out, paused and
  deleted contacts and anyone who got a broadcast in the last 24 hours — so the list's total and `matched` can differ
  for the same tree. `opted_out: true` and `automations_paused: true` are valid in a segment but match nobody in a
  broadcast.
- **Every flat list filter is built by its twin condition** (below); flat filters and `conditions` AND together, and
  the twins never count toward the 20 conditions. `q` (search) and `assignee` are list only: `assignee` is never a
  condition (`me` depends on who is looking), so a segment cannot save it.

The 21 fields — the first 8 are today's, the rest are new:

| # | `field` | Keys | Matches | Flat twin on the list |
| --- | --- | --- | --- | --- |
| 1 | `tags` | `match` (`all` · `any` · `none`), `values` (1–20) | as before | `tags` + `tags_match` |
| 2 | `automation` | `automation_id`, `state`, `message_number` (with `got_message` only) | `started`, `finished`, `in_progress`, `never`, `tapped_hello`, `got_message` over the runs of the last 90 days; **new state `ran`**: any stored run, no lookback | `automation_id` (= `state: ran`) |
| 3 | `came_in` | `via`, `value` | as before | `first_automation_id` (= `via: first_automation`) |
| 4 | `commented` | `post`, `days`, `keyword`, `at_least` | as before | — |
| 5 | `active` | one of `last_message_within_hours`, `last_message_within_days`, `first_seen_within_days` | as before | — |
| 6 | `details` | `has` (`email` · `phone` · `neither` · `follows_account`) | as before | — |
| 7 | `story_activity` | `days` | as before | — |
| 8 | `no_broadcast` | `days` | as before | — |
| 9–13 | `has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused` | `value` (`true` · `false`) | `follows_account`: a never-checked contact matches neither value | `has_email`, `has_phone`, `is_following_account`, `is_opted_out`, `is_automations_paused` |
| 14 | `first_seen` | `from`, `to` (at least one; `from` before `to`; `to` exclusive) | an absolute range | `first_seen_from` / `first_seen_to` |
| 15 | `came_in_via` | `values` (raw ways to start) | any of them | `came_in_via` |
| 16 | `in_automation` | `value` | holds an open automation run (running or waiting) | `is_in_automation` |
| 17 | `has_unread` | `value` | her conversation has unread messages; `false` includes no conversation | `is_unread` |
| 18 | `window_open` | `value` | her chat window is open now; `false` includes never wrote | `is_window_open` |
| 19 | `followers` | `min`, `max` (at least one, 0–2,147,483,647, inclusive, `min` ≤ `max`) | an unknown follower count never matches | `followers_min` / `followers_max` |
| 20 | `followed_by_account` | `value` | the account follows her; a never-read contact matches neither value (1.12) | `is_followed_by_account` |
| 21 | `property` | `property_id` (`cprop_…`), `operator`, then `value`, `values`, `min` / `max`, `from` / `to` or `days` | the operators below | — (only inside `conditions`) |

`property` operators by the property's `type` ([AU-D20](decisions.md)) — every negative is the exact complement of its
positive, so it includes contacts with no value:

| `type` | Operators and keys |
| --- | --- |
| `text` | `is`, `is_not` (`value`, 1–500 characters), `contains` (`value`, 1–100, any case), `is_set`, `is_not_set` |
| `number` | `equals`, `not_equals`, `greater_than`, `at_least`, `less_than`, `at_most` (`value`), `between` (`min`, `max`, inclusive), `is_set`, `is_not_set` |
| `yes_no` | `is` (`value`: `true` · `false`), `is_set`, `is_not_set` |
| `date` | `on`, `before`, `after` (`value`, `YYYY-MM-DD`), `between` (`from`, `to`, inclusive), `within_last_days` (`days` 1–3,650, up to today), `is_set`, `is_not_set` |
| `one_of` | `is_any_of`, `is_none_of` (`values`: 1–50 of the property's option values), `is_set`, `is_not_set` |

An example the list takes as `conditions` (URL-encode it):

```json
{
  "op": "and",
  "items": [
    { "field": "in_automation", "value": false },
    { "field": "tags", "match": "any", "values": ["vip", "giveaway"] },
    {
      "op": "or",
      "items": [
        { "field": "followers", "min": 1000 },
        { "field": "property", "property_id": "cprop_abc123def456ghi789jkl", "operator": "is_any_of", "values": ["gold"] }
      ]
    }
  ]
}
```

**Errors** — all `400` with `errors[]`, the field path telling which part:

| Field | When |
| --- | --- |
| `querystring.conditions` | the text is not JSON |
| `querystring.conditions.<path>` (list) · `body.conditions.<path>` (segments, broadcasts, count) · `body.filter.conditions.<path>` (bulk, export) | an unknown field or key (an unknown field silently matched everyone before; now it is refused — [AU-A2](decisions.md)), a third level, a 21st condition, over 4,000 characters, an automation or a property (`….property_id`) that is not this account's, an operator, a value key or a value that does not fit the property's type (at `….operator` or that key) |

A list with `q` or `conditions` that runs past 2 seconds answers `504 gateway_timeout`. A cursor reused under other
filters or another `conditions` text starts again at the first page.

### 1.4 The contact list — `GET /app/contacts` (RC-9)

Every existing parameter keeps its meaning. New query parameters (flags are `true` / `false`; a value outside the list
answers `400`):

| Parameter | Values | Meaning |
| --- | --- | --- |
| `conditions` | URL-encoded JSON, 2–4,000 characters | the tree of 1.3 |
| `tags_match` | `all` (default) · `any` · `none` | how `tags` (up to 10) match; `all` is today's rule; without `tags` it answers `400` at `tags_match` |
| `followers_min`, `followers_max` | 0–2,147,483,647 | inclusive; an unknown follower count never matches; a minimum above the maximum answers `400` at `followers_min` |
| `is_in_automation` | flag | `true`: in an automation run still open (running or waiting); `false`: in none |
| `is_unread` | flag | `true`: her conversation has unread messages; `false`: none unread, or no conversation |
| `assignee` | `me` · `none` | `me`: her conversation is taken by you (an API key, or a user without a membership, gets an empty page); `none`: nobody took it, or no conversation (one the Instagram app holds is not `none`, as on the conversation list) |
| `is_window_open` | flag | `true`: she wrote in the last 24 hours, or started from an ad in the last 7 days; `false`: closed, or never wrote |
| `is_followed_by_account` | flag | the account follows her; a never-read contact matches neither value (1.12) |

A flat `automation_id` naming an unknown automation still gives an empty page; inside `conditions` it is a `400`.

### 1.5 The Contact object — list, detail and the change answer (RC-9 … RC-11)

| Field | On | Value |
| --- | --- | --- |
| `current_automation` | list item, detail | `{ id, name }` of the automation of her newest open run, or `null` when she is in none ([AU-A4](decisions.md)) |
| `is_followed_by_account` | list item, detail | `true`, `false`, or `null` — her profile was never read (1.12); beside the existing `is_following_account` ("she follows you") |
| `properties` | list item, detail | `{ <key>: value }` — her **set** custom property values only (`{}` when none): a text, a number, `true` / `false`, a `YYYY-MM-DD` date, or a one-of property's option **`value`** (not its label) |
| `counts` | detail only — `GET /app/contacts/:contact_id` and the `PATCH` answer, never the list | `{ messages_sent, comments, automations_triggered }`, whole numbers, never `null` ([AU-D13](decisions.md)) |

What the counts mean: `messages_sent` — automation, broadcast and team replies actually sent to her, what the team
typed in the Instagram app included ([AU-A13](decisions.md)), never her own, kept 12 months; `comments` — the same
number as the existing `comment_count`, which stays ([AU-A23](decisions.md)); `automations_triggered` — every stored run
of hers, whatever its status (runs are kept about 3–6 months). They are read from stored rows, so they **shrink** as
rows age out — label them "recent", not "lifetime". The object has room for a later `counts.link_clicks` (another
developer's work).

### 1.6 Custom properties (RC-1 … RC-5, and RC-11)

Per channel account, at most **20**, ordered oldest first, no reordering ([AU-D19](decisions.md),
[AU-A18](decisions.md)). No audit entry is written for the property routes.

| # | Method and path | Gate | Idem | Notes |
| --- | --- | --- | --- | --- |
| RC-1 | `GET /app/contact-properties?channel_account_id=…` | `contact:read` | | the account's properties in one page, no paging |
| RC-2 | `POST /app/contact-properties` | `contact:update` | req | body `channel_account_id`, `key`, `label`, `type`, `options` (one-of only) |
| RC-3 | `GET /app/contact-properties/:contact_property_id` | `contact:read` | | one property |
| RC-4 | `PATCH /app/contact-properties/:contact_property_id` | `contact:update` | | at least one of `label`, `options`; `expected_updated_at`; `key` and `type` are fixed (`400`) |
| RC-5 | `DELETE /app/contact-properties/:contact_property_id` | `contact:update` | | deletes it with every contact's value; a repeat answers `404` |

**Contact property**: `id` (`cprop_…`), `channel_account_id`, `key`, `label`, `type`, `options` (`[{ value, label }]`
or `null`), `created_at`, `updated_at`.

- `key`: a lowercase letter, then up to 39 lowercase letters, digits or underscores; fixed once created; unique in the
  account (`409 contact_property_key_taken`); never one of the export's fixed columns (1.8 — `400` at `key`).
- `label`: 1–50 characters after trim, unique in the account in any case (`409 contact_property_label_taken`).
- `type`: `text` · `number` · `yes_no` · `date` · `one_of`; fixed once created.
- `options`: required for `one_of` and refused for any other type — 1–50 `{ value, label }`, `value` 1–40 lowercase
  letters, digits or underscores, each value and each label once. On `PATCH` send **the full new list**: a new value
  adds an option, a new label relabels one, and an option left out is removed **with every contact's value holding
  it** ([AU-A17](decisions.md)).
- The 21st property answers `409 resource_limit_reached`.
- **In use**: deleting a property, or removing an option, while a saved segment or a broadcast that is not done or
  cancelled names it in its conditions answers `409 contact_property_in_use` ([AU-D21](decisions.md),
  [AU-A16](decisions.md)) — tell the person to change those first.

**Setting values** — `PATCH /app/contacts/:contact_id` (RC-11) takes `properties`: 1–20 entries
`{ <key>: value | null }` (none or more than 20 answers `400` at `properties`); `null` deletes the value; it counts as a
field for "send at least one field". Each value is checked against its property: a text of 1–500 characters (trimmed),
a number with at most 4 decimals below 10^14, `true` / `false`, a real `YYYY-MM-DD` date, or one of a one-of property's
option values. A key the account does not have answers `422 contact_property_not_found`, a value its property refuses
`422 contact_property_value_invalid` — each with `errors[]` at `body.properties.<key>`; a too-many-tags problem
(`422 contact_tag_limit`) is answered first. The answer is the contact detail.

### 1.7 Bulk delete and "select all matching" (RC-6, RC-12)

- **Bulk delete** (new, RC-6): `POST /app/contacts/bulk-deletions`, `contact:delete` (Owner, Admin),
  `X-Idempotency-Key` required. Body `channel_account_id` and exactly one of `contact_ids` (1–500 distinct `con_…`) or
  `filter` (the list's filters, `conditions` included, without sort and paging). Each contact is erased exactly like
  the single delete — personal data cleared, her open runs, waiting messages and waiting broadcast places cancelled, tag
  counts lowered — and **it cannot be undone**. Only contacts that existed when the person clicked are erased; one who arrives later is kept. The answer
  is the bulk answer `{ action: "delete", matched_count, is_queued: true }`; the work runs in the background in pieces
  of 100. One audit entry `app.contact.bulk_delete`.
- **Bulk actions** (changed, RC-12): `POST /app/contacts/bulk-actions` keeps its four actions (`add_tag`,
  `remove_tag`, `pause_automations`, `resume_automations`) and its answer, but `filter` now takes **every** list filter,
  `conditions` and the new flat parameters included ([AU-D9](decisions.md)) — before, unknown filter keys were silently
  dropped, which widened the action. `action: "delete"` answers `400` at `body.action` (use RC-6).
- **Both**: more than 100,000 matches answer `422 contact_bulk_too_many`; `503 contact_bulk_action_unavailable` as
  before; `404 channel_account_not_found`; a filter error answers `400` at `body.filter…` (tree errors at
  `body.filter.conditions.<path>`). The filter is kept as sent and read again for every piece: one that no longer reads,
  or names an automation or property that is gone, stops the action without touching anyone further. `assignee: "me"`
  in a filter is the user who started it (an API key selects nobody). There is no progress route — reload the list.

### 1.8 CSV export (RC-7, RC-8)

| # | Method and path | Gate | Idem | Notes |
| --- | --- | --- | --- | --- |
| RC-7 | `POST /app/contact-exports` | `contact:export` | req | body `channel_account_id` and at most one of `contact_ids` (1–500 distinct `con_…`) or `filter` (as RC-6); neither = the whole account; both answer `400` |
| RC-8 | `GET /app/contact-exports/:contact_export_id` | `contact:export` | | the export's status, with a fresh download link once it is ready |

- **Who**: Owner and Admin, a signed-in user only (an API key answers `401`); only the requester reads an export —
  anyone else, another organization, or a purged export answers `404 contact_export_not_found`.
- **One running export per requester and account** ([AU-A19](decisions.md)): while yours is `pending` or `processing`,
  a new `POST` answers that one. There is no export list and no download route — keep the `cexp_…` id the `POST`
  answers.
- **Contact export** object: `id` (`cexp_…`), `channel_account_id`, `status` (`pending` · `processing` · `completed` ·
  `failed`), `row_count`, `is_truncated`, `file_name`, `byte_size`, `download_url` and `download_url_expires_at` (both
  `null` unless completed and not expired), `expires_at`, `error_code` (`selection_invalid` · `storage_failed` ·
  `build_failed` · `export_stuck`, `null` unless failed), `created_at`, `completed_at`, `failed_at`. A failed build is
  not an error answer: `200` with `status: "failed"` and its `error_code`.
- **Poll RC-8** until `completed` (no notification — [AU-D18](decisions.md)). Every read of a completed export mints a
  **fresh link valid 15 minutes** (`download_url_expires_at`) that downloads the file under `file_name`; ask again for a
  new one rather than storing the link. The file and the export are **deleted 24 hours** after it is built
  ([AU-D17](decisions.md)). A `pending` export not picked up within 2 minutes, or a `processing` one not done within 15,
  is started again by your read — at most 3 times, then `failed` with `export_stuck`.
- **Size**: at most **100,000 rows**; past that the file is cut and `is_truncated` is `true`.
- **The file** ([AU-D16](decisions.md), [AU-A14](decisions.md), [AU-D31](decisions.md)): UTF-8 with a byte-order mark;
  the columns `username`, `full_name`, `email`, `phone`, `followers_count`, `is_following_account`,
  `is_followed_by_account`, `tags`, `came_in_via`, `first_seen_at`, `last_message_received_at`, `messages_sent`,
  `comments`, `automations_triggered`, then one column per custom property (its `key`, in the property list's order);
  ISO 8601 dates, `true` / `false`, tags joined with `|`, a one-of value written as its **label**. Never the team's
  private note, the Instagram user id or the picture link. A cell starting with `=`, `+`, `-` or `@` gets a leading `'`,
  except a phone that is exactly `+` and 10–15 digits.
- **Rate limits**: `POST` 5 per 5 minutes, `GET` 30 per minute, per user.
- **Audit**: `app.contact_export.create` (a new export, not the answer of a running one) and
  `app.contact_export.url_minted` (every link).

### 1.9 Segments and the audience count (RC-13 … RC-18)

- **Gates** move to `contact:read` (list, one, count) and `contact:update` (save, change, delete) — 1.2.
- **Conditions**: the 21 fields of 1.3 and the 4,000-character cap on save and change; the Segment object's shape is
  unchanged (`conditions` may now hold any of the 21 fields).
- **The audience count** (`POST /app/segments/audience-count`, RC-18) adds **`skipped_in_automation`**: of
  `can_receive_now`, the people holding an open automation run — exactly whom a `now` broadcast with
  `skip_in_automation` on would skip; counted whatever a broadcast's setting. The answer is `matched`,
  `can_receive_now`, `skipped_in_automation`, `is_counting`, `counted_at` — the three numbers and `counted_at` are
  `null` while `is_counting` is `true`. A count is cached 60 seconds, so `has_unread` and `window_open` may drift inside
  that minute.

### 1.10 Broadcasts (RC-19 … RC-22)

- **`skip_in_automation`** (boolean, [AU-D12](decisions.md)) on `POST /app/broadcasts` (optional, default `true`) and
  `PATCH /app/broadcasts/:broadcast_id` (counts as a field; a draft only — otherwise `409 broadcast_not_draft`), and on
  every Broadcast object (the list, one broadcast, the cancel and send answers). Existing drafts were set `true`, every
  other existing broadcast `false`. A non-boolean answers `400` at `skip_in_automation`.
- **What it does** ([AU-D10](decisions.md), [AU-D11](decisions.md)): for `now` and `scheduled`, a person of the audience
  who holds an open automation run when the audience is built is recorded **skipped**, reason `in_automation`, and
  counted in `numbers.matched` and `numbers.skipped` — so the totals match the preview's `skipped_in_automation`.
  Someone who starts a run after that still gets the broadcast. `when_chat_opens` ignores the setting: she always waits
  until her runs end. Recipients are not listed by any route; `in_automation` reaches the screen only inside
  `numbers.skipped`.
- **The send re-reads the stored tree** (RC-22): a tree that no longer reads, or names a custom property that is gone,
  answers `422 broadcast_incomplete` with an `errors[]` item on `conditions`, reason **`conditions_invalid`** (new); a
  deleted automation keeps today's `automation_deleted`.
- **`cancel_reason`** may now be **`audience_invalid`** (beside `owner`, `plan_feature_off`, `organization_off`,
  `automation_gone`): the background audience build found a tree that no longer reads or names a property that is
  gone, and stopped instead of reaching a wider audience.

### 1.11 New error reasons and values

| Status · value | Where | When |
| --- | --- | --- |
| `400` (field errors) | RC-9, the segment and broadcast writes, the count, RC-2, RC-4, RC-11, RC-6, RC-7, RC-12 | 1.3, 1.4, 1.6, 1.7, 1.8 |
| `404 contact_property_not_found` | RC-3, RC-4, RC-5 | not this organization's, or deleted |
| `409 contact_property_key_taken` · `contact_property_label_taken` | RC-2 (`key`), RC-2 and RC-4 (`label`) | the account has it |
| `409 contact_property_in_use` | RC-4 (a removed option), RC-5 | a saved segment or a broadcast not done or cancelled names it |
| `409 resource_limit_reached` | RC-2 | the account has 20 properties |
| `422 contact_property_not_found` · `contact_property_value_invalid` | RC-11 | an unknown key; a value its property refuses (`errors[]` at `body.properties.<key>`) |
| `404 contact_export_not_found` | RC-8 | not yours, not this organization's, or purged |
| `422 contact_bulk_too_many` | RC-6 (new route), RC-12 | more than 100,000 matches |
| `422 broadcast_incomplete` item reason `conditions_invalid` | RC-22 | the stored tree no longer reads or names a deleted property |
| `cancel_reason: audience_invalid` | the Broadcast object | 1.10 |
| `504 gateway_timeout` | RC-9 | now also with `conditions` (past 2 seconds) |
| notification `broadcast.stopped`, `data.reason: audience_invalid` | `GET /notify/notifications` | a broadcast stopped because a custom property in its conditions was deleted — its own copy ("a custom property in its audience conditions was deleted"), beside today's `automation_gone` |

**A deleted property in a stored tree** ([AU-D30](decisions.md)): a property's delete is refused while a saved segment
or an unfinished broadcast names it, so this is rare — it can only meet a count or a build queued just before the
delete. It takes the deleted-automation path: the send answers `422 broadcast_incomplete` · `conditions_invalid`, the
audience build cancels the broadcast `audience_invalid` with the `broadcast.stopped` notice above, and a background
count stores no numbers. A new count of an unsaved tree naming it answers `400` at `….property_id`.

### 1.12 Release blocker — "you follow them" (`is_followed_by_account`)

[AU-D28](decisions.md), [AU-D29](decisions.md): Meta documents `is_business_follow_user`, but no live call has
confirmed it yet. **Before this ships, one real profile read on a connected Instagram account must confirm Meta accepts
the field**; if Meta rejects it, the backend takes it out of the profile request and parks job 13. For the frontend:

- Build the "you follow them" chip, column, segment condition and CSV column so they can be hidden without a release
  (for example behind a frontend flag) until the backend confirms the check.
- Show `null` as "unknown", never as "no". It stays `null` for every contact from before this release (no back-fill),
  and for people who only commented: the profile is read once, when the contact is new, and Instagram shows it only for
  someone who messaged the account.
- The `true` / `false` filter and condition never match a `null` contact.

## 2. Each design operation → its route

Brief mode: there is no design drop and no `schema-routes.md` ([`intake-files/BRIEF.md`](../intake-files/BRIEF.md),
[AU-D1](decisions.md)). The operations are the brief's jobs, grouped by the parts of the Audience screen and the
features of [KICKOFF.md › Features and order](../KICKOFF.md) (stories in [features/](features/)). Paths go after
`/api/v1`; every route is team only and takes the account the account menu selected.

### 2.1 Audience list — chips, filters and saved views

Features: filter-language, in-a-flow, chat-filters, followers-and-tag-modes, you-follow-them, custom-properties.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Load the list | `GET /app/contacts?channel_account_id=…` (RC-9) | search, sorts and paging as before; each row carries `current_automation`, `is_followed_by_account`, `properties` (1.5) |
| Any combination of chips | the same route with `conditions` (URL-encoded JSON) | the tree of 1.3; ANDs with the flat parameters; nobody is left out ([AU-D7](decisions.md)) |
| "In a flow" chip and column | `is_in_automation=true` or `false`; `current_automation` on each row | the newest open run's automation |
| Unread, assigned to me, unassigned, window open | `is_unread`, `assignee=me` or `none`, `is_window_open` | `assignee` is list only — never saved in a segment |
| Followers range | `followers_min`, `followers_max` | inclusive |
| Tags any / all / none | `tags` + `tags_match` | `all` is the default |
| "You follow them" chip and column | `is_followed_by_account` | release blocker (1.12) — hideable; `null` is "unknown" |
| A custom property chip | inside `conditions` only (`field: "property"`) | operators by type (1.3); the property list from `GET /app/contact-properties` |
| A custom property column | `properties` on each row | a one-of shows the option `value` — map it to its label from the property |
| Save the chips as a segment | `POST /app/segments` with the same tree (RC-14) | `contact:update`; `feature:segments`; drop `q` and `assignee` first |
| Open a saved segment on the list | `GET /app/segments/:segment_id` (RC-15), then its `conditions` as the list's `conditions` | every saved tree fits the list's 4,000 characters |
| Choose and save the columns | none | kept in the browser (BRIEF AU9 — no backend work) |

### 2.2 A contact

Features: engagement-counts, in-a-flow, custom-properties, you-follow-them.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Open a contact | `GET /app/contacts/:contact_id` (RC-10) | + `counts`, `current_automation`, `is_followed_by_account`, `properties` |
| Engagement counts | the same route, `counts` | detail only, not on list rows; recent, not lifetime (1.5) |
| Set or clear her custom property values | `PATCH /app/contacts/:contact_id` (RC-11) `properties` | `contact:update`; `null` clears; `422` per key at `body.properties.<key>`; answers the detail |
| Note, tags, pause automations for her | `PATCH /app/contacts/:contact_id` | as before |
| Delete her | `DELETE /app/contacts/:contact_id` | unchanged; `contact:delete` |

### 2.3 Custom properties (settings)

Feature: custom-properties.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| List the account's properties | `GET /app/contact-properties?channel_account_id=…` (RC-1) | at most 20, oldest first, one page |
| Add a property | `POST /app/contact-properties` (RC-2) | `X-Idempotency-Key` required; `key` and `type` cannot change later — say so in the form |
| Open one | `GET /app/contact-properties/:contact_property_id` (RC-3) | |
| Rename it; add, rename or remove options | `PATCH /app/contact-properties/:contact_property_id` (RC-4) | send the full option list; a removed option deletes the values holding it — confirm first; `409 contact_property_in_use` |
| Delete it | `DELETE /app/contact-properties/:contact_property_id` (RC-5) | deletes every value too — confirm first; `409 contact_property_in_use` while a segment or live broadcast uses it |

### 2.4 Bulk bar — chosen contacts or "select all matching"

Features: bulk-delete, filter-language.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Tag, untag, pause or resume many | `POST /app/contacts/bulk-actions` (RC-12) | `X-Idempotency-Key` required; `filter` = the list's current filters and `conditions`; refuses `delete` |
| Delete many | `POST /app/contacts/bulk-deletions` (RC-6, new) | `contact:delete` (Owner, Admin); `X-Idempotency-Key` required; cannot be undone — confirm first (the list's total shows how many); the answer's `matched_count`; pieces of 100 in the background |
| Export the chosen contacts or the matches | `POST /app/contact-exports` (RC-7) | `contact_ids` or `filter`, or neither for the whole account (2.5) |
| See the result | `GET /app/contacts` again | no progress route |

### 2.5 Export

Feature: csv-export.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Start an export | `POST /app/contact-exports` (RC-7) | `contact:export` (Owner, Admin); signed-in users only; `X-Idempotency-Key` required; answers your running export if there is one |
| Show its progress | `GET /app/contact-exports/:contact_export_id` (RC-8) | poll; `pending` → `processing` → `completed` or `failed` with `error_code`; show "cut at 100,000 rows" when `is_truncated` |
| Download | `download_url` from RC-8 | valid 15 minutes — read RC-8 again for a fresh one; the file is gone after 24 hours |
| "Your export is ready" notice | none | no notification ([AU-D18](decisions.md)) — poll |

### 2.6 Segments

Features: segment-permissions, filter-language, broadcast-skip.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| List segments | `GET /app/segments` (RC-13) | now `contact:read` |
| Open one | `GET /app/segments/:segment_id` (RC-15) | `contact:read`; `conditions` may hold any of the 21 fields |
| Save, change, delete | `POST /app/segments` (RC-14), `PATCH /app/segments/:segment_id` (RC-16), `DELETE /app/segments/:segment_id` (RC-17) | now `contact:update` — Editors manage, Viewers do not; save and change keep `feature:segments` |
| "How many match, how many can get it now, how many are in a flow" | `POST /app/segments/audience-count` (RC-18) | `contact:read`; `X-Idempotency-Key` required; + `skipped_in_automation`; `null` numbers while counting |

### 2.7 Broadcast editor and send

Feature: broadcast-skip.

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| "Skip people in an automation" switch | `POST /app/broadcasts` (RC-19), `PATCH /app/broadcasts/:broadcast_id` (RC-20) `skip_in_automation` | on by default; drafts only (`409 broadcast_not_draft`); say it has no effect on "when the chat opens" |
| A one-off audience | the same routes, `conditions` | the 21 fields, 4,000 characters |
| Preview how many will be skipped | `POST /app/segments/audience-count` (RC-18) | `skipped_in_automation` of `can_receive_now` |
| Send | `POST /app/broadcasts/:broadcast_id/send` (RC-22) | new `422 broadcast_incomplete` item reason `conditions_invalid` |
| Results and "stopped" | `GET /app/broadcasts`, `GET /app/broadcasts/:broadcast_id` (RC-21) | skipped people count in `numbers.skipped`; `cancel_reason` may be `audience_invalid`; the `broadcast.stopped` notice (1.11) |

**Reading section 3.** Its `#` column is blank: this iteration's route review numbers its routes RC-1 … RC-22
([route-changes.md](route-changes.md)), which section 3 does not carry — the RC number of each new or changed route is
in the tables above.

## 3. Every available route

<!-- GENERATED:START -->

261 routes, from `docs/routes.txt`.
Paths drop `/api/v1`; the health and operations routes in the last module sit outside it.
**Gate**: a permission code, `signed in`, `public`, `platform admin` or a token. **Idem** `req`:
`X-Idempotency-Key` required. **Team** `team`: team organizations only (`422` on a personal one).
**#**: the route review number (blank where the review does not name the route). Success is `200`,
or `204` for a `DELETE`. **What it does** is the OpenAPI summary.

| Module | Routes |
| --- | --- |
| [App (the product)](#app-the-product) | 114 |
| [Session and account](#session-and-account) | 52 |
| [Organization and team](#organization-and-team) | 44 |
| [Files](#files) | 4 |
| [Notifications and webhooks](#notifications-and-webhooks) | 14 |
| [Subscription billing (the platform)](#subscription-billing-the-platform) | 19 |
| [Platform administration and operations](#platform-administration-and-operations) | 14 |

### App (the product)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/app/analytics/automations/:automation_id` | `instagram-account:read` |  | team |  | Get automation analytics |
| GET | `/app/analytics/broadcasts/:broadcast_id` | `instagram-account:read` |  | team |  | Get broadcast analytics |
| GET | `/app/analytics/channel-accounts/:channel_account_id` | `instagram-account:read` |  | team |  | Get Instagram account analytics |
| GET | `/app/automations` | `automation:read` |  | team |  | List automations |
| POST | `/app/automations` | `automation:create` | req | team |  | Save an automation draft |
| GET | `/app/automations/:automation_id` | `automation:read` |  | team |  | Get an automation |
| PATCH | `/app/automations/:automation_id` | `automation:update` |  | team |  | Save automation content |
| DELETE | `/app/automations/:automation_id` | `automation:delete` |  | team |  | Delete an automation |
| POST | `/app/automations/:automation_id/backfills` | `automation:update` | req | team |  | Answer past comments |
| GET | `/app/automations/:automation_id/backfills/:automation_backfill_id` | `automation:read` |  | team |  | Get a past-comments read |
| POST | `/app/automations/:automation_id/duplicate` | `automation:create` | req | team |  | Duplicate an automation |
| POST | `/app/automations/:automation_id/failed-messages/retry` | `automation:update` | req | team |  | Retry an automation's failed messages |
| GET | `/app/automations/:automation_id/failed-messages/summary` | `automation:read` |  | team |  | Count an automation's failed messages |
| POST | `/app/automations/:automation_id/go-live` | `automation:update` |  | team |  | Go live |
| GET | `/app/automations/:automation_id/health` | `automation:read` |  | team |  | Get an automation's health |
| POST | `/app/automations/:automation_id/keyword-test` | `automation:read` |  | team |  | Test an automation |
| POST | `/app/automations/:automation_id/pause` | `automation:update` |  | team |  | Pause an automation |
| GET | `/app/broadcasts` | `automation:read` |  | team |  | List broadcasts |
| POST | `/app/broadcasts` | `automation:create` | req | team |  | Create a broadcast draft |
| GET | `/app/broadcasts/:broadcast_id` | `automation:read` |  | team |  | Get a broadcast |
| PATCH | `/app/broadcasts/:broadcast_id` | `automation:update` |  | team |  | Update a broadcast draft |
| DELETE | `/app/broadcasts/:broadcast_id` | `automation:delete` |  | team |  | Delete a broadcast |
| POST | `/app/broadcasts/:broadcast_id/cancel` | `automation:update` | req | team |  | Cancel a broadcast |
| POST | `/app/broadcasts/:broadcast_id/send` | `automation:update` | req | team |  | Send a broadcast |
| POST | `/app/contact-exports` | `contact:export` | req | team |  | Start a contact export |
| GET | `/app/contact-exports/:contact_export_id` | `contact:export` |  | team |  | Get a contact export |
| GET | `/app/contact-properties` | `contact:read` |  | team |  | List contact properties |
| POST | `/app/contact-properties` | `contact:update` | req | team |  | Create a contact property |
| GET | `/app/contact-properties/:contact_property_id` | `contact:read` |  | team |  | Get a contact property |
| PATCH | `/app/contact-properties/:contact_property_id` | `contact:update` |  | team |  | Update a contact property |
| DELETE | `/app/contact-properties/:contact_property_id` | `contact:update` |  | team |  | Delete a contact property |
| GET | `/app/contact-tags` | `contact:read` |  | team |  | List contact tags |
| GET | `/app/contacts` | `contact:read` |  | team |  | List contacts |
| GET | `/app/contacts/:contact_id` | `contact:read` |  | team |  | Get a contact |
| PATCH | `/app/contacts/:contact_id` | `contact:update` |  | team |  | Update a contact |
| DELETE | `/app/contacts/:contact_id` | `contact:delete` |  | team |  | Delete a contact |
| GET | `/app/contacts/:contact_id/activity` | `contact:read` |  | team |  | List a contact's activity |
| GET | `/app/contacts/:contact_id/automation-outcomes` | `contact:read` |  | team |  | Show why a contact did or didn't get each automation's DM |
| POST | `/app/contacts/:contact_id/failed-messages/retry` | `contact:update` | req | team |  | Retry a contact's failed messages |
| GET | `/app/contacts/:contact_id/failed-messages/summary` | `contact:read` |  | team |  | Count a contact's failed messages |
| GET | `/app/contacts/:contact_id/trace` | `contact:read` |  | team |  | Trace why a contact's comments and messages did or didn't get through |
| POST | `/app/contacts/bulk-actions` | `contact:update` | req | team |  | Run a bulk action on contacts |
| POST | `/app/contacts/bulk-deletions` | `contact:delete` | req | team |  | Delete contacts in bulk |
| GET | `/app/health/problems` | `automation:read` |  | team |  | List the organization's health problems |
| GET | `/app/saved-replies` | `contact:read` |  | team |  | List saved replies |
| POST | `/app/saved-replies` | `contact:update` | req | team |  | Create a saved reply |
| GET | `/app/saved-replies/:saved_reply_id` | `contact:read` |  | team |  | Get a saved reply |
| PATCH | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Update a saved reply |
| DELETE | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Delete a saved reply |
| GET | `/app/segments` | `contact:read` |  | team |  | List segments |
| POST | `/app/segments` | `contact:update` | req | team |  | Create a segment |
| GET | `/app/segments/:segment_id` | `contact:read` |  | team |  | Get a segment |
| PATCH | `/app/segments/:segment_id` | `contact:update` |  | team |  | Update a segment |
| DELETE | `/app/segments/:segment_id` | `contact:update` |  | team |  | Delete a segment |
| POST | `/app/segments/audience-count` | `contact:read` | req | team |  | Count a segment audience |
| GET | `/app/social/channel-accounts` | `channel-account:read` |  | team |  | List channel accounts |
| GET | `/app/social/channel-accounts/:channel_account_id` | `channel-account:read` |  | team |  | Get a channel account |
| DELETE | `/app/social/channel-accounts/:channel_account_id` | `channel-account:manage` |  | team |  | Disconnect a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/activate` | `channel-account:manage` | req | team |  | Choose an active channel account |
| GET | `/app/social/channel-accounts/:channel_account_id/capabilities` | `channel-account:read` |  | team |  | List what a channel account can do |
| POST | `/app/social/channel-accounts/:channel_account_id/pause` | `channel-account:manage` |  | team |  | Pause a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/resume` | `channel-account:manage` |  | team |  | Resume a channel account |
| GET | `/app/social/channel-connections` | `channel-account:read` |  | team |  | List channel connections |
| GET | `/app/social/channel-connections/:channel_connection_id` | `channel-account:read` |  | team |  | Get a channel connection |
| DELETE | `/app/social/channel-connections/:channel_connection_id` | `channel-account:manage` |  | team |  | Disconnect a business |
| POST | `/app/social/channel-connections/:channel_connection_id/accounts` | `channel-account:manage` | req | team |  | Connect picked channel accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ad-accounts` | `channel-account:read` |  | team |  | List a channel connection's ad accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ads` | `channel-account:read` |  | team |  | List one ad account's ads |
| POST | `/app/social/channel-connections/:channel_connection_id/reconnect` | `channel-account:manage` |  | team |  | Start a reconnect of a channel connection |
| GET | `/app/social/channel-connections/:channel_connection_id/shared-assets` | `channel-account:read` |  | team |  | List a channel connection's shared assets |
| POST | `/app/social/channel-connections/:provider/callback` | `channel-account:manage` | req | team |  | Finish a channel connection |
| GET | `/app/social/channel-connections/:provider/connect-options` | `channel-account:read` |  | team |  | Read the connect options |
| POST | `/app/social/channel-connections/:provider/data-deletion` | public |  |  |  | Meta: delete the person's data (data deletion) |
| POST | `/app/social/channel-connections/:provider/deauthorize` | public |  |  |  | Meta: the app was removed (deauthorize) |
| POST | `/app/social/channel-connections/:provider/start` | `channel-account:manage` |  | team |  | Start a channel connection |
| GET | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Verify the Instagram webhook subscription |
| POST | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Receive an Instagram webhook delivery |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments` | `instagram-account:read` |  | team |  | List an Instagram account’s comments |
| DELETE | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id` | `instagram-comment:manage` |  | team |  | Delete an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/automation-outcomes` | `instagram-account:read` |  | team |  | Show why automations did or didn't answer a comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide` | `instagram-comment:manage` |  | team |  | Hide an Instagram comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies` | `instagram-comment:manage` | req | team |  | Reply to an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/trace` | `instagram-account:read` |  | team |  | Trace why a comment did or didn't get a DM |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide` | `instagram-comment:manage` |  | team |  | Unhide an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/diagnostics` | `instagram-account:read` |  | team |  | Get an Instagram account's support diagnostics |
| GET | `/app/social/instagram/accounts/:channel_account_id/health` | `instagram-account:read` |  | team |  | Get an Instagram account's health |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights` | `instagram-account:read` |  | team |  | Get Instagram account insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media` | `instagram-account:read` |  | team |  | List Instagram media insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id` | `instagram-account:read` |  | team |  | Get Instagram media insight |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/stories` | `instagram-account:read` |  | team |  | List Instagram story insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/media` | `instagram-account:read` |  | team |  | List Instagram posts and reels |
| GET | `/app/social/instagram/accounts/:channel_account_id/mentions` | `instagram-account:read` |  | team |  | List Instagram mentions |
| POST | `/app/social/instagram/accounts/:channel_account_id/message-access-checks` | `instagram-account:manage` |  | team |  | Check message access now |
| GET | `/app/social/instagram/accounts/:channel_account_id/sending-status` | `instagram-account:read` |  | team |  | Get an Instagram account sending status |
| PATCH | `/app/social/instagram/accounts/:channel_account_id/settings` | `instagram-account:manage` |  | team |  | Change an Instagram account settings |
| GET | `/app/social/instagram/accounts/:channel_account_id/stories` | `instagram-account:read` |  | team |  | List live Instagram stories |
| GET | `/app/social/instagram/accounts/:channel_account_id/tagged-media` | `instagram-account:read` |  | team |  | List Instagram tagged media |
| GET | `/app/social/instagram/conversations` | `contact:read` |  | team |  | List Instagram conversations |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:read` |  | team |  | Get an Instagram conversation |
| PATCH | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:update` |  | team |  | Update an Instagram conversation |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:read` |  | team |  | List an Instagram conversation’s messages |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:update` | req | team |  | Reply in an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions` | `contact:update` |  | team |  | React to an Instagram message |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:read` |  | team |  | List an Instagram conversation’s notes |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:update` | req | team |  | Add a note to an Instagram conversation |
| DELETE | `/app/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id` | `contact:update` |  | team |  | Remove a note from an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/read` | `contact:read` |  | team |  | Mark an Instagram conversation read |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/release` | `contact:update` |  | team |  | Release an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/take` | `contact:update` |  | team |  | Take an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/typing` | `contact:update` |  | team |  | Send the typing indicator in an Instagram conversation |
| GET | `/app/social/instagram/conversations/changes` | `contact:read` |  | team |  | Poll Instagram conversation changes |
| GET | `/app/social/instagram/conversations/counts` | `contact:read` |  | team |  | Count Instagram conversations |
| GET | `/app/social/instagram/webhook-events` | `instagram-webhook-event:read` |  | team |  | List received Instagram webhook events |
| GET | `/app/usage` | `organization:read` |  | team |  | Get the organization usage |

### Session and account

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/auth/email/confirm` | public |  |  |  | Confirm the email with the emailed link |
| POST | `/auth/email/login` | public |  |  |  | Log in with an email verification code |
| POST | `/auth/email/send-code` | public |  |  |  | Send email sign-in code |
| POST | `/auth/login` | public |  |  |  | Login with email and password |
| POST | `/auth/logout` | token (access-token) |  |  |  | Logout current session |
| GET | `/auth/me/auth-methods` | signed in |  |  |  | List my auth methods |
| POST | `/auth/me/auth-methods` | signed in |  |  |  | Add auth method |
| DELETE | `/auth/me/auth-methods/:auth_method_id` | signed in |  |  |  | Remove auth method |
| GET | `/auth/me/context` | signed in |  |  |  | Get my session context |
| GET | `/auth/me/mfa` | signed in |  |  |  | List enrolled MFA methods |
| DELETE | `/auth/me/mfa/:mfa_method_id` | signed in |  |  |  | Remove MFA method |
| POST | `/auth/me/mfa/enroll` | signed in |  |  |  | Begin MFA enrollment (phase 1 of 2) |
| POST | `/auth/me/mfa/enroll/confirm` | signed in |  |  |  | Confirm MFA enrollment (phase 2 of 2) |
| POST | `/auth/me/mfa/verify` | signed in |  |  |  | Verify MFA code |
| GET | `/auth/me/sessions` | signed in |  |  |  | List my active sessions |
| DELETE | `/auth/me/sessions` | signed in |  |  |  | Revoke all sessions |
| DELETE | `/auth/me/sessions/:session_id` | signed in |  |  |  | Revoke a specific session |
| GET | `/auth/me/webauthn/credentials` | signed in |  |  |  | List registered passkeys |
| DELETE | `/auth/me/webauthn/credentials/:credential_id` | signed in |  |  |  | Revoke a passkey |
| POST | `/auth/me/webauthn/register/options` | signed in |  |  |  | Begin passkey registration |
| POST | `/auth/me/webauthn/register/verify` | signed in |  |  |  | Complete passkey registration |
| POST | `/auth/mfa/login` | public |  |  |  | Complete MFA during login |
| GET | `/auth/oauth/:provider` | public |  |  |  | Initiate OAuth flow |
| GET | `/auth/oauth/:provider/callback` | public |  |  |  | OAuth callback |
| POST | `/auth/oauth/apple/callback` | public |  |  |  | Apple's sign-in form callback |
| GET | `/auth/oauth/providers` | public |  |  |  | List available OAuth providers |
| POST | `/auth/password/change` | signed in |  |  |  | Change current password |
| POST | `/auth/password/forgot` | public |  |  |  | Request password reset |
| POST | `/auth/password/reset` | public |  |  |  | Reset password with token |
| POST | `/auth/refresh` | token (session-cookie) |  |  |  | Refresh access token |
| POST | `/auth/step-up` | signed in |  |  |  | Step-up (re-authenticate) |
| POST | `/auth/switch-to-organization` | signed in |  |  |  | Switch active organization |
| POST | `/auth/switch-to-personal` | signed in |  |  |  | Switch to personal organization |
| POST | `/auth/webauthn/authenticate/options` | public |  |  |  | Begin passkey authentication |
| POST | `/auth/webauthn/authenticate/verify` | public |  |  |  | Complete passkey authentication |
| GET | `/users/me` | signed in |  |  |  | Get current user profile |
| PATCH | `/users/me` | signed in |  |  |  | Update current user profile |
| DELETE | `/users/me` | signed in |  |  |  | Delete my account |
| PUT | `/users/me/avatar` | signed in |  |  |  | Upload avatar |
| DELETE | `/users/me/avatar` | signed in |  |  |  | Remove avatar |
| POST | `/users/me/bug-reports` | signed in |  |  |  | Report a bug |
| POST | `/users/me/data-export` | signed in |  |  |  | Request GDPR data export |
| GET | `/users/me/data-export/:data_export_id` | signed in |  |  |  | Get GDPR data export status |
| POST | `/users/me/email-confirmation` | signed in |  |  |  | Email me a confirm link |
| GET | `/users/me/membership-invitations` | signed in |  |  |  | List my invitations |
| GET | `/users/me/notification-preferences` | signed in |  |  |  | Get my notification preferences |
| PUT | `/users/me/notification-preferences` | signed in |  |  |  | Save notification preferences |
| POST | `/users/me/onboarding/complete` | signed in |  |  |  | Mark onboarding complete |
| GET | `/users/me/organizations` | signed in |  |  |  | List my organizations |
| PUT | `/users/me/presence` | signed in |  |  |  | Set my presence |
| GET | `/users/me/settings` | signed in |  |  |  | Get my settings |
| PATCH | `/users/me/settings` | signed in |  |  |  | Update my settings |

### Organization and team

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/accept` | signed in | req |  |  | Accept invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/decline` | signed in | req |  |  | Decline invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/preview` | public |  |  |  | Preview invitation |
| GET | `/tenancy/organization` | signed in |  |  |  | Get active organization |
| PATCH | `/tenancy/organization` | `organization:update` |  |  |  | Update organization |
| DELETE | `/tenancy/organization` | `organization:delete` |  | team |  | Delete organization |
| GET | `/tenancy/organization/api-keys` | `api-key:read` |  |  |  | List API keys |
| POST | `/tenancy/organization/api-keys` | `api-key:manage` | req |  |  | Create API key |
| GET | `/tenancy/organization/api-keys/:api_key_id` | `api-key:read` |  |  |  | Get API key |
| PATCH | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Update API key |
| DELETE | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Delete API key |
| POST | `/tenancy/organization/api-keys/:api_key_id/rotate` | `api-key:manage` |  |  |  | Rotate API key |
| GET | `/tenancy/organization/audit-logs` | `audit-log:read` |  |  |  | List organization audit logs |
| POST | `/tenancy/organization/leave` | signed in |  |  |  | Leave organization |
| PUT | `/tenancy/organization/logo` | `organization:update` |  |  |  | Upload organization logo |
| DELETE | `/tenancy/organization/logo` | `organization:update` |  |  |  | Remove organization logo |
| GET | `/tenancy/organization/memberships` | `membership:read` |  |  |  | List memberships |
| POST | `/tenancy/organization/memberships` | `membership:create` | req | team |  | Invite members by email |
| GET | `/tenancy/organization/memberships/:membership_id` | `membership:read` |  |  |  | Get membership |
| PATCH | `/tenancy/organization/memberships/:membership_id` | `membership:update` |  |  |  | Update membership |
| DELETE | `/tenancy/organization/memberships/:membership_id` | `membership:delete` |  |  |  | Remove membership |
| DELETE | `/tenancy/organization/memberships/:membership_id/invitation` | `membership:delete` |  |  |  | Revoke invitation |
| POST | `/tenancy/organization/memberships/:membership_id/invitation/resend` | `membership:update` | req |  |  | Resend invitation |
| GET | `/tenancy/organization/memberships/:membership_id/permissions` | `membership:read` |  |  |  | Get membership permissions |
| POST | `/tenancy/organization/memberships/:membership_id/restore` | `membership:delete` | req | team |  | Restore membership |
| GET | `/tenancy/organization/notification-policies` | `notification-policy:read` |  |  |  | List notification policies |
| POST | `/tenancy/organization/notification-policies` | `notification-policy:manage` | req |  |  | Create notification policy |
| GET | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:read` |  |  |  | Get notification policy |
| PATCH | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Update notification policy |
| DELETE | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Delete notification policy |
| GET | `/tenancy/organization/roles` | `role:read` |  |  |  | List roles |
| POST | `/tenancy/organization/roles` | `role:create` | req | team |  | Create role |
| GET | `/tenancy/organization/roles/:role_id` | `role:read` |  |  |  | Get role |
| PATCH | `/tenancy/organization/roles/:role_id` | `role:update` |  |  |  | Update role |
| DELETE | `/tenancy/organization/roles/:role_id` | `role:delete` |  |  |  | Delete role |
| GET | `/tenancy/organization/roles/:role_id/permissions` | `role:read` |  |  |  | List role permissions |
| PUT | `/tenancy/organization/roles/:role_id/permissions` | `role:update` |  |  |  | Replace role permissions |
| POST | `/tenancy/organization/roles/:role_id/restore` | `role:delete` | req |  |  | Restore role |
| GET | `/tenancy/organization/settings` | `organization:read` |  |  |  | Get organization settings |
| PATCH | `/tenancy/organization/settings` | `organization:update` |  |  |  | Update organization settings |
| POST | `/tenancy/organization/transfer-ownership` | signed in | req | team |  | Transfer organization ownership |
| POST | `/tenancy/organizations` | signed in | req |  |  | Create organization |
| GET | `/tenancy/organizations/by-slug/:slug` | signed in |  |  |  | Get organization by slug |
| GET | `/tenancy/permissions` | signed in |  |  |  | List all permissions |

### Files

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/uploads` | signed in | req |  |  | Request pre-signed upload URL |
| GET | `/uploads/:upload_id` | signed in |  |  |  | Get upload metadata |
| DELETE | `/uploads/:upload_id` | signed in |  |  |  | Delete upload |
| POST | `/uploads/:upload_id/confirm` | signed in |  |  |  | Confirm uploaded object |

### Notifications and webhooks

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/notify/notifications` | signed in |  |  |  | List my notifications |
| GET | `/notify/notifications/:notification_id` | signed in |  |  |  | Get notification |
| DELETE | `/notify/notifications/:notification_id` | signed in |  |  |  | Delete notification |
| PATCH | `/notify/notifications/:notification_id/read` | signed in |  |  |  | Mark notification as read |
| POST | `/notify/notifications/mark-all-read` | signed in |  |  |  | Mark all notifications as read |
| GET | `/notify/notifications/unread-count` | signed in |  |  |  | Get unread notification count |
| GET | `/notify/webhook-events` | `webhook:read` |  |  |  | List dispatchable webhook event types |
| GET | `/notify/webhooks` | `webhook:read` |  |  |  | List webhooks |
| POST | `/notify/webhooks` | `webhook:manage` | req |  |  | Create webhook |
| GET | `/notify/webhooks/:webhook_id` | `webhook:read` |  |  |  | Get webhook |
| PATCH | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Update webhook |
| DELETE | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Delete webhook |
| GET | `/notify/webhooks/:webhook_id/delivery-attempts` | `webhook:read` |  |  |  | List webhook delivery attempts |
| POST | `/notify/webhooks/:webhook_id/test` | `webhook:manage` |  |  |  | Send test webhook |

### Subscription billing (the platform)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/billing/entitlement-overrides` | platform admin |  |  |  | List an organization entitlement overrides (admin) |
| POST | `/billing/entitlement-overrides` | platform admin |  |  |  | Set an organization entitlement override (admin) |
| DELETE | `/billing/entitlement-overrides/:entitlement_override_id` | platform admin |  |  |  | Remove an organization entitlement override (admin) |
| GET | `/billing/entitlements` | `subscription:read` |  |  |  | Get the organization entitlements |
| GET | `/billing/invoices` | `subscription:read` |  |  |  | List billing invoices |
| GET | `/billing/payment-methods` | `subscription:read` |  |  |  | List payment methods |
| DELETE | `/billing/payment-methods/:payment_method_id` | `subscription:manage` |  | team |  | Remove payment method |
| POST | `/billing/payment-methods/:payment_method_id/default` | `subscription:manage` | req | team |  | Set default payment method |
| POST | `/billing/payment-methods/setup` | `subscription:manage` | req | team |  | Create payment method setup |
| GET | `/billing/plans` | public |  |  |  | List available plans |
| GET | `/billing/plans/:plan_id` | public |  |  |  | Get plan details |
| GET | `/billing/subscriptions` | `subscription:read` |  |  |  | List subscriptions |
| POST | `/billing/subscriptions` | `subscription:manage` | req | team |  | Create subscription |
| GET | `/billing/subscriptions/:subscription_id` | `subscription:read` |  |  |  | Get subscription |
| POST | `/billing/subscriptions/:subscription_id/cancel` | `subscription:manage` | req | team |  | Cancel subscription |
| POST | `/billing/subscriptions/:subscription_id/change-plan` | `subscription:manage` | req | team |  | Change subscription plan |
| GET | `/billing/subscriptions/:subscription_id/payment-setup` | `subscription:read` |  |  |  | Get payment setup for incomplete subscription |
| POST | `/billing/subscriptions/:subscription_id/resume` | `subscription:manage` | req | team |  | Resume cancelled subscription |
| POST | `/billing/webhook` | public |  |  |  | Stripe webhook receiver |

### Platform administration and operations

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/audit/logs` | platform admin |  |  |  | List audit logs (admin) |
| GET | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (GET) |
| POST | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (POST) |
| GET | `/users` | platform admin |  |  |  | List all users (admin) |
| GET | `/users/:user_id` | platform admin |  |  |  | Get user by ID (admin) |
| PATCH | `/users/:user_id` | platform admin |  |  |  | Update user (admin) |
| DELETE | `/users/:user_id` | platform admin |  |  |  | Delete user (admin) |
| POST | `/users/:user_id/suspend` | platform admin |  |  |  | Suspend user (admin) |
| POST | `/users/:user_id/unsuspend` | platform admin |  |  |  | Unsuspend user (admin) |
| GET | `/internal/ops/circuit-breakers` | token (metrics) |  |  |  | List the outbound circuit breakers (operations only) |
| POST | `/internal/ops/circuit-breakers/:circuit_name/reset` | token (ops-admin) |  |  |  | Reset one circuit breaker (operations only) |
| GET | `/livez` | public |  |  |  | Liveness probe |
| GET | `/readyz` | public |  |  |  | Readiness probe |
| GET | `/metrics` | token (metrics) |  |  |  | Prometheus metrics (operations only) |

<!-- GENERATED:END -->

## 4. In the design, dropped — remove from the frontend

None from a design — brief mode, no design drop, so no screen element was dropped. The brief's wording that was built
differently, and what it asked for that is not served (the reconciliation rows `BD-n` are in
[coverage.md › Reconciliation](coverage.md)):

| # | Design feature | Where in the design | Decision | In the frontend |
| --- | --- | --- | --- | --- |
| 1 | Bulk delete as an action of the bulk-actions route | BRIEF.md:16, BRIEF.md:29 | A new route `POST /app/contacts/bulk-deletions`, `contact:delete` ([AU-D15](decisions.md), BD-1); the bulk-actions route refuses `delete` | Call RC-6 for delete; show it to Owner and Admin only |
| 2 | An export "download" route | BRIEF.md:17, BRIEF.md:29 | No download route: the 15-minute `download_url` rides on the status read ([AU-D17](decisions.md), BD-2 — a redirect would need a `303`, which the API allows only for the Apple callback) | Open `download_url` from RC-8; read RC-8 again for a new link |
| 3 | Segments with their own permission and seed | BRIEF.md:15 | The existing `contact:read` / `contact:update` codes, no new code ([AU-D14](decisions.md), BD-3) | Gate segment buttons on `contact:read` / `contact:update`, no longer on `automation:*` |
| 4 | A notice when the export is ready | BRIEF.md:17 | None ([AU-D18](decisions.md)) | Poll RC-8 |
| 5 | Skip people in an automation at send time, and for "when the chat opens" | BRIEF.md:10 | At the audience build only, `now` and `scheduled` only; "when the chat opens" keeps its wait ([AU-D10](decisions.md), [AU-D11](decisions.md)) | Say the switch has no effect on "when the chat opens", and that someone who starts a run after the build still gets it |
| 6 | "Assigned to" as a saved-segment chip | BRIEF.md:11 | List only — `me` depends on who is looking ([AU-D8](decisions.md)) | Leave `assignee` out of segment save and the broadcast audience |
| 7 | "Clicked a link" condition and `counts.link_clicks` | BRIEF.md:59 | The other developer's work, not this iteration's | Build neither yet; the tree and `counts` take them later without a breaking change |
| 8 | Saving the list's columns | BRIEF.md:60 (AU9) | No backend work | Keep the column choice in the browser |
| 9 | "You follow them" before Meta is checked live | BRIEF.md:19 | Built, with a release blocker ([AU-D28](decisions.md), [AU-D29](decisions.md)) | Hideable until the check passes (1.12) |
