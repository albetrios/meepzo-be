`src/domains/app/sub-domains/broadcast/broadcast-segment/`

# Broadcast segment

Parent: [Broadcast](../broadcast.overview.md)

## Purpose

A saved audience of one channel account — a name and a tree of conditions over the account's
contacts — that many broadcasts reuse (`app.segments`; routes-final § 7.B of the DM-sending
iteration, ROUTE row R21), and the audience count of saved or unsaved conditions. Routes under
`/api/v1/app`: list one account's segments (77, `GET /segments?channel_account_id=`), save one (78,
`POST /segments`), open (79), change its name or conditions (80, `PATCH /segments/{segment_id}`),
delete (81) and count an audience (82, `POST /segments/audience-count`).
Access (feat-audience routes-final § 2.B BS1, AU-D14): `contact:read` lists, opens and counts (77, 79, 82);
`contact:update` saves, changes and deletes (78, 80, 81) — the automation codes no longer open them.

## Layout

- `broadcast-segment.schema.ts` — `app.segments`: the composite key to the channel account
  (CASCADE), `channel`, `name`, `conditions` (jsonb object), creator and editor, soft delete; two list
  indexes led by the account, the tombstone index for the purge; RLS with the sweep arm in `USING`
- The one condition language (feat-audience routes-final § 2.B, ROUTE row R1 — every caller that
  filters contacts reads these four files, so a field means one thing everywhere):
  - `broadcast-segment-condition.constants.ts` — the field list `SEGMENT_CONDITION_FIELDS`, every
    value list and cap, and `CONDITIONS_DESCRIPTION` (the routes' shared description)
  - `broadcast-segment-condition.dto.ts` — the strict tree: `segmentConditionsSchema` (a stored tree's
    re-read) and `segmentConditionsBodySchema` (a write body: the same plus 4,000 characters of JSON)
  - `broadcast-segment-condition.repository.ts` — one builder per field behind an exhaustive switch
    (an unknown field throws), `buildConditionTreeSql` (no exclusions — the contact list),
    `buildSegmentAudienceCondition` (the exclusions and the tree, BC13), the contact list's flat
    filters as their twin conditions, and the account's automation lookup
  - `broadcast-segment-condition.service.ts` — `parseConditionsText`, `readStoredConditions`,
    `resolveConditionReferences`, `buildAudienceSql` and `buildContactFilterSql` (the contact
    service's `ContactAudienceFilterPort` — the list's `assignee` resolved there, feat-audience CT4);
    its one port, `inbox` (`ContactInboxConditionPort` — `has_unread` and `assignee`, the app-level
    inbox reader `src/domains/app/app-contact-inbox.repository.ts`, AU-A9); the app container builds
    one with it and hands it to the segment, broadcast, recipient and contact services
- `broadcast-segment.dto.ts` — the route DTOs on the shared tree schema
- `broadcast-segment.repository.ts` — the CRUD statements and the audience count of a built
  expression under its own 2 s statement timeout: `matched`, `can_receive_now` and
  `skipped_in_automation` in one pass (three `count(*)`, two `FILTER`s)
- `broadcast-segment.service.ts` — team-only guards, the `segments` feature check, the automation
  check of a tree's ids (through the condition service), `409 record_changed`, the count and its
  background path
- `broadcast-segment.controller.ts`, `broadcast-segment.routes.ts`, `broadcast-segment.validator.ts`,
  `broadcast-segment.serializer.ts`, `broadcast-segment.types.ts`, `broadcast-segment.constants.ts`
  (the name cap, the count timeouts, the sort fields)
- `seed/` — three segments per seeded live account (one deleted)

## Key invariants

- The tree (BC12, feat-audience BS3): a group `{ op: and | or, items }` of conditions and groups of
  conditions — at most 2 levels, 20 conditions and, on a write, 4,000 characters of JSON; twenty-two
  fields — `tags`, `automation` (with the state `ran`: any stored run, no lookback), `came_in`,
  `commented`, `active`, `details`, `story_activity`, `no_broadcast`, `clicked_link`, and the contact list's twins
  `has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused`, `first_seen`,
  `came_in_via`, `in_automation` (holds an open run — the contact folder's open-run reader,
  feat-audience R2), `has_unread` (her conversation has unread messages — the inbox port's
  fragment; `false` includes no conversation), `window_open` (her chat window is open now —
  `contactChatWindowOpenSql`; `false` includes never wrote, R3), `followers` (`min` and / or
  `max`, both inclusive, `min` not above `max`; an unknown follower count never matches — the twin
  of `followers_min` / `followers_max`, R5) and `followed_by_account` (the account follows her —
  `contacts.is_followed_by_account`; a never-read contact matches neither value — the twin of
  `is_followed_by_account`, R8) and `property` (one of the account's custom properties by an operator of its
  type — a primary-key probe of `app.contact_property_values`; every negative includes contacts with no value;
  only inside a tree, no flat twin — feat-audience § 1.B.10, R7); the `tags` field's `match` is also the contact list's
  `tags_match` (default `all`); `assignee` is never a field (it
  depends on who is looking, AU-D8); snake_case keys; strict (an unknown field or key is a `400`).
  A stored tree is re-read with the same schema before any SQL: one that no longer reads is never
  read as "no condition" (BS4). A tree with `has_unread` built without the `inbox` port throws (a
  wiring error).
- `clicked_link` (feat-notifications-links-tags-and-inbox R10, BTC1): `state` `clicked` · `not_clicked`,
  at most one of `automation_id` (`aut_…`) or `broadcast_id` (`brc_…`) — both is `400`
  `segmentClickedLinkOneSource` — and `within_days` 1–90 (the run lookback default). It reads
  `app.tracked_links` by contact: `clicked` = a link whose first counted click falls in the window;
  `not_clicked` = a link sent in the window and none opened in it. A `clicked_link` automation or
  broadcast not the account's is `404 automation_not_found` / `broadcast_not_found`.
- Every automation a tree names (`aut_…`, the `automation` field and `came_in.first_automation`) is
  the account's — deleted ones included — else `400` on `conditions`. Every property it names
  (`cprop_…`) is the account's, and its operator and values fit the property's type, else `400` at
  `conditions.items.<i>….<key>` (feat-audience R7); a save takes `FOR SHARE` on the properties it
  names, so a property's delete or option removal sees the saved segment and answers `409
  contact_property_in_use` (`findPropertyUsage`, which also reads the broadcasts that are not done
  or cancelled). Instagram media ids are kept as

  `details`, `story_activity`, `no_broadcast`, `clicked_link`; snake_case keys; strict (an unknown key
- `clicked_link` (feat-notifications-links-tags-and-inbox R10, BTC1): `state` `clicked` · `not_clicked`,
  `segmentClickedLinkOneSource` — and `within_days` 1–90 (the run lookback default). It reads
  `not_clicked` = a link sent in the window and none opened in it.
  the account's — deleted ones included — else `400` on `conditions`; a `clicked_link` automation or
  given: they are matched only against the account's own contacts' comment logs (P309).
- Always left out of an audience: opted out, paused (`automations_off_at`), deleted, and anyone who
  got a broadcast in the last 24 hours. "Can receive now" adds her open chat — her last direct
  message within 24 hours less 15 minutes. `skipped_in_automation` (feat-audience R4, BS5) is the
  part of "can receive now" holding an open run (the contact folder's `contactHoldsOpenRunSql`) —
  what a `now` broadcast with `skip_in_automation` on would skip — counted whatever a broadcast's
  flag (the count names no broadcast).
- PRO (BC19, P76): 78, 80 and 82 ask the channel account's one feature check for `segments` —
  `403 plan_lacks_feature` without the plan's switch; 77, 79 and 81 stay open, so a trial's segments
  stay saved and readable after a move down.
- One account each (BC5): fixed at create; a count of a saved segment names that account (`400` on
  `segment_id` otherwise).

## Lifecycle

Saved (78) → changed (80; drafts that use it follow it) → deleted (81, soft; in the same transaction
the registered delete steps run — ROUTE row R22 adds "empty `segment_id` on this account's drafts")
→ purged 90 days later (WC-62, ROUTE row R50).

## Events

None. Audit after commit: `app.segment.create`, `app.segment.update` (`changed_fields`, names only)
and `app.segment.delete`.

## Failure modes

- `400` on `channel_account_id`, `name`, `conditions`, `segment_id`; `404 channel_account_not_found`,
  `segment_not_found`, `team_organization_required`; `403 plan_lacks_feature`,
  `missing_permission`; `409 record_changed`; `422` on a personal organization or a missing
  `X-Idempotency-Key` (78, 82).
- The count past its 2 s statement timeout (57014) goes to the background count
  (`SegmentBackgroundCountPort`, the `segment-count` task and its 60 s Redis copy — ROUTE row R46)
  and answers `is_counting: true`; route 82 reads the copy first. The task
  (`workers/broadcast-segment-count.processor.ts`, `queues/broadcast-segment-count.job.schema.ts`)
  counts under 30 s (S19) and writes `broadcast-segment-count.cache.ts`
  (`app:segment_count:<organization>:<account>:<hash>`, 60 s, never tombstoned — every contact write
  moves the count; the payload carries the three numbers, and one written before
  `skipped_in_automation` reads as a miss and is counted again — feat-audience BS5, BS7); its
  broadcast form fills a "when her chat opens" broadcast's `matched`. Without
  the port (a unit test), `503 segment_count_unavailable`. With `BILLING_PERIOD_COUNTERS_ENABLED` (fix-dm-engine-hardening R6, BC4) the inline
  count runs through `countSegmentOnce`: one viewer counts at a time under a 5 s Redis lease, its result is kept the
  same 60 s, and another viewer meanwhile gets `is_counting: true`.

## Policy constants

`SEGMENT_CONDITIONS_MAX_COUNT` (20), `CONDITIONS_MAX_CHARACTERS` (4000),
`SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS` (90), `SEGMENT_BROADCAST_COOLDOWN_HOURS` (24) — in
`broadcast-segment-condition.constants.ts`; `SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS` (2000) — in
`broadcast-segment.constants.ts`.
