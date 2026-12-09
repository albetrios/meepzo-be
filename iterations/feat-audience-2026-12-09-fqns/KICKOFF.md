# KICKOFF — feat-audience-2026-12-09-fqns

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | feat-audience-2026-12-09-fqns (plan v5, Developer B, iteration B3 "Audience") |
| Type | feat |
| Process | full |
| Mode | initial (Baseline none) |
| Intake | brief · 1 received (BRIEF.md) · from scratch · placed 2026-12-09 · Intake hash `9024149e1fe1` · Schema-routes — |
| Branch | feat/instagram-automation |
| Date | 2026-12-09 |

## 2. Goal and scope

**Goal:** the backend the Audience screen (formerly Contacts) needs. The contact list and saved segments speak **one filter
language** — a chip means the same thing on the live list, in a saved segment and in a broadcast audience. On top of it come the
filters that have no backend today ("in a flow", unread, window open, assignee, followers, tag modes, custom properties, "you
follow them"), engagement counts on a contact, segment permissions of their own, bulk delete, a background CSV export, custom
properties, and a broadcast setting that keeps people who are mid-automation out of the audience.

**In scope:** the seven sub-domains of [plans/routes-final.md](plans/routes-final.md) — § 1.A Contacts, § 1.B Contact properties
(new), § 1.C Contact bulk actions, § 1.D Contact exports (new), § 2.A Broadcasts, § 2.B Broadcast segments, § 2.C Broadcast
recipients. 8 new routes (RC-1 … RC-8) and 14 changed route entries (RC-9 … RC-22); all routes 253 → 261. 3 new tables (contact
property definitions, contact property values, contact exports), 3 changed tables (contacts, broadcasts, contact bulk actions)
and the stored condition trees of segments and broadcasts; 1 new permission (`contact:export`, Owner and Admin); 9 pieces of
background work (WC-1 … WC-9, of which 3 new). The API keeps the `contacts` name.

**Out of scope:**

- meepzo-fe screens — built later from the frontend route map ([AU-D1](plans/decisions.md)).
- The other developer's lane: link tracking, the "clicked a link" condition and `link_clicks` (AU2), manage tags (AU8), the inbox
  (N1, N2), the post list cache (A13) — this plan only keeps room for them (AC-24).
- AU3 (the email or phone filter already exists) and AU9 (columns are saved in the front end) — no work.
- Any change to the broadcast sending lane, the automation folders or the automation validator; a send-time skip
  ([AU-D10](plans/decisions.md)); a new wait rule for "when the chat opens" broadcasts ([AU-D11](plans/decisions.md)).
- A notification when an export is ready ([AU-D18](plans/decisions.md)); a back-fill of "you follow them"
  ([AU-D23](plans/decisions.md)); new segment permission codes ([AU-D14](plans/decisions.md)).
- Writing `last_message_sent_at` (never written today) — a follow-up for the other developer ([AU-A7](plans/decisions.md)).
- Edits in the other developer's folders, except AU-D23's lines; the wiring and registries outside the two folders are listed in
  O3 (section 10).

## 3. Locked decisions

Every RED below was answered by the owner on 2026-12-09 ("yes go" — every recommended option). All in
[plans/decisions.md](plans/decisions.md).

- **AU-D1** feat, full process, backend only — meepzo-fe builds the Audience screen later from the frontend route map.
- **AU-D2** branch `feat/instagram-automation`, created locally from main.
- **AU-D3** push during the build, after each green ROUTE row (see O2).
- **AU-D4** Baseline none — the brief carries the change.
- **AU-D5** ask before every test run, name the exact test files, run only the changed code's own tests; the Close gates are asked
  the same way (see O1, O2).
- **AU-D6** the condition tree reaches the contact list as URL-encoded JSON `conditions` (at most 4,000 characters); every existing
  list filter stays and combines with it.
- **AU-D7** the list applies no broadcast audience exclusions (opted out, paused, recently broadcast).
- **AU-D8** every filter that describes the contact is also a segment condition; search text and assignee stay list-only.
- **AU-D9** "select all matching" bulk actions honour every new filter.
- **AU-D10** the broadcast skip happens at the audience build only (`now` and `scheduled`), recorded as a skipped recipient
  `in_automation`, so the totals match the preview.
- **AU-D11** "when the chat opens" broadcasts keep today's wait-until-her-runs-end, whatever the flag.
- **AU-D12** `skip_in_automation`: new broadcasts true; existing drafts true, every other broadcast false; editable only while a
  draft (409 otherwise).
- **AU-D13** engagement counts are read at request time on the contact detail; no edits in the other developer's folders.
- **AU-D14** segments reuse `contact:read` (view, audience count) and `contact:update` (create, change, delete) — no new codes.
- **AU-D15** bulk delete is the single delete's irreversible erasure on a new bulk-deletions route, `contact:delete` (Owner,
  Admin), up to 500 ids or a filter of up to 100,000 contacts; the bulk tag route is untouched.
- **AU-D16** the CSV columns: a fixed set plus one column per custom property; never the private note, the Instagram user id or the
  picture link.
- **AU-D17** export link valid 15 minutes (a fresh one on each status read), file kept 24 hours, at most 100,000 rows (larger
  exports cut and marked truncated).
- **AU-D18** new `contact:export` for Owner and Admin; only the requester reads and downloads; no notification.
- **AU-D19** custom properties per channel account, at most 20 per account; types text, number, yes-no, date, one-of list (at most
  50 options).
- **AU-D20** segments and broadcasts can filter by custom properties.
- **AU-D21** deleting a property deletes its values; refused (409) while a saved segment uses it.
- **AU-D22** the three new tables live under the contact sub-domain in the `app` schema.
- **AU-D23** "you follow them": the Meta profile field and about four lines in the other developer's folders, after the owner tells
  them; new contacts and later profile reads only, no back-fill.

## 4. Features and order

No screens in this repository (AU-D1). Backend features, in build order — one story each in `plans/features/`:

