# Routes final — feat-audience-2026-12-09-fqns

**Route review final — 2026-12-09.** Every sub-domain is confirmed; the frontend may kick off on these routes.

B3 "Audience": one filter language for the contact list and saved segments, the filters, counts, bulk delete, export
and custom properties the Audience screen needs, and a broadcast setting that skips people who are in an automation
(BRIEF.md:3-19). Backend only (AU-D1): meepzo-fe builds the Audience screen later from the frontend route map; the API
keeps the `contacts` name (BRIEF.md:5).

Started from `feat/instagram-automation` at `5a3cd47` (2026-12-09); the iteration's opening commit `6969776` adds only
the iteration folder, so every file:line below is at `5a3cd47`.

How to read the tables: paths are under `/api/v1/app`; `{x_id}` is a public id; **Gate** is the permission the caller
needs; **Idem** `req` = `X-Idempotency-Key` header required; `*` = required. **RC-n** is the route's number in the
design spec's route list (RC-1 … RC-8 new, RC-9 … RC-22 changed); "route 18" is a route's number in the earlier route
review of feat-instagram-dm-sending-2026-11-23-oxak ("oxak"). Every paginated list also takes `limit` (1–100, default
25) and `after` (cursor).

Sources: `BRIEF.md:<line>` = `intake-files/BRIEF.md`; `AU-D1` … `AU-D23` (your answers) and `AU-A1` … `AU-A8` =
`plans/decisions.md`; `AU-A9` … `AU-A27` and the process points `AU-O1` … `AU-O5` (`O1` … `O5`) = `plans/decisions.md`; the ROUTE
rows `R1` … `R13` = `KICKOFF.md`; the background work `WC-n` = `plans/worker-changes.md`; the acceptance criteria
`AC-n` = `plans/acceptance.md`; a bare `§ n` = the planning design notes this file was drafted from; `A` … `D` § n = the planning research notes (A filters, B the flow and the broadcast skip, C counts, permissions
and bulk delete, D export, properties and Meta). An id of an earlier iteration carries its name ("oxak BC17"). A path
that does not start with `src/`, `migrations/`, `docs/` or `tooling/` is under `src/domains/app/sub-domains/`.

## Sub-domains (in build order)

Each sub-domain builds on the ones above it. Both change existing folders; two nested sub-domains of Contacts are new.

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Contacts | `contact/` (folder root, 1.A Contacts) with `contact-property/` **(new, 1.B Contact properties)**, `contact-bulk-action/` (1.C Contact bulk actions), `contact-export/` **(new, 1.D Contact exports)** | `contacts` (+ `{contact_id}`, `bulk-actions`, `bulk-deletions`), `contact-properties`, `contact-exports` | 12 — RC-1 … RC-8 new, RC-9 … RC-12 changed | channel accounts; automations and their runs (read); the inbox (read through ports, AU-A9); the condition language of 2.B, reached only through the contacts' own `audienceFilter` port (AU-A1) | **rev 1 — nested sub-domains 1.A–1.D; confirmed 2026-12-09** |
| 2 | Broadcasts | `broadcast/` (folder root, 2.A Broadcasts) with `broadcast-segment/` (2.B Broadcast segments), `broadcast-recipient/` (2.C Broadcast recipients) | `broadcasts` (+ `{broadcast_id}`, `cancel`, `send`), `segments` (+ `{segment_id}`, `audience-count`) | 10 — RC-13 … RC-22, all changed (12 paths: RC-21 is the three routes that only answer the Broadcast object) | 1 (contacts, their activity rows and property values; the open-run and chat-window fragments); automations (read) | **rev 1 — nested sub-domains 2.A–2.C; confirmed 2026-12-09** |

Domain total: **8 new routes, 14 changed** (22 RC rows) — app routes 106 → 114, all routes 253 → 261
(`docs/routes.txt:3` says 253 today). Against today: Contacts adds the five property routes (BRIEF.md:18), bulk
deletions (AU-D15 chose a new route instead of a `delete` action on bulk actions, which BRIEF.md:29 named) and the two
export routes (BRIEF.md:17 — the download link rides on the status read: a download route would answer a redirect,
`303`, which the method → status policy allows only for the Apple callback; spec O5), and changes the list, the detail,
`PATCH` and bulk actions; Broadcasts adds no route and changes the six segment routes (gates, 21 condition fields,
`skipped_in_automation`) and the broadcast create, update, reads and send (`skip_in_automation`, the strict tree
check). Nothing is dropped.

Contacts point at nothing in sub-domain 2: they reach the condition language only through a port they declare
themselves (`ContactAudienceFilterPort` in `contact/contact.types.ts`, implemented in 2.B, wired in
`src/domains/app/app.container.ts` — AU-A1), so they stay first. The ROUTE ledger runs by row, not by sub-domain: R9 (the segment gates, 2.B) runs first,
then R1 builds the condition files in 2.B that 1.A reaches through the port (spec § 0.2, § 6).

## Code layout and tables without routes

Every sub-domain is one folder, laid out like a domain; the app domain's shared kernel stays at
`src/domains/app/`. New files that are not a record of their own:

| Sub-domain | New file | Why |
| --- | --- | --- |
| 1 | `contact/contact-open-run.repository.ts` (folder root) | the one "holds an open run" fragment over `app.automation_run_open_keys`, imported by 2.B and 2.C (broadcast → contact, the existing direction; precedent `contact/contact-chat-window.repository.ts`) |
| 2 | `broadcast/broadcast-segment/broadcast-segment-condition.{constants,dto,repository,service}.ts` | the one condition language, moved out of the segment files (BS2) |
| app root | `src/domains/app/app-contact-inbox.repository.ts` | join-only reads of the conversation tables (`has_unread`, `assignee`, `messages_sent`), reached through ports — `contact/` and `broadcast/` may not import an `instagram-*` folder (AU-A9) |

A table with no routes of its own is a persistence part of its parent: schema and repository in the parent's folder,
**no controller, no routes file**; the parent's service writes it.

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `app.contact_property_values` **(new)** | `contact/contact-property/` | the property service (`setContactValues`), called by the contact `PATCH`; the contact erase deletes her rows |
| 1 | `app.contact_bulk_actions` (changed: two CHECKs, the `selection` shape) | `contact/contact-bulk-action/` (its two routes, bulk actions and bulk deletions, live in `contact/contact.routes.ts`) | the contact service (`startBulkAction`) and the `contact-bulk-action` job |
| 2 | `app.broadcast_recipients` (changed: the reason `in_automation`, no DDL) | `broadcast/broadcast-recipient/` | the recipient service — the audience build and the chat-opened hook |

Read by join only, never written here: `app.automation_run_open_keys`, `app.automation_runs`, `app.automations`,
`app.automation_comment_logs` (the automation folders) and `app.instagram_conversations`,
`app.instagram_conversation_messages` (the inbox folder, through `src/domains/app/app-contact-inbox.repository.ts`).

## Rules for every sub-domain

