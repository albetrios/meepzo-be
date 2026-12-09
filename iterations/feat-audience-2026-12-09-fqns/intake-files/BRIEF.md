# Brief — Audience: one filter language for the list and segments, with the filters, counts, bulk actions, export and properties the Audience screen needs

## What changes

No screen work in this repository (meepzo-fe builds the Audience screen — formerly Contacts — later from the frontend route map). The API keeps the `contacts` name. The backend gains, in this order where it matters (jobs 1 → 2 → 3 → 4; job 12 after job 1; job 13 after its Meta check; the rest in any order):

1. **One filter language (first, AU1).** `GET /app/contacts` accepts the segment condition tree (for example a `conditions` JSON), so every Audience chip works on the list and as a saved segment. Today's segment conditions: `commented`, `active`, `automation` (started / finished / in_progress…), `came_in`, `tags`, `details`, `story_activity`, `no_broadcast`; today's list filters: `first_seen_from/to`, `first_automation_id`, `tags`, `has_email`. Reuse the segment's condition-to-query code (`buildSegmentAudienceCondition`). A "clicked a link" condition added by the other developer comes along by itself.
2. **"In a flow" (N8).** `is_in_automation=true|false` on the contact list (any open run), `current_automation {id, name}` on each listed contact, and the segment condition `{field: "in_automation", value: true|false}`. Reuse the open-run read that already exists (the contact detail's open-run count / the open-run keys): read only, no new check.
3. **Segment conditions (N9).** `has_unread` and `window_open` (plus `in_automation` from job 2) on segments, including their count cache.
4. **Broadcast "skip people in an automation" (N10).** `skip_in_automation: boolean` (default `true`) on broadcast create and update. When the audience is built, contacts with an open run are skipped (reuse the existing open-run check). The audience count also returns `skipped_in_automation`. The broadcast sending lane does not change.
5. **Contact chat filters (N7).** The contact list gets `is_unread`, `assignee` (`me` / `none`) and `is_window_open`, today only on the conversations list; reuse the chat-window-open rule; the inbox tables are read by join only.
6. **Followers filter (AU4).** `followers_min` / `followers_max` (`followers_count` already exists).
7. **Tags any / all / none (AU6).** Today the contact `tags` filter needs every tag; add any and none (or through job 1). Segments already have any / all / none.
8. **Engagement counts (AU10).** `counts: {messages_sent, comments, automations_triggered}` on `GET /app/contacts/{contact_id}`; if the other developer already added `counts.link_clicks`, both stay.
9. **Segment permissions (AU11).** Segments get their own `contact:*` permission (Viewers read, Editors manage) + seed, instead of the automation permissions they use today.
10. **Bulk delete (A11, AU12).** Delete many contacts at once, next to the existing bulk tag action; the tag counts stay right. The bulk tag action keeps working exactly as today (the other developer's "manage tags" calls it).
11. **CSV export (A12, AU12).** A background job builds a CSV of contacts, then a download link. New permission (for example `contact:export`).
12. **Custom properties (AU7, after job 1).** Per-account property definitions (key, label, type, options) and per-contact typed values, organization-scoped with forced row-level security. CRUD routes for definitions; `PATCH` a contact's `properties` with a typed check per type (text / number / yes-no / date / one-of list); filter operators per type on the contact list, and as segment conditions if the owner wants (in job 1's filter language); the values are returned on the contact.
13. **"You follow them" (AU5, after its Meta check).** First check that Meta's User Profile API returns `is_business_follow_user`. If it does: ask for it in the profile fetch (the one line added in the other developer's folder, told first), store it as `is_followed_by_account` on the contact with the profile refresh, and add a filter and a column. If Meta lacks the field, the job is parked.

## Why