1. **Segment permissions** (job 9) — first, because it shares the segment routes with the filter language.
2. **One filter language** (job 1) — every later filter rides on it.
3. **Bulk delete** (job 10) — builds on the filter language's bulk rewrite.
4. **In a flow** (jobs 2, 3 part).
5. **Chat filters** (jobs 3, 5).
6. **Followers and tag modes** (jobs 6, 7).
7. **Engagement counts** (job 8).
8. **You follow them** (job 13) — after the owner tells the other developer.
9. **Custom properties** (job 12).
10. **Broadcast skip** (job 4) — after chat filters (the plan's 1 → 2 → 3 → 4, AU-A8), beside features 6–9.
11. **Contact export** (job 11) — after engagement counts, you follow them and custom properties (its columns use all three).

Features 1–9 are built one at a time; 10 and 11 run beside them (section 5a). Then the **audience flow** (list → segment →
broadcast → export → bulk delete) proves them together.

## 5. ROUTE

Rows are listed in build order; each keeps the plan's number (R1 = job 1 and so on).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R9 | Segment permissions (job 9) — routes-final § 2.B (BS1; BSC7, BSC9): the six segment routes move to `contact:read` / `contact:update` (RC-13 … RC-18) | sub-domain | — | `/be-build-requirement` (route change) | AC-17, AC-22 | Claude | done |
| R1 | One filter language (job 1) — routes-final § 1.A (CT1–CT3, CT13, CT14; CTC1–CTC7), § 1.C (CB1, CB2, CB10; CBC1–CBC3, CBC6), § 2.A (BC4, BC5; BCC1, BCC2, BCC4), § 2.B (BS2–BS4, BS6, BS7; BSC1–BSC5), § 2.C (BRC1, BRC3): the shared condition tree (15 fields), `conditions` on the contact list (RC-9), the bulk filter carried as sent (RC-12), stored trees re-read strictly, the `audience_invalid` cancel reason + migration; WC-1, WC-3, WC-8 | sub-domain | R9 (file order only) | `/be-build-requirement` (CHANGE table, background) | AC-1, AC-2, AC-3, AC-4, AC-15, AC-20, AC-22, AC-23, AC-24 | Claude | done |
| R10 | Bulk delete (job 10) — routes-final § 1.A (CTC16, CTC17), § 1.C (CB3–CB9; CBC4–CBC6): the bulk-deletions route (RC-6), one erasure shared with the single delete, delete pieces + migration, the bulk tag action unchanged (RC-12); WC-3, WC-4 | sub-domain | R1 | `/be-build-requirement` (CHANGE table, background) | AC-4, AC-14, AC-15, AC-22 | Claude | done |
| R2 | "In a flow" (jobs 2, 3 part) — routes-final § 1.A (CT7, CT8; CTC8, CTC9), § 2.B (BSC6 `in_automation`): `is_in_automation`, `current_automation` on list and detail (RC-9, RC-10), the condition | sub-domain | R1 | `/be-build-requirement` | AC-5, AC-7 (part) | Claude | done |
| R3 | Chat filters (jobs 3, 5) — routes-final § 1.A (CT4, CT9; CTC10), § 1.C (CB2), § 2.B (BS3; BSC6 `has_unread`, `window_open`, the inbox port): `is_unread`, `assignee`, `is_window_open` on the list and bulk filter, the two conditions, the app-level inbox reader (AU-A9) | sub-domain | R2 | `/be-build-requirement` | AC-6, AC-7 | Claude | open |
| R5 | Followers and tag modes (jobs 6, 7) — routes-final § 1.A (CT5, CT6; CTC11), § 2.B (BSC6 `followers`): `tags_match`, `followers_min`, `followers_max`, the condition | sub-domain | R1 | `/be-build-requirement` | AC-8, AC-9 | Claude | open |
| R6 | Engagement counts (job 8) — routes-final § 1.A (CT10; CTC12, CTC13): `counts` on the detail and the PATCH answer (RC-10, RC-11) | sub-domain | R3 (uses R3's inbox reader) | `/be-build-requirement` | AC-13, AC-24 | Claude | open |
| R8 | "You follow them" (job 13) — routes-final § 1.A (CT11, CT12; CTC14), § 2.B (BSC6 `followed_by_account`), the AU-D23 lines: the contact column + migration, the profile read (WC-9), the flat filter, the condition, the Contact field | table | R1 | `/be-build-requirement` (CHANGE table, background) | AC-19, AC-20 | Claude | open |
| R7 | Custom properties (job 12) — routes-final § 1.B (CP1–CP12; CPC1–CPC8), § 1.A (CT15, CT16; CTC15), § 2.B (BSC6 `property`): two NEW tables + migration, five routes (RC-1 … RC-5), `properties` on the contact and its PATCH (RC-9 … RC-11), the `property` condition | table | R1 | staged-build prompt (`docs/getting-started/staged-build-prompt.md`) — NEW tables | AC-18, AC-21, AC-22 | Claude | open |
| R4 | Broadcast skip (job 4) — routes-final § 2.A (BC1–BC3, BC6; BCC3, BCC4), § 2.B (BS5; BSC8), § 2.C (BR1–BR4; BRC2, BRC3): `skip_in_automation` + migration (RC-19 … RC-22), the skip at the audience build (WC-1), `skipped_in_automation` on the audience count (RC-18, WC-2) | background | R3, R2 | `/be-build-requirement` (CHANGE table, background) | AC-10, AC-11, AC-12, AC-20 | Claude | open |
| R11 | CSV export (job 11) — routes-final § 1.D (CE1–CE11; CEC1–CEC12), § 1.A (CTC18): the NEW export table + migration, the `contact:export` permission + migration, two routes (RC-7, RC-8), the export job, re-queue and clean-up (WC-5 … WC-7) | table | R6, R7, R8 | staged-build prompt (`docs/getting-started/staged-build-prompt.md`) — NEW table; `/be-build-requirement` for the background job | AC-4, AC-16, AC-21, AC-22 | Claude | open |
| R12 | Flows — the audience flow end to end; the retention-erasure flow clears the new contact data | flow | R1–R11 | `/be-build-requirement` (flow end-to-end) | AC-1, AC-4, AC-10, AC-14, AC-16, AC-18 | Claude | open |
| R13 | Close — static checks, the scope check, the Close gates (asked first, O1), pre-merge review, acceptance, frontend route map, test report; done → frozen | verify | R12 | the Close gates, each after the owner's yes | AC-20, AC-22, AC-25 | Claude | open |

### 5a. Lanes and parallel work

Rows run in parallel lanes only under a `/goal` or the owner's go (be-kickoff-iteration › Parallel lanes); otherwise one at a time
in the order above.

| Lane | Rows | Why |
| --- | --- | --- |
| Lane A | R9 → R1 → R10 → R2 → R3 → R5 → R6 → R8 → R7 | one at a time — they share the contact files, the segment routes file and the condition files |
| Lane B | R4 — starts as soon as R3 is done, runs beside R5, R6, R8, R7 | touches only the broadcast, recipient and segment-count files and reuses R2's open-run reader |
| Lane B | R11 — starts as soon as R6, R7 and R8 are done | its CSV columns need R6's counts, R7's properties and R8's column |
| Then | R12 → R13 | the flows need every row; the Close needs the flows |

**Rule:** a row starts as soon as its own dependencies are done, never waiting for unrelated rows (R11 may run beside R4 if R4 is
still open; they share only the OpenAPI response map). Shared registries — `src/domains/app/app.container.ts`,
`src/domains/app/app.routes.ts`, the locales, `docs/routes.txt`, `tooling/openapi/**`, `docs/reference/api/response-codes.md` —
are edited only in a row's **last commit, after pulling the other lane's last green row** (AU-D3 pushes after each green row).

**How the lanes were made disjoint (O4, settled here):** the first lane proposal overlapped three times — R10 beside Lane A (the
contact files and the bulk job), R9 beside R1 (the segment routes file), R11 beside R8 (the CSV column and the contact
repository). R10 moved into Lane A right after R1, R9 went to the head of Lane A, and R11 gained the dependency on R8 (R8 runs
before R7). R1 must also build two constraints that keep R4 apart from R5–R7: every audience query and reference lookup goes
through the condition service, and the condition vocabulary lives only in the condition constants — so R5, R7 and R8 edit only the
condition files, never a broadcast file R4 edits.

**R6's file order:** R6 lists no dependency, but its messages-sent counter goes into the app-level inbox reader that R3 creates
(and extends R3's new test file) — Lane A's order (R3 before R6) carries that.

| Row | Lane | Size | Confidence | Main risk |
| --- | --- | --- | --- | --- |
| R9 | A | S | 95 % | — |
| R1 | A | L | 65 % | the language moves and every caller changes, workers included; slow lists on large accounts |
| R10 | A | L | 70 % | a wider set than the screen showed; the erasure shared with the single delete |
| R2 | A | M | 85 % | — |
| R3 | A | M | 70 % | inbox reads through ports, the caller's membership for `assignee=me` |
| R5 | A | S | 90 % | — |
| R6 | A | S | 85 % | counts shrink as old runs and messages are dropped (accepted, AU-D13) |
| R8 | A | S | 85 % | Meta's field is documented but a live read is unverified |
| R7 | A | L | 65 % | two new tables, the operator set per type, value checks |
| R4 | B | M | 85 % | the "when the chat opens" hold must not change; the shared OpenAPI response map |
| R11 | B | L | 70 % | up to 100,000 rows in one file; an erased contact may sit in a file for up to 24 hours |
| R12 | — | M | 80 % | — |
| R13 | — | M | 80 % | — |

### 5b. Row details — what each row builds, and when it is done

Each row builds its route-review section **as written** (ditto); where agent-os cannot, it stops and asks. Paths are under
`src/domains/app/sub-domains/` unless they start with `src/`, `migrations/`, `docs/` or `tooling/`. Every row also updates the
overviews of the folders it touches and, in its last commit (section 5a), the shared registries. Migration timestamps come after
`20261207135229` and are assigned at build. **Tests (asked first)** lists exactly the files the owner is asked to run (AU-D5);
"run, unchanged" files guard the row's change and the owner may strike them.

**R9 — Segment permissions** (routes-final § 2.B)

| Part | Build |
| --- | --- |
| Gates | `broadcast/broadcast-segment/broadcast-segment.routes.ts`: list, get and audience count (RC-13, RC-15, RC-18) on `contact:read`; create, update and delete (RC-14, RC-16, RC-17) on `contact:update`; their descriptions and TSDoc gate lines (BSC7). No new code and no seed change — today's grants already give Viewers `contact:read` and Editors `contact:update` (BS1) |
| Docs | `docs/routes.txt`; the role table in `src/POLICIES.md`; `broadcast-segment.overview.md` (BSC9) |
| Tests (asked first) | CHANGED `broadcast/broadcast-segment/__tests__/integration/broadcast-segment.integration.test.ts` — a Viewer lists, reads and counts; a Viewer's create, update and delete → 403 `missing_permission` naming `contact:update`; an Editor creates, updates and deletes; an API key holding only `automation:*` is refused on all six<br>Run, unchanged: `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` |
| Done when | AC-17 and AC-22 pass |

**R1 — One filter language** (routes-final § 1.A, § 1.C, § 2.A, § 2.B, § 2.C)

| Part | Build |
| --- | --- |
| Condition files (NEW) | `broadcast/broadcast-segment/broadcast-segment-condition.constants.ts` — the vocabulary and caps moved, `CONDITIONS_MAX_CHARACTERS = 4000`, `CONDITIONS_DESCRIPTION` moved from the segment routes (BSC1); `.dto.ts` — the tree schemas moved, plus the seven twin fields `has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused`, `first_seen`, `came_in_via` and `automation.state = ran` (BSC2, AU-A10); `.repository.ts` — every field builder moved, `buildConditionTreeSql`, `buildSegmentAudienceCondition`, `contactFilterConditionsSql` (each flat filter built by its twin), an exhaustive field switch whose default throws (BSC3, AU-A2); `.service.ts` — `parseConditionsText`, `readStoredConditions`, `resolveConditionReferences` (the one reference lookup), `buildContactFilterSql` (the contact port), `buildAudienceSql` (BSC4) |
| The two lane constraints | every caller that builds audience SQL (segment count, recipient build, chat-opened hook, broadcast send) calls the condition service; every reference lookup goes through `resolveConditionReferences`; the vocabulary lives only in the condition constants (section 5a) |
| Segment files | `broadcast/broadcast-segment/broadcast-segment.dto.ts`, `.repository.ts` (`countAudience({ where })`), `.service.ts`, `.routes.ts`, `queues/broadcast-segment-count.job.schema.ts`: moved code removed, imports updated, saved trees capped at 4,000 characters (BSC5, AU-A11) |
| Contact list | `contact/contact.dto.ts` — `conditions`, a raw string of 2–4,000 characters (CTC1); `.types.ts` — `ContactFilter.conditionsText`, `ContactSelection`, `ContactAudienceFilterPort` (CTC2); `.validator.ts` (CTC3); `.service.ts` — list, bulk start and bulk piece build the filter through `ports.audienceFilter` (CTC4); `.repository.ts` — takes the built filter, only `q` stays, the cursor fingerprint and the 2-second timeout include `conditions`, the first-page total and the bulk lock join the activity row (CTC5); `.routes.ts` — `CONDITIONS_DESCRIPTION` (CTC7); `src/infrastructure/database/utils/capped-count.util.ts` — optional `joins` (CTC6) |
| Bulk filter | `contact/queues/contact-bulk-action.job.schema.ts` — the request's filter carried verbatim and re-read strictly per piece, the hand mapping deleted (CBC1); `contact/contact-bulk-action/contact-bulk-action.types.ts` (CBC2); `contact/workers/contact-bulk-action.processor.ts` — a stored filter that no longer parses ends the row `failed`, no piece runs (CBC3) — WC-3 |
| Broadcasts | `broadcast/broadcast.constants.ts`, `broadcast/broadcast.schema.ts`, `migrations/<timestamp>_app_broadcasts_cancel_reason_audience_invalid.sql` — `audience_invalid` (BCC1); `broadcast/broadcast.service.ts` (send), `broadcast/broadcast-automation-check.service.ts`, `broadcast/broadcast.dto.ts` — the send re-reads the stored tree strictly → 422 `broadcast_incomplete`, item `conditions`, reason `conditions_invalid` (BCC2) |
| Recipients | `broadcast/broadcast-recipient/broadcast-recipient.service.ts` — `buildAudiencePiece` cancels `audience_invalid`, `handleChatOpened` passes over an unreadable tree with a warning; `.repository.ts` — `listAudiencePiece({ where })` (BRC1) — WC-1, WC-8 |
| Registries (last commit) | `src/domains/app/app.container.ts` — the port into the contact service, the condition service into the segment, recipient and broadcast services; locale keys `conditionsNotJson`, `conditionsTooLong`, `conditionsForeignProperty`, `conditionsPropertyOperator`, `broadcastProblems.conditions_invalid` in `src/shared/locales/en/errors.json` and `src/shared/locales/es/errors.json`; `tooling/openapi/query-schema-map.ts`; `docs/routes.txt` |
| Tests (asked first) | NEW `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — every R1 field's shape (8 + 7 twins + `ran`); strict unknown field and key; a third level; 21 conditions; 4,001 characters; `first_seen` order<br>NEW `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — each flat twin selects exactly the old flat filter's set, both values; the tree builder has no audience exclusions while the segment audience keeps them; an unknown field throws; `ran` (no lookback) versus `started` (90 days)<br>NEW `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.service.unit.test.ts` — malformed JSON → field `querystring.conditions`, key `conditionsNotJson`; field prefixes per caller; `readStoredConditions` rejects an unknown field; a foreign automation → 400<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.validator.unit.test.ts` — the tree cases move to the condition schema test<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — `conditions` with each of today's segment fields; AND with the flat filters; opted-out and paused contacts still listed; the 400 matrix; the first-page total with an activity-row condition; a cursor restarts when `conditions` changes; bulk actions with `filter.conditions` answer the list's total<br>CHANGED `contact/__tests__/unit/contact.validator.unit.test.ts` — `conditions` 2 / 4,000 bounds; the bulk filter accepts it<br>CHANGED `contact/__tests__/unit/contact.repository.db.unit.test.ts` — the capped total with the activity join; the bulk lock locks only contact rows<br>CHANGED `contact/__tests__/unit/contact-bulk-action.processor.db.unit.test.ts` — a piece acts on exactly the filtered set; an unknown key or a gone automation ends the row `failed` and touches nobody<br>CHANGED `src/tests/unit/infrastructure/database/capped-count.util.db.unit.test.ts` — `joins`<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.repository.db.unit.test.ts` — today's numbers after the split<br>CHANGED `broadcast/__tests__/integration/broadcast.integration.test.ts` — send of a draft whose stored tree fails the strict parse → 422<br>CHANGED `broadcast/broadcast-recipient/__tests__/unit/broadcast-audience.processor.db.unit.test.ts` — an unreadable stored tree cancels the broadcast `audience_invalid`<br>CHANGED `broadcast/broadcast-recipient/__tests__/unit/broadcast-recipient.service.db.unit.test.ts` — the chat-opened hook passes over an unreadable tree and matches the next broadcast<br>Run, unchanged: `contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts`, `broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts` |
| Done when | AC-2, AC-3, AC-15, AC-23 and AC-24 pass; AC-1 for the fifteen fields R1 builds — each twin proved equal to today's flat filter before the old code is removed; AC-4 for the tag and pause actions; the two folder policies and today's segment and recipient tests stay green |

**R10 — Bulk delete** (routes-final § 1.A, § 1.C)

| Part | Build |
| --- | --- |
| Kinds and migration | `contact/contact.constants.ts` — `CONTACT_BULK_ACTION_KINDS` adds `delete` as a stored kind, `CONTACT_BULK_DELETE_PIECE_SIZE = 100`; `contact/contact-bulk-action/contact-bulk-action.schema.ts` and `migrations/<timestamp>_app_contact_bulk_actions_delete.sql` — the action and tag CHECKs (CBC4) |
| One erasure | `contact/contact.service.ts` — `eraseLockedContact` extracted from the single delete, which now calls it (CTC16, CB3) |
| Delete pieces | the job schema (`delete` only with no tag, `selectedAt`); `contact/workers/contact-bulk-action.processor.ts` — pieces of 100 chain; `lockBulkDeletePiece` locks for update, keeps only contacts created before the click (AU-A21) and skips erased ones; tag counts lowered once per piece by the summed deltas (CB5, CB6); `contact/workers/contact-bulk-action-resume.processor.ts` cast to the kinds; `contact/contact-bulk-action/contact-bulk-action.repository.ts` insert takes the kind (CBC5) — WC-3, WC-4 (the resume duty's registration in the sending folder is not edited) |
| Route | RC-6 `POST /app/contacts/bulk-deletions` — `contactBulkDeletionBodyDto`, validator, route, controller with one audit entry `app.contact.bulk_delete` (CTC17, CB4, CB8, CB9); `contact:delete` (Owner, Admin); idempotency key required; RC-12 keeps its four actions and refuses `delete` (CB7) |
| Registries and docs (last commit) | `docs/routes.txt`, the OpenAPI maps, locale keys, `docs/reference/security/audit-logs.md`, `docs/reference/api/response-codes.md`, `docs/reference/data/data-lifecycle-deletion.md`, `src/FLOWS.md` (erase flow), `contact-bulk-action.overview.md` (CBC6) |
| Tests (asked first) | CHANGED `contact/__tests__/integration/contact.integration.test.ts` — RC-6: Owner and Admin 200 queued with one audit entry; Editor and Viewer 403; the ids path and the filter path (with `conditions`); 400s; 404 account; 422 `contact_bulk_too_many`; idempotency required; personal organization 422; bulk actions with `action: delete` → 400 and the tag action answers as before<br>CHANGED `contact/__tests__/unit/contact.service.db.unit.test.ts` — a delete piece erases like the single delete; tag counts lowered by the summed deltas with `BILLING_PERIOD_COUNTERS_ENABLED` on and off; 101 ids chain into two pieces; a contact created after the click survives; an erased contact is skipped; the single delete still passes through `eraseLockedContact`<br>CHANGED `contact/__tests__/unit/contact-bulk-action.processor.db.unit.test.ts` — the `delete` kind chains pieces; the job schema accepts `delete` only with no tag; the CHECKs accept and refuse accordingly<br>CHANGED `contact/contact-bulk-action/__tests__/unit/contact-bulk-action-resume.db.unit.test.ts` — a stalled running delete row is re-queued<br>CHANGED `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts` — the route list<br>CHANGED `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` — RC-6's payload |
| Done when | AC-14 and AC-15 pass; AC-4 for delete; AC-22; the bulk tag action's existing cases unchanged and green |

**R2 — "In a flow"** (routes-final § 1.A, § 2.B)

| Part | Build |
| --- | --- |
| Open-run reader (NEW) | `contact/contact-open-run.repository.ts` — `contactHoldsOpenRunSql` (holds an open run) and `newestOpenRunAutomationJoin` (the newest open run's automation) (CTC8) — the one definition the condition builder and R4 reuse |
| Contact list and detail | `contact/contact.dto.ts`, `.validator.ts`, `.repository.ts` (list and detail), `.serializer.ts`, `.types.ts` — `is_in_automation`; `current_automation {id, name}` or `null` (CTC9, CT7, CT8, AU-A4) |
| Condition | `in_automation` in the condition constants, schema and builder (BSC6) |
| Registries (last commit) | the OpenAPI response map; `contact.overview.md` |
| Tests (asked first) | NEW `contact/__tests__/unit/contact-open-run.repository.db.unit.test.ts` — true with an open key and false once the key is deleted; the newest of two open runs is picked; another contact's run is not seen<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — `is_in_automation=true` and `false`; `current_automation` on list and detail (null without an open run); `conditions` with `in_automation`<br>CHANGED `contact/__tests__/unit/contact.serializer.unit.test.ts` — `current_automation` shape and null<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — `in_automation` both values; flat twin equals the condition<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — its shape |
| Done when | AC-5 passes; AC-1 and AC-7 for `in_automation` |

**R3 — Chat filters** (routes-final § 1.A, § 1.C, § 2.B)

| Part | Build |
| --- | --- |
| Inbox reader (NEW, AU-A9) | `src/domains/app/app-contact-inbox.repository.ts` — join-only reads of the conversation tables: the `has_unread` and assignee `me` / `none` fragments; reached through ports because the contact and broadcast folders may not import the Instagram folders |
| Ports (last commit) | the condition service's `inbox` port and `ContactServicePorts.callerMembershipResolver`, both wired in `src/domains/app/app.container.ts` |
| Contact list and bulk filter | `contact/contact.dto.ts`, `.validator.ts`, `.controller.ts` (passes the caller to the list and the bulk start), `.service.ts`, `.types.ts` — `is_unread`, `assignee` (`me` or `none`; an API key or a caller without a membership → empty page), `is_window_open`; no conversation counts as not unread and unassigned (CTC10, CT4, CT9); `assignee=me` in a bulk filter resolves per piece for the actor (CB2) |
| Conditions | `has_unread`, `window_open` (BSC6); `assignee` is never a condition (BS3) |
| Tests (asked first) | NEW `src/domains/app/__tests__/unit/app-contact-inbox.repository.db.unit.test.ts` — `has_unread` true / false (no conversation is `false`); assignee `me` / `none` fragments<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — `is_unread`; `assignee=me` (the caller's taken conversations; an API key → empty page) and `none` (includes no conversation); `is_window_open` (the 24-hour arm, the ad 7-day arm, never-wrote in `false`); `conditions` with `has_unread` and `window_open`; a bulk filter with `assignee=me` acts on the actor's set<br>CHANGED `contact/__tests__/unit/contact.validator.unit.test.ts` — `assignee` values<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — `has_unread`, `window_open` both values with the empty cases<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — shapes; `assignee` refused as a field<br>CHANGED `broadcast/broadcast-segment/__tests__/integration/broadcast-segment-count-cache.integration.test.ts` — a tree with `has_unread`, `window_open` and `in_automation` counts right and caches under its own hash<br>Run, unchanged: `contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts`, `broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts` |
| Done when | AC-6 and AC-7 pass; AC-1 for `has_unread` and `window_open`; no file in the contact or broadcast folders imports an Instagram folder |

**R5 — Followers and tag modes** (routes-final § 1.A, § 2.B)

| Part | Build |
| --- | --- |
| Contact list and bulk filter | `contact/contact.dto.ts`, `.validator.ts` — `tags_match` (`all` default = today, `any`, `none`; without `tags` → 400), `followers_min`, `followers_max` (inclusive, 0–2,147,483,647; minimum above maximum → 400 reusing `errors:validation.rangeStartBeforeEnd`) (CTC11, CT5, CT6) |
| Condition | `followers` (BSC6); the flat `tags` filter built by the shared tags builder |
| Tests (asked first) | CHANGED `contact/__tests__/unit/contact.validator.unit.test.ts` — followers bounds, minimum ≤ maximum, `tags_match` without `tags` → 400<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — the followers range (unknown followers never match); `tags_match` any / all / none on the list and in a bulk filter<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — `followers`; the tags builder shared by the flat filter<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — `followers` |
| Done when | AC-8 and AC-9 pass; AC-1 for `followers` |

**R6 — Engagement counts** (routes-final § 1.A)

| Part | Build |
| --- | --- |
| Runs triggered | `contact/contact.repository.ts` — `automations_triggered` = every stored run of the contact whatever its status, beside the open-run count; batched `countAutomationRunsByContact` (CTC12) |
| Messages sent | `countContactMessagesSent` in `src/domains/app/app-contact-inbox.repository.ts` (created by R3): automation, broadcast and team replies actually sent, plus what the team typed in the Instagram app (AU-A13), never the contact's own messages; reached through `ContactServicePorts.messagesSentCounter`, wired in `src/domains/app/app.container.ts` (last commit) |
| Detail | `contact/contact.service.ts`, `.serializer.ts`, `.types.ts` — `counts {messages_sent, comments, automations_triggered}` on the detail and the PATCH answer, integers never null, `comments` mirrors `comment_count` (AU-A23); `readEngagementCounts` batched for R11 (CTC13, CT10) |
| Registries (last commit) | the OpenAPI response map; `contact.overview.md` |
| Tests (asked first) | CHANGED `contact/__tests__/unit/contact.serializer.unit.test.ts` — `counts` keys always present, zeros<br>CHANGED `contact/__tests__/unit/contact.repository.db.unit.test.ts` — `automations_triggered` counts every stored run whatever its status; the batched counter<br>CHANGED `src/domains/app/__tests__/unit/app-contact-inbox.repository.db.unit.test.ts` — `countContactMessagesSent` counts sent automation, broadcast, team and Instagram-app rows, never the contact's rows, never a team reply still sending or failed; batched<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — the detail and the PATCH answer carry `counts`; `counts.comments` = `comment_count` |
| Done when | AC-13 passes; the `counts` object stays open for a later `link_clicks` (AC-24) |

**R8 — "You follow them"** (routes-final § 1.A, § 2.B, AU-D23)

| Part | Build |
| --- | --- |
| Pre-step | the owner tells the other developer before the Meta client lines change (AU-D23) |
| Meta client (AU-D23 lines) | `channel-connection/channel-connection-meta/meta-graph.client.ts` — the profile field list ends with `is_business_follow_user`, the response type, the mapping (a boolean is mapped, anything else → null); one mapping line in `instagram-webhook/workers/instagram-contact-profile-read.processor.ts` — WC-9 |
| Column and migration | `migrations/<timestamp>_app_contacts_is_followed_by_account.sql` — `is_followed_by_account` on the contact (null = never read, AU-A24); the erased-contact CHECK rebuilt to include it |
| Contact | `contact/contact.schema.ts`, `.types.ts`, `.service.ts` (the profile write never blanks the flag when Meta is silent; no back-fill), `.repository.ts` (profile update; erase clears it), `.dto.ts`, `.validator.ts`, `.serializer.ts` — the flat filter `is_followed_by_account` and the Contact field (CTC14, CT11, CT12); the full seed's faker if it sets the follow fields |
| Condition | `followed_by_account` (BSC6) |
| Tests (asked first) | CHANGED `channel-connection/channel-connection-meta/__tests__/unit/meta-graph.client.unit.test.ts` — the field list ends with `is_business_follow_user`; a boolean is mapped, an absent or non-boolean value → null<br>CHANGED `src/tests/contract/meta-graph.contract.test.ts` and its fixture `src/tests/contract/fixtures/meta-graph/user-profile.success.response.json` — the `fields` query and the fixture (from Meta's documented sample)<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — the profile read stores the flag; `is_followed_by_account` both values (never-read matches neither); the Contact field<br>CHANGED `contact/__tests__/unit/contact.service.db.unit.test.ts` — `toContactProfileValues` never blanks the flag when Meta is silent; erase clears it (the rebuilt CHECK holds)<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — `followed_by_account`<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — its shape |
| Done when | AC-19 passes, with the live Meta read flagged in `AS-BUILT.md` as unverified; AC-1 for `followed_by_account`; AC-20 — only AU-D23's lines change outside the two folders. If a live read proves the field missing, the row is parked with the reason (BRIEF job 13) |

**R7 — Custom properties** (routes-final § 1.B, § 1.A, § 2.B)

| Part | Build |
| --- | --- |
| Tables (NEW) | `contact/contact-property/contact-property.schema.ts` and `migrations/<timestamp>_app_contact_properties.sql` — `app.contact_properties`, `app.contact_property_values`: organization-scoped, ENABLE + FORCE row-level security with USING and WITH CHECK, indexes, the cascades (CPC1, CP12) |
| Nested sub-domain (NEW) | `contact/contact-property/` — constants: the five types, key pattern, option limits, the 20-per-account cap, reserved keys = the fixed CSV headers (CPC2); request schemas and validator with `readContactPropertyValue` (CPC3, CP2–CP6); repository: CRUD, the cap under an advisory lock, unique violations → 409, values (CPC4); service: CRUD, the usage-reader port, `setContactValues` (CPC5); serializer, controller, routes RC-1 … RC-5 (CPC6, CP8–CP11) |
| Contact | `contact/contact.dto.ts` (`properties` on PATCH, 1–20 entries), `.validator.ts`, `.service.ts` (PATCH; values on list and detail through the property service), `.repository.ts` (erase deletes her values), `.serializer.ts`, `.types.ts` (CTC15, CT15, CT16) |
| Condition | `property` with its operators per type, the reference lookup through `resolveConditionReferences`, `findPropertyUsage` (saved segments and live broadcasts) behind `ContactPropertyServicePorts.usageReader` (BSC6, AU-A16, AU-A17) — only the condition files, never a file R4 edits |
| Registries and docs (last commit) | `src/shared/utils/identity/public-id.util.ts` (`cprop`, `contact_property_id`) and `src/infrastructure/database/utils/force-rls-tables.constants.ts` (CPC7); `src/domains/app/app.routes.ts`, `src/domains/app/app.container.ts`; locale keys `contactPropertyKeyReserved` and the 409 / 422 details (en, es); the OpenAPI maps; `docs/routes.txt`; `docs/reference/data/data-lifecycle-deletion.md`; `contact-property.overview.md` (CPC8) |
| Tests (asked first) | NEW `contact/contact-property/__tests__/integration/contact-property.integration.test.ts` — RC-1 … RC-5: create, list, read, update, delete; a Viewer reads and is refused writes; the cap → 409 `resource_limit_reached`; key and label taken → 409; `key` or `type` in PATCH → 400; a reserved key → 400; one-of options; removing an option deletes its values; delete removes values; delete and option removal → 409 `contact_property_in_use` while a saved segment (or a live broadcast) names it; personal organization 404 / 422; idempotency; another organization's property → 404<br>NEW `contact/contact-property/__tests__/unit/contact-property.validator.unit.test.ts` — the key pattern; options rules; value edges per type (500 characters, number bounds and decimals, `2026-02-30`, an option not in the list, null)<br>NEW `contact/contact-property/__tests__/unit/contact-property.repository.db.unit.test.ts` — the cap holds under two concurrent creates; the value-column CHECK; the type-pinning composite foreign key; the cascades<br>CHANGED `contact/__tests__/integration/contact.integration.test.ts` — PATCH `properties` (422 `contact_property_value_invalid`, 422 `contact_property_not_found`, null clears); `properties` on list and detail; `conditions` with each type's operators<br>CHANGED `contact/__tests__/unit/contact.repository.db.unit.test.ts` — erase deletes her values<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` — every operator per type; negatives include unset; the usage reader finds segments and live broadcasts and ignores done or cancelled ones<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts` — `property` shapes<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.service.unit.test.ts` — operator / type mismatch and a foreign property → 400<br>CHANGED helper `src/tests/helpers/rls-matrix.helper.ts` (one property and one value per side) and `src/tests/unit/infrastructure/database/rls-table-scope-map.db.unit.test.ts` (two entries)<br>Run, unchanged: `src/tests/security/rls/rls-matrix.security.test.ts`, `src/tests/security/rls/force-rls-policies-restrict.security.test.ts`, `src/tests/global/schema-rls-parity.global.test.ts`, `src/tests/integration/database/tenant-composite-foreign-keys.integration.test.ts`, `src/tests/integration/database/index-hygiene.integration.test.ts`<br>CHANGED `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts` (five routes) and `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` (payloads) |
| Done when | AC-18 and AC-21 pass; AC-1 for `property`; AC-22 |

**R4 — Broadcast skip** (routes-final § 2.A, § 2.B, § 2.C)

| Part | Build |
| --- | --- |
| Column and migration | `migrations/<timestamp>_app_broadcasts_skip_in_automation.sql` — `skip_in_automation`, default true; existing drafts true, every other broadcast false (BC2, AU-D12) |
| Broadcast | `broadcast/broadcast.schema.ts`, `.dto.ts` (create, update and the "at least one field" rule), `.validator.ts`, `.types.ts`, `.service.ts`, `.repository.ts`, `.serializer.ts`, `.routes.ts` (the draft-field and send descriptions say the flag has no effect on "when the chat opens") (BCC3, BC1, BC3) — RC-19 … RC-22 |
| Audience build | `broadcast/broadcast-recipient/broadcast-recipient.repository.ts` — the parent row carries the flag, `listAudiencePiece` returns `is_in_automation`, `insertSkipped`, `hasOpenRun` rewritten on R2's open-run reader; `.service.ts` — the split and the numbers; `.constants.ts` — the `in_automation` reason; `.types.ts` (BRC2, BR1–BR4) — WC-1; the sending lane untouched (BC6) |
| Audience count | `broadcast/broadcast-segment/broadcast-segment.repository.ts` (a third count), `.types.ts`, `.serializer.ts`, `.service.ts`, `broadcast-segment-count.cache.ts` (the payload must carry it; an older payload reads as a miss), `.routes.ts` (BSC8, BS5) — RC-18, WC-2 |
| Registries (last commit) | the OpenAPI response map (shared with Lane A — section 5a); `broadcast.overview.md`, `broadcast-recipient.overview.md` (BCC4, BRC3) |
| Tests (asked first) | CHANGED `broadcast/__tests__/unit/broadcast.validator.unit.test.ts` — `skip_in_automation` on create and update; it counts for "at least one field"<br>CHANGED `broadcast/__tests__/unit/broadcast.serializer.unit.test.ts` — the field<br>CHANGED `broadcast/__tests__/integration/broadcast.integration.test.ts` — create defaults to true; explicit false; update on a draft; PATCH of a sent broadcast → 409 `broadcast_not_draft`; the field on reads<br>CHANGED `broadcast/broadcast-recipient/__tests__/unit/broadcast-audience.processor.db.unit.test.ts` — a `now` build: the contact with an open run → skipped `in_automation`, no message, counted in `matched` and `skipped`; flag false → `waiting`; a `scheduled` build alike<br>CHANGED `broadcast/broadcast-recipient/__tests__/unit/broadcast-recipient.repository.db.unit.test.ts` — `insertSkipped` once per person; `listAudiencePiece` returns `is_in_automation`; `hasOpenRun` on the open-run reader<br>CHANGED `broadcast/broadcast-recipient/__tests__/unit/broadcast-recipient.service.db.unit.test.ts` — the "when the chat opens" hold is the same with the flag true and false<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.repository.db.unit.test.ts` — `skipped_in_automation` = the open-run part of `can_receive_now`<br>CHANGED `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.serializer.unit.test.ts` — the field; null while counting<br>CHANGED `broadcast/broadcast-segment/__tests__/integration/broadcast-segment-count-cache.integration.test.ts` — the field is cached; an older payload without it reads as a miss<br>The migration's back-fill (drafts true, others false) is checked by reading its SQL — the test database starts empty |
| Done when | AC-10, AC-11 and AC-12 pass; the "when the chat opens" hold pinned with the flag on and off; AC-20 — no sending-lane file changed |

**R11 — CSV export** (routes-final § 1.D, § 1.A)

| Part | Build |
| --- | --- |
| Table and permission (NEW) | `contact/contact-export/contact-export.schema.ts` and `migrations/<timestamp>_app_contact_exports.sql` — `app.contact_exports`, organization-scoped, ENABLE + FORCE row-level security (CEC1); `migrations/<timestamp>_tenancy_permission_contact_export.sql`, `src/domains/app/app.permissions.ts`, `src/domains/tenancy/sub-domains/organization/organization-provisioning.ts` (Owner and Admin only — Editor and Viewer get nothing), `src/domains/tenancy/sub-domains/permission/seed/permission.reference.seed.ts` (CEC10) |
| Nested sub-domain (NEW) | `contact/contact-export/` — constants: statuses, the 100,000-row cap, the fixed columns, 24-hour keep, 15-minute link, stale ages (CEC2); request schemas (CEC3); repository (CEC4); service: `requestExport`, `getExport` (mints the link, re-queues a stale export — WC-6), `buildExport` (CEC5); serializer, controller with audits `app.contact_export.create` and `app.contact_export.url_minted`, routes RC-7, RC-8 (CEC6) |
| Export job | `contact/contact-export/queues/contact-export.job.schema.ts`, `contact/contact-export/workers/contact-export.processor.ts`, `src/domains/app/app.tasks.ts`, `src/infrastructure/queue/worker-runtime/worker-registration.registry.ts` (plan gate open on every plan, AU-A26) (CEC7) — WC-5; `contact/contact.repository.ts` `listExportPage` (CTC18); R6's `readEngagementCounts` and R7's property values |
| CSV writer | `src/shared/utils/text/csv.util.ts` — `toCsv` gains an optional fixed column list (CEC9); no second writer |
| Clean-up | `src/domains/app/workers/app-table-clean-up.processor.ts` and `.constants.ts` — expired exports: the file first, then the row (CEC8) — WC-7 |
| Registries and docs (last commit) | `src/shared/utils/identity/public-id.util.ts` (`cexp`, `contact_export_id`) and `src/infrastructure/database/utils/force-rls-tables.constants.ts` (CEC11); `src/domains/app/app.routes.ts`, `src/domains/app/app.container.ts`; locale keys; the OpenAPI maps; `docs/routes.txt`; `docs/reference/security/audit-logs.md`, `docs/reference/data/data-lifecycle-deletion.md` (an erased contact may sit in a file for at most 24 hours — CE10), `src/POLICIES.md` (role table), `contact-export.overview.md` (CEC12) |
| Tests (asked first) | NEW `contact/contact-export/__tests__/integration/contact-export.integration.test.ts` — RC-7, RC-8 with the object-storage mock (`src/tests/helpers/object-storage-mock.helper.ts`): Owner and Admin 200; Editor and Viewer 403; a second POST answers the running export; another member → 404; another organization → 404; `download_url` only when completed and unexpired, fresh on each read, one `url_minted` audit per mint; personal organization 422 / 404; idempotency<br>NEW `contact/contact-export/__tests__/unit/contact-export.processor.db.unit.test.ts` — the column order (fixed + property keys); the excluded fields absent; a formula cell escaped; tags joined; selection by ids, by filter and the whole account; the cap → `is_truncated` (small injected cap); `putObject` called outside any database context; a storage failure → `failed` `storage_failed`; an unreadable selection → `failed` `selection_invalid`<br>NEW `contact/contact-export/__tests__/unit/contact-export.service.db.unit.test.ts` — the status read re-queues a stale pending or processing export, counts the attempt, and fails `export_stuck` after 3<br>CHANGED `src/tests/unit/utils/validation/record-fields.to-text.unit.test.ts` — `toCsv` with fixed columns (order, missing keys empty, header row)<br>CHANGED `src/domains/app/__tests__/unit/app-table-clean-up.db.unit.test.ts` — an expired export: file deleted, then the row; a failed file delete keeps the row<br>CHANGED `src/tests/global/enqueue-recovery.global.test.ts` — the `contact-export` line<br>Run, unchanged: `src/tests/global/plan-gate-coverage.global.test.ts`<br>CHANGED `src/domains/tenancy/sub-domains/permission/__tests__/unit/permission-catalog.policy.unit.test.ts` — the ordered code list with `contact:export`<br>Run, unchanged: `src/domains/tenancy/sub-domains/organization/__tests__/unit/team-organization-provisioning.db.unit.test.ts` (Editor and Viewer lists stay the same)<br>CHANGED helper `src/tests/helpers/rls-matrix.helper.ts` and `src/tests/unit/infrastructure/database/rls-table-scope-map.db.unit.test.ts`; run, unchanged: the five row-level security, key and index files of R7<br>CHANGED `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts` (two routes, task `contact-export`) and `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` (payloads) |
| Done when | AC-16 and AC-21 pass; AC-4 for the export (the same set as the list); AC-22 |

**R12 — Flows** (end-to-end)

| Part | Build |
| --- | --- |
| Audience flow (NEW) | `src/domains/app/__tests__/e2e/instagram-audience-flow.e2e.test.ts` — one account end to end: properties created and set; the screen's chips sent as `conditions` on the list; the same tree saved as a segment; the audience count = the list total minus the audience exclusions, and `skipped_in_automation` = its in-flow part; "add tag to all matching" touches exactly the listed set; a `now` broadcast with `skip_in_automation` skips the in-flow contact (its `matched` and `skipped` equal the preview); an export of the same filter has exactly the listed rows; a bulk delete by the filter erases them and leaves the tag counts right; a Viewer reads the segment |
| Erasure flow | CHANGED `src/domains/app/__tests__/e2e/instagram-retention-erasure.e2e.test.ts` and `src/domains/app/__tests__/e2e/instagram-retention-erasure.helper.ts` — the erase clears `is_followed_by_account` and her property values |
| Tests (asked first) | the two files above (the helper with them) |
| Done when | both flows green; AC-1, AC-4, AC-10, AC-14, AC-16 and AC-18 proven end to end |

**R13 — Close**

| Part | Build |
| --- | --- |
| Static checks | `docs/routes.txt` final; `pnpm routes:catalog:check`, `pnpm docs:check`, `pnpm tsdoc:check`, `pnpm validate`, `pnpm validate:domain` |
| Scope check | AC-20 from the branch's changed-file list: nothing under `automation/`, `automation/automation-run/`, `instagram-sending/`, `instagram-conversation/`, `instagram-account/`, `channel-connection/` (except AU-D23's lines), `health-problem/`, notify or upload; `automation.validator.ts` unchanged |
| Close gates (O1) | proposed to the owner and run only with a yes: `pnpm ci:local --selected`, the application-role tests, `pnpm sonar:scan`, `/be-pre-merge-review` (a critical or major finding fixed or accepted by the owner), `pnpm iteration:test-report` |
| Records | `plans/acceptance.md`; the `AS-BUILT.md` summary and Standing deviations; `plans/frontend-route-map.md` (`pnpm iteration:frontend-map feat-audience-2026-12-09-fqns`); status `done` → `frozen` |
| Tests | none new |
| Done when | AC-20, AC-22 and AC-25 pass; section 9 holds |

## 6. Requirements index

| File | Identifier | Rows |
| --- | --- | --- |
| [data](plans/requirements/data.md) | `data.condition-tree` | R1–R8 |
| [data](plans/requirements/data.md) | `data.contact-properties` | R7 |
| [data](plans/requirements/data.md) | `data.contact-property-values` | R7 |
| [data](plans/requirements/data.md) | `data.contact-exports` | R11 |
| [data](plans/requirements/data.md) | `data.contact-followed-by-account` | R8 |
| [data](plans/requirements/data.md) | `data.contact-erasure` | R7, R8 |
| [data](plans/requirements/data.md) | `data.broadcast-skip-in-automation` | R4 |
| [data](plans/requirements/data.md) | `data.broadcast-cancel-reasons` | R1 |
| [data](plans/requirements/data.md) | `data.broadcast-recipient-reasons` | R4 |
| [data](plans/requirements/data.md) | `data.contact-bulk-action-kinds` | R10 |
| [data](plans/requirements/data.md) | `data.contact-bulk-selection` | R1 |
| [access](plans/requirements/access.md) | `access.segment-permissions` | R9 |
| [access](plans/requirements/access.md) | `access.contact-export` | R11 |
| [access](plans/requirements/access.md) | `access.contact-bulk-delete` | R10 |
| [access](plans/requirements/access.md) | `access.contact-properties` | R7 |
| [access](plans/requirements/access.md) | `access.tenant-isolation-new-tables` | R7, R11 |
| [operations](plans/requirements/operations.md) | `operations.contact-list-filters` | R1, R2, R3, R5, R8 |
| [operations](plans/requirements/operations.md) | `operations.contact-current-automation` | R2 |
| [operations](plans/requirements/operations.md) | `operations.contact-engagement-counts` | R6 |
| [operations](plans/requirements/operations.md) | `operations.contact-properties` | R7 |
| [operations](plans/requirements/operations.md) | `operations.contact-bulk-filter` | R1 |
| [operations](plans/requirements/operations.md) | `operations.contact-bulk-delete` | R10 |
| [operations](plans/requirements/operations.md) | `operations.contact-export` | R11 |
| [operations](plans/requirements/operations.md) | `operations.segment-audience-count` | R4 |
| [operations](plans/requirements/operations.md) | `operations.broadcast-skip-in-automation` | R4 |
| [operations](plans/requirements/operations.md) | `operations.broadcast-send-tree-check` | R1 |
| [background](plans/requirements/background.md) | `background.broadcast-audience-build` | R1, R4 |
| [background](plans/requirements/background.md) | `background.segment-count` | R4 |
| [background](plans/requirements/background.md) | `background.contact-bulk-action` | R1, R10 |
| [background](plans/requirements/background.md) | `background.contact-export-build` | R11 |
| [background](plans/requirements/background.md) | `background.contact-export-requeue` | R11 |
| [background](plans/requirements/background.md) | `background.contact-export-cleanup` | R11 |
| [background](plans/requirements/background.md) | `background.contact-profile-read` | R8 |
| [notifications](plans/requirements/notifications.md) | `notifications.contact-export` | none — decided, no notification (AU-D18) |
| [realtime](plans/requirements/realtime.md) | `realtime.*` | none — the screens poll |
| [integrations](plans/requirements/integrations.md) | `integrations.meta-user-profile` | R8 |
| [integrations](plans/requirements/integrations.md) | `integrations.object-storage-contact-export` | R11 |
| [files](plans/requirements/files.md) | `files.contact-export-csv` | R11 |
| [files](plans/requirements/files.md) | `files.contact-export-retention` | R11 |
| [quality](plans/requirements/quality.md) | `quality.one-filter-definition` | R1 |
| [quality](plans/requirements/quality.md) | `quality.condition-unknown-field-guard` | R1 |
| [quality](plans/requirements/quality.md) | `quality.bulk-tag-unchanged` | R1, R10 |
| [quality](plans/requirements/quality.md) | `quality.sending-lane-untouched` | R4 |
| [quality](plans/requirements/quality.md) | `quality.tests-per-row` | every row |
| [quality](plans/requirements/quality.md) | `quality.catalog-and-locales` | every row, R13 |

## 7. Open AMBER items

Safe defaults, open until the owner confirms. AU-A1 … AU-A27 are all in [plans/decisions.md](plans/decisions.md); AU-A9 … AU-A27 came
from the route review's design.

| Id | Point | Safe default |
| --- | --- | --- |
| AU-A1 | Where the condition-to-query code lives | its own files, reached by the contact list through a port (adopted) |
| AU-A2 | Unknown condition fields | rejected (400); stored trees re-read strictly, so a stored tree never matches everyone (adopted) |
| AU-A3 | Plan gate on the new filters | none — open on every plan |
| AU-A4 | `current_automation` with several open runs | the newest open run |
| AU-A5 | Field names | the plan's names (`is_window_open`, `is_in_automation`, `skip_in_automation`, `skipped_in_automation`, `is_followed_by_account`) |
| AU-A6 | Bulk filter definition | reuses the list filter definition (one source) |
| AU-A7 | `last_message_sent_at` is never written | a follow-up for the other developer; out of scope |
| AU-A8 | Job order | the plan's 1 → 2 → 3 → 4 kept (R4 after R3) |
| AU-A9 | Where the inbox reads live | a new app-level inbox reader, join-only, reached through ports |
| AU-A10 | Twins of today's list-only filters as segment conditions | all seven plus `automation.state = ran`; opted-out and paused simply match nobody in a broadcast audience |
| AU-A11 | Saved trees and the 4,000-character cap | capped too, so every saved segment can open on the list |
| AU-A12 | A build piece with an unreadable tree or a gone property | cancels the broadcast with the new reason `audience_invalid` |
| AU-A13 | What the team typed in the Instagram app | counted as team replies in `messages_sent` |
| AU-A14 | CSV wording | headers are the API names; "last active" = the last message received; a one-of cell holds the option label; yes-no as `true` / `false`; ISO dates; tags joined with a vertical bar; UTF-8 with a byte-order mark |
| AU-A15 | Recovering a lost export | the requester's status read re-queues it (at most 3 attempts) |
| AU-A16 | A property named by a live broadcast | refused delete (409 `contact_property_in_use`), like a saved segment |
| AU-A17 | Removing a one-of option | deletes the values holding it; 409 while a saved segment or live broadcast names it |
| AU-A18 | Property order | by creation; no reorder |
| AU-A19 | Running exports | one pending or processing export per requester and account; a second request answers it |
| AU-A20 | Export queue | the shared database-task queue |
| AU-A21 | Bulk delete details | pieces of 100, locked, only contacts that existed at the click |
| AU-A22 | Export selection | ids, a filter, or nothing (the whole account) |
| AU-A23 | `counts.comments` | mirrors `comment_count`, which stays where it is |
| AU-A24 | Nullable yes-or-no fields | allowed where null means "never read" or "another type" |
| AU-A25 | Bulk rows written before R1 | not read back (the branch is unreleased) |
| AU-A26 | Plan gates | properties, bulk delete and export open on every plan; segments keep their plan feature |
| AU-A27 | The contact folder and the condition files | contact imports only the condition constants (the description and the cap), never the condition schemas, queries or service |

**Owner checks (not questions):** telling the other developer before R8 (AU-D23); the live Meta read of
`is_business_follow_user`, unverified until a real profile read (R8).

## 8. Standing deviations

n/a — Baseline none. Context — built-versus-intended points this change touches:

| Item | Intended | Built as today | This iteration |
| --- | --- | --- | --- |
| `last_message_sent_at` on the contact | written when a message is sent to her | never written — nothing records a sent message | keeps it; follow-up for the other developer (AU-A7), carried in `AS-BUILT.md` |
| An unknown segment condition field | narrows the audience or is refused | matches every contact; a broadcast's stored tree is cast, never re-read | resolves it in R1 (AU-A2, AC-23) |
| "Select all matching" bulk actions | act on the set the list shows | the bulk job drops the filter keys it does not know | resolves it in R1 (AU-D9, AU-A6, AC-4) |

## 9. Definition of done

- Every ROUTE row `done`, or `deferred` with the owner's OK (R8 may be parked if Meta lacks the field).
- Each row's own tests green — run only after the owner's yes, exactly the files named (AU-D5).
- `plans/acceptance.md` filled: the `BRIEF.md` criteria traced to AC-1 … AC-25, each with its evidence.
- `AS-BUILT.md`: one row per ROUTE row with its review, the summary, and the Standing deviations carried forward (AU-A7, the live
  Meta read); every difference agent-os made synced back into `plans/db-changes.md`, `plans/route-changes.md` and
  `plans/worker-changes.md`.
- The route catalog, OpenAPI and the locale keys (en, es) in step with the code.
- No file changed outside the allowed set (AC-20).
- The Close gates green — run with the owner's yes (O1); `/be-pre-merge-review` with every critical or major finding fixed or
  accepted.
- `plans/frontend-route-map.md` for meepzo-fe; `plans/test-report.md` and its log row.
- Status `done` → `frozen`; pushed per AU-D3 (O2).

## 10. Verification

**Acceptance (brief mode):** the `BRIEF.md` acceptance criteria, traced in `plans/acceptance.md`:

| `BRIEF.md` criterion | Acceptance | Rows |
| --- | --- | --- |
| Every chip works on the contact list and as a saved segment, through the same condition tree | AC-1, AC-2, AC-3, AC-23 | R1–R8, R12 |
| "In a flow", the chat filters, the followers range and the tag modes work | AC-5, AC-6, AC-8, AC-9 | R2, R3, R5 |
| Segments accept `has_unread`, `window_open` and `in_automation`; counts stay right | AC-7 | R2, R3 |
| Broadcast `skip_in_automation` skips at the build; the audience count returns `skipped_in_automation` | AC-10, AC-11, AC-12 | R4, R12 |
| The contact detail returns `counts` | AC-13, AC-24 | R6 |
| Bulk delete keeps the tag counts right; the bulk tag action behaves as before | AC-4, AC-14, AC-15 | R1, R10, R12 |
| A background CSV export with a download link, behind its own permission | AC-4, AC-16 | R11, R12 |
| Segments gated by their own contact permission, seeded | AC-17 — "seeded" holds through today's `contact:read` / `contact:update` grants (AU-D14, no new code) | R9 |
| Custom properties created, set, filtered and read, with row-level security tests | AC-18, AC-21 | R7, R12 |
| "You follow them" works, or is parked with the reason | AC-19 | R8 |
| Tests, `docs/routes.txt` and locale keys updated; only the reachable tests run; Close gates pass | AC-20, AC-22, AC-25 — "only the reachable tests" is narrowed by AU-D5 to the changed code's own tests | every row, R13 |

**Tests (AU-D5).** Before every test run Claude asks the owner, names the exact files and runs only the changed code's own tests —
no unrelated, dependent or reachable suites. The full paths and what each file proves are in section 5b; per row:

| Row | Files the owner is asked to run |
| --- | --- |
| R9 | `broadcast-segment.integration.test.ts`; run, unchanged: `permission-route-matrix.security.test.ts` |
| R1 | NEW `broadcast-segment-condition.dto.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.service.unit.test.ts`; CHANGED `broadcast-segment.validator.unit.test.ts`, `contact.integration.test.ts`, `contact.validator.unit.test.ts`, `contact.repository.db.unit.test.ts`, `contact-bulk-action.processor.db.unit.test.ts`, `capped-count.util.db.unit.test.ts`, `broadcast-segment.repository.db.unit.test.ts`, `broadcast.integration.test.ts`, `broadcast-audience.processor.db.unit.test.ts`, `broadcast-recipient.service.db.unit.test.ts`; run, unchanged: `contact-channel-neutral.policy.unit.test.ts`, `broadcast-channel-seam.policy.unit.test.ts` |
| R10 | `contact.integration.test.ts`, `contact.service.db.unit.test.ts`, `contact-bulk-action.processor.db.unit.test.ts`, `contact-bulk-action-resume.db.unit.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` |
| R2 | NEW `contact-open-run.repository.db.unit.test.ts`; CHANGED `contact.integration.test.ts`, `contact.serializer.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.dto.unit.test.ts` |
| R3 | NEW `app-contact-inbox.repository.db.unit.test.ts`; CHANGED `contact.integration.test.ts`, `contact.validator.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.dto.unit.test.ts`, `broadcast-segment-count-cache.integration.test.ts`; run, unchanged: the two folder policy tests |
| R5 | `contact.validator.unit.test.ts`, `contact.integration.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.dto.unit.test.ts` |
| R6 | `contact.serializer.unit.test.ts`, `contact.repository.db.unit.test.ts`, `app-contact-inbox.repository.db.unit.test.ts`, `contact.integration.test.ts` |
| R8 | `meta-graph.client.unit.test.ts`, `meta-graph.contract.test.ts` (with its fixture), `contact.integration.test.ts`, `contact.service.db.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.dto.unit.test.ts` |
| R7 | NEW `contact-property.integration.test.ts`, `contact-property.validator.unit.test.ts`, `contact-property.repository.db.unit.test.ts`; CHANGED `contact.integration.test.ts`, `contact.repository.db.unit.test.ts`, the three condition tests, `rls-table-scope-map.db.unit.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` (and the helper `rls-matrix.helper.ts`); run, unchanged: `rls-matrix.security.test.ts`, `force-rls-policies-restrict.security.test.ts`, `schema-rls-parity.global.test.ts`, `tenant-composite-foreign-keys.integration.test.ts`, `index-hygiene.integration.test.ts` |
| R4 | `broadcast.validator.unit.test.ts`, `broadcast.serializer.unit.test.ts`, `broadcast.integration.test.ts`, `broadcast-audience.processor.db.unit.test.ts`, `broadcast-recipient.repository.db.unit.test.ts`, `broadcast-recipient.service.db.unit.test.ts`, `broadcast-segment.repository.db.unit.test.ts`, `broadcast-segment.serializer.unit.test.ts`, `broadcast-segment-count-cache.integration.test.ts`; unchanged `broadcast-duties.db.unit.test.ts` (the "when the chat opens" hold R4 must not change) |
| R11 | NEW `contact-export.integration.test.ts`, `contact-export.processor.db.unit.test.ts`, `contact-export.service.db.unit.test.ts`; CHANGED `record-fields.to-text.unit.test.ts`, `app-table-clean-up.db.unit.test.ts`, `enqueue-recovery.global.test.ts`, `permission-catalog.policy.unit.test.ts`, `rls-table-scope-map.db.unit.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` (and the helper `rls-matrix.helper.ts`); run, unchanged: `plan-gate-coverage.global.test.ts`, `team-organization-provisioning.db.unit.test.ts`, the five R7 files |
| R12 | NEW `instagram-audience-flow.e2e.test.ts`; CHANGED `instagram-retention-erasure.e2e.test.ts` (with its helper) |
| R13 | none new — the Close gates below |

A row whose integration or end-to-end files open the database pool also runs **those same files** as the application role
(`pnpm test:rls-role` limited to them) — in the same question, after the owner's yes. The test step of the staged-build prompt
(Stage 3, `pnpm test:select --run`, for R7 and R11) and of `/be-build-requirement` is replaced by this asked, named run.
Static checks (`pnpm validate`, `pnpm validate:domain`, `pnpm tsdoc:check`, `pnpm routes:catalog:check`, `pnpm docs:check`) run
no tests; they run at each row's end and are named in the same question.

**Escalation:** the plan touches `src/shared/` (the CSV writer, public ids, locales), `src/infrastructure/` (the capped count, the
forced row-level security list, the worker registry) and migrations (R1, R4, R7, R8, R10, R11). On the automatic rules that would
run the full suite once at Close; under AU-D5 nothing escalates on its own — the full suite runs only if the owner says yes at R13.

**Close (R13):** `pnpm ci:local --selected`, the application-role tests (`pnpm test:rls-role:changed`), `pnpm sonar:scan`,
`/be-pre-merge-review` and `pnpm iteration:test-report` are **proposed to the owner at R13 and run only with the owner's yes**
(O1). `pnpm iteration:frontend-map feat-audience-2026-12-09-fqns` writes the frontend route map's section 3.

### Open process questions for the approval

| # | Question | Options | Recommended |
| --- | --- | --- | --- |
| O1 | **The Close gates versus AU-D5.** `iterations/CLAUDE.md` step 7 runs `pnpm ci:local --selected` and the application-role tests "chosen automatically and never asked" — the reachable selection AU-D5 forbids. | (a) at R13 propose the Close gates as written and run each only with the owner's yes; (b) replace them with the rows' own files plus the static checks; (c) run them automatically as the process says | **(a)** — keeps the process's gates and AU-D5's ask-first rule; nothing runs until the answer |
| O2 | **The git hooks versus AU-D5.** Pre-commit runs `pnpm test:global` whenever a `src/domains/**.ts` file is staged; pre-push runs `test:pre-push` (the selected unit tests, escalating to all of them when shared, infrastructure or migration files change — R1, R4, R7, R8, R10, R11 do) and `test:rls-role:changed`. Both are wider than AU-D5. | (a) allow the hooks as the repository's mandatory guard and tell the owner before each commit and push what they will run (preview: `pnpm test:affected`); (b) commit per row and push once after the freeze — fewer pre-push runs, but every commit still runs the pre-commit tests, and it reverses AU-D3; (c) skip the hooks — not recommended: the repository forbids skipping them and the SonarQube gate has no bypass | **(a)** — keeps AU-D3's push after each green row and the mandatory guard; the owner always knows what will run |
| O3 | **Files changed outside the contact and broadcast folders** beyond AU-D23's lines: wiring (`app.container.ts`, `app.routes.ts`, `app.tasks.ts`, `app.permissions.ts`), registries (public ids, forced row-level security list, worker registry, permission seed, organization provisioning), the capped count and the CSV writer (improved in place), the app clean-up, the locales, the route catalog and OpenAPI files, docs, and one new app-level inbox reader (AU-A9). None is in the other developer's folders. | (a) proceed as listed; (b) the owner strikes items — for the inbox reader the alternatives are relaxing the two folder policies or asking the other developer to export the inbox fragments | **(a)** — each is wiring or a registry the change cannot avoid; the inbox reader keeps both folder policies intact |
| O5 | **The brief versus AU-D15 and AU-D17.** The brief lists bulk delete under the bulk-actions route and names an export "download" route; AU-D15 chose a new bulk-deletions route, and the download link rides on the export's status read (a redirect route would answer 303, which the status policy allows only for the Apple callback). | (a) follow AU-D15 and AU-D17: RC-6 for bulk delete, `download_url` on RC-8; (b) follow the brief's wording | **(a)** — the brief's acceptance criteria still hold; the bulk tag action stays untouched |

O4 (the lanes were not disjoint) is settled by section 5a.