Ids `AK1` … `AK7` (not `K` — the design spec's `K1` … `K11` are its risks).

- **AK1 API contract** (BRIEF.md:39, AC-22) — the `contacts` name stays; body keys, query parameters and
  `errors[].field` are snake_case; path ids are `{<table singular>_id}` registered in `PARAM_NAME_TO_ENTITY` — new
  `{contact_property_id}` (`cprop_…`) and `{contact_export_id}` (`cexp_…`); no route carries `{organization_id}`;
  success is `200` for every method and `204` for `DELETE`; every `POST` needs `X-Idempotency-Key` (missing or
  reused → `422`, in flight → `409`); team organizations only (a read on a personal organization → `404
  team_organization_required`, a write → `422`); only registered error reasons, each new one in
  `docs/reference/api/response-codes.md` and the en + es locales.
- **AK2 Tenant isolation** (BRIEF.md:38, AC-21) — every new table (`app.contact_properties`,
  `app.contact_property_values`, `app.contact_exports`) has row-level security enabled and forced, with one policy
  `<table>_tenant_isolation` shaped like `contacts_tenant_isolation` (`contact/contact.schema.ts:215-228`): USING the
  organization arm or the retention clean-up arm, WITH CHECK the organization arm alone; tenant foreign keys are
  composite `(organization_id, x)`; each table joins `EXPECTED_FORCE_RLS_TABLES`, the row-level security matrix helper
  and the table scope map. Workers never call `getRequestDatabase()`; a job carries `organizationPublicId` and runs in
  `withAppDatabaseContext` with a job scope.
- **AK3 Folder ownership** (BRIEF.md:33, AC-20) — only `contact/` and `broadcast/` change, plus the wiring and
  registry files of spec § 0.1 (safe default — spec O3) and AU-D23's lines in
  `channel-connection/channel-connection-meta/meta-graph.client.ts` and the profile-read processor, after you tell the
  other developer. Read or joined only, never edited: `automation/`, `automation/automation-run/`, `instagram-sending/`
  (the broadcast sending lane and the repair duties included), `instagram-conversation/`, `instagram-account/`,
  `channel-connection/` (except AU-D23), `health-problem/`, notify, upload and `automation/automation.validator.ts`. Neither
  folder imports an `instagram-*` folder (`contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts`, oxak
  CTC12; `broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts`, oxak BC18).
- **AK4 One filter language** (BRIEF.md:34, AU-D8, AU-A2) — one condition tree, one SQL builder (2.B); every flat list
  filter that describes the contact is built by its twin condition's builder; a stored tree is re-read strictly
  before it builds SQL and never matches everyone.
- **AK5 Tests** — your call (AU-D5): each ROUTE row names its exact test files — only the changed code's own tests,
  plus the "run, unchanged" guards it lists, which you may strike; Claude asks before every run and runs nothing
  broader (no reachable or dependent suites); a row's integration and end-to-end files run as the application role
  (`pnpm test:rls-role` on the same files) only after your yes. Two conflicts stay open and are asked when they come
  up (spec § 9.1): **O1** — the Close gates run the reachable selection (asked at R13, nothing runs before your
  answer); **O2** — the pre-push hook runs selected suites on every push AU-D3 asks for (previewed with
  `pnpm test:affected`, pushed only on your yes).
- **AK6 Shared registries** — `src/domains/app/app.container.ts`, `src/domains/app/app.routes.ts`, the locales, `docs/routes.txt`,
  `tooling/openapi/**` and `docs/reference/api/response-codes.md` are edited only in a row's last commit, after
  pulling the other lane's last green row (spec § 0.2; AU-D3 pushes after each green row).
- **AK7 No notification and no realtime change** — the screens poll (AU-D18; spec § 5).

Who-did-it pointers (no membership pointer is added — `assignee=me` resolves the caller's membership on each request
and stores nothing):

| Sub-domain | Pointer | On delete | When the user is deleted |
| --- | --- | --- | --- |
| 1 | `contact_properties.created_by_user_id`, `contact_properties.updated_by_user_id`, `contact_property_values.updated_by_user_id` | `SET NULL` | the definition and the value stay; the pointer clears |
| 1 | `contact_exports.requested_by_user_id` | `SET NULL` | the export becomes unreadable (only its requester reads it) and is purged at `expires_at` |
| 2 | none new — `broadcasts` and `segments` keep `created_by_user_id` / `updated_by_user_id` (`broadcast/broadcast.schema.ts:86-91`, `broadcast/broadcast-segment/broadcast-segment.schema.ts:57-64`) | `SET NULL` | unchanged |

## Connections

How the sub-domains connect, in three views: who points at whom, what each row points at, and what one action sets
off.

```text
1) WHO POINTS AT WHOM          A ──► B = a column on A points at B        A ┄┄► B = A reads B by join only

   app.channel_accounts ◄──── contacts · contact_properties · contact_exports · segments · broadcasts
   app.contacts ◄──────────── contact_property_values (CASCADE) · broadcast_recipients (RESTRICT)
   app.contact_properties ◄── contact_property_values (its type pinned by the key)
   app.segments ◄──────────── broadcasts.segment_id (SET NULL)
   app.broadcasts ◄────────── broadcast_recipients (CASCADE)

   1, 2 ┄┄► app.automation_run_open_keys · app.automation_runs · app.automations       (automation folders)
   1, 2 ┄┄► app.instagram_conversations · app.instagram_conversation_messages
            through src/domains/app/app-contact-inbox.repository.ts (AU-A9)

   1 CONTACTS ─── audienceFilter port ──► 2.B condition service     the one filter language (AU-A1)
   1.B ────────── usageReader port ─────► 2.B condition service     is a property named by a segment or live broadcast?
   2.B, 2.C ───── import ───────────────► 1's contact-open-run and contact-chat-window fragments

2) THE GRAPH — each row points at the columns marked ●   (○ = reaches it through a port or a service, never its tables)

                     Channel    Automations  Inbox    1 Contacts   2 Broadcasts
                     accounts   (read)       (read)
   1  Contacts       ●          ●            ○                     ○
   2  Broadcasts     ●          ●            ○        ●

3) WHAT ONE ACTION SETS OFF (same unit of work unless marked worker)

   1 GET /contacts?conditions= ────► 2.B builds the WHERE (the tree only, no audience exclusions)
   1 PATCH /contacts/{contact_id} ─► 1.B checks and writes her property values
   1 bulk action or bulk deletion ─► contact-bulk-action job, the stored filter re-read per piece         [worker]
   1 export request ───────────────► contact-export job: pages → CSV → object storage                    [worker]
   1 export status read ───────────► a fresh 15-minute link; a lost export queued again
   1 property delete ──────────────► 2.B usage reader: 409 while a segment or a live broadcast names it
   2 audience count ───────────────► matched · can_receive_now · skipped_in_automation (inline, or the segment-count job [worker])
   2 send (now or scheduled) ──────► broadcast-audience job: in an automation and the flag on → skipped · in_automation  [worker]
   a chat opens, a run ends ───────► the when_chat_opens hook: the wait unchanged; an unreadable tree passed over
   every hour ─────────────────────► expired exports: the file, then the row                              [worker]
   a new contact's profile read ───► is_followed_by_account stored                                         [worker]
```

---

## 1. Contacts — rev 1 (2026-12-09) — nested sub-domains 1.A–1.D; confirmed 2026-12-09

**Status: rev 1 — confirmed 2026-12-09.**

Code: the **`contact` sub-domain folder** — `src/domains/app/sub-domains/contact/` (the contact at the folder root) with
`contact-property/` (new), `contact-bulk-action/` and `contact-export/` (new).

1.1 Decisions (whole sub-domain) · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes (whole sub-domain) ·
1.12 Nested sub-domains · then **1.A Contacts · 1.B Contact properties · 1.C Contact bulk actions · 1.D Contact exports** — each with
the same eleven sections.

The people who wrote to, commented on or were reached by one channel account — the Audience screen in meepzo-fe; the API keeps
the `contacts` name (BRIEF.md:5, BRIEF.md:39). This iteration gives the list the segments' condition tree (one filter language),
the new chips (in a flow, chat filters, followers, tag modes, "you follow them", custom properties), engagement counts on the
detail, typed custom properties, a bulk erase and a CSV export (BRIEF.md:7–8, BRIEF.md:11–14, BRIEF.md:16–19). Design read:
`intake-files/BRIEF.md` jobs 1, 2, 5–8 and 10–13; `plans/decisions.md` AU-D6–AU-D9, AU-D13, AU-D15–AU-D23 and the AMBER defaults;
`route-changes.md` RC-1–RC-12; `worker-changes.md` WC-3–WC-7 and WC-9; `db-changes.md` (the three new tables, `app.contacts`,
`app.contact_bulk_actions`). Route numbers are the plan's route numbers **RC-1–RC-12** (the same in `route-changes.md`); the oxak
route numbers of today's routes are given in brackets ("route 18"). File names without a folder are in the contact folder;
other paths are under `src/domains/app/sub-domains/` unless they start with `src/`, `migrations/`, `docs/` or `tooling/`.

### 1.1 Decisions (whole sub-domain)

The owner answered every RED question on 2026-12-09 ("yes go" — every recommended option); the AMBER defaults are safe defaults
still open (1.2). The decisions below span every nested sub-domain and are cited by the owner's decision numbers; this sub-domain's own
decisions (CT, CP, CB, CE) are in 1.A–1.D.

| # | Decision |
| --- | --- |
| AU-D22 | **Folder and names** — your call (AU-D22). Today no property or export table exists: the contact row holds only its own columns (`contact.schema.ts:56-107`), and the folder already nests tables of its own, `app.contact_bulk_actions` among them (`contact-bulk-action/contact-bulk-action.schema.ts:47-134`). After: `app.contact_properties` and `app.contact_property_values` in `contact/contact-property/` (one schema file; the values have no routes of their own), `app.contact_exports` in `contact/contact-export/`; children carry the parent's prefix (`contact_…`, folders `contact-…`). Public-id prefixes `cprop_`, `cexp_` (2–5 letters, no collision with a taken prefix — `public-id.util.ts:13-108`, `:122`); path parameters `{contact_property_id}`, `{contact_export_id}` registered in `PARAM_NAME_TO_ENTITY` (`public-id.util.ts:165-196`). A property and an export belong to a channel account, not to one contact, so their paths are the table names at the top (`/contact-properties`, `/contact-exports`); bulk deletion acts on contacts and nests under `/contacts`. Other option: the brief's singular `contact_property` / `contact_property_value` — refused by the plural table-name rule. |
| AU-D18 · AU-D15 | **One code set, in the contacts category** — your call (AU-D18 for the new code, AU-D15 for the bulk erase). Today `contact:read` is held by Owner, Admin, Editor, Viewer; `contact:update` by Owner, Admin, Editor; `contact:delete` by Owner, Admin (`app.permissions.ts:20-34`, `organization-provisioning.ts:159-212`); custom roles are off (`src/POLICIES.md:620-628`). After: properties read with `contact:read` and write with `contact:update` (the saved-reply precedent, `saved-reply.routes.ts:22,38,53,73,88,108`); bulk erase `contact:delete`, as the single erase; the export gets the new `contact:export`, held by Owner and Admin only, category `contacts` (`permission.reference.seed.ts:68-71`). Segments move onto `contact:read` / `contact:update` in sub-domain 2 (AU-D14). Other option: a separate `contact-property:manage` code — a seed row, a migration and a grants line for no role difference while custom roles are off. |
| AU-A1 · AU-A9 · AU-A27 | **Contacts reach the condition tree and the inbox only through ports** — AMBER. Today `contact/` imports nothing from `broadcast/` and nothing `instagram-*`, the latter enforced by `contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts:15,35-42`; the detail already reads the conversation through the `conversationSummaryReader` port (`contact.service.ts:1273-1287`, `app.container.ts:795-799`). After: the list builds its WHERE through `ContactServicePorts.audienceFilter` (`ContactAudienceFilterPort`, implemented by `BroadcastSegmentConditionService`); `has_unread`, `assignee` and `messages_sent` come from the new join-only `src/domains/app/app-contact-inbox.repository.ts` through `ContactInboxConditionPort`, `ContactMessagesSentCounter` and `callerMembershipResolver`, all wired in `app.container.ts`; contact imports only the leaf file `broadcast/broadcast-segment/broadcast-segment-condition.constants.ts` (`CONDITIONS_MAX_CHARACTERS`, `CONDITIONS_DESCRIPTION`) — never the condition's `.dto.ts`, repository or service. Other options: relax the two folder policies to allow join-only schema imports, or ask the other developer to export the fragments from `instagram-conversation/` (AU-A9 b, c); or move the whole language into `contact/`. |
| AU-A3 · AU-A26 | **Plan gates** — AMBER. Today the list has no plan gate (`contact.routes.ts:37-51`); PATCH and route 21 are `open: CONTACT` (`contact.routes.ts:67-86`, `:87-106`). After: no gate on any new filter; the property routes, the bulk erase and the export are `open: CONTACT` (every plan), and the export job is declared `jobPlanGates['contact-export'] = { open: PLAN_GATE_OPEN_REASON.CONTACT }`. Other option: gate the export or the properties to a paid plan. |
| AU-D23 · O3 | **Edits outside the two folders** — your call (AU-D23) for the Meta lines; the rest is open question O3. Today the brief allows only the contact and broadcast folders plus one Meta field (BRIEF.md:33). After: the AU-D23 lines in `channel-connection/channel-connection-meta/meta-graph.client.ts` (field list, response type, mapping) and one line in `instagram-webhook/workers/instagram-contact-profile-read.processor.ts`, **after you tell the other developer**; plus the wiring and registries listed in 1.11 (none in the other developer's folders). Other option: none without dropping jobs — ports, registries and migrations have no home inside the two folders. |
| AU-D5 | **Tests per ROUTE row** — your call (AU-D5). Today the iteration process picks the reachable tests automatically (`iterations/CLAUDE.md` step 6). After: before every run Claude names the row's exact test files (1.11) and asks; only the changed code's own tests run, plus the "run, unchanged" guards the row names (you may strike them); a row whose integration or end-to-end files open the pool also runs those same files as the application role (`pnpm test:rls-role`), again only after your yes. |

### 1.2 Open questions

Until you answer, the plan follows the recommendation and every row that rests on it says so. O1 and O2 (the Close gates and the
pre-push hook against AU-D5) are process questions answered once for the whole plan.

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| O3 | May the build edit the wiring and registry files outside `contact/` and `broadcast/` (1.11 lists them), including one new app-level file `app-contact-inbox.repository.ts`? | proceed as listed · object to some | proceed as listed (AU-A9) |
| O5 | BRIEF.md:29 puts bulk delete under `POST /contacts/bulk-actions` and names an export "download" route | follow the brief · follow AU-D15 and the contract | **AU-D15 and the contract win**: a new `POST /contacts/bulk-deletions` (RC-6); the link rides on the status read (RC-8), because a redirect would be a `303`, which the method→status policy allows only for the Apple callback |
| AU-A13 | Does `messages_sent` count the `instagram_app` echoes (what the team typed in the Instagram app)? (1.A) | count them as team replies · only automation, broadcast and team-inbox replies | **count them as team replies** (AU-A13 in `decisions.md`) — they are messages the team actually sent, which AU-D13's "team replies actually sent" covers; say "leave them out" to narrow it |
| AU-A2 | An unknown condition field (1.A) | rejected `400` · ignored | rejected — today it silently matches every contact (`broadcast-segment.repository.ts:314-346`) |
| AU-A4 | `current_automation` with several open runs (1.A) | the newest · the oldest · a list | the newest open run |
| AU-A5 | Field names (1.A) | the plan's · align with existing fields (`is_chat_open`) | the plan's: `is_window_open`, `is_in_automation`, `is_followed_by_account` |
| AU-A10 | Twins of today's list-only filters as conditions (`has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused`, `first_seen`, `came_in_via`, `automation.state = ran`) (1.A) | add all · keep them list-only | add all — one definition per filter; `opted_out` / `automations_paused` simply match nobody in a broadcast audience |
| AU-A23 | `counts.comments` beside the top-level `comment_count` (1.A) | mirror it, keep both · drop the duplicate | mirror it, keep both |
| AU-A24 | Nullable booleans `is_followed_by_account` and `is_yes` (1.A, 1.B) | allowed (null = never read / another type) · a time column or one text value column | allowed, as `is_following_account` is today |
| AU-A16 | A property a live broadcast (not done or cancelled) names in its own conditions (1.B) | refuse its delete `409`, like a segment · allow (the build then cancels `audience_invalid`) | refuse — widens AU-D21's "while a saved segment uses it" to live broadcasts |
| AU-A17 | Removing a one-of option (1.B) | deletes the values holding it; `409` while a saved segment or live broadcast names it · refuse while any value holds it | delete the values; `409` while named |
| AU-A18 | Property order (1.B) | by creation, no `position` · a `position` column and a reorder route | by creation |
| AU-A6 | Bulk filter definition (1.C) | reuse the list filter · keep a second list | reuse the list filter (one source) |
| AU-A21 | Bulk erase details (1.C) | pieces of 100, `FOR UPDATE`, a `selected_at` snapshot · pieces of 500, live re-evaluation | pieces of 100 with the snapshot — nobody who arrives after the click is erased |
| AU-A25 | Bulk rows written before R1 (old camelCase filter) (1.C) | not read back · a compatibility reader | not read back — the branch is unreleased |
| AU-A14 | CSV wording (1.D) | headers = API names, "last active" = `last_message_received_at`, one-of cell = option label, `true` / `false`, ISO dates, tags joined with `\|`, UTF-8 with BOM · human headers and option values | the API names |
| AU-A15 | Recovery of a lost export (1.D) | the requester's status read re-queues it (at most 3 attempts) · a new scheduled job | the status read — a repair duty would live in the other developer's `instagram-sending/` folder |
| AU-A19 | Running exports (1.D) | one pending or processing per requester and account; a second `POST` answers it · `409` · many | one; a second `POST` answers it (the GDPR export precedent) |
| AU-A20 | Export queue (1.D) | the shared `instagram-database-tasks` queue (one attempt, state in Postgres) · a dedicated queue | the shared queue |
| AU-A22 | Export selection (1.D) | chosen contacts, a filter, or nothing (= the whole account) · always a filter | chosen contacts, a filter or nothing |
| CEQ1 | How many `contact_ids` may an export name? The design spec gives no bound (1.D) | 1–500 distinct, as the bulk selection · no bound below the 100,000-row cap | 1–500 distinct — the selection type is shared with the bulk actions (CTC2) |

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.contacts` (changed, 1.A) | one person per channel account | **+ `is_followed_by_account`** (nullable, written only by the profile read); `chk_contacts_erased` rebuilt to include it; erasure in place, no restore (as today) |
| `app.contact_properties` (new, 1.B) | one custom property of a channel account | at most 20 per account; `key` and `type` fixed once created; `key` unique, `label` unique in any case |
| `app.contact_property_values` (new, 1.B) | one contact's value of one property | exactly one typed value column, the one that fits the type; deleted with the property, the option, or her erase |
| `app.contact_bulk_actions` (changed, 1.C) | one bulk request and its progress | action CHECK + `delete`; the tag CHECK; `selection` = the request's filter verbatim; finished rows kept 90 days (as today) |
| `app.contact_exports` (new, 1.D) | one CSV export | one running per requester and account; the file and the row are gone after 24 hours |
| `tenancy.permissions`, `tenancy.role_permissions` (new rows, 1.D) | the `contact:export` code and its grants | Owner and Admin |

```text
tenancy.organizations
   │
   ├──< app.channel_accounts ──┬──< app.contacts (1.A) ──┬── app.contact_activities          (1:1, read)
   │                           │                        ├──< app.automation_run_open_keys   (read: in a flow, current_automation)
   │                           │                        ├──< app.automation_runs            (read: automations_triggered)
   │                           │                        ├──< app.instagram_conversations    (read through the inbox port)
   │                           │                        └──< app.contact_property_values (1.B) >── app.contact_properties
   │                           ├──< app.contact_properties (1.B) ──> auth.users (created by, updated by)
   │                           └──< app.contact_exports (1.D) ──────> auth.users (the requester)
   └──< app.contact_bulk_actions (1.C)                                (as today)

A ──< B   one A has many B     A >── B   many A for one B     A ──> B   a column on A points at one B
```

Pointing at these from other sub-domains: runs, comment logs, comments, mentions and broadcast recipients point at contacts
`ON DELETE RESTRICT` (as today — which is why a contact is erased in place, never hard-deleted); saved segment trees and broadcast
trees name a property by its public id inside their `conditions` jsonb — no foreign key, so the usage reader guards the property's
delete and option removal (CP8, CP9).

**PostgreSQL design**

Every new table follows `be-sql-design-guard` and `be-rls-tenant-isolation-guard`: `app` schema, plural snake_case; `bigserial`
`id`; `varchar(28)` `public_id`; `timestamptz` times; names `chk_<table>_<what>`, `idx_<table>_<columns>`, `<table>_<target>_fk`;
tenant foreign keys are composite `(organization_id, x)` and each has an index its `ON DELETE` can use. RLS: ENABLE + FORCE with one
policy `<table>_tenant_isolation` shaped exactly like `contacts_tenant_isolation` (`contact.schema.ts:215-228`) — `USING` the
organization arm (`organization_id` = the organization of `app.current_organization_public_id`) **or** the retention arm
(`maintenanceBypassArm('app.global_retention_cleanup')`), `WITH CHECK` the organization arm alone; each table joins
`EXPECTED_FORCE_RLS_TABLES` (`src/infrastructure/database/utils/force-rls-tables.constants.ts:22-80`), the RLS matrix helper and the
scope map. Branch rule: none — the product scopes by channel account (every new table carries `channel_account_id` or reaches it
through its contact and property). Membership pointers: none; user pointers (`created_by_user_id`, `updated_by_user_id`,
`requested_by_user_id`) → `auth.users` `ON DELETE SET NULL`. Migrations (timestamps after `20261207135229`, assigned at build):
R7 `<timestamp>_app_contact_properties.sql`, R8 `<timestamp>_app_contacts_is_followed_by_account.sql`, R10
`<timestamp>_app_contact_bulk_actions_delete.sql`, R11 `<timestamp>_app_contact_exports.sql` and
`<timestamp>_tenancy_permission_contact_export.sql`. Each table's design is in its nested sub-domain.

### 1.4 Permissions

All of the sub-domain's codes in one place; each nested sub-domain's routes repeat the gate. Holders are today's (custom roles off).

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `contact:read` | contacts category (as today) | the list, the detail, the property definitions | RC-1, RC-3, RC-9, RC-10 | Owner, Admin, Editor, Viewer |
| `contact:update` | contacts category (as today) | change a contact and her property values; manage property definitions; bulk tag and pause | RC-2, RC-4, RC-5, RC-11, RC-12 | Owner, Admin, Editor |
| `contact:delete` | contacts category (as today) | erase one contact (unchanged route) or many | RC-6 | Owner, Admin |
| `contact:export` | contacts category — **new code** | start an export and read its status and link — the requester's own only | RC-7, RC-8 | Owner, Admin |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>` or an API key; the active organization comes from the token |
| Organization | team organizations only: a read on a personal organization → `404 team_organization_required`, a write → `422 team_organization_required` |
| Channel account | `channel_account_id` (`cha_…`) is required on the list (an unknown one gives an empty page, as today — `contact.service.ts:367-371`), on the property list and on every body; on a write or the property list, an unknown or another organization's account → `404 channel_account_not_found` |
| Writes | every `POST` needs `X-Idempotency-Key` (missing or reused → `422`, in flight → `409`); `PATCH` takes an optional `expected_updated_at` (a stale save → `409 record_changed`) |
| Success | `200` with `{ data, meta }`; `DELETE` → `204` |
| Lists | the contact list is keyset: `limit` (1–100, default 25), `after`, `sort`, `order`; `meta.pagination.estimated_total` on the first page, capped at 10,000; the property list is one page of at most 20 |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` with `errors[].field` in snake_case; every route can answer `401`, `403 missing_permission` and `429` |

### 1.6 Objects returned

| Object | Where |
| --- | --- |
| Contact · Contact detail | 1.A.6 — Contacts |
| Contact property | 1.B.6 — Contact properties |
| Bulk action answer | 1.C.6 — Contact bulk actions |
| Contact export | 1.D.6 — Contact exports |

### 1.7 Routes

Every route of the sub-domain this iteration adds or changes; each nested sub-domain repeats its own with the details. Unchanged on
purpose: `GET /contact-tags`, `DELETE /contacts/{contact_id}` (its behaviour; its body moves into `eraseLockedContact`, CTC16) and
`/contacts/{contact_id}/activity`, `/automation-outcomes`, `/failed-messages/…` and `/trace` (`docs/routes.txt:44-54`).

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-1 | GET | `/contact-properties` | An account's properties, at most 20 **(new)** | `contact:read` | |
| RC-2 | POST | `/contact-properties` | Add a property **(new)** | `contact:update` | req |
| RC-3 | GET | `/contact-properties/{contact_property_id}` | Get one **(new)** | `contact:read` | |
| RC-4 | PATCH | `/contact-properties/{contact_property_id}` | Relabel it; add, relabel or remove options **(new)** | `contact:update` | |
| RC-5 | DELETE | `/contact-properties/{contact_property_id}` | Delete it with its values **(new)** | `contact:update` | |
| RC-6 | POST | `/contacts/bulk-deletions` | Erase many contacts, chosen one by one or by filter **(new)** | `contact:delete` | req |
| RC-7 | POST | `/contact-exports` | Start a CSV export **(new)** | `contact:export` | req |
| RC-8 | GET | `/contact-exports/{contact_export_id}` | Its status, with a fresh download link when ready **(new)** | `contact:export` | |
| RC-9 | GET | `/contacts` | List — `conditions`, eight new flat filters, three new fields **(changed, route 18)** | `contact:read` | |
| RC-10 | GET | `/contacts/{contact_id}` | One contact — + `counts` and the three new fields **(changed, route 19)** | `contact:read` | |
| RC-11 | PATCH | `/contacts/{contact_id}` | Change her — + `properties` **(changed, route 20)** | `contact:update` | |
| RC-12 | POST | `/contacts/bulk-actions` | Tag or pause many — the filter honours every new filter **(changed, route 21)** | `contact:update` | req |

Sub-domain total: **12 routes — 8 new (RC-1–RC-8), 4 changed (RC-9–RC-12)**.

### 1.8 Request details

In each nested sub-domain (1.A to 1.D, section .8).

### 1.9 Errors

Every route can answer the errors in 1.5; each route's own errors are in its nested sub-domain (1.A to 1.D, section .9). New
reasons go to `docs/reference/api/response-codes.md` and the locales (`src/shared/locales/en/errors.json` first, then `es`).

### 1.10 Rules worth knowing

- **One filter language.** Every list filter that describes the contact is built by its twin condition's builder (1.A.10 maps
  them); the list, the bulk actions, the export, segments and broadcasts all run the same SQL. Only `q` and `assignee` stay
  list-only (AU-D8).
- **A stored filter never widens.** A bulk row's filter and an export's selection are stored verbatim and re-parsed strictly on
  every piece; a field the builder does not know never builds SQL (the switch's `default:` throws); a stored filter that no longer
  parses, or names a gone automation or property, ends the bulk action or export `failed` (AU-A2, CB1, CE4).
- **Erase, single or bulk** (after this iteration):

  | Data | On erase | Guard |
  | --- | --- | --- |
  | `app.contacts` personal columns | cleared (as today) **+ `is_followed_by_account`** | `chk_contacts_erased` (rebuilt in R8) |
  | `app.contact_property_values` | her rows deleted inside `ContactRepository.erase` — the contact row stays, so the foreign-key cascade does not fire | R7 repository test, R12 retention-erasure end-to-end test |
  | activity row, tag events, conversation, comments, runs, waiting messages, waiting recipients | as today — the registered erasure steps (`contact.service.ts:1222-1257`) | unchanged |
  | tag counts | −1 per held tag (single, `contact.service.ts:1250-1254`); summed per piece (bulk, CB6) | the tag-count fold |
  | `app.contact_exports` files | not rewritten; kept at most 24 hours (CE10) | written in `docs/reference/data/data-lifecycle-deletion.md` |

- **Background work this sub-domain owns or changes** — every job is pull-based, carries `organizationPublicId`, runs in
  `withAppDatabaseContext(PRINCIPAL_SCOPE.JOB)` and never calls `getRequestDatabase()`:
  - WC-3 bulk pieces (changed): the filter verbatim and strict; delete pieces of 100 (1.C);
  - WC-4 the bulk resume sweep (type only): also resumes bulk deletes — its registration in the other developer's
    `instagram-sending/` folder is not edited (1.C);
  - WC-5 the export build, WC-6 the re-queue on the status read, WC-7 the hourly purge (new, 1.D);
  - WC-9 the new-contact profile read (changed, AU-D23): also stores `is_followed_by_account` (1.A).
- **Unchanged on purpose**: how the bulk tag and pause actions behave (BRIEF.md:37), the single erase's behaviour, the tag counts'
  fold, and the conversation list.

### 1.11 Code changes (whole sub-domain)

Each change has its number in its nested sub-domain: CTC1–CTC19 (1.A.11), CPC1–CPC8 (1.B.11), CBC1–CBC6 (1.C.11), CEC1–CEC12 (1.D.11).
The `property`, `in_automation`, `has_unread`, `window_open`, `followers` and `followed_by_account` conditions themselves land in the
condition files of sub-domain 2 (BSC6), in the same rows.

**Files outside the contact folder** (O3) — wiring and registries only:

| File | Rows | Why |
| --- | --- | --- |
| `src/domains/app/app.container.ts` | R1, R3, R6, R7, R11 | ports and new services are wired here |
| `src/domains/app/app.routes.ts` | R7, R11 | mounts `contact-property.routes.ts`, `contact-export.routes.ts` |
| `src/domains/app/app.tasks.ts` | R11 | registers the `contact-export` task on `instagram-database-tasks` |
| `src/domains/app/app.permissions.ts` | R11 | `APP_PERMISSIONS.CONTACT_EXPORT` |
| `src/domains/app/app-contact-inbox.repository.ts` (new) | R3, R6 | join-only reads of the conversation tables (AU-A9) |
| `src/domains/app/workers/app-table-clean-up.processor.ts`, `.constants.ts` | R11 | the expired-export entry |
| `src/domains/tenancy/sub-domains/organization/organization-provisioning.ts` | R11 | `APP_PERMISSION_DEFAULT_TEAM_GRANTS` — Editor and Viewer get no `contact:export` (compile-enforced) |
| `src/domains/tenancy/sub-domains/permission/seed/permission.reference.seed.ts` | R11 | `SYSTEM_PERMISSIONS` row, category `contacts` |
| `src/shared/utils/identity/public-id.util.ts` | R7, R11 | `contactProperty: 'cprop'`, `contactExport: 'cexp'`, two `PARAM_NAME_TO_ENTITY` entries |
| `src/infrastructure/database/utils/force-rls-tables.constants.ts` | R7, R11 | the three tables |
| `src/infrastructure/database/utils/capped-count.util.ts` | R1 | `countWithCap` gains an optional `joins` (improved in place) |
| `src/shared/utils/text/csv.util.ts` | R11 | `toCsv` gains an optional fixed `columns` list (improved in place — no second CSV writer) |
| `src/infrastructure/queue/worker-runtime/worker-registration.registry.ts` | R11 | `jobPlanGates['contact-export']` |
| `src/shared/locales/{en,es}/errors.json` | R1, R5, R7, R10, R11 | new error and validation keys |
| `migrations/*.sql` | R7, R8, R10, R11 | 1.3 |
| `docs/routes.txt`, `tooling/openapi/**` (query map, schema map, response map, route organization scope, success statuses, examples) | R1–R3, R5–R8, R10, R11 (each row that changes a contact request or answer) | generated catalog and OpenAPI registries — edited only in the row's last commit, after pulling the other lane |
| `docs/reference/api/response-codes.md`, `docs/reference/security/audit-logs.md`, `docs/reference/data/data-lifecycle-deletion.md`, `src/POLICIES.md`, `src/FLOWS.md` | per row | definition of done |
| **AU-D23 only:** `channel-connection/channel-connection-meta/meta-graph.client.ts`, `instagram-webhook/workers/instagram-contact-profile-read.processor.ts` | R8 | after you tell the other developer |

**Test files per ROUTE row (AU-D5)** — asked before each run, nothing broader; "run, unchanged" files are the row's guards and you
may strike them. Rows in lane order (R1 → R10 → R2 → R3 → R5 → R6 → R8 → R7, then R11, then R12).

| Row | Lands here | Test files | Acceptance |
| --- | --- | --- | --- |
| R1 | CTC1–CTC7, CBC1–CBC3, CBC6 (part) | new: `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.dto.unit.test.ts`, `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast/broadcast-segment/__tests__/unit/broadcast-segment-condition.service.unit.test.ts`; changed: `contact/__tests__/integration/contact.integration.test.ts`, `contact/__tests__/unit/contact.validator.unit.test.ts`, `contact/__tests__/unit/contact.repository.db.unit.test.ts`, `contact/__tests__/unit/contact-bulk-action.processor.db.unit.test.ts`, `src/tests/unit/infrastructure/database/capped-count.util.db.unit.test.ts`, `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.validator.unit.test.ts` (tree cases moved out), `broadcast/broadcast-segment/__tests__/unit/broadcast-segment.repository.db.unit.test.ts`, `broadcast/__tests__/integration/broadcast.integration.test.ts`, `broadcast/broadcast-recipient/__tests__/unit/broadcast-audience.processor.db.unit.test.ts`, `broadcast/broadcast-recipient/__tests__/unit/broadcast-recipient.service.db.unit.test.ts`; run, unchanged: `contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts`, `broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts` | AC-1, AC-2, AC-3, AC-4, AC-15, AC-20, AC-22, AC-23, AC-24 |
| R10 | CTC16, CTC17, CBC4, CBC5, CBC6 | changed: `contact/__tests__/integration/contact.integration.test.ts`, `contact/__tests__/unit/contact.service.db.unit.test.ts`, `contact/__tests__/unit/contact-bulk-action.processor.db.unit.test.ts`, `contact/contact-bulk-action/__tests__/unit/contact-bulk-action-resume.db.unit.test.ts`, `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts`, `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` | AC-4, AC-14, AC-15, AC-22 |
| R2 | CTC8, CTC9 | new: `contact/__tests__/unit/contact-open-run.repository.db.unit.test.ts`; changed: `contact/__tests__/integration/contact.integration.test.ts`, `contact/__tests__/unit/contact.serializer.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` and `broadcast-segment-condition.dto.unit.test.ts` of R1 | AC-5, AC-7 (part) |
| R3 | CTC10 | new: `src/domains/app/__tests__/unit/app-contact-inbox.repository.db.unit.test.ts`; changed: `contact/__tests__/integration/contact.integration.test.ts`, `contact/__tests__/unit/contact.validator.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` and `broadcast-segment-condition.dto.unit.test.ts` of R1, `broadcast/broadcast-segment/__tests__/integration/broadcast-segment-count-cache.integration.test.ts`; run, unchanged: the two folder policy tests of R1 | AC-6, AC-7 |
| R5 | CTC11 | changed: `contact/__tests__/unit/contact.validator.unit.test.ts`, `contact/__tests__/integration/contact.integration.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` and `broadcast-segment-condition.dto.unit.test.ts` of R1 | AC-8, AC-9 |
| R6 | CTC12, CTC13 | changed: `contact/__tests__/unit/contact.serializer.unit.test.ts`, `contact/__tests__/unit/contact.repository.db.unit.test.ts`, `src/domains/app/__tests__/unit/app-contact-inbox.repository.db.unit.test.ts`, `contact/__tests__/integration/contact.integration.test.ts` | AC-13, AC-24 |
| R8 | CTC14 | changed: `channel-connection/channel-connection-meta/__tests__/unit/meta-graph.client.unit.test.ts`, `src/tests/contract/meta-graph.contract.test.ts` with its fixture `src/tests/contract/fixtures/meta-graph/user-profile.success.response.json`, `contact/__tests__/integration/contact.integration.test.ts` (its existing profile-read cases cover the processor's mapping line), `contact/__tests__/unit/contact.service.db.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` and `broadcast-segment-condition.dto.unit.test.ts` of R1 | AC-19, AC-20 |
| R7 | CPC1–CPC8, CTC15 | new: `contact/contact-property/__tests__/integration/contact-property.integration.test.ts`, `contact/contact-property/__tests__/unit/contact-property.validator.unit.test.ts`, `contact/contact-property/__tests__/unit/contact-property.repository.db.unit.test.ts`; changed: `contact/__tests__/integration/contact.integration.test.ts`, `contact/__tests__/unit/contact.repository.db.unit.test.ts`, the three condition tests of R1, `src/tests/helpers/rls-matrix.helper.ts`, `src/tests/unit/infrastructure/database/rls-table-scope-map.db.unit.test.ts`, `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts`, `src/tests/security/infrastructure/permission-route-matrix.security.test.ts`; run, unchanged: `src/tests/security/rls/rls-matrix.security.test.ts`, `src/tests/security/rls/force-rls-policies-restrict.security.test.ts`, `src/tests/global/schema-rls-parity.global.test.ts`, `src/tests/integration/database/tenant-composite-foreign-keys.integration.test.ts`, `src/tests/integration/database/index-hygiene.integration.test.ts` | AC-18, AC-21, AC-22 |
| R11 | CEC1–CEC12, CTC18 | new: `contact/contact-export/__tests__/integration/contact-export.integration.test.ts`, `contact/contact-export/__tests__/unit/contact-export.processor.db.unit.test.ts`, `contact/contact-export/__tests__/unit/contact-export.service.db.unit.test.ts`; changed: `src/tests/unit/utils/validation/record-fields.to-text.unit.test.ts`, `src/domains/app/__tests__/unit/app-table-clean-up.db.unit.test.ts`, `src/tests/global/enqueue-recovery.global.test.ts`, `src/domains/tenancy/sub-domains/permission/__tests__/unit/permission-catalog.policy.unit.test.ts`, `src/tests/helpers/rls-matrix.helper.ts`, `src/tests/unit/infrastructure/database/rls-table-scope-map.db.unit.test.ts`, `src/domains/app/__tests__/unit/app.domain-wiring.unit.test.ts`, `src/tests/security/infrastructure/permission-route-matrix.security.test.ts`; run, unchanged: `src/tests/global/plan-gate-coverage.global.test.ts`, `src/domains/tenancy/sub-domains/organization/__tests__/unit/team-organization-provisioning.db.unit.test.ts`, the five RLS, key and index files of R7 | AC-4, AC-16, AC-21, AC-22 |
| R12 | — (end-to-end flows) | new: `src/domains/app/__tests__/e2e/instagram-audience-flow.e2e.test.ts`; changed: `src/domains/app/__tests__/e2e/instagram-retention-erasure.e2e.test.ts`, `src/domains/app/__tests__/e2e/instagram-retention-erasure.helper.ts` | AC-1, AC-4, AC-10, AC-14, AC-16, AC-18 |

### 1.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/contact/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 1.A Contacts | folder root | `app.contacts` (changed) | RC-9, RC-10, RC-11 | confirmed 2026-12-09 |
| 1.B Contact properties | `contact-property/` (new) | `app.contact_properties`, `app.contact_property_values` (new) | RC-1–RC-5 | confirmed 2026-12-09 |
| 1.C Contact bulk actions | `contact-bulk-action/` | `app.contact_bulk_actions` (changed) | RC-6, RC-12 | confirmed 2026-12-09 |
| 1.D Contact exports | `contact-export/` (new) | `app.contact_exports` (new); `contact:export` permission rows | RC-7, RC-8 | confirmed 2026-12-09 |

---

### 1.A Contacts — `contact/` (folder root) — confirmed 2026-12-09

#### 1.A.1 Decisions

| # | Decision |
| --- | --- |
| CT1 | **`conditions` on the list** — your call (AU-D6). Today the list speaks 12 flat filters (`contact.dto.ts:86-99`, strict — an unknown param is a `400`, `:132`) and no query anywhere carries JSON (the only `JSON.parse` is the cursor decode, `src/shared/utils/http/pagination.util.ts:136`); segments speak a separate 8-field tree (`broadcast-segment.dto.ts:39-147`). After: `GET /contacts?conditions=<URL-encoded JSON>` takes the shared tree (21 fields, 2 levels, at most 20 conditions), a raw string of 2–4,000 characters at the route (`CONDITIONS_MAX_CHARACTERS`), parsed in the service through the `audienceFilter` port — raw because the route validator replaces `request.query` and the controller parses it again (`src/shared/middlewares/core/zod-type-provider.middleware.ts:12-39`, `contact.controller.ts:148-152`); every flat filter stays and ANDs with it. Malformed JSON → `400` at `querystring.conditions` (`errors:validation.conditionsNotJson`); a tree error → `400` at `querystring.conditions.<path>`. Other option: a new `POST /contacts/search` with the tree in the body, or a saved `segment_id` only. |
| CT2 | **The list applies no audience exclusions** — your call (AU-D7). Today the segment builder hard-codes opted out, paused, deleted and "broadcast in the last 24 hours" (`broadcast-segment.repository.ts:388-399`), while the list has filters for opted-out and paused people (`contact.dto.ts:89-93`). After: under `conditions` the list shows everyone who matches; broadcasts keep their own exclusions. Other option: mirror the audience, or an `as_audience=true` switch. |
| CT3 | **One definition per filter** — your call (AU-D8). Today the list builds its own SQL in `ContactRepository.filterConditions` (`contact.repository.ts:365-392`) and segments theirs in `conditionSql` (`broadcast-segment.repository.ts:143-347`). After: every flat filter that describes the contact is turned into its twin condition and built by the same builder (`contactFilterConditionsSql`, 1.A.10); only `q` stays in the contact repository, and `q` and `assignee` are list-only (assignee depends on who is looking). Today's flat filters keep their exact behaviour (R1 proves each twin selects the old set). Other option: keep the list-only filters apart — two definitions again. |
| CT4 | **`assignee=me` \| `none`**. Today only the conversation list has it: `me` resolves the caller's active membership, an API key or a non-member gets an empty page, `none` = nobody took the conversation (`instagram-conversation.service.ts:216-276`, `instagram-conversation.repository.ts:161-195`, `:262-283`); the contact list controller passes only the scope (`contact.controller.ts:148-163`), though `contactCallerOf` exists for writes (`:38-43`). After: the controller passes the caller to `listContacts` (and to `startBulkAction`); `me` = the conversation's `taken_by_membership_id` is the caller's active membership, resolved through the `callerMembershipResolver` port; an API key or a caller without a membership → empty page; `none` = no conversation, or one nobody took (BRIEF.md:11). Other option: also accept a member's public id (`mem_…`), for parity with the conversation list. |
| CT5 | **`tags_match` = `all` (default) \| `any` \| `none`**. Today the list's `tags` must all be held (`arrayContains`, `contact.repository.ts:372`; at most 10, `contact.dto.ts:41-57`) while segments already have any, all and none (`broadcast-segment.repository.ts:284-288`). After: `tags_match` beside `tags`, built by the segment's tag builder; the default keeps today's behaviour; `tags_match` without `tags` → `400` (BRIEF.md:13). |
| CT6 | **`followers_min` / `followers_max`**: integers 0–2,147,483,647, inclusive; minimum above maximum → `400` (`errors:validation.rangeStartBeforeEnd`); unknown followers (`NULL`) never match. Today `followers_count` is stored (`contact.schema.ts:76`, `>= 0` at `:185`) with no filter and no index (BRIEF.md:12). No new index now; one `(organization_id, channel_account_id, followers_count)` partial index only if an EXPLAIN on a large seeded account asks for it. |
| CT7 | **`is_in_automation` = holds any open run** — a row in `app.automation_run_open_keys`, probed on `idx_automation_run_open_keys_contact` (`automation/automation-run/automation-run-open-key.schema.ts:68-74`). Today the detail's `open_run_count` counts `running` / `waiting` runs over every month part of `app.automation_runs` (`contact.repository.ts:569-604`) and `hasOpenRun` reads the open keys one contact at a time (`broadcast-recipient.repository.ts:262-284`). After: one fragment `contactHoldsOpenRunSql` in the new `contact-open-run.repository.ts`, shared with the broadcast skip (BRIEF.md:8, BRIEF.md:35); `open_run_count` keeps its own count. Other option: count over `app.automation_runs` per row — every month part, for every listed contact. |
| CT8 | **`current_automation {id, name} \| null`** on the list and the detail = the automation of her newest open run (`automation_run_started_at DESC, automation_run_id DESC`), one lateral probe per page row; `null` without one — AMBER (AU-A4). Today no contact shows the flow she is in. Other option: the oldest open run, or a list of every open one. |
| CT9 | **Negatives include "no data"**: `is_unread=false`, `is_window_open=false` and `assignee=none` include contacts with no conversation and people who never wrote. Today the conversation list filters only existing conversations (`instagram-conversation.repository.ts:161-195`), and the window helper is `NULL` when both times are empty (`contact-chat-window.repository.ts:29-39`) — so the negative is written `NOT coalesce(<open>, false)`, never `NOT (<open>)`. |
| CT10 | **`counts {messages_sent, comments, automations_triggered}`** on the detail and the PATCH answer only — your call (AU-D13). Today the detail carries `open_run_count` and the Contact carries the lifetime `comment_count` (`contact-activity.schema.ts:66`, `contact.serializer.ts:113`); nothing counts messages or runs. After: integers, never null, read at request time from stored rows: `messages_sent` = automation, broadcast and team replies that reached `sent` (kept 12 months — `instagram-conversation-message.constants.ts:62`), through the `messagesSentCounter` port; `comments` = `comment_count` (AU-A23); `automations_triggered` = every stored run whatever its status (kept about 3–6 months — `automation-run.constants.ts:311`), beside `open_run_count` on `idx_automation_runs_contact`. The `instagram_app` echoes (what the team typed in the Instagram app) **are** counted as team replies — AU-A13, open in 1.2. The object stays open for a later `link_clicks` (BRIEF.md:14, BRIEF.md:40). Other option: lifetime counters on `app.contact_activities` — hooks in the other developer's folders. |
| CT11 | **`is_followed_by_account` (nullable; null = never read)** — your call (AU-D23). Today the profile read asks Meta for `name,username,profile_pic,follower_count,is_user_follow_business` (`meta-graph.client.ts:107-109`), only once, for a new contact (`instagram-webhook/workers/instagram-webhook-intake.processor.ts:2155-2176`); "she follows you" is `is_following_account` (`contact.schema.ts:77-79`). After: the read also asks for `is_business_follow_user` and stores it; written only by the profile read, never blanked when Meta says nothing, never back-filled; filter `is_followed_by_account=true\|false` (never-read matches neither, like `is_following_account`, `contact.repository.ts:376-378`); a field on the Contact. Meta documents the field; a live call is unverified (flagged in `AS-BUILT.md`). Other option: park the job. |
| CT12 | **Erase clears the new data** — your call (AU-D21, AU-D22). Today `erase` clears the personal columns and the tags, sets `deleted_at` and deletes the activity row (`contact.repository.ts:672-718`), guarded by `chk_contacts_erased` (`contact.schema.ts:203-213`). After: it also deletes her property values and clears `is_followed_by_account`; `chk_contacts_erased` is rebuilt to include the column. |
| CT13 | **Timeout and total under `conditions`**. Today the 2-second `statement_timeout` is set only with `q` (`contact.repository.ts:306-310`, a timeout → `504 gateway_timeout`, `src/shared/middlewares/core/error-handler.middleware.ts:739-750`), and the first-page total and the bulk lock read `app.contacts` alone (`contact.repository.ts:340-343`; `countWithCap`, cap 10,000, `src/infrastructure/database/utils/capped-count.util.ts:26-37`) — an activity-row condition would fail there. After: the timeout applies with `q` **or** `conditions`; `countWithCap` takes an optional `joins` and the total and the bulk lock join the activity row (the lock `FOR NO KEY UPDATE OF contacts`). |
| CT14 | **The cursor follows the filter**. Today `filterFingerprintParts` folds the filters into the cursor so a cursor reused under another filter restarts at page 1 (`contact.repository.ts:348-362`). After: the fingerprint also folds the raw `conditions` text and every new flat param. |
| CT15 | **`properties {<key>: value}` on the list and the detail** — your call (AU-D19). Today a contact has no custom fields (`contact.schema.ts:56-107`). After: only the set values, keyed by the property's `key`, each as stored (a one-of value is the option's `value`); one extra query per page. |
| CT16 | **PATCH `properties {<key>: value \| null}`**: 1–20 entries; each value is checked against its definition (CP6) → `422 contact_property_value_invalid` (`errors[]` at `body.properties.<key>`); a key that is not a property of her account → `422 contact_property_not_found`; `null` deletes the value; counts toward "send at least one field". Today the body takes `note`, `add_tags`, `remove_tags`, `is_automations_paused`, `expected_updated_at` (`contact.dto.ts:155-183`, BRIEF.md:18). Other option: an unknown key as a `400` shape error — but the shape is valid; the key is what is missing. |

#### 1.A.2 Open questions

AU-A2, AU-A4, AU-A5, AU-A10, AU-A13, AU-A23, AU-A24 — 1.2.

#### 1.A.3 Tables and relations

`app.contacts` — changes only (the rest as today, `contact.schema.ts:56-107`)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `is_followed_by_account` | `boolean` | yes | | **added**; null = never read (AU-A24, the nullable follows `is_following_account`); written only by the profile read (CT11); cleared on erase |

Constraint: `chk_contacts_erased` **rebuilt** — the new column joins its `num_nonnulls(…)` list (today 15 personal columns and
`cardinality(tags) = 0`; definition `migrations/20261121094503_app_contacts.sql:108`). Migration R8
`<timestamp>_app_contacts_is_followed_by_account.sql`: `ADD COLUMN IF NOT EXISTS` (no rewrite); drop `chk_contacts_erased`, add it
`NOT VALID`, `VALIDATE CONSTRAINT`. Indexes: none new — the reads use `idx_automation_run_open_keys_contact` (in a flow),
`idx_automation_runs_contact` (`automations_triggered`), `idx_contacts_tags_gin` (tags; `none` is a row filter within the account),
`idx_contact_activities_chat_open` (the window's 24-hour arm) and the conversation's unique `(organization_id, contact_id)`
(`instagram-conversation.schema.ts:110-113`). RLS: unchanged — enabled and forced, organization arm in `USING` and `WITH CHECK`,
retention arm in `USING` (`contact.schema.ts:215-228`).

Read only (join, never written here): `app.contact_activities`, `app.automation_run_open_keys`, `app.automation_runs`,
`app.automations`; `app.instagram_conversations` and `app.instagram_conversation_messages` only through
`src/domains/app/app-contact-inbox.repository.ts`.

#### 1.A.4 Permissions

| Code | Routes |
| --- | --- |
| `contact:read` | RC-9, RC-10 |
| `contact:update` | RC-11 |

#### 1.A.5 Common to every route

As 1.5. The list keeps its sorts — `last_message_received_at` (default), `first_seen_at`, `username` — and its search `q` (3–200
characters, every word anywhere).

#### 1.A.6 Objects returned

**Contact** (list item and detail): today's fields (`contact.serializer.ts:75-120` — among them `followers_count`, `tags`,
`is_chat_open`, `is_following_account`, `comment_count`) **plus** `current_automation` (`{ id, name }` of her newest open run, or
`null`), `is_followed_by_account` (`true`, `false` or `null` = never read), `properties` (`{ <key>: value }`, set values only).

**Contact detail** (RC-10 and the RC-11 answer): the Contact plus today's detail fields (`contact.serializer.ts:131-160` — `note`,
who paused her automations, `last_opening_message_at`, `first_automation`, `open_run_count`, `instagram_conversation`) **plus**
`counts` (`{ messages_sent, comments, automations_triggered }`, integers, never null).

#### 1.A.7 Routes (RC-9–RC-11)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-9 | GET | `/contacts` | List — `conditions`, eight new flat filters, three new fields **(changed, route 18)** | `contact:read` | |
| RC-10 | GET | `/contacts/{contact_id}` | One contact — + `counts` and the three new fields **(changed, route 19)** | `contact:read` | |
| RC-11 | PATCH | `/contacts/{contact_id}` | Change her — + `properties` **(changed, route 20)** | `contact:update` | |

#### 1.A.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-9 | `channel_account_id*`; today's: `q`, `tags` (at most 10), `has_email`, `has_phone`, `is_following_account`, `is_opted_out`, `is_automations_paused`, `came_in_via` (several), `first_automation_id`, `automation_id`, `first_seen_from` / `first_seen_to` (`to` exclusive), `sort`, `order`, `limit`, `after`; **new**: `conditions` (URL-encoded JSON, 2–4,000 characters), `tags_match` = `all` (default) \| `any` \| `none`, `followers_min`, `followers_max`, `is_in_automation`, `is_unread`, `assignee` = `me` \| `none`, `is_window_open`, `is_followed_by_account` (flags `true` \| `false`); all AND | — | Contact[] |
| RC-10 | — | — | Contact detail |
| RC-11 | — | today's: `note` (1–2,000, null clears), `add_tags` / `remove_tags` (1–20 each), `is_automations_paused`, `expected_updated_at`; **new**: `properties` (`{ <key>: value \| null }`, 1–20 entries); at least one field | Contact detail |

#### 1.A.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-9 | `400` · `querystring.conditions` (`errors:validation.conditionsNotJson`) | the text is not JSON |
| RC-9 | `400` · `querystring.conditions.<path>` | an unknown field or key, a third level, more than 20 conditions, more than 4,000 characters (`errors:validation.conditionsTooLong`), another account's automation (`errors:validation.segmentConditionsForeignId`) or property (`errors:validation.conditionsForeignProperty`), an operator or value that does not fit the property's type (`errors:validation.conditionsPropertyOperator`) |
| RC-9 | `400` · `followers_min` / `followers_max` | out of range, or minimum above maximum (`errors:validation.rangeStartBeforeEnd`) |
| RC-9 | `400` · `tags_match` | sent without `tags` |
| RC-9 | `400` · `assignee`, the new flags | a value outside the list |
| RC-9 | `504` · `gateway_timeout` | the 2-second statement timeout, with `q` or `conditions` (existing mapping) |
| RC-11 | `400` · `properties` | no entry, or more than 20 (CT16) |
| RC-11 | `422` · `contact_property_value_invalid` | a value that does not fit its definition (`errors[]` at `body.properties.<key>`) |
| RC-11 | `422` · `contact_property_not_found` | a key that is not a property of her account |
| RC-11 | `409` · `record_changed` | a stale `expected_updated_at` (as today) |
| RC-10, RC-11 | `404` · `contact_not_found` | not in the organization, or erased (as today) |

#### 1.A.10 Rules worth knowing

- **Flat filter → condition** (one builder each, CT3); internal twins never count toward the 20-condition cap:

  | Flat param | Condition (`field`) | Note |
  | --- | --- | --- |
  | `tags` + `tags_match` | `tags` | default `all` = today |
  | `has_email`, `has_phone` | `has_email`, `has_phone` | |
  | `is_following_account` | `follows_account` | never-checked matches neither |
  | `is_opted_out`, `is_automations_paused` | `opted_out`, `automations_paused` | |
  | `came_in_via` | `came_in_via` | raw trigger types |
  | `first_automation_id` | `came_in` (`via: first_automation`) | |
  | `first_seen_from` / `first_seen_to` | `first_seen` | absolute range, `to` exclusive |
  | `automation_id` | `automation` (`state: ran`) | any stored run, no lookback — today's rule; the segment states keep their 90 days |
  | `followers_min` / `followers_max` | `followers` | `NULL` never matches |
  | `is_in_automation` | `in_automation` | holds an open run |
  | `is_unread` | `has_unread` | `false` includes no conversation |
  | `is_window_open` | `window_open` | `false` includes never-wrote |
  | `is_followed_by_account` | `followed_by_account` | never-read matches neither |
  | `q`, `assignee` | — | list-only (AU-D8) |

  The tree's own fields (`commented`, `active`, `details`, `story_activity`, `no_broadcast`, `property`) reach the list only inside
  `conditions`. A flat `automation_id` naming an unknown automation keeps today's empty page; inside `conditions` it is a `400`.
- The tree itself — shape, limits, the 21 fields — lives in the condition files of the segment folder (sub-domain 2); this
  sub-domain only reaches it through the port (AU-A1).
- `counts` shrink as stored rows age out (runs after about 3–6 months, messages after 12) — accepted by AU-D13; the field
  descriptions say so.
- `is_followed_by_account` stays null for existing contacts (no back-fill, AU-D23) and for comment-only contacts: Meta shows a
  profile only after a message, an icebreaker or a persistent-menu tap, so the read fails for them and saves nothing (as today).
- `last_message_sent_at` is never written today (nothing calls `recordContactMessageSent`, `contact.service.ts:1762-1773`) — out of
  scope, a follow-up for the other developer (AU-A7).

#### 1.A.11 Code changes

| # | Decisions | Files | Row | Tests (the row's own) |
| --- | --- | --- | --- | --- |
| CTC1 | CT1 | `contact.dto.ts`: `contactFilterShape.conditions = z.string().min(2).max(CONDITIONS_MAX_CHARACTERS)` (raw, so the route parse and the controller parse see the same string); its description | R1 | `contact.validator.unit.test.ts`, `contact.integration.test.ts` |
| CTC2 | CT1, CB1, CE1 | `contact.types.ts`: `ContactFilter.conditionsText`; `ContactSelection { contactPublicIds: string[] \| null; filter: <wire filter> \| null; selectedAt?: string }` (moved from the bulk-action types, reused by exports); `ContactAudienceFilterPort`; `ContactServicePorts.audienceFilter` | R1 | `contact.integration.test.ts`, `contact-bulk-action.processor.db.unit.test.ts` |
| CTC3 | CT1 | `contact.validator.ts`: `readContactFilter` carries `conditionsText` | R1 | `contact.validator.unit.test.ts` |
| CTC4 | CT1, CT2, CT3, CB1 | `contact.service.ts`: `listContacts`, `startBulkAction`, `applyBulkActionPiece` build the WHERE through `ports.audienceFilter.buildContactFilterSql` inside their unit (field prefix `querystring`, `body.filter`, or "stored" → the action fails) | R1 | `contact.integration.test.ts`, `contact-bulk-action.processor.db.unit.test.ts`, `broadcast-segment-condition.service.unit.test.ts` |
| CTC5 | CT3, CT13, CT14 | `contact.repository.ts`: `list`, `countBulkSelection`, `lockBulkPiece` take the built `where`; `filterConditions` keeps only `q`; fingerprint + raw `conditions`; timeout with `conditions`; `countWithCap({ joins: [activity] })`; `lockBulkPiece` joins the activity row and locks `FOR NO KEY UPDATE OF contacts` | R1 | `contact.repository.db.unit.test.ts`, `contact.integration.test.ts` |
| CTC6 | CT13 | `src/infrastructure/database/utils/capped-count.util.ts`: optional `joins` | R1 | `capped-count.util.db.unit.test.ts` |
| CTC7 | CT1, AU-A27 | `contact.routes.ts`: the `conditions` description = `CONDITIONS_DESCRIPTION` from the condition constants (a leaf file of values) | R1 | `contact.integration.test.ts`; run, unchanged: `contact-channel-neutral.policy.unit.test.ts` |
| CTC8 | CT7, CT8 | `contact-open-run.repository.ts` (new): `contactHoldsOpenRunSql({ organizationId, contactId })` (EXISTS on the open keys); `newestOpenRunAutomationJoin` (left lateral join, newest open run → the automation's `public_id`, `name`) | R2 | `contact-open-run.repository.db.unit.test.ts` |
| CTC9 | CT7, CT8 | `contact.dto.ts`, `.validator.ts`, `.repository.ts` (list and detail select), `.serializer.ts`, `.types.ts`: `is_in_automation`, `current_automation` | R2 | `contact.integration.test.ts`, `contact.serializer.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts`, `broadcast-segment-condition.dto.unit.test.ts` |
| CTC10 | CT4, CT9 | `contact.dto.ts`, `.validator.ts`, `.controller.ts`, `.service.ts`, `.types.ts`: `is_unread`, `assignee`, `is_window_open`; the controller passes the caller (`contactCallerOf`) to `listContacts` and `startBulkAction`; `ContactServicePorts.callerMembershipResolver` | R3 | `contact.integration.test.ts`, `contact.validator.unit.test.ts`, `app-contact-inbox.repository.db.unit.test.ts` |
| CTC11 | CT5, CT6 | `contact.dto.ts`, `.validator.ts`: `tags_match`, `followers_min`, `followers_max` and their refinements | R5 | `contact.validator.unit.test.ts`, `contact.integration.test.ts` |
| CTC12 | CT10 | `contact.repository.ts`: `automations_triggered` = `count(*)` of `app.automation_runs` by `(organization_id, contact_id)`, every status, beside `open_run_count`; batched `countAutomationRunsByContact({ organizationId, contactIds })` | R6 | `contact.repository.db.unit.test.ts` |
| CTC13 | CT10 | `contact.service.ts`, `.serializer.ts`, `.types.ts`: `readDetail` reads `messages_sent` through `ports.messagesSentCounter`; `ContactDetailCountsOutput`; batched `readEngagementCounts({ organizationId, contactIds })` (reused by the export) | R6 | `contact.serializer.unit.test.ts`, `contact.integration.test.ts`, `app-contact-inbox.repository.db.unit.test.ts` (it asserts the three senders only — AU-D13) |
| CTC14 | CT11, CT12 | `contact.schema.ts`, `.types.ts` (`ContactProfileInput.isFollowedByAccount`), `.service.ts` (`toContactProfileValues`), `.repository.ts` (`ContactProfileValues`, `updateProfile`, `erase`), `.dto.ts`, `.validator.ts`, `.serializer.ts`; the R8 migration; the AU-D23 lines | R8 | `contact.service.db.unit.test.ts`, `contact.integration.test.ts`, `meta-graph.client.unit.test.ts`, `meta-graph.contract.test.ts` and its fixture |
| CTC15 | CT12, CT15, CT16 | `contact.dto.ts` (`updateContactBodyDto.properties`), `.validator.ts`, `.service.ts` (PATCH, list and detail values through `ContactPropertyService`), `.repository.ts` (`erase` deletes her `app.contact_property_values` rows), `.serializer.ts`, `.types.ts` | R7 | `contact.integration.test.ts`, `contact.repository.db.unit.test.ts` |
| CTC16 | CT12, CB3 | `contact.service.ts`: `eraseLockedContact({ organizationId, contact })` = erasure steps → `erase` → returns the held tags; `deleteContact` calls it (one body for single and bulk) | R10 | `contact.service.db.unit.test.ts` |
| CTC17 | CB3–CB9 | `contact.dto.ts` (`contactBulkDeletionBodyDto`), `.validator.ts`, `.routes.ts`, `.controller.ts` (audit `app.contact.bulk_delete`), `.constants.ts` (`CONTACT_BULK_ACTION_KINDS`, `CONTACT_BULK_DELETE_PIECE_SIZE = 100`), `.types.ts`: the bulk-deletion route | R10 | `contact.integration.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` |
| CTC18 | CE4, CE5 | `contact.repository.ts`: `listExportPage({ where, afterContactId, limit })` (in internal-key order, the contact row's columns + the activity row) | R11 | `contact-export.processor.db.unit.test.ts` |
| CTC19 | — | `contact.overview.md`, `src/FLOWS.md` (the erase flow), `docs/reference/data/data-lifecycle-deletion.md`; i18n keys `conditionsNotJson`, `conditionsTooLong`, `conditionsForeignProperty`, `conditionsPropertyOperator` (en + es) | each row | none (docs; `pnpm tsdoc:check` and the docs lint at Close) |

---

### 1.B Contact properties — `contact/contact-property/` (new) — confirmed 2026-12-09

#### 1.B.1 Decisions

Today none of this exists: a contact has no custom fields (`contact.schema.ts:56-107`). Typed custom properties are job 12
(BRIEF.md:18).

| # | Decision |
| --- | --- |
| CP1 | **Per channel account, at most 20** — your call (AU-D19). `CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT = 20`, with a Rationale / Consequences / Last-reviewed TSDoc like `SAVED_REPLIES_MAX_PER_ORGANIZATION` (`saved-reply/saved-reply.constants.ts:12-22`), checked under an advisory lock as saved replies are (`saved-reply.constants.ts:34-38`, `saved-reply.repository.ts:68`) → `409 resource_limit_reached`. Tags and segments are per channel account too. Other option: per organization. |
| CP2 | **`key`**: `^[a-z][a-z0-9_]{0,39}$`, fixed once created, unique in the account → `409 contact_property_key_taken`; a key equal to a fixed CSV header (1.D, CE5) → `400` (`errors:validation.contactPropertyKeyReserved`), so the export's columns never collide. |
| CP3 | **`label`**: 1–50 characters after trim, unique in the account in any case → `409 contact_property_label_taken`. |
| CP4 | **`type`** = `text` · `number` · `yes_no` · `date` · `one_of` — your call (AU-D19); fixed once created (the strict PATCH body refuses `key` and `type` with a `400`), because the values are typed by it. |
| CP5 | **`options`** — your call (AU-D19, at most 50): required only for `one_of`, 1–50 items `{ value, label }`; `value` `^[a-z0-9_]{1,40}$`, unique; `label` 1–50, unique in any case. |
| CP6 | **Value check** (BRIEF.md:18): `text` 1–500 characters after trim; `number` a finite JSON number with at most 4 decimals and an absolute value below 10^14 (`numeric(18,4)`); `yes_no` a JSON boolean; `date` `YYYY-MM-DD`, a real calendar date; `one_of` one of the option values. |
| CP7 | **Filterable in the shared tree** — your call (AU-D20): one `property` condition with operators per type (1.B.10), on the list (inside `conditions`), in segments and broadcasts. |
| CP8 | **Delete** — your call (AU-D21): deletes the property and its values (foreign-key cascade); `409 contact_property_in_use` while a saved segment names it — and, by AMBER AU-A16, while a broadcast that is not done or cancelled names it in its own conditions. The usage is read through `ContactPropertyServicePorts.usageReader` (implemented by the condition service's `findPropertyUsage`). Other option: refuse the delete while it has values. |
| CP9 | **Options change** — AMBER (AU-A17): `PATCH` may add and relabel options; removing one deletes the values holding it in the same unit; `409 contact_property_in_use` while a saved segment (or a live broadcast) names that option. Other option: refuse while any value holds it. |
| CP10 | **Order** — AMBER (AU-A18): the list returns every property of the account by `created_at, id` (at most 20 — no paging); no `position` column. Other option: a `position` column and a reorder route. |
| CP11 | **`expected_updated_at`** on `PATCH` → `409 record_changed` (the saved-reply precedent). |
| CP12 | **Lifecycle with its owners** — your call (AU-D22): erasing a contact deletes her values (CT12); deleting the channel account cascades both tables. |

#### 1.B.2 Open questions

AU-A16, AU-A17, AU-A18, AU-A24 (`is_yes`) — 1.2.

#### 1.B.3 Tables and relations

`app.contact_properties` (no soft delete — a deleted property is gone with its values, AU-D21)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `id` | `bigserial` | no | | primary key |
| `public_id` | `varchar(28)` | no | | `cprop_…` (`generatePublicId('contactProperty')`) |
| `organization_id` | `bigint` | no | | → `tenancy.organizations` `ON DELETE CASCADE` (`contact_properties_organization_fk`) |
| `channel_account_id` | `bigint` | no | | `(organization_id, channel_account_id)` → `app.channel_accounts (organization_id, id)` `ON DELETE CASCADE` (`contact_properties_channel_account_fk`) |
| `property_key` | `varchar(40)` | no | | API field `key`; `^[a-z][a-z0-9_]{0,39}$`; fixed |
| `label` | `varchar(50)` | no | | at least one character after trim |
| `property_type` | `varchar(10)` | no | | API field `type`; `text` · `number` · `yes_no` · `date` · `one_of`; fixed |
| `options` | `jsonb` | yes | | `[{ value, label }]`, set exactly for `one_of`, an array of 1–50 |
| `created_by_user_id`, `updated_by_user_id` | `bigint` | yes | | → `auth.users` `ON DELETE SET NULL` |
| `created_at`, `updated_at` | `timestamptz` | no | `now()` | |

Constraints: `chk_contact_properties_property_key`, `chk_contact_properties_property_type`, `chk_contact_properties_options`
(`(options IS NOT NULL) = (property_type = 'one_of')`, and an array of 1–50), `chk_contact_properties_label`. Indexes: unique
`idx_contact_properties_public_id`; unique `idx_contact_properties_organization_id_id` `(organization_id, id)`; unique
`idx_contact_properties_organization_id_id_property_type` `(organization_id, id, property_type)` — the target of the value table's
type-pinning foreign key; unique `idx_contact_properties_account_property_key` `(organization_id, channel_account_id, property_key)` —
serves the account foreign key and the list; unique `idx_contact_properties_account_label_lower`
`(organization_id, channel_account_id, lower(label))`; `idx_contact_properties_created_by_user_id` and
`idx_contact_properties_updated_by_user_id` `WHERE … IS NOT NULL`. No keyset index (at most 20 rows). RLS:
`contact_properties_tenant_isolation` (1.3), enabled and forced.

`app.contact_property_values` (no public id, no routes; written through the property service)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `organization_id` | `bigint` | no | | part of both composite keys |
| `contact_id` | `bigint` | no | | `(organization_id, contact_id)` → `app.contacts (organization_id, id)` `ON DELETE CASCADE` |
| `contact_property_id` | `bigint` | no | | `(organization_id, contact_property_id, property_type)` → `app.contact_properties (organization_id, id, property_type)` `ON DELETE CASCADE` — pins the type |
| `property_type` | `varchar(10)` | no | | the definition's type, pinned by the foreign key |
| `value_text` | `varchar(500)` | yes | | set ⇔ `text` |
| `value_number` | `numeric(18,4)` | yes | | set ⇔ `number` |
| `is_yes` | `boolean` | yes | | set ⇔ `yes_no`; null only when the row is another type (AU-A24) |
| `value_date` | `date` | yes | | set ⇔ `date`; a calendar date, no time zone |
| `value_option` | `varchar(40)` | yes | | set ⇔ `one_of`; an option `value` |
| `updated_by_user_id` | `bigint` | yes | | → `auth.users` `ON DELETE SET NULL` |
| `created_at`, `updated_at` | `timestamptz` | no | `now()` | |

Primary key `contact_property_values_pkey` `(organization_id, contact_id, contact_property_id)` — serves the contact foreign key, the
per-contact read and the EXISTS probe of every property condition. Constraints: `chk_contact_property_values_one_value`
(`num_nonnulls(value_text, value_number, is_yes, value_date, value_option) = 1`), `chk_contact_property_values_value_matches_type`.
Indexes: `idx_contact_property_values_contact_property` `(organization_id, contact_property_id)` — the definition's cascade, the
option clean-up and the in-use count; `idx_contact_property_values_updated_by_user_id` `WHERE … IS NOT NULL`. Per-type value indexes
are deferred until an EXPLAIN on a large seeded account asks for them. RLS: `contact_property_values_tenant_isolation`, enabled and
forced. Why typed columns: a number or date range on one text column (or a jsonb on `app.contacts`) needs a cast per row and no index
helps, and a jsonb column would rewrite the hot contact row on every value change. Other option: one text column — refused for that
reason.

Migration R7: `<timestamp>_app_contact_properties.sql` — both tables, constraints, indexes, grants, ENABLE + FORCE and both policies,
shaped like `migrations/20261201110000_app_health_problems.sql`.

#### 1.B.4 Permissions

| Code | Routes |
| --- | --- |
| `contact:read` | RC-1, RC-3 |
| `contact:update` | RC-2, RC-4, RC-5 (and setting values on RC-11, 1.A) |

#### 1.B.5 Common to every route

As 1.5, with the plan gate `open: CONTACT` (AU-A26).

#### 1.B.6 Objects returned

**Contact property**: `id` (`cprop_…`), `channel_account_id`, `key`, `label`, `type`, `options` (`[{ value, label }]` or `null`),
`created_at`, `updated_at`.

#### 1.B.7 Routes (RC-1–RC-5)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-1 | GET | `/contact-properties` | An account's properties, at most 20 **(new)** | `contact:read` | |
| RC-2 | POST | `/contact-properties` | Add a property **(new)** | `contact:update` | req |
| RC-3 | GET | `/contact-properties/{contact_property_id}` | Get one **(new)** | `contact:read` | |
| RC-4 | PATCH | `/contact-properties/{contact_property_id}` | Relabel it; add, relabel or remove options **(new)** | `contact:update` | |
| RC-5 | DELETE | `/contact-properties/{contact_property_id}` | Delete it with its values **(new)** | `contact:update` | |

#### 1.B.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-1 | `channel_account_id*` (strict) | — | Contact property[] (by `created_at, id`) |
| RC-2 | — | `channel_account_id*`, `key*`, `label*`, `type*`; `options` (required and allowed only for `one_of`); strict | Contact property |
| RC-3 | — | — | Contact property |
| RC-4 | — | at least one of `label`, `options` (proposed: the full new list — an option left out is removed, CP9); `expected_updated_at`; strict (`key`, `type` → `400`) | Contact property |
| RC-5 | — | — | 204 |

#### 1.B.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-2 | `400` · `key` | outside the pattern, or a reserved CSV header (`errors:validation.contactPropertyKeyReserved`) |
| RC-2, RC-4 | `400` · `options` | missing for `one_of` or sent for another type, outside 1–50, a value outside its pattern, a repeated value or label |
| RC-4 | `400` · `key` / `type` | sent (both are fixed) |
| RC-1, RC-2 | `404` · `channel_account_not_found` | not in the organization |
| RC-3–RC-5 | `404` · `contact_property_not_found` | absent, or another organization's |
| RC-2 | `409` · `contact_property_key_taken` | the account has the key |
| RC-2, RC-4 | `409` · `contact_property_label_taken` | the account has the label (any case) |
| RC-2 | `409` · `resource_limit_reached` | the account has 20 already |
| RC-4 | `409` · `contact_property_in_use` | a removed option is named by a saved segment (or a live broadcast, AU-A17) |
| RC-5 | `409` · `contact_property_in_use` | a saved segment (or a live broadcast, AU-A16) names the property |
| RC-4 | `409` · `record_changed` | a stale `expected_updated_at` |

#### 1.B.10 Rules worth knowing

- **Operators per type** (the `property` condition — `{ field: 'property', property_id: 'cprop_…', operator, … }`):

  | `type` | Operators | Value keys |
  | --- | --- | --- |
  | `text` | `is`, `is_not`, `contains`, `is_set`, `is_not_set` | `value` (1–500; `contains` 1–100, any case) |
  | `number` | `equals`, `not_equals`, `greater_than`, `at_least`, `less_than`, `at_most`, `between`, `is_set`, `is_not_set` | `value`; `between` → `min`, `max` (inclusive) |
  | `yes_no` | `is`, `is_set`, `is_not_set` | `value: boolean` |
  | `date` | `on`, `before`, `after`, `between`, `within_last_days`, `is_set`, `is_not_set` | `value` (`YYYY-MM-DD`); `between` → `from`, `to` (inclusive); `within_last_days` → `days` 1–3,650 |
  | `one_of` | `is_any_of`, `is_none_of`, `is_set`, `is_not_set` | `values` (1–50 of the property's option values) |

  Every negative (`is_not`, `not_equals`, `is_none_of`, `is_not_set`) is the exact complement of its positive, so it includes
  contacts with no value. The type is known only after the reference lookup, so an operator or value that does not fit it is a
  `400` from the condition service, not the shape check.
- A property is one channel account's: naming another account's property in a tree is a `400`
  (`errors:validation.conditionsForeignProperty`).
- Values are written only through `ContactPropertyService.setContactValues`, called by the contact `PATCH` (RC-11) in its unit.

#### 1.B.11 Code changes

| # | Decisions | Files | Row | Tests (the row's own) |
| --- | --- | --- | --- | --- |
| CPC1 | CP1–CP6, CP8, CP12 | `contact-property/contact-property.schema.ts` (both tables); `migrations/<timestamp>_app_contact_properties.sql` | R7 | `contact-property.repository.db.unit.test.ts` (the cap under two concurrent creates, the value CHECK, the type-pinning key, the cascades), `rls-matrix.helper.ts`, `rls-table-scope-map.db.unit.test.ts`; run, unchanged: the five RLS, key and index files |
| CPC2 | CP1, CP2, CP4, CP5 | `contact-property.constants.ts`: `CONTACT_PROPERTY_TYPES`, the key pattern, option limits, the cap, `CONTACT_PROPERTY_RESERVED_KEYS` (= the fixed CSV headers) | R7 | `contact-property.validator.unit.test.ts` |
| CPC3 | CP2–CP6, CT16 | `contact-property.dto.ts`, `.validator.ts`: strict create and update bodies, list query (`channel_account_id`), params (`{contact_property_id}`); exported `readContactPropertyValue({ propertyType, options, value })`, used by the contact `PATCH` | R7 | `contact-property.validator.unit.test.ts`, `contact-property.integration.test.ts` |
| CPC4 | CP1, CP8, CP9 | `contact-property.repository.ts`: CRUD, the cap lock, unique-violation → `409` mapping, `upsertValues`, `deleteValues`, `deleteValuesOfOptions`, `listValuesForContacts({ organizationId, contactIds })` | R7 | `contact-property.repository.db.unit.test.ts`, `contact-property.integration.test.ts` |
| CPC5 | CP8, CP9, CP11 | `contact-property.service.ts`: CRUD; `ContactPropertyServicePorts.usageReader` (implemented by `BroadcastSegmentConditionService.findPropertyUsage`); `setContactValues` for `ContactService` | R7 | `contact-property.integration.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` (the usage reader finds segments and live broadcasts, ignores done or cancelled ones) |
| CPC6 | CP10 | `contact-property.serializer.ts`, `.controller.ts`, `.routes.ts` (+ `app.routes.ts`, `app.container.ts`): the five routes | R7 | `contact-property.integration.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` |
| CPC7 | AU-D22 | `public-id.util.ts` (`cprop`, `contact_property_id`), `force-rls-tables.constants.ts` (the two tables) | R7 | `rls-table-scope-map.db.unit.test.ts`; run, unchanged: `force-rls-policies-restrict.security.test.ts`, `schema-rls-parity.global.test.ts` |
| CPC8 | — | `contact-property.overview.md`, `docs/reference/data/data-lifecycle-deletion.md`; i18n `contactPropertyKeyReserved` and the `409` / `422` details (en + es) | R7 | none (docs) |

The `property` condition, its operators, the reference lookup and `findPropertyUsage` land in the condition files of sub-domain 2
(BSC6) in the same row.

---

### 1.C Contact bulk actions — `contact/contact-bulk-action/` — confirmed 2026-12-09

The nested folder holds the table, its types and repository; the two bulk routes are registered in the folder root's
`contact.routes.ts` (as route 21 is today, `contact.routes.ts:87-106`), and the job runs from `contact/queues/` and
`contact/workers/`.

#### 1.C.1 Decisions

| # | Decision |
| --- | --- |
| CB1 | **"Select all matching" honours every filter** — your call (AU-D9), AMBER (AU-A6) for how. Today the job schema says unknown filter keys "are dropped, not refused" (`contact/queues/contact-bulk-action.job.schema.ts:24-40`) and `toContactBulkActionPieceInput` copies a fixed list of keys (`:117-148`), so a new list filter would silently widen a bulk action; the filter is re-evaluated live on every piece. After: the job and `contact_bulk_actions.selection` carry the request's `filter` verbatim (snake_case, the wire shape); every piece re-parses it with the strict `contactBulkFilterSchema` and `readContactFilter`; the hand mapping is deleted; a stored filter that no longer parses, or names a gone automation or property, ends the action `failed` — it never widens. Other option: the screen disables bulk actions on views using a new chip. |
| CB2 | **`assignee=me` in a bulk filter** resolves on every piece for the row's `actor_user_public_id` (CT4). |
| CB3 | **Bulk erase = the single erase, per contact** — your call (AU-D15). Today `DELETE /contacts/{contact_id}` erases in place in one unit: lock `FOR UPDATE`, the registered erasure steps, `erase`, tag counts −1 (`contact.service.ts:1222-1257`); hard delete is impossible because runs, comment logs, comments, mentions and recipients point at contacts `ON DELETE RESTRICT`. After: each contact of a delete piece goes through `eraseLockedContact`, the same body the single delete now calls. The new route, not an action on route 21: its gate is `contact:update` (Editors), and widening `CONTACT_BULK_ACTIONS` would make route 21 accept `delete` (BRIEF.md:37 keeps it unchanged). BRIEF.md:29 named route 21 — AU-D15 wins (O5). Other options: a `delete` action on route 21; a reversible archive. |
| CB4 | **Selection** — your call (AU-D15): `contact_ids` 1–500 distinct, or `filter` (the list filter shape, `conditions` included) — exactly one; more than 100,000 matches → `422 contact_bulk_too_many`. Today route 21 has the same rules (`contact.constants.ts:35`, `:38`; `contact.service.ts:213-219`). |
| CB5 | **Delete pieces** — AMBER (AU-A21). Today a piece is 500 contacts locked `FOR NO KEY UPDATE`, re-evaluated live, and `isLastPiece = contactPublicIds !== null \|\| piece.length < 500` (`contact.constants.ts:41`, `contact.service.ts:1045-1047`). After, for `delete` only: pieces of 100 (`CONTACT_BULK_DELETE_PIECE_SIZE`), locked `FOR UPDATE` (`lockBulkDeletePiece` — the single erase's own lock, `contact.repository.ts:615-640`, which conflicts with the run engine's `FOR KEY SHARE` and route 20's `FOR NO KEY UPDATE`, so a racing writer waits and then finds her erased); a `selected_at` snapshot (only contacts with `created_at <= selected_at`); already-erased contacts skipped; `isLastPiece = piece.length < 100`. Tag and pause keep today's rule. Other option: pieces of 500 with live re-evaluation. |
| CB6 | **Tag counts stay right**: the held tags of a delete piece are summed into `{ tag, delta: −n }` and passed to `applyTagCountDeltas` once per piece — as the bulk tag piece does today (`contact.service.ts:1084-1129`; `contact.repository.ts:1071-1150`), with `BILLING_PERIOD_COUNTERS_ENABLED` on (delta rows) and off (counts locked A to Z) (BRIEF.md:16). |
| CB7 | **Same machinery** — your call (AU-D15): the same table, job `contact-bulk-action`, resume duty `repair-bulk-action-resume` (a `running` row stalled over 120 seconds is re-enqueued), finished rows kept 90 days (`contact.constants.ts:58`); the bulk tag action behaves exactly as today. |
| CB8 | **One audit entry** `app.contact.bulk_delete` (WARNING) `{ channel_account_public_id, matched_count, selection: 'ids' \| 'filter' }` after queueing; no per-contact entries. Today route 21 writes `app.contact.bulk_action` (INFO) and the single erase `app.contact.delete` (WARNING) (`contact.controller.ts:202-216`, `:225-238`). |
| CB9 | **Answer** `{ action: 'delete', matched_count, is_queued: true }` — route 21's shape (`contact.types.ts:101-106`), so the screen handles both alike. |
| CB10 | **Rows written before R1** (the old camelCase filter) are not read back — AMBER (AU-A25): the branch is unreleased. Other option: a compatibility reader. |

#### 1.C.2 Open questions

AU-A6, AU-A21, AU-A25 — 1.2; O5 answered by AU-D15.

#### 1.C.3 Tables and relations

`app.contact_bulk_actions` — changes only. Today (`contact-bulk-action/contact-bulk-action.schema.ts:47-134`): `token` unique,
`action varchar(20)`, `tag`, `selection jsonb`, `actor_user_public_id`, `status` (`running` · `done` · `failed`), `cursor`
(`con_…`), `done_count`, `last_piece_at`, `finished_at`; RLS organization arm in `USING` and `WITH CHECK`, retention arm in `USING`.

| Item | Before | After |
| --- | --- | --- |
| `chk_contact_bulk_actions_action` | `action IN` the four actions | `action IN CONTACT_BULK_ACTION_KINDS` (+ `delete`) |
| `chk_contact_bulk_actions_tag` | `(tag IS NULL) = (action IN ('pause_automations','resume_automations'))` | `(tag IS NULL) = (action IN ('pause_automations','resume_automations','delete'))` |
| `selection` | `{ contactPublicIds, filter: <camelCase hand-mapped filter> }` | `ContactSelection { contactPublicIds, filter: <the request's wire filter, snake_case>, selectedAt? (delete only) }` — no DDL (`chk_contact_bulk_actions_selection` checks only that it is an object) |

Migration R10: `<timestamp>_app_contact_bulk_actions_delete.sql` (drop and add each CHECK). Indexes and RLS: unchanged. Branch rule:
none. Membership pointers: none (the actor is stored as a public id).

#### 1.C.4 Permissions

| Code | Routes |
| --- | --- |
| `contact:update` | RC-12 (unchanged) |
| `contact:delete` | RC-6 |

#### 1.C.5 Common to every route

As 1.5. Both routes: `X-Idempotency-Key` required, the organization-scoped rate limit, plan gate `open: CONTACT`.

#### 1.C.6 Objects returned

**Bulk action answer**: `action` (`add_tag` · `remove_tag` · `pause_automations` · `resume_automations` · `delete`),
`matched_count`, `is_queued` (`true`). No progress route — the list refreshes as the pieces land (as today).

#### 1.C.7 Routes (RC-6, RC-12)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-6 | POST | `/contacts/bulk-deletions` | Erase many contacts, chosen one by one or by filter **(new)** | `contact:delete` | req |
| RC-12 | POST | `/contacts/bulk-actions` | Tag or pause many — the filter honours every new filter **(changed, route 21)** | `contact:update` | req |

#### 1.C.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-6 | — | `channel_account_id*`; exactly one of `contact_ids` (1–500 distinct `con_…`) or `filter` (the RC-9 filter shape, `conditions` and every new param included); strict | Bulk action answer (`action: 'delete'`) |
| RC-12 | — | as today — `channel_account_id*`, `action*` (`add_tag` \| `remove_tag` \| `pause_automations` \| `resume_automations`), `tag` (exactly with the two tag actions), exactly one of `contact_ids` (1–500) or `filter` — but `filter` now takes every new list filter (`conditions`, `tags_match`, followers, `is_in_automation`, `is_unread`, `assignee`, `is_window_open`, `is_followed_by_account`) | Bulk action answer |

#### 1.C.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-6, RC-12 | `400` · `contact_ids` / `filter` | neither or both; a repeated or malformed contact, or more than 500; any list-filter error of 1.A.9, at `body.filter…` (tree errors at `body.filter.conditions.<path>`) |
| RC-12 | `400` · `action` | `delete` (bulk erase has its own route) |
| RC-6 | `403` · `missing_permission` | Editor, Viewer (no `contact:delete`) |
| RC-6, RC-12 | `404` · `channel_account_not_found` | not in the organization |
| RC-6, RC-12 | `422` · `contact_bulk_too_many` | more than 100,000 matches |
| RC-6, RC-12 | `503` · `contact_bulk_action_unavailable` | as today on route 21 |

#### 1.C.10 Rules worth knowing

- **WC-3** — after the request commits, pieces run on `instagram-database-tasks` (one attempt; the row is the state): tag and pause
  pieces of 500 as today, delete pieces of 100; each piece commits its cursor; an unreadable stored filter or a gone reference ends
  the row `failed` and touches nobody; an inactive organization → `failed`.
- **WC-4** — the every-minute resume duty also resumes a stalled `delete` row; its registration lives in the other developer's
  `instagram-sending/instagram-send-repair-duties.processor.ts` and is **not edited** — only the contact-side cast to
  `CONTACT_BULK_ACTION_KINDS` changes.
- A delete piece cancels her open runs, waiting messages and waiting broadcast recipients (`contact_deleted`) through the existing
  erasure steps — identical to the single erase; the steps join the piece's unit through the pinned context, as pause steps do today.

#### 1.C.11 Code changes

| # | Decisions | Files | Row | Tests (the row's own) |
| --- | --- | --- | --- | --- |
| CBC1 | CB1, CB2 | `contact/queues/contact-bulk-action.job.schema.ts`: `filter` = `contactBulkFilterSchema` (strict, wire); delete `contactBulkActionFilterJobSchema` and the filter part of `toContactBulkActionPieceInput` | R1 | `contact-bulk-action.processor.db.unit.test.ts`, `contact.integration.test.ts` |
| CBC2 | CB1 | `contact-bulk-action/contact-bulk-action.types.ts`: `ContactBulkActionSelection` = `ContactSelection` | R1 | `contact-bulk-action.processor.db.unit.test.ts` |
| CBC3 | CB1 | `contact/workers/contact-bulk-action.processor.ts`: an unparsable stored filter ends the row `failed` (logged), no piece runs | R1 | `contact-bulk-action.processor.db.unit.test.ts` |
| CBC4 | CB3, CB7 | `contact-bulk-action/contact-bulk-action.schema.ts`, `migrations/<timestamp>_app_contact_bulk_actions_delete.sql`: the CHECKs on `CONTACT_BULK_ACTION_KINDS` | R10 | `contact-bulk-action.processor.db.unit.test.ts` (the CHECKs accept `delete` with a null tag, refuse it with a tag) |
| CBC5 | CB3, CB5, CB6, CB7 | the job schema (`action: z.enum(CONTACT_BULK_ACTION_KINDS)`, `selectedAt`), the processor (delete chaining), `contact/workers/contact-bulk-action-resume.processor.ts` (the cast), `contact-bulk-action.repository.ts` (insert takes the kind); `lockBulkDeletePiece` in `contact.repository.ts` | R10 | `contact-bulk-action.processor.db.unit.test.ts`, `contact-bulk-action-resume.db.unit.test.ts`, `contact.service.db.unit.test.ts` |
| CBC6 | — | `contact-bulk-action.overview.md` | R1, R10 | none (docs) |

The route itself and the shared erase body are CTC17 and CTC16 (1.A.11).

---

### 1.D Contact exports — `contact/contact-export/` (new) — confirmed 2026-12-09

#### 1.D.1 Decisions

Today nothing exports contacts: `toCsv` exists in `src/shared/utils/text/csv.util.ts:1-34` with no production caller. The closest
precedent is the GDPR user data export — a status row, a background build, `putObject` outside any database context, a 15-minute
presigned link minted on every status read, a purge of the file then the row (`src/domains/user/sub-domains/user-data-export/`).

| # | Decision |
| --- | --- |
| CE1 | **What to export** — AMBER (AU-A22): `POST /contact-exports` body `{ channel_account_id, contact_ids? \| filter? }`, at most one; neither = every live contact of the account (BRIEF.md:17). Other option: always a filter. |
| CE2 | **`contact:export`, requester only** — your call (AU-D18): both routes need the new code (Owner, Admin); only the requester reads an export — another member or another organization gets `404 contact_export_not_found`. |
| CE3 | **One running export per requester and account** — AMBER (AU-A19): a second `POST` answers the running one, as the GDPR export returns its pending row (`user-data-export.service.ts:158-230`, partial unique index `user-data-export.schema.ts:44-46`). Other options: refuse with `409`; allow many. |
| CE4 | **How it is built** — your call (AU-D17 for the cap): the job reads pages of 1,000 contacts in internal-key order, each in its own short organization-scoped unit; stops at 100,000 rows (`CONTACT_EXPORT_MAX_ROWS`) → `is_truncated: true`; builds the CSV with `toCsv` and a fixed column list; uploads once with `putObject` (a whole buffer — `src/infrastructure/storage/object-storage.port.ts:110-115`), outside any database context. Queue: the shared `instagram-database-tasks` (one attempt, state in Postgres) — AMBER (AU-A20). Other option: a dedicated queue like `user-data-export` (more registry work). |
| CE5 | **Columns** — your call (AU-D16), in order: `username`, `full_name`, `email`, `phone`, `followers_count`, `is_following_account`, `is_followed_by_account`, `tags`, `came_in_via`, `first_seen_at`, `last_message_received_at`, `messages_sent`, `comments`, `automations_triggered`, then one column per property (header = its `key`, ordered like the property list); never the team's private note, the Instagram user id or the picture link; formula cells defused by `toCsv`. Header wording and cell formats: AMBER (AU-A14). |
| CE6 | **`download_url`** — your call (AU-D17): a presigned GET minted on every status read while `completed` and unexpired, valid 15 minutes (`CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS = 15 * 60`, the GDPR rationale — `src/shared/constants/ttl.constants.ts:284-296`), `file_name` sent as the Content-Disposition name (`inlineContentDisposition`); audit `app.contact_export.url_minted` on every mint. No separate download route: a redirect would be a `303`, which the method→status policy allows only for the Apple callback — BRIEF.md:29's "download" is this link (O5). |
| CE7 | **Kept 24 hours** — your call (AU-D17): the file and its row (`CONTACT_EXPORT_KEEP_HOURS = 24`); object key `contact-export/<org_…>/<cexp_…>.csv` (public ids only). |
| CE8 | **No notification** — your call (AU-D18): the screen polls the status. A notice would need a new type in `src/shared/constants/notification.constants.ts` (the other developer's file) and a "requester only" rule. |
| CE9 | **A lost export is re-queued by the requester's status read** — AMBER (AU-A15): `pending` for over 2 minutes or `processing` for over 15 → enqueued again; after 3 attempts → `failed`, `export_stuck`. Other option: a new scheduled job (scheduler and registry edits). |
| CE10 | **An erased contact may sit in a file for at most 24 hours** — the file is not rewritten; written in `docs/reference/data/data-lifecycle-deletion.md`. |
| CE11 | **Plan gate and rate limits** — AMBER (AU-A26): `open: CONTACT` (every plan); `POST` `EXPENSIVE_AUTHED_RATE_LIMIT`, `GET` `MODERATE_AUTHED_RATE_LIMIT` (the GDPR export's presets). |

#### 1.D.2 Open questions

AU-A14, AU-A15, AU-A19, AU-A20, AU-A22, CEQ1 (the `contact_ids` bound) — 1.2.

#### 1.D.3 Tables and relations

`app.contact_exports` (no soft delete; purged at `expires_at`)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `id` | `bigserial` | no | | primary key |
| `public_id` | `varchar(28)` | no | | `cexp_…` (`generatePublicId('contactExport')`) |
| `organization_id` | `bigint` | no | | → `tenancy.organizations` `ON DELETE CASCADE` |
| `channel_account_id` | `bigint` | no | | `(organization_id, channel_account_id)` → `app.channel_accounts (organization_id, id)` `ON DELETE CASCADE` |
| `requested_by_user_id` | `bigint` | yes | | → `auth.users` `ON DELETE SET NULL` — the only reader; a deleted requester's export becomes unreadable and is purged at `expires_at` |
| `selection` | `jsonb` | no | | `ContactSelection` (`{ contactPublicIds, filter }`; both null = the whole account) |
| `status` | `varchar(12)` | no | `'pending'` | `pending` · `processing` · `completed` · `failed` |
| `attempt_count` | `smallint` | no | `0` | 0–3 |
| `processing_started_at` | `timestamptz` | yes | | the stale check (CE9) |
| `row_count` | `integer` | yes | | 0–100,000 |
| `is_truncated` | `boolean` | no | `false` | hit 100,000 |
| `s3_key` | `varchar(512)` | yes | | as `auth.user_data_exports.s3_key` |
| `file_name` | `varchar(255)` | yes | | `contacts-<username or cha_…>-<YYYY-MM-DD>.csv` |
| `byte_size` | `bigint` | yes | | `>= 0` |
| `error_code` | `varchar(64)` | yes | | `export_stuck` · `selection_invalid` · `storage_failed` · `build_failed` |
| `expires_at` | `timestamptz` | no | | `created_at + 24 h`, reset to `completed_at + 24 h` at completion |
| `completed_at`, `failed_at` | `timestamptz` | yes | | |
| `created_at`, `updated_at` | `timestamptz` | no | `now()` | |

Constraints: `chk_contact_exports_status`; `chk_contact_exports_selection` (an object); `chk_contact_exports_completed`
(`(status = 'completed') = (completed_at IS NOT NULL)`, and when completed `s3_key`, `file_name`, `row_count`, `byte_size` set);
`chk_contact_exports_failed` (`(status = 'failed') = (failed_at IS NOT NULL AND error_code IS NOT NULL)`);
`chk_contact_exports_row_count`; `chk_contact_exports_attempt_count`; `chk_contact_exports_byte_size`. Indexes: unique
`idx_contact_exports_public_id`; unique `idx_contact_exports_organization_id_id`; unique `idx_contact_exports_requester_running`
`(organization_id, channel_account_id, requested_by_user_id) WHERE status IN ('pending','processing')` (CE3);
`idx_contact_exports_channel_account` `(organization_id, channel_account_id)` — the account foreign key; `idx_contact_exports_expires_at`
— the hourly purge; `idx_contact_exports_requested_by_user_id` `WHERE … IS NOT NULL`. No keyset index (no list route). RLS:
`contact_exports_tenant_isolation` (1.3) — the retention arm lets the hourly clean-up delete; it never updates, so `WITH CHECK` stays
organization-only.

Permission rows: `tenancy.permissions` gains `contact:export` (category `contacts`); `tenancy.role_permissions` grants it to every
live role holding `contact:delete` (Owner and Admin), `ON CONFLICT DO NOTHING`, between `NO FORCE` and `FORCE ROW LEVEL SECURITY` —
shaped like `migrations/20261128100100_tenancy_permission_instagram_comment.sql`. Migrations R11:
`<timestamp>_app_contact_exports.sql` and `<timestamp>_tenancy_permission_contact_export.sql` (its own file by precedent; merged into
the table migration if "one migration per row" is strict).

#### 1.D.4 Permissions

| Code | Routes |
| --- | --- |
| `contact:export` | RC-7, RC-8 (the requester's own export only) |

#### 1.D.5 Common to every route

As 1.5, with the rate limits of CE11 and the plan gate `open: CONTACT`.

#### 1.D.6 Objects returned

**Contact export**: `id` (`cexp_…`), `channel_account_id`, `status`, `row_count`, `is_truncated`, `file_name`, `byte_size`,
`download_url`, `download_url_expires_at` (both null unless completed and unexpired), `expires_at`, `error_code`, `created_at`,
`completed_at`, `failed_at`.

#### 1.D.7 Routes (RC-7, RC-8)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-7 | POST | `/contact-exports` | Start a CSV export **(new)** | `contact:export` | req |
| RC-8 | GET | `/contact-exports/{contact_export_id}` | Its status, with a fresh download link when ready **(new)** | `contact:export` | |

#### 1.D.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-7 | — | `channel_account_id*`; at most one of `contact_ids` (bound: CEQ1) or `filter` (`contactBulkFilterSchema` — the RC-9 filter shape, `conditions` included); strict | Contact export (`status: pending`, or the caller's running export of that account) |
| RC-8 | — | — | Contact export (re-queues a stale one, CE9) |

#### 1.D.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-7 | `400` · `contact_ids` / `filter` | both sent; any list-filter error of 1.A.9, at `body.filter…` |
| RC-7, RC-8 | `403` · `missing_permission` | Editor, Viewer (no `contact:export`) |
| RC-7 | `404` · `channel_account_not_found` | not in the organization |
| RC-8 | `400` · `contact_export_id` | not a `cexp_…` public id |
| RC-8 | `404` · `contact_export_not_found` | absent, purged, another organization's or another member's |
| RC-7, RC-8 | `429` | over the export presets (CE11) |

A failed build is not an error answer: RC-8 returns `status: failed` with `error_code`.

#### 1.D.10 Rules worth knowing

- **WC-5 the build** — right after the `POST` commits (and again on a re-queue): job `contact-export` on `instagram-database-tasks`
  (one attempt, BullMQ job identifier `contact-export-<cexp_…>-<attempt>`), payload `{ organizationPublicId, contactExportPublicId }`; pages of
  1,000 through `ContactRepository.listExportPage` in `withAppDatabaseContext(PRINCIPAL_SCOPE.JOB)`, the counts through
  `ContactService.readEngagementCounts`, the values through `ContactPropertyService.listValuesForContacts`; `putObject` outside any
  context; then `completed` in a final unit (the object deleted, best effort, if that unit fails). An unreadable selection →
  `failed` `selection_invalid`; a storage error → `failed` `storage_failed`. Enqueue-recovery line: "the requester's status read
  re-queues a pending or processing export past its stale age".
- **WC-6 the re-queue** — on the requester's RC-8 read only (CE9); no repair duty.
- **WC-7 the purge** — every hour inside the existing app table clean-up: the object first, then the row past `expires_at` (any
  status), through `purgeRowsAfterTheirObjects` with `runGlobalRetentionWorkerJob`; a failed object delete keeps the row for the next
  hour; time-budgeted like the other tables.
- Memory: up to 100,000 rows in one buffer (about 30–50 MB) — bounded by the cap and one running export per requester and account.

#### 1.D.11 Code changes

| # | Decisions | Files | Row | Tests (the row's own) |
| --- | --- | --- | --- | --- |
| CEC1 | CE3, CE7 | `contact-export/contact-export.schema.ts`, `migrations/<timestamp>_app_contact_exports.sql`: table, RLS, indexes | R11 | `contact-export.integration.test.ts`, `rls-matrix.helper.ts`, `rls-table-scope-map.db.unit.test.ts`; run, unchanged: the five RLS, key and index files of R7 |
| CEC2 | CE4–CE7, CE9 | `contact-export.constants.ts`: statuses, caps, the fixed columns, keep hours, link seconds, stale ages | R11 | `contact-export.processor.db.unit.test.ts`, `contact-export.service.db.unit.test.ts` |
| CEC3 | CE1 | `contact-export.dto.ts`, `.validator.ts`: strict create body (`filter` = `contactBulkFilterSchema`), params | R11 | `contact-export.integration.test.ts` |
| CEC4 | CE2, CE3, CE7, CE9 | `contact-export.repository.ts`: insert; read running; read by public id for the requester; mark processing, completed, failed; count an attempt; retention reads and deletes | R11 | `contact-export.service.db.unit.test.ts`, `contact-export.integration.test.ts` |
| CEC5 | CE2–CE6, CE9 | `contact-export.service.ts`: `requestExport`, `getExport` (mint, re-queue), `buildExport` (pages → CSV → upload → complete) | R11 | `contact-export.service.db.unit.test.ts`, `contact-export.processor.db.unit.test.ts`, `contact-export.integration.test.ts` |
| CEC6 | CE2, CE6 | `contact-export.serializer.ts`, `.controller.ts` (audit `app.contact_export.create`, `app.contact_export.url_minted`), `.routes.ts` (+ `app.routes.ts`, `app.container.ts`) | R11 | `contact-export.integration.test.ts`, `app.domain-wiring.unit.test.ts`, `permission-route-matrix.security.test.ts` |
| CEC7 | CE4, CE11 | `contact-export/queues/contact-export.job.schema.ts`, `contact-export/workers/contact-export.processor.ts`, `app.tasks.ts`, `worker-registration.registry.ts`: job `contact-export` and its plan gate | R11 | `contact-export.processor.db.unit.test.ts`, `enqueue-recovery.global.test.ts`, `app.domain-wiring.unit.test.ts`; run, unchanged: `plan-gate-coverage.global.test.ts` |
| CEC8 | CE7 | `app-table-clean-up.processor.ts`, `.constants.ts`: the expired-export entry (`APP_TABLE_CLEAN_UP_MAX_ROWS_PER_RUN.contactExports`) | R11 | `app-table-clean-up.db.unit.test.ts` |
| CEC9 | CE5 | `src/shared/utils/text/csv.util.ts`: optional `columns` | R11 | `record-fields.to-text.unit.test.ts` |
| CEC10 | CE2 | `app.permissions.ts`, `organization-provisioning.ts`, `permission.reference.seed.ts`, `migrations/<timestamp>_tenancy_permission_contact_export.sql`: the permission | R11 | `permission-catalog.policy.unit.test.ts`; run, unchanged: `team-organization-provisioning.db.unit.test.ts` (Editor and Viewer lists stay the same) |
| CEC11 | AU-D22 | `public-id.util.ts` (`cexp`, `contact_export_id`), `force-rls-tables.constants.ts` (the table) | R11 | `rls-table-scope-map.db.unit.test.ts`; run, unchanged: `force-rls-policies-restrict.security.test.ts`, `schema-rls-parity.global.test.ts` |
| CEC12 | — | `contact-export.overview.md`, `docs/reference/security/audit-logs.md`, `docs/reference/data/data-lifecycle-deletion.md`, `src/POLICIES.md` (the role table) | R11 | none (docs) |

`listExportPage` in the contact repository is CTC18 (1.A.11).


## 2. Broadcasts — rev 1 (2026-12-09) — nested sub-domains 2.A–2.C; confirmed 2026-12-09

Code: the **`broadcast` sub-domain folder** — `app/sub-domains/broadcast/` (the broadcast at the folder root) with
`broadcast-segment/` (saved segments, the audience count and — new — the one condition language) and
`broadcast-recipient/` (the audience build and the chat-opened hook; no routes).

2.1 Decisions (whole sub-domain) · 2.2 Open questions · 2.3 Tables and relations · 2.4 Permissions · 2.5 Common to
every route · 2.6 Objects returned · 2.7 Routes · 2.8 Request details · 2.9 Errors · 2.10 Rules worth knowing · 2.11
Code changes (whole sub-domain) · 2.12 Nested sub-domains · then **2.A Broadcasts · 2.B Broadcast segments · 2.C
Broadcast recipients** — each with the same eleven sections.

A broadcast sends up to three messages to an audience of one channel account — a saved segment or its own one-off
condition tree — now, at a scheduled time, or to each person when her chat next opens. This iteration adds a setting
that skips people who are in an automation (BRIEF.md:10, job 4), moves the segments to the contact permissions
(BRIEF.md:15, job 9), grows the condition tree from 8 to 21 fields in files of its own (BRIEF.md:7, :9, jobs 1 and 3)
and re-reads every stored tree strictly. No route is added. Route numbers are the spec's: RC-13 … RC-18 (2.B) come
before RC-19 … RC-22 (2.A) because the spec numbered the segment routes first.

In this section a file path that does not start with `src/`, `migrations/`, `docs/` or `tooling/` is relative to the
folder of the part it is written in: `src/domains/app/sub-domains/broadcast/` in 2.1–2.12 and 2.A,
`…/broadcast/broadcast-segment/` in 2.B, `…/broadcast/broadcast-recipient/` in 2.C. A sub-domain folder named alone
(`contact/`, `instagram-sending/`) is the one under `src/domains/app/sub-domains/`.

### 2.1 Decisions (whole sub-domain)

Taken on your batch answer of 2026-12-09 ("yes go" — every recommended option; the iteration's
`plans/decisions.md`, lines 4-6) and the spec's safe defaults; change any of them before you confirm. A decision that belongs to one table is in its nested
sub-domain.

| # | Decision |
| --- | --- |
| BS2 | **Folder and names: the one condition language gets four files of its own** (safe default AU-A1). Today the tree's schema sits in `broadcast-segment/broadcast-segment.dto.ts:39-185` and its SQL in `broadcast-segment/broadcast-segment.repository.ts` (`conditionSql` :307, `groupSql` :350, `buildSegmentAudienceCondition` :377), reached by two callers only — the audience count and the audience piece (A §2.4). After: `broadcast-segment/broadcast-segment-condition.constants.ts`, `.dto.ts`, `.repository.ts` and `.service.ts`; every caller that builds audience SQL — the segment count, the recipient build, the chat-opened hook, the broadcast send, and from sub-domain 1 the contact list, the bulk pieces and the export job — goes through `BroadcastSegmentConditionService`. The contact list reaches it through `ContactAudienceFilterPort` (wired in `src/domains/app/app.container.ts`) and imports only the leaf constants file (`CONDITIONS_MAX_CHARACTERS`, `CONDITIONS_DESCRIPTION` — AU-A27), never the dto, repository or service. Other option: move the language into `contact/` and have broadcast import it (A §9 RED-2 option A — the natural direction, but the biggest change, and it needs the inbox fragments exported from `instagram-conversation/`, another developer's folder). |
| BC6 | **The broadcast sending lane is not changed** — your call (AU-D10, BRIEF.md:36). Today the lane (`src/domains/app/sub-domains/instagram-sending/instagram-broadcast-lane.service.ts`) paces waiting broadcast messages and re-checks each one before it sends — broadcast cancelled, contact erased, opted out, paused, window closed, a broadcast in the last 24 hours (`endingOf`, :258-297; B §3.1) — and never reads open runs. After: the same; its re-checks and its numbers stay; the skip happens only at the audience build (2.C, BR1). |

### 2.2 Open questions

No RED question is open: AU-D10, AU-D11, AU-D12, AU-D14, AU-D20 and AU-D21 are your answers. The safe defaults below
are followed and stay open until you confirm them (spec § 9.2):

| Id | Point | Safe default (followed) | Other option |
| --- | --- | --- | --- |
| AU-A1 | Where the condition language lives (BS2) | its own four files in `broadcast-segment/`, reached by contacts through a port | moved into `contact/` |
| AU-A2 | Unknown condition fields (BS4, BC4, BC5) | refused on write; never build SQL; stored trees re-read strictly | ignored (today: an unknown field matches everyone) |
| AU-A9 | Where the inbox reads live (`has_unread`) | `src/domains/app/app-contact-inbox.repository.ts`, join only, through ports | relax the two folder policies; or ask the other developer to export the fragments |
| AU-A10 | Today's list-only filters as segment conditions (BS3) | all seven twins and `automation.state = ran` | keep them list-only (two definitions) |
| AU-A11 | A saved tree's size (BS3) | at most 4,000 characters of JSON, like the list's `conditions` | no cap on saved trees |
| AU-A12 | A build piece whose tree no longer reads (BC5) | cancel the broadcast `audience_invalid` | reuse `automation_gone`, or let the piece fail into the resume loop |
| AU-A16 | A property named by a broadcast that is not done or cancelled (its own conditions) | its delete is refused (`409 contact_property_in_use`, 1.B), like a saved segment | allow it; the build then cancels `audience_invalid` |
| AU-A27 | Contacts importing the condition constants file | allowed (a leaf file of values) | a second copy of the description in `contact/` |

The file-wide process conflicts O1 and O2 are in the header (AK5).

### 2.3 Tables and relations

| Table | Holds | Key rules (this iteration) |
| --- | --- | --- |
| `app.broadcasts` | one broadcast of one channel account | **changed:** + `skip_in_automation boolean NOT NULL DEFAULT true` (R4); `chk_broadcasts_cancel_reason` + `audience_invalid` (R1); `conditions` holds the 21 fields, at most 4,000 characters of JSON on write (AU-A11) |
| `app.segments` | one saved audience of one channel account | no DDL; `conditions` holds the 21 fields, at most 4,000 characters of JSON on write (AU-A11) |
| `app.broadcast_recipients` | one person a broadcast reached or skipped | no DDL; the reason `in_automation` (the reason CHECK is a shape check) |

```text
app.channel_accounts
   │
   ├──< app.segments ◄──────────────────── app.broadcasts.segment_id (SET NULL)        a saved audience (2.B)
   └──< app.broadcasts ──┬──> app.automations (start_automation_id, SET NULL)          the button's automation
                         └──< app.broadcast_recipients ──> app.contacts (RESTRICT)      who got it or was skipped (2.C)

read by join only, never written here
   app.contacts ⋈ app.contact_activities (1)          the tree's contact and activity fields
   app.contact_property_values (1.B)                  the property condition
   app.automation_run_open_keys                       "holds an open run" (1's contact-open-run fragment)
   app.automation_runs · app.automation_comment_logs  the automation and commented conditions
   app.instagram_conversations                        has_unread (app-contact-inbox.repository.ts)

A ──< B   one A has many B     A ──> B   a column on A points at one B
```

Pointing at these from other sub-domains: nothing new. The foreign keys are today's — broadcasts → channel account
`CASCADE`, → segment and start automation `SET NULL` (`broadcast.schema.ts:184-200`); recipients → broadcast `CASCADE`,
→ contact `RESTRICT` (`broadcast-recipient/broadcast-recipient.schema.ts:95-104`); segments → channel account
`CASCADE` (`broadcast-segment/broadcast-segment.schema.ts:70-74`).

**PostgreSQL design**

Two migrations, both on `app.broadcasts` (spec § 2.6): R1 widens `chk_broadcasts_cancel_reason`; R4 adds
`skip_in_automation`. No new table and no new index: `idx_automation_run_open_keys_contact (organization_id,
contact_id)` serves the open-run probe of the count and the build (B §1.1, §8 A11); the conversations' unique
`(organization_id, contact_id)` serves the `has_unread` probe (A §7); the property values' primary key serves the
`property` probe (spec § 2.2). Row-level security unchanged — `app.broadcasts` is enabled and forced
(`migrations/20261125120000_app_broadcasts.sql:149-151`), and the condition SQL always runs inside the caller's
organization-scoped unit of work. Branch rule: none (broadcasts and segments are per channel account). Each table's
design is in its nested sub-domain.

### 2.4 Permissions

All of the sub-domain's codes in one place; each nested sub-domain's routes repeat the gate. No new code — the
iteration's only new code is `contact:export` (1.D).

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `automation:read` | Automations (unchanged) | list and read broadcasts | RC-21 (list, one) | Owner, Admin, Editor, Viewer |
| `automation:create` | Automations (unchanged) | create a broadcast draft | RC-19 | Owner, Admin, Editor |
| `automation:update` | Automations (unchanged) | change, send and cancel a broadcast | RC-20, RC-21 (cancel), RC-22 | Owner, Admin, Editor |
| `automation:delete` | Automations (unchanged) | delete a broadcast (route 74, not changed) | — | Owner, Admin, Editor |
| `contact:read` | Contacts **(segments move here)** | list, read and count segments — **was `automation:read`** | RC-13, RC-15, RC-18 | Owner, Admin, Editor, Viewer |
| `contact:update` | Contacts **(segments move here)** | save, change and delete segments — **was `automation:create` / `automation:update` / `automation:delete`** | RC-14, RC-16, RC-17 | Owner, Admin, Editor |

Holders from C §0: custom roles are off; Owner and Admin hold every app code; `automation:read` and `contact:read` are
Editor and Viewer too; `automation:create|update|delete` and `contact:update` Editor too — so moving the segments
changes no one's access (BS1).

### 2.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Authentication | `Authorization: Bearer <access token>` or an API key; the active organization comes from the token |
| Organizations | team organizations only: a read on a personal organization → `404 team_organization_required`, a write → `422` |
| Writes | every `POST` needs `X-Idempotency-Key`; `PATCH` takes an optional `expected_updated_at` (a stale save → `409 record_changed`) |
| Success | `200` with `{ data, meta }`; `DELETE` → `204` |
| Lists | `GET /segments` and `GET /broadcasts` as today: `channel_account_id*`, `q`, `sort`, `order`, `limit` (1–100, default 25), `after`; broadcasts also `status`, `mode` (`broadcast.dto.ts:63-69`) |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }`; a tree error names `body.conditions.<path>`; every route also answers `401`, `403 missing_permission` and `429` |
| Plan gates | unchanged — the send declares `read_only`, `feature:broadcasts`, `limit:message_month_limit` (`broadcast.routes.ts:141`); segment create, update and count `feature:segments`, segment delete `open: REMOVING` (`broadcast-segment/broadcast-segment.routes.ts:61, 80, 113, 132`); no plan gate on the new fields (AU-A3) |

### 2.6 Objects returned

| Object | Where |
| --- | --- |
| Broadcast | 2.A.6 — Broadcasts |
| Segment · Audience count | 2.B.6 — Broadcast segments |
| — (recipients surface only through the Broadcast's `numbers`) | 2.C.6 — Broadcast recipients |

### 2.7 Routes

Every route of the sub-domain in one table; each nested sub-domain repeats its own with the details. `DELETE
/broadcasts/{broadcast_id}` (route 74) is not changed and is not listed.

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-13 | GET | `/segments` | List segments (route 77) **(changed: gate)** | `contact:read` | |
| RC-14 | POST | `/segments` | Save a segment (route 78) **(changed: gate, 21 fields, 4,000 characters)** | `contact:update` | req |
| RC-15 | GET | `/segments/{segment_id}` | Get one (route 79) **(changed: gate)** | `contact:read` | |
| RC-16 | PATCH | `/segments/{segment_id}` | Change it (route 80) **(changed: gate, 21 fields)** | `contact:update` | |
| RC-17 | DELETE | `/segments/{segment_id}` | Delete it (route 81) **(changed: gate)** | `contact:update` | |
| RC-18 | POST | `/segments/audience-count` | Count an audience (route 82) **(changed: gate, 21 fields, `skipped_in_automation`)** | `contact:read` | req |
| RC-19 | POST | `/broadcasts` | Create a draft (route 71) **(changed: `skip_in_automation`, 21 fields)** | `automation:create` | req |
| RC-20 | PATCH | `/broadcasts/{broadcast_id}` | Change a draft (route 73) **(changed: `skip_in_automation`)** | `automation:update` | |
| RC-21 | GET | `/broadcasts` | List broadcasts (route 70) **(changed: the object)** | `automation:read` | |
| RC-21 | GET | `/broadcasts/{broadcast_id}` | Get one (route 72) **(changed: the object)** | `automation:read` | |
| RC-21 | POST | `/broadcasts/{broadcast_id}/cancel` | Cancel it (route 76) **(changed: the object)** | `automation:update` | req |
| RC-22 | POST | `/broadcasts/{broadcast_id}/send` | Send a draft (route 75) **(changed: strict tree check; what the flag does per mode)** | `automation:update` | req |

### 2.8 Request details

In each nested sub-domain (2.A and 2.B, section .8); 2.C has no route.

### 2.9 Errors

Every route can answer the errors in 2.5; each route's own errors are in its nested sub-domain (2.A and 2.B, section
.9).

### 2.10 Rules worth knowing

- **One language, two readers.** The contact list (1.A) builds its WHERE with the same tree and the same builder as
  the audience (2.B count, 2.C build, 2.A send), so a chip means the same on the list and in a segment (BRIEF.md:34,
  AC-1). The audience adds what the list never applies (AU-D7): opted out, paused, deleted, and anyone who got a
  broadcast in the last 24 hours (`broadcast-segment/broadcast-segment.repository.ts:388-399`; A §0.4).
- **The skip acts at the build only, for `now` and `scheduled` only** (AU-D10, AU-D11): `when_chat_opens` keeps
  today's wait-until-her-runs-end, and a person who starts a run after her row was built still gets the message.
- **Properties in use.** 1.B refuses to delete a property or remove an option while a saved segment, or a broadcast
  that is not done or cancelled, names it (`409 contact_property_in_use` — AU-D21, extended by AU-A16 and AU-A17); it
  asks through `ContactPropertyServicePorts.usageReader`, implemented by
  `BroadcastSegmentConditionService.findPropertyUsage` (2.B).
- **Background work this sub-domain changes** (spec § 5):

| # | What | Change | Row |
| --- | --- | --- | --- |
| WC-1 | the audience build — job `broadcast-audience` on `instagram-database-tasks`, 500 contacts a piece | with the flag on, a matched contact holding an open run → `skipped · in_automation`; an unreadable tree or a gone property cancels the broadcast `audience_invalid` | R1, R4 |
| WC-2 | the background audience count — job `segment-count` | a third number, `skipped_in_automation`; the 60-second cache payload carries it | R4 (R1 moves its imports) |
| WC-8 | the chat-opened hook — `handleChatOpened`, called by the intake and by `runEndedHook` (callers unchanged) | passes over a waiting broadcast whose stored tree no longer reads (warning log) and tries the next | R1 |

Not changed: the sending lane and its re-checks, the broadcast start and end duties, `when_chat_opens` matching (oxak
BC17), the segment-count lease, the "broadcast done" notice (spec § 5).

### 2.11 Code changes (whole sub-domain)

Every change belongs to one nested sub-domain — 2.A BCC1–BCC4, 2.B BSC1–BSC9, 2.C BRC1–BRC3. The shared files below
are moved by those rows and edited only in each row's last commit (AK6):

| File | Rows | What changes for this sub-domain |
| --- | --- | --- |
| `src/domains/app/app.container.ts` | R1, R3 | `BroadcastSegmentConditionService` wired into `ContactServicePorts.audienceFilter`, `BroadcastSegmentService`, `BroadcastRecipientService` and `BroadcastService`; the condition service's `inbox` port (R3) |
| `migrations/<timestamp>_app_broadcasts_cancel_reason_audience_invalid.sql`, `migrations/<timestamp>_app_broadcasts_skip_in_automation.sql` | R1, R4 | 2.A.3 (timestamps after `20261207135229`, assigned at build) |
| `src/shared/locales/{en,es}/errors.json` | R1 | `errors:validation.conditionsNotJson`, `conditionsTooLong`, `conditionsForeignProperty`, `conditionsPropertyOperator`; and `errors:broadcastProblems.conditions_invalid` for the send's new item (2.A.11, BCC2) |
| `tooling/openapi/response-map/routes/app.ts` | R4 | the Broadcast and Audience count responses |
| `docs/routes.txt` | R9 | the six segment gates in its `PERM` column (`pnpm routes:catalog`); the organization scope and authorization model files do not change (`tooling/openapi/route-catalog/route-organization-scope.json:200-202`, `route-authorization-model.json:347-357` — neither names a permission) |
| `docs/reference/api/response-codes.md` | R1 | the send's new `conditions_invalid` item and the tree's new `400` messages |
| `src/POLICIES.md` (role table) | R9 | segments under the contact codes |

Seeds: none needed — the column default covers seeded broadcasts. i18n: the 400 messages above (en first, then es).
OpenAPI tags unchanged (`Broadcasts`, and the segments' tag).

### 2.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/broadcast/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 2.A Broadcasts | folder root | `app.broadcasts` | RC-19 … RC-22 | confirmed 2026-12-09 |
| 2.B Broadcast segments | `broadcast-segment/` | `app.segments` (+ the four condition files) | RC-13 … RC-18 | confirmed 2026-12-09 |
| 2.C Broadcast recipients | `broadcast-recipient/` | `app.broadcast_recipients` | none — background work WC-1, WC-8 | confirmed 2026-12-09 |

---

### 2.A Broadcasts — `broadcast/` (folder root) — confirmed 2026-12-09

#### 2.A.1 Decisions

| # | Decision |
| --- | --- |
| BC1 | **`skip_in_automation` on create and update** — your call (AU-D12, BRIEF.md:10). Today a broadcast has no such field (`createBroadcastBodyDto`, `broadcast.dto.ts:96`; the Broadcast object, `broadcast.serializer.ts:44-80`), and a `now` or `scheduled` build sends to people who are in an automation (no open-run check anywhere — B §3.1). After: `skip_in_automation: boolean` on create (optional, default `true`) and on update, where it counts as a field for "send at least one field" (`broadcast.dto.ts:136`); returned on every Broadcast object. Editable only while `draft`: today's update guard already answers `409 broadcast_not_draft` for any other status (`broadcast.service.ts:320-322`; `updateDraft` filters `status = 'draft'`, `broadcast.repository.ts:380-397`), so the flag is frozen at send and needs no copy (B §2.2). |
| BC2 | **Existing broadcasts** — your call (AU-D12). The migration adds the column with `DEFAULT true` (a metadata-only change), then sets every broadcast that is not a draft to `false`: drafts follow the new default, history stays honest, and a build already running keeps today's behaviour (B §7 Q3 option C). Other option: every existing row `false`, only new rows `true` (B §7 Q3 option B). |
| BC3 | **`when_chat_opens` ignores the flag** — your call (AU-D11, BRIEF.md:35). Today the chat-opened hook holds her back while she holds any open run (`broadcast-recipient/broadcast-recipient.service.ts:396`, oxak BC17) — a wait, not a skip. After: unchanged whatever the flag; the create, update and send descriptions say the flag has no effect in that mode. Other option: let the flag govern this mode too (B §7 Q1 options B and C — both change oxak BC17). |
| BC4 | **The send re-reads the stored tree strictly** (safe default AU-A2). Today the send takes the tree it copies — the segment's or its own — as stored and checks only that the automations it names are live (`broadcast.service.ts:772-797` → `422 broadcast_incomplete` with `errors[]` item `conditions`, reason `automation_deleted`); it never re-parses the tree (A §0.9). After: the send re-parses it with `readStoredConditions` and resolves its references (automations, properties) through the condition service; a failure → `422 broadcast_incomplete` with `errors[]` item `conditions`, reason `conditions_invalid`; a deleted automation keeps today's `automation_deleted` item. |
| BC5 | **A new cancel reason, `audience_invalid`** (safe default AU-A12). Today `BROADCAST_CANCEL_REASONS` is `owner`, `plan_feature_off`, `organization_off`, `automation_gone` (`broadcast.constants.ts:71-76`), checked by `chk_broadcasts_cancel_reason` (`broadcast.schema.ts:113-116`). After: + `audience_invalid`, set when a build piece (2.C) finds a stored tree that no longer parses or names a property that is gone; a gone automation keeps `automation_gone`. Other option: reuse `automation_gone` (the wrong meaning) or let the piece fail into the resume loop. |

BS2 and BC6 (2.1) hold here too.

#### 2.A.2 Open questions

None RED. BC4 rests on AU-A2 and BC5 on AU-A12 — safe defaults open until you confirm (2.2).

#### 2.A.3 Tables and relations

`app.broadcasts` — the changed columns only:

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `skip_in_automation` | `boolean` | no | `true` | **new** (R4); after the migration drafts `true`, every other row `false` (BC2); changed only while `draft` (BC1) |
| `cancel_reason` | `varchar(16)` | yes | | **changed** (R1): `chk_broadcasts_cancel_reason` + `audience_invalid` — 16 characters, the column's width (`broadcast.schema.ts:79`), so the column itself does not change |
| `conditions` | `jsonb` | yes | | no DDL; the 21 fields of 2.B; at most 4,000 characters of JSON on write (AU-A11) |

Migrations (spec § 2.4, § 2.6):

- R1 — `migrations/<timestamp>_app_broadcasts_cancel_reason_audience_invalid.sql`: drop and add the CHECK with the
  wider list, under the `-- migration-safety: allow add_check_without_not_valid` header of its precedent
  `migrations/20261207120000_app_broadcasts_cancel_reason_automation_gone.sql:1` (the widened list accepts every row the
  old one accepted).
- R4 — `migrations/<timestamp>_app_broadcasts_skip_in_automation.sql`, one transaction: `ADD COLUMN
  skip_in_automation boolean NOT NULL DEFAULT true` (metadata only) → `NO FORCE ROW LEVEL SECURITY` → `UPDATE
  app.broadcasts SET skip_in_automation = false WHERE status <> 'draft'` → `FORCE ROW LEVEL SECURITY`.

Indexes, foreign keys and row-level security unchanged (2.3).

#### 2.A.4 Permissions

| Code | Routes |
| --- | --- |
| `automation:read` | RC-21 (list, one) |
| `automation:create` | RC-19 |
| `automation:update` | RC-20, RC-21 (cancel), RC-22 |

#### 2.A.5 Common to every route

As 2.5.

#### 2.A.6 Objects returned

**Broadcast** (changed): today's `id` (`brc_…`), `channel_account_id`, `name`, `status`, `mode`, `segment_id`,
`conditions`, `messages`, `start_automation_id`, `scheduled_at`, `ends_at`, `started_at`, `finished_at`,
`cancelled_at`, `cancel_reason`, `numbers` (`matched`, `sent`, `skipped`, `failed`, `replies`, `taps`),
`created_by_user_id`, `created_at`, `updated_at` (`broadcast.serializer.ts:44-80`) **+ `skip_in_automation`**;
`cancel_reason` may now be `audience_invalid`; a person skipped `in_automation` counts in `numbers.matched` and
`numbers.skipped` (2.C).

#### 2.A.7 Routes (RC-19 … RC-22)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-19 | POST | `/broadcasts` | Create a draft (route 71) **(changed: `skip_in_automation`, 21 fields)** | `automation:create` | req |
| RC-20 | PATCH | `/broadcasts/{broadcast_id}` | Change a draft (route 73) **(changed: `skip_in_automation`)** | `automation:update` | |
| RC-21 | GET | `/broadcasts` | List broadcasts (route 70) **(changed: the object)** | `automation:read` | |
| RC-21 | GET | `/broadcasts/{broadcast_id}` | Get one (route 72) **(changed: the object)** | `automation:read` | |
| RC-21 | POST | `/broadcasts/{broadcast_id}/cancel` | Cancel it (route 76) **(changed: the object)** | `automation:update` | req |
| RC-22 | POST | `/broadcasts/{broadcast_id}/send` | Send a draft (route 75) **(changed: strict tree check; what the flag does per mode)** | `automation:update` | req |

#### 2.A.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-19 | — | `channel_account_id*`, `name*`; optional: `segment_id` or `conditions` (never both; the 21-field tree of 2.B, at most 4,000 characters), `messages` (0–3), `start_automation_id`, **`skip_in_automation`** (boolean, default `true`) | Broadcast |
| RC-20 | — | at least one of `name`, `segment_id`, `conditions`, `messages`, `start_automation_id`, **`skip_in_automation`**; optional `expected_updated_at` | Broadcast |
| RC-21 | as today (list) | — (cancel: strictly empty) | Broadcast[] · Broadcast |
| RC-22 | — | as today: `mode*` = `now` \| `scheduled` (+ `scheduled_at`) \| `when_chat_opens` (+ `open_wait_days` 1–7) | Broadcast |

#### 2.A.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-19, RC-20 | `400` · `skip_in_automation` | not a boolean |
| RC-19, RC-20 | `400` · `conditions` | a tree error of 2.B.9 (unknown field or key, a third level, a 21st condition, over 4,000 characters, a foreign automation or property, an operator that does not fit) |
| RC-20 | `409` · `broadcast_not_draft` | it is no longer a draft (today's guard) |
| RC-22 | `422` · `broadcast_incomplete`, `errors[]` `conditions` · `conditions_invalid` **(new item reason)** | the copied tree fails the strict parse, or names a property that is gone (BC4) |
| RC-22 | `422` · `broadcast_incomplete`, `errors[]` `conditions` · `automation_deleted` | an automation it names was deleted (as today) |
| RC-19 … RC-22 | as today | every other error of routes 70–76 (`404`, `409 transition_not_allowed`, `409 instagram_not_connected`, `409 message_month_limit_reached`, `403 plan_lacks_feature`, …) |

#### 2.A.10 Rules worth knowing

- The flag is read from the broadcast row by the audience build (2.C, `BroadcastRecipientParentRow` carries it), so the
  send itself does not change for it — only its description, which says what the flag does per mode.
- An open run is a `running` or `waiting` run, and a `waiting` run can hold her for up to 7 days (B §1.1). With the
  default `true`, a `now` broadcast can skip many people; the audience count's `skipped_in_automation` (2.B) shows how
  many before the send.
- A segment with `in_automation: true` and the flag on gives an all-skipped `now` broadcast, and with
  `when_chat_opens` it reaches nobody — allowed, no error; the count shows it (B §8 A7).

#### 2.A.11 Code changes

Tests are the row's own files (AU-D5); each is run only after you say yes.

| # | Lands | Row | Files and change | Tests |
| --- | --- | --- | --- | --- |
| BCC1 | BC5 | R1 | `broadcast.constants.ts` (`audience_invalid` in `BROADCAST_CANCEL_REASONS`), `broadcast.schema.ts` (the CHECK), `migrations/<timestamp>_app_broadcasts_cancel_reason_audience_invalid.sql` | CHANGED `broadcast-recipient/__tests__/unit/broadcast-audience.processor.db.unit.test.ts` — a build cancels `audience_invalid` and the widened CHECK accepts it |
| BCC2 | BC4 | R1 | `broadcast.service.ts` (the send's strict re-parse and reference resolve through `BroadcastSegmentConditionService`), `broadcast-automation-check.service.ts` and `broadcast.dto.ts` (imports of the moved tree schema and `segmentAutomationPublicIds`); the item's message key `errors:broadcastProblems.conditions_invalid` in en + es (today's items carry `errors:broadcastProblems.<reason>`, `broadcast.service.ts:793-797`, `src/shared/locales/en/errors.json:403-408` — the key is not in the spec's R1 locale list) | CHANGED `__tests__/integration/broadcast.integration.test.ts` — the send of a draft whose stored tree fails the strict parse (planted through the operator connection) → `422 broadcast_incomplete`, item `conditions`, reason `conditions_invalid` |
| BCC3 | BC1, BC2, BC3 | R4 | `broadcast.schema.ts` (the column), `migrations/<timestamp>_app_broadcasts_skip_in_automation.sql`, `broadcast.dto.ts` (create, update and the at-least-one refine), `broadcast.validator.ts`, `broadcast.types.ts`, `broadcast.service.ts` (`resolveDraftValues` :813, the update diff → the audit's `changedFields`), `broadcast.repository.ts` (`BroadcastDraftValues` :145, `insert` :342, `updateDraft` :380), `broadcast.serializer.ts`, `broadcast.routes.ts` (`DRAFT_FIELDS_DESCRIPTION` :18, the send description); `tooling/openapi/response-map/routes/app.ts` | CHANGED `__tests__/unit/broadcast.validator.unit.test.ts` — on create and update, it counts for "at least one field"; CHANGED `__tests__/unit/broadcast.serializer.unit.test.ts` — the field; CHANGED `__tests__/integration/broadcast.integration.test.ts` — create defaults to `true`, an explicit `false`, update on a draft, `PATCH` of a sent broadcast → `409 broadcast_not_draft`, the field on reads. The back-fill is checked by reading the SQL (the test database starts empty). |
| BCC4 | — | R1, R4 | `broadcast.overview.md` | none (documentation) |

---

### 2.B Broadcast segments — `broadcast/broadcast-segment/` — confirmed 2026-12-09

#### 2.B.1 Decisions

| # | Decision |
| --- | --- |
| BS1 | **Segments move to the contact permissions** — your call (AU-D14, BRIEF.md:15). Today the six segment routes are gated by `automation:read` (list, one, audience count), `automation:create`, `automation:update` and `automation:delete` (`broadcast-segment.routes.ts:42, 57, 76, 95, 110, 129`; `docs/routes.txt:61-66`). After: `contact:read` on list, one and audience count; `contact:update` on save, change and delete (not `contact:delete`, which is the Owner and Admin erasure — C §6.2). The same people as today — Viewers read, Editors manage (2.4) — no new code, no seed, no migration. The brief asked for the segments' "own `contact:*` permission + seed" (BRIEF.md:15, :51); you chose to reuse the two codes (AU-D14), so there is nothing to seed — the decision wins. Other option: new `segment:read` / `segment:manage` codes (C §6.2 — a migration, the seed, the catalog test). |
| BS3 | **21 condition fields** — your call (AU-D8, AU-D20), with the safe defaults AU-A10 and AU-A11. Today the tree has 8 fields — `tags`, `automation`, `came_in`, `commented`, `active`, `details`, `story_activity`, `no_broadcast` (`broadcast-segment.dto.ts:39-147`; A §2.2). After: 21 (2.B.3) — the 8; the seven twins of today's list filters (`has_email`, `has_phone`, `follows_account`, `opted_out`, `automations_paused`, `first_seen`, `came_in_via`) and the `automation` state `ran` (R1); `in_automation` (R2); `has_unread`, `window_open` (R3); `followers` (R5); `followed_by_account` (R8); `property` (R7). The shape and caps stay: root `and` / `or`, at most 2 levels, at most 20 conditions (`SEGMENT_CONDITIONS_MAX_COUNT`, `broadcast-segment.constants.ts:8`), no NOT operator; a saved tree is also at most 4,000 characters of JSON (AU-A11), so every saved segment can open on the contact list. `assignee` is never a condition: `me` depends on who is looking and would break the organization-scoped count cache key (AU-D8; A §5). Other option: keep the twins list-only (AU-A10 — two definitions of one filter). |
| BS4 | **Unknown fields never match everyone** (safe default AU-A2). Today `conditionSql` has no `default:` (`broadcast-segment.repository.ts:315`), so an unknown field builds nothing and `coalesce(true, false)` keeps every contact; stored trees are used as stored at send and build (A §0.9) — after a rollback of a new field, a saved segment holding it would broadcast to the whole account. After: (1) strict schemas on every write → `400`; (2) the field switch is exhaustive and its `default:` throws, so no SQL is ever built for an unknown field; (3) every stored-tree read re-parses strictly (`readStoredConditions`) — the readers and what a failure does are in 2.B.10. Other option: ignore unknown fields (today's hazard). |
| BS5 | **`skipped_in_automation` on the audience count** — your call (AU-D10, BRIEF.md:10, :47). Today the count answers `matched`, `can_receive_now`, `is_counting`, `counted_at` (`broadcast-segment.serializer.ts:43-56`) from one `count(*)` and one `count(*) FILTER (WHERE chat_open)` (`broadcast-segment.repository.ts:670-713`); the 60-second cache stores `matched`, `can_receive_now`, `counted_at` and `parseCachedCount` reads a payload missing a number as a miss (`broadcast-segment-count.cache.ts:65-83`). After: + `skipped_in_automation` = the part of `can_receive_now` holding an open run — exactly what a `now` build with the flag on would skip (B §5) — a third `count(*) FILTER (WHERE chat_open AND <holds an open run>)`; `null` while counting; counted whatever a broadcast's flag (the count names no broadcast). The cache payload carries it, and an older payload without it reads as a miss (a recount). Other option: the part of `matched` holding an open run (B §8 A5). |
| BS6 | **References resolve per account.** Today every `aut_…` the tree names must be the account's, else `400 conditions` `errors:validation.segmentConditionsForeignId` (`broadcast-segment.service.ts:97-103, 682-701`; A §2.3). After: the same for property ids (`cprop_…`) → `errors:validation.conditionsForeignProperty`; an operator or value that does not fit the property's type, or an option that is not the property's → `errors:validation.conditionsPropertyOperator`. Both are checked in `resolveConditionReferences`, because the type is known only after the lookup (spec § 4.4). |
| BS7 | **The count cache key stays.** Today `app:segment_count:<organization public id>:<cha_…>:<sha256 of the conditions>`, 60 seconds, no invalidation (`broadcast-segment-count.cache.ts:56-62`; A §5). After: unchanged; new trees hash differently; `has_unread` and `window_open` may drift inside the 60 seconds — accepted preview staleness (spec K8). |
| BS8 | **Plan gates stay** (AU-A3, AU-A26): save, change and count keep `feature:segments` (`broadcast-segment.routes.ts:61, 80, 113`), delete keeps `open: REMOVING` (:132); the new fields add no gate. |

BS2 (2.1, where the language lives) holds here too; its code lands here (BSC1–BSC5).

#### 2.B.2 Open questions

None RED. BS2 rests on AU-A1, BS3 on AU-A10 and AU-A11, BS4 on AU-A2, the inbox reads on AU-A9 — safe defaults open
until you confirm (2.2).

#### 2.B.3 Tables and relations

`app.segments` — no DDL: `conditions jsonb` holds any of the 21 fields; at most 4,000 characters of JSON on write;
one segment per channel account (→ channel account `CASCADE`, `broadcast-segment.schema.ts:70-74`). Row-level
security unchanged.

**Where the language lives** (BS2; spec § 4.6):

| Part | File (in `broadcast-segment/`) | Reached by |
| --- | --- | --- |
| Vocabulary, caps, description | `broadcast-segment-condition.constants.ts` (new) | the contact list (leaf values only — AU-A27) and the broadcast files |
| Schemas | `broadcast-segment-condition.dto.ts` (new) | the broadcast files; never the contact files |
| SQL builders, reference lookups, the property usage reader | `broadcast-segment-condition.repository.ts` (new) | the condition service |
| Parse, resolve, build — the port | `broadcast-segment-condition.service.ts` (new) | contacts through `ContactServicePorts.audienceFilter`; the segment, recipient and broadcast services directly |
| Inbox fragments (`has_unread`) | `src/domains/app/app-contact-inbox.repository.ts` (new) | the condition service's `inbox` port, wired in `src/domains/app/app.container.ts` (AU-A9) |
| Open-run fragment | `src/domains/app/sub-domains/contact/contact-open-run.repository.ts` (new, 1.A) | the condition repository and the recipient repository import it |

**The 21 fields** (spec § 4.2) — "flat twin" is the contact list parameter built by the same builder (spec § 4.3):

| # | `field` | Value | Matches | Reads | Flat twin | Row |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `tags` | `match` = `all` \| `any` \| `none`, `values` 1–20 | holds all, any or none | `contacts.tags` | `tags` + `tags_match` | today |
| 2 | `automation` | `automation_id`, `state`, `message_number?`; state + **`ran`** | today's 90-day states; `ran` = any stored run, no lookback | `automation_runs`, `automation_comment_logs` | `automation_id` → `state: ran` | today + R1 |
| 3 | `came_in` | `via`, `value?` | the grouped vocabulary | contact row | `first_automation_id` → `via: first_automation` | today |
| 4 | `commented` | `post`, `days?`, `keyword?`, `at_least?` | as today | activity row or comment logs | — | today |
| 5 | `active` | one of `last_message_within_hours`, `last_message_within_days`, `first_seen_within_days` | as today | activity row, `first_seen_at` | — | today |
| 6 | `details` | `has` = `email` \| `phone` \| `neither` \| `follows_account` | kept for saved segments; rebuilt on the builders of 9–11 | contact row | — | today |
| 7 | `story_activity` | `days` | as today | activity row | — | today |
| 8 | `no_broadcast` | `days` | as today | activity row | — | today |
| 9 | `has_email` | `value` | email set or not | `contacts.email` | `has_email` | R1 |
| 10 | `has_phone` | `value` | phone set or not | `contacts.phone` | `has_phone` | R1 |
| 11 | `follows_account` | `value` | she follows the account; never checked matches neither | `contacts.is_following_account` | `is_following_account` | R1 |
| 12 | `opted_out` | `value` | opted out | `contacts.opted_out_at` | `is_opted_out` | R1 |
| 13 | `automations_paused` | `value` | automations paused | `contacts.automations_off_at` | `is_automations_paused` | R1 |
| 14 | `first_seen` | `from?`, `to?` (at least one, `from` < `to`, `to` exclusive) | an absolute range | `contacts.first_seen_at` | `first_seen_from` / `first_seen_to` | R1 |
| 15 | `came_in_via` | `values` (raw trigger types) | any of them | `contacts.came_in_via` | `came_in_via` | R1 |
| 16 | `in_automation` | `value` | holds an open run | the open-run keys (fragment) | `is_in_automation` | R2 |
| 17 | `has_unread` | `value` | her conversation has unread messages; `false` includes no conversation | conversations (inbox port) | `is_unread` | R3 |
| 18 | `window_open` | `value` | her chat window is open now; `false` includes never wrote | activity row (`contactChatWindowOpenSql`) | `is_window_open` | R3 |
| 19 | `followers` | `min?`, `max?` (at least one, `min` ≤ `max`) | inclusive; unknown followers never match | `contacts.followers_count` | `followers_min` / `followers_max` | R5 |
| 20 | `followed_by_account` | `value` | the account follows her; never read matches neither | `contacts.is_followed_by_account` | `is_followed_by_account` | R8 |
| 21 | `property` | `property_id`, `operator`, `value?` \| `values?` \| `min?` \| `max?` \| `from?` \| `to?` \| `days?` | the operators below | property values (primary-key probe) | — (only inside `conditions`) | R7 |

**`property` operators** (spec § 4.4; your call AU-D20) — every negative is the exact complement of its positive, so
it includes contacts with no value:

| Property `type` | Operators |
| --- | --- |
| `text` | `is`, `is_not`, `contains` (1–100, any case), `is_set`, `is_not_set` |
| `number` | `equals`, `not_equals`, `greater_than`, `at_least`, `less_than`, `at_most`, `between` (`min`, `max`, inclusive), `is_set`, `is_not_set` |
| `yes_no` | `is` (`value` boolean), `is_set`, `is_not_set` |
| `date` | `on`, `before`, `after`, `between` (`from`, `to`, inclusive), `within_last_days` (`days` 1–3,650), `is_set`, `is_not_set` |
| `one_of` | `is_any_of`, `is_none_of` (`values`: 1–50 option values of the property), `is_set`, `is_not_set` |

#### 2.B.4 Permissions

| Code | Routes |
| --- | --- |
| `contact:read` (was `automation:read`) | RC-13, RC-15, RC-18 |
| `contact:update` (was `automation:create` / `automation:update` / `automation:delete`) | RC-14, RC-16, RC-17 |

#### 2.B.5 Common to every route

As 2.5; a tree error names `body.conditions.<path>`.

#### 2.B.6 Objects returned

**Segment** (shape unchanged): `id` (`seg_…`), `channel_account_id`, `name`, `conditions` (now any of the 21 fields),
`condition_count`, `created_by_user_id`, `created_at`, `updated_at` (`broadcast-segment.serializer.ts`).

**Audience count** (changed): `matched`, `can_receive_now`, **`skipped_in_automation`** (the part of
`can_receive_now` holding an open run), `is_counting`, `counted_at` — the three numbers and `counted_at` are `null`
while counting.

#### 2.B.7 Routes (RC-13 … RC-18)

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| RC-13 | GET | `/segments` | List segments (route 77) **(changed: gate)** | `contact:read` | |
| RC-14 | POST | `/segments` | Save a segment (route 78) **(changed: gate, 21 fields, 4,000 characters)** | `contact:update` | req |
| RC-15 | GET | `/segments/{segment_id}` | Get one (route 79) **(changed: gate)** | `contact:read` | |
| RC-16 | PATCH | `/segments/{segment_id}` | Change it (route 80) **(changed: gate, 21 fields)** | `contact:update` | |
| RC-17 | DELETE | `/segments/{segment_id}` | Delete it (route 81) **(changed: gate)** | `contact:update` | |
| RC-18 | POST | `/segments/audience-count` | Count an audience (route 82) **(changed: gate, 21 fields, `skipped_in_automation`)** | `contact:read` | req |

#### 2.B.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| RC-13 | as today: `channel_account_id*`, `q` (the name), `sort` = `name` (default) \| `created_at`, `order`, `limit`, `after` | — | Segment[] |
| RC-14 | — | `channel_account_id*`, `name*`, `conditions*` (the 21-field tree, at most 4,000 characters) | Segment |
| RC-15 | — | — | Segment |
| RC-16 | — | at least one of `name`, `conditions`; optional `expected_updated_at` | Segment |
| RC-17 | — | — | 204 |
| RC-18 | — | `channel_account_id*` and exactly one of `segment_id` (a saved segment of that account) or `conditions` | Audience count |

#### 2.B.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| RC-13 … RC-18 | `403` · `missing_permission` | now naming `contact:read` or `contact:update` — a Viewer's save, change or delete; an API key holding only `automation:*` is refused on all six |
| RC-14, RC-16, RC-18 | `400` · `conditions` | an unknown field or key, a third level, a 21st condition, over 4,000 characters (`errors:validation.conditionsTooLong`), a foreign automation (`segmentConditionsForeignId`), a foreign property (`conditionsForeignProperty`), an operator or value that does not fit the property (`conditionsPropertyOperator`) |
| RC-14, RC-16, RC-18 | `403` · `plan_lacks_feature` | the plan has no segments (unchanged) |
| RC-16 | `409` · `record_changed` | a stale `expected_updated_at` (unchanged) |
| RC-15 … RC-17 | `404` · `segment_not_found` | not in the organization (unchanged) |

#### 2.B.10 Rules worth knowing

- **Where a stored tree is re-read, and what a failure does** (BS4; spec § 4.5):

| Reader | On failure |
| --- | --- |
| `POST /broadcasts/{broadcast_id}/send` (2.A) | `422 broadcast_incomplete`, item `conditions` · `conditions_invalid` |
| the audience build piece (2.C, WC-1) | the broadcast is cancelled `audience_invalid` |
| the chat-opened hook (2.C, WC-8) | that broadcast is passed over (warning log); the end duty ends it at `ends_at` |
| the segment count job (WC-2) | already strict today (`queues/broadcast-segment-count.job.schema.ts:24-25`): the job fails and the count stays `is_counting` until its cache entry is due |
| a bulk piece (1.C) | the action ends `failed` |
| the export build (1.D) | the export ends `failed`, `selection_invalid` |

- `opted_out: true` and `automations_paused: true` are valid in a segment but match nobody in a broadcast audience,
  which always leaves those people out (AU-A10).
- The contact list's flat filters become their twin conditions inside `contactFilterConditionsSql` (spec § 4.3); those
  internal twins do not count toward the user's 20 conditions.
- A later "clicked a link" condition from the other developer (BRIEF.md:40) is one more member of the field union and
  one more `case` of the exhaustive switch (AC-24).
- During a rolling deploy, a count job carrying a new field that reaches an old worker fails its strict parse — a safe
  failure, never a wider audience (spec § 4.5, K9).

#### 2.B.11 Code changes

Tests are the row's own files (AU-D5); each is run only after you say yes. The three new condition test files are
`__tests__/unit/broadcast-segment-condition.dto.unit.test.ts`,
`__tests__/unit/broadcast-segment-condition.repository.db.unit.test.ts` and
`__tests__/unit/broadcast-segment-condition.service.unit.test.ts` — "the condition dto, repository and service tests" below.

| # | Lands | Row | Files and change | Tests |
| --- | --- | --- | --- | --- |
| BSC1 | BS2, BS3 | R1 | `broadcast-segment-condition.constants.ts` (new) — moved `SEGMENT_CONDITION_FIELDS`, `SEGMENT_TAG_MATCHES`, `SEGMENT_AUTOMATION_STATES` (+ `ran`), `SEGMENT_CAME_IN_VIAS`, `SEGMENT_DETAILS_HAS`, `SEGMENT_CONDITIONS_MAX_COUNT`, `SEGMENT_TAG_VALUES_MAX_COUNT`; new `CONDITIONS_MAX_CHARACTERS = 4000` and `CONDITIONS_DESCRIPTION` (built from the lists; moved from `broadcast-segment.routes.ts:18`) | NEW the condition dto tests (below) |
| BSC2 | BS3, BS4 | R1 | `broadcast-segment-condition.dto.ts` (new) — moved `segmentConditionSchema`, `segmentConditionsSchema`, `countSegmentConditions`; + the seven twin fields and the state `ran` | NEW the condition dto tests — every R1 field's shape (8 + 7 twins + `ran`); an unknown `field` and an unknown key refused; a third level; 21 conditions; 4,001 characters; the `first_seen` order. CHANGED `__tests__/unit/broadcast-segment.validator.unit.test.ts` — its tree cases move to the new file |
| BSC3 | BS3, BS4 | R1 | `broadcast-segment-condition.repository.ts` (new) — moved every field builder, `groupSql` → `buildConditionTreeSql({ conditions, references, inbox })`, `buildSegmentAudienceCondition` (exclusions + tree), `segmentAutomationPublicIds`, `findAccountAutomationIds`; new `contactFilterConditionsSql({ filter, references, inbox })`; the exhaustive `default: throw` | NEW the condition repository tests — each flat twin selects exactly the old flat filter's set on a seeded account, both values; `buildConditionTreeSql` has no exclusions while `buildSegmentAudienceCondition` keeps them; an unknown field throws; `ran` (no lookback) against `started` (90 days) |
| BSC4 | BS2, BS4, BS6 | R1 | `broadcast-segment-condition.service.ts` (new) — `parseConditionsText`, `readStoredConditions`, `resolveConditionReferences`, `buildContactFilterSql` (the port), `buildAudienceSql`; wired in `src/domains/app/app.container.ts` | NEW the condition service tests — malformed JSON → field `querystring.conditions`, key `conditionsNotJson`; the field prefix per caller; `readStoredConditions` refuses an unknown field; `resolveConditionReferences` → `400` on a foreign automation |
| BSC5 | BS2, BS3 | R1 | `broadcast-segment.dto.ts`, `broadcast-segment.repository.ts` (`countAudience({ where })`), `broadcast-segment.service.ts`, `broadcast-segment.routes.ts`, `queues/broadcast-segment-count.job.schema.ts` — the moved code removed, imports updated, the 4,000-character cap on saved trees; the four `400` message keys (2.11) | CHANGED `__tests__/unit/broadcast-segment.repository.db.unit.test.ts` — `countAudience({ where })` gives today's numbers after the split. Run, unchanged: `src/domains/app/sub-domains/contact/__tests__/unit/contact-channel-neutral.policy.unit.test.ts`, `src/domains/app/sub-domains/broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts` |
| BSC6 | BS3, BS6 | R2, R3, R5, R8, R7 | the condition dto, repository and constants (R3 also the service's `inbox` port): `in_automation` (R2), `has_unread` and `window_open` (R3), `followers` (R5), `followed_by_account` (R8), `property` and `findPropertyUsage` (R7) | per row, CHANGED the condition repository tests (both values, the null cases; R7 every operator per type, negatives include unset, the usage reader finds segments and live broadcasts and ignores done or cancelled ones) and the condition dto tests (the shapes; R3 `assignee` refused as a field); R7 also the condition service tests (an operator or type mismatch and a foreign property → `400`); R3 also CHANGED `__tests__/integration/broadcast-segment-count-cache.integration.test.ts` — a tree with `has_unread`, `window_open` and `in_automation` counts right and caches under its own hash |
| BSC7 | BS1 | R9 | `broadcast-segment.routes.ts` — the six gates and their descriptions; the TSDoc gates; `docs/routes.txt`; `src/POLICIES.md` role table | CHANGED `__tests__/integration/broadcast-segment.integration.test.ts` — a Viewer lists, reads and counts; a Viewer's save, change and delete → `403 missing_permission` naming `contact:update`; an Editor saves, changes and deletes; an API key holding only `automation:*` is refused on all six. Run, unchanged: `src/tests/security/infrastructure/permission-route-matrix.security.test.ts` |
| BSC8 | BS5, BS7 | R4 | `broadcast-segment.repository.ts` (`countAudience` third count), `broadcast-segment.types.ts` (`SegmentAudienceCount.skippedInAutomation`), `broadcast-segment.serializer.ts`, `broadcast-segment.service.ts`, `broadcast-segment-count.cache.ts` (`parseCachedCount` requires it), `broadcast-segment.routes.ts` (description); `tooling/openapi/response-map/routes/app.ts` | CHANGED `__tests__/unit/broadcast-segment.repository.db.unit.test.ts` — `skipped_in_automation` is the open-run part of `can_receive_now`; CHANGED `__tests__/unit/broadcast-segment.serializer.unit.test.ts` — the field, `null` while counting; CHANGED `__tests__/integration/broadcast-segment-count-cache.integration.test.ts` — the field is cached and an older payload without it reads as a miss |
| BSC9 | — | each | `broadcast-segment.overview.md` | none (documentation) |

---

### 2.C Broadcast recipients — `broadcast/broadcast-recipient/` — confirmed 2026-12-09

#### 2.C.1 Decisions

| # | Decision |
| --- | --- |
| BR1 | **The skip is recorded at the build** — your call (AU-D10). Today a `now` or `scheduled` build takes up to 500 contacts a piece that match the tree and whose chat is open now (`listAudiencePiece`, `broadcast-recipient.repository.ts:316-360`), inserts each as `waiting` (`insertWaiting`, :369) and saves message 1; nothing reads open runs (B §3.1). After: when the broadcast's `skip_in_automation` is on, a matched contact holding an open run gets a recipient row `skipped` with reason `in_automation` and no message (new `insertSkipped` — the same once-per-person `ON CONFLICT DO NOTHING`); she counts in `matched` and `skipped`, so the totals match the preview's `skipped_in_automation` (BS5). With the flag off: today's behaviour. Other option: leave her out of the build with one `NOT EXISTS` — smaller, but she vanishes from every number (B §7 Q4 option B). |
| BR2 | **No send-time check** — your call (AU-D10). Someone who starts a run after her row was built still gets the message: the sending lane never reads open runs (BC6) and belongs to the other developer. Other option: a send-time re-check in the lane — a separate change by its owner (B §7 Q2 option B). |
| BR3 | **The piece mechanics stay** (B §4). The once-per-person key `(organization_id, broadcast_id, contact_id, broadcast_started_at)`, the 500-contact piece (`BROADCAST_AUDIENCE_PIECE_SIZE`, `broadcast-recipient.constants.ts:53`), the cursor (the last contact of the piece, either kind), `isLastPiece` (`broadcast-recipient.service.ts:280`) and the lane wake when `createdCount > skippedCount` (`workers/broadcast-audience.processor.ts:82`) are unchanged; `createdCount` and `skippedCount` both count the new skipped rows. |
| BR4 | **`hasOpenRun` and the chat-opened hold keep their behaviour** — your call (AU-D11, BRIEF.md:35). Today `hasOpenRun` (`broadcast-recipient.repository.ts:266-284`) reads `app.automation_run_open_keys` for one contact, and `handleChatOpened` returns early while she holds one (`broadcast-recipient.service.ts:396`, oxak BC17). After: `hasOpenRun` is rewritten on the shared fragment `contactHoldsOpenRunSql` (`src/domains/app/sub-domains/contact/contact-open-run.repository.ts`, new in R2) — one definition of "holds an open run" for the list, the condition, the count and the build, with the same answer ("read, don't rebuild" — BRIEF.md:35). |

The strict re-read of the stored tree (BS4, 2.B) and its outcomes (BC5, 2.A) land in this folder too: a build piece
whose tree no longer parses, or names a property that is gone, cancels the broadcast `audience_invalid` (a gone
automation keeps `automation_gone`); the chat-opened hook passes over such a broadcast and tries the next. Today both
use the stored column as it is (`broadcast-recipient.service.ts:208, 248`; A §0.9).

#### 2.C.2 Open questions

None.

#### 2.C.3 Tables and relations

`app.broadcast_recipients` — no DDL. The `reason` column (`varchar(30)`) is checked only by the shape
`^[a-z][a-z_]{0,29}$` and by "a reason exactly with `skipped` and `failed`" (`broadcast-recipient.schema.ts:80,
125-130`), so `in_automation` fits as it is; only `BROADCAST_RECIPIENT_REASONS` gains it
(`broadcast-recipient.constants.ts:32-41`).

| | Before | After |
| --- | --- | --- |
| Statuses | `waiting` · `sent` · `skipped` · `failed` · `unknown` | unchanged |
| Own reasons | `recent_broadcast`, `owner_chat`, `window_closed`, `opted_out`, `contact_excluded`, `broadcast_cancelled`, `plan_feature_off`, `contact_deleted` | + `in_automation` |

The build reads the locked broadcast through `BroadcastRecipientParentRow` / `PARENT_COLUMNS`
(`broadcast-recipient.repository.ts:31-64`), which gains `skip_in_automation`; `listAudiencePiece` selects one more
column, `is_in_automation` (the open-run fragment), with no change to its WHERE — so the chat-opened hook's `limit 1`
match is unaffected (B §4). One extra unlocked read of the open-run keys inside the piece's unit of work; no new lock,
no new index (B §4, §8 A11). Foreign keys and row-level security unchanged (2.3).

#### 2.C.4 Permissions

No route. The build runs in the `broadcast-audience` job on `instagram-database-tasks`, in the job's organization
scope (B §3.1).

#### 2.C.5 Common to every route

No route.

#### 2.C.6 Objects returned

None of its own: recipients are never listed by a route (`broadcast-recipient.schema.ts:37`); they surface through the
Broadcast's `numbers.matched` and `numbers.skipped` (2.A.6) and the "broadcast done" notice (`{sent} sent, {skipped}
skipped, {replies} replies` — `src/domains/app/sub-domains/broadcast/workers/broadcast-end.processor.ts:83-118`, text unchanged).

#### 2.C.7 Routes

None.

#### 2.C.8 Request details

None; the `broadcast-audience` job payload is unchanged.

#### 2.C.9 Errors

No route. In the background (WC-1): a tree that no longer reads, or a gone property → the broadcast is cancelled
`audience_invalid`; a gone automation → `automation_gone` (as today); a piece that throws is re-run by the resume duty
after 120 seconds (`RESUME_SWEEPS_ENABLED`), as today.

#### 2.C.10 Rules worth knowing

- **The broadcast sending lane (`instagram-sending/`) is never changed** — not its service, its re-checks, its pacing
  nor its numbers (BC6, BRIEF.md:36, AU-D10). Nothing in this folder imports it
  (`src/domains/app/sub-domains/broadcast/__tests__/unit/broadcast-channel-seam.policy.unit.test.ts`, oxak BC18), and
  the repair duties that live there
  (`src/domains/app/sub-domains/instagram-sending/workers/instagram-send-repair-duties.processor.ts`) are not edited.
- How the skip meets the existing hold (B §3.4):

| Case | Today | After |
| --- | --- | --- |
| `now` / `scheduled`, she is in a run at the build | a `waiting` row; the lane sends it mid-run | flag on: `skipped · in_automation`, never sent; flag off: as today |
| `now` / `scheduled`, she starts a run after her row was built | the lane sends it mid-run | unchanged (BR2) |
| `when_chat_opens`, she is in a run when her chat opens | held until her runs end (oxak BC17) | unchanged, whatever the flag (BC3) |

- A run that starts while a piece is read is seen or not (read committed) — acceptable for a snapshot (B §4).

#### 2.C.11 Code changes

Tests are the row's own files (AU-D5); each is run only after you say yes.

| # | Lands | Row | Files and change | Tests |
| --- | --- | --- | --- | --- |
| BRC1 | BS4, BC5 | R1 | `broadcast-recipient.service.ts` (`buildAudiencePiece`, `handleChatOpened`), `broadcast-recipient.repository.ts` (`listAudiencePiece({ where, … })`) — the audience SQL from the condition service; the strict re-read; the cancel `audience_invalid`; the hook passes over an unreadable tree (warning log) | CHANGED `__tests__/unit/broadcast-audience.processor.db.unit.test.ts` — a stored tree that fails the parse cancels the broadcast `audience_invalid`; CHANGED `__tests__/unit/broadcast-recipient.service.db.unit.test.ts` — the hook passes over a broadcast with an unreadable tree and matches the next one |
| BRC2 | BR1, BR3, BR4 | R4 | `broadcast-recipient.repository.ts` (`BroadcastRecipientParentRow` / `PARENT_COLUMNS` + `skip_in_automation`; `listAudiencePiece` selects `is_in_automation`; new `insertSkipped`; `hasOpenRun` on the fragment), `broadcast-recipient.service.ts` (the split and the numbers), `broadcast-recipient.constants.ts` (`in_automation` in `BROADCAST_RECIPIENT_REASONS`), `broadcast-recipient.types.ts` | CHANGED `__tests__/unit/broadcast-audience.processor.db.unit.test.ts` — a `now` build: the contact with an open run → `skipped · in_automation`, no outgoing message, counted in `matched` and `skipped`; flag `false` → `waiting`; a `scheduled` build alike; CHANGED `__tests__/unit/broadcast-recipient.repository.db.unit.test.ts` — `insertSkipped` once per person (a re-run piece adds nothing), `listAudiencePiece` returns `is_in_automation`, `hasOpenRun` on the fragment; CHANGED `__tests__/unit/broadcast-recipient.service.db.unit.test.ts` — the `when_chat_opens` hold is the same with the flag `true` and `false`. Offered as run, unchanged (you may strike it): `src/domains/app/sub-domains/broadcast/__tests__/unit/broadcast-duties.db.unit.test.ts` — today's pin of the oxak BC17 hold (:397) |
| BRC3 | — | R1, R4 | `broadcast-recipient.overview.md`; the `buildAudiencePiece` TSDoc remarks | none (documentation) |