The Audience screen (formerly Contacts) shows filter chips that must work both on the live list and as saved segments used by broadcasts; today the list and segments speak two different filter languages, and several chips (in a flow, unread, window open, followers, tag modes, custom properties, "you follow them") have no backend. Owners also need engagement counts on a contact, bulk delete, a CSV export, segment permissions of their own, and a way to keep people who are mid-automation out of a broadcast. Source: Flowdm backend changes v18 (AU1, AU4–AU7, AU10–AU12, N7–N10, A11, A12) via plan v5, Developer B, iteration B3.

## Affected screens, entities and routes

- Screens: none in this repository (the Audience screen is built in meepzo-fe).
- Entities: contacts, contact tags and tag counts, contact bulk actions, segments and their count cache, broadcasts, broadcast recipients, automation runs and their open-run keys (read only), conversations (read by join only), permissions and role seeds; new — contact property definitions, contact property values, contact exports.
- Routes: changed — `GET /app/contacts` (filter language, in a flow, chat filters, followers, tag modes, custom properties, followed flag), `GET /app/contacts/{contact_id}` (counts, properties, followed flag), `PATCH /app/contacts/{contact_id}` (properties), `POST /app/contacts/bulk-actions` (bulk delete), the segment routes (permissions, new conditions), the segment audience count (`skipped_in_automation`), broadcast create / update (`skip_in_automation`); new — custom property definition CRUD, the contact CSV export (create, status, download).

## Rules

- **Scope:** only the contact and broadcast folders (incl. segments, recipients and their workers) change; the automation, sending, inbox, channel-connection and Instagram-account folders are read or joined only. The single exception is one added field in the Meta client's profile field list (job 13), after telling the other developer. `automation.validator.ts` never changes.
- **One filter language:** a chip means the same thing on the list and in a segment; the list and the segment audience use the same condition-to-query code.
- **Read, don't rebuild:** "in a flow" and the broadcast skip reuse the existing open-run read; no new run check.
- **Broadcast lane untouched:** the skip happens when the audience is built; the sending lane is not changed.
- **Bulk tag action unchanged:** bulk delete is added next to it without changing how the tag action behaves.
- **Tenant isolation:** every new table is organization-scoped with forced row-level security and both USING and WITH CHECK.
- **API contract:** the API keeps the `contacts` name; snake_case fields; public ids; existing status policy and error codes.
- **Heads-up from the other developer (kept on pull):** a "clicked a link" segment condition and `counts.link_clicks` on the contact; a new `contact/contact-tag/` folder that calls the bulk tag action and the tag-event service.

## Acceptance criteria

- [ ] Every chip works on the contact list and as a saved segment, through the same condition tree.
- [ ] "In a flow" (filter, `current_automation`, segment condition), the chat filters (`is_unread`, `assignee`, `is_window_open`), the followers range and the tag modes (any / all / none) work.
- [ ] Segments accept `has_unread`, `window_open` and `in_automation`, and their counts stay right.
- [ ] A broadcast with `skip_in_automation` skips contacts with an open run when its audience is built, and the audience count returns `skipped_in_automation`.
- [ ] The contact detail returns `counts: {messages_sent, comments, automations_triggered}`.
- [ ] Bulk delete removes the chosen contacts and keeps the tag counts right; the bulk tag action behaves as before.
- [ ] A CSV export runs in the background and ends with a download link, behind its own permission.
- [ ] Segments are gated by their own contact permission (Viewers read, Editors manage), seeded.
- [ ] Custom properties can be created, set (typed check), filtered and read, with tests including row-level security.
- [ ] "You follow them" works (stored, filter, column), or is parked with the reason if Meta lacks the field.
- [ ] Tests, `docs/routes.txt` and locale keys are updated; only the tests the change can reach are run; the Close gates pass.

## Out of scope

- meepzo-fe screens (they come from the frontend route map).
- Link tracking, the "clicked a link" condition and `link_clicks` (AU2), manage tags (AU8), the inbox (N1, N2) — the other developer (A4); the post list cache (A13) — the other developer (A5).
- AU3 (the email or phone filter already exists) and AU9 (columns are saved in the front end) — no work.
- Any change to the broadcast sending lane, the automation folders or `automation.validator.ts`.
