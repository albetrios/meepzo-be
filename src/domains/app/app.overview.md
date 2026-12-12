`src/domains/app/`

# App

## Purpose

The Instagram automation product: a team organization connects its Instagram professional account, builds
automations that answer comments, direct messages and story replies, and keeps the contacts those
conversations create. Every table lives in the Postgres schema `app` and every route under `/api/v1/app`
(decision D1 of the launch iteration `launch-2026-11-20-ujai`).

What it owns today: the routes plugin (`app.routes.ts`, mounted by `src/routes.ts`), the container
(`app.container.ts`, decorated as `app.appDomain` by `domain-containers.plugin.ts`), the seed module
(`seed/index.ts`, registered in `SEED_MODULES`), the permission codes (`app.permissions.ts`), the schema
`app` (`appSchema` in `src/infrastructure/database/pg-schemas.ts`, created by
`migrations/20261121050908_app_schema.sql`), the channel connection (feat-instagram-dm-sending routes
1–5, 40 and 42 — start, callback, reconnect, pick, list, one, disconnect business — and Meta's PUBLIC
deauthorize and data-deletion callbacks, routes 16–17, since ROUTE row R9; the tables
`app.channel_connections`, `app.channel_connection_tokens` and `app.channel_connection_usages`), the channel
account (routes 6–10 — list, one, disconnect, pause, resume — the capability list and the
one feature check; the table `app.channel_accounts`, ROUTE row R5) and the Instagram account (its settings, pickers
and the per-organization erase Meta's callbacks and the organization delete share; the
launch's connect route 1 retired with Instagram Login, RC-6; the tables `app.instagram_accounts` and
`app.instagram_account_settings` — the channel and Instagram tables created by
`migrations/20261121064529_app_instagram_account.sql` — and
`app.instagram_media`, created by `migrations/20261121094404_app_instagram_media.sql`), the contacts
(launch routes 9 and 10, now routes 18–23 of the DM-sending iteration; the tables `app.contacts`, `app.contact_activities`, `app.contact_tag_counts` and, nested in `contact/contact-tag-event/` since ROUTE R11, `app.contact_tag_events`, in `migrations/20261121094503_app_contacts.sql`), the
automations (routes 11–15 and the 15-minute "next post" expiry; the table `app.automations`, created by
`migrations/20261121150135_app_automations.sql`) and the Instagram webhook — Meta's subscription check
and delivery receiver (routes 60–61 since feat-instagram-dm-sending R17) and its stored events (route 62; split by day, dropped after 8 days by the partition upkeep; the table
`app.instagram_webhook_events`, created by `migrations/20261121094626_app_instagram_webhook_events.sql`).
The paragraph above is the launch's starting point; the later iterations (`iterations/`) added the broadcasts, the paced sender, the team inbox and saved replies, the comment and mention inboxes, the insights and analytics, and moved some routes — the sub-domains table below and the map in [`src/domains/CLAUDE.md`](src/domains/CLAUDE.md) are current; [`docs/routes.txt`](docs/routes.txt) lists every route.

What it does not own: organizations, members, roles and the permission catalog (tenancy — the app
codes and the locked Editor and Viewer roles are seeded there), in-app notifications and email (notify, mail
outbox) and the audit log (audit). The one Meta client lives in the channel connection's adapter folder
(`src/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.ts` — the only code that
calls Meta, and the only code that decrypts a Meta token).

## Key invariants

- **One schema, granted like every other domain schema**: `app` is owned by `meepzo_be_owner` and gives
  `meepzo_be_app` and `meepzo_be_maintenance` USAGE plus the same default table privileges (and, for the
  maintenance role, default sequence privileges) as `auth`, `tenancy`, `billing`, `notify`, `audit` and
  `upload` — `migrations/20261121050908_app_schema.sql`. The schema `app` is not the `app.*` session
  settings (`app.current_organization_public_id`, …); those are GUCs, a separate namespace.
- **One mount point**: `src/routes.ts` registers `appRoutesPlugin` under `/api/v1/app`; each sub-domain's
  routes register under it (`__tests__/unit/app.domain-wiring.unit.test.ts`).
- **Seeded after tenancy**: the seed module depends on `tenancy`, so organizations exist before any app row
  (`src/tests/unit/scripts/seed/modules.unit.test.ts`); it has no reference data — the app codes and the
  Editor and Viewer roles are tenancy's. Bulk: each demo team organization gets a connected Instagram account, a fake
  `encryptFieldSecret` token, the default settings and three stored posts, then contacts of that
  account, then its automations (every trigger and scope), then that account's demo webhook events
  (every kind and status).
- **Team-only, organization from the token** (K1): every signed-in route takes the active organization
  from the token's `org` claim; on a personal organization a write answers `422` and a read
  `404 team_organization_required`, after the permission gate's `403`. Meta's two callbacks (routes
  7–8) are PUBLIC and carry no organization: Meta's form-encoded `signed_request` proves the caller,
  and the organizations come from a resolver, each changed in its own `VERIFIED` scope (IA6, IA18).
- **Forced RLS on every table** (K5): `organization_id` → organizations `ON DELETE CASCADE`, RLS enabled
  and forced, an organization policy with `USING` and `WITH CHECK` (listed in `EXPECTED_FORCE_RLS_TABLES`).
  The Instagram token table alone has no retention sweep arm (IA5).
- **Background work in the `instagram` worker family** (WH5): Instagram webhook event processing (one
  job per account, provider-pausable, `WORKER_CONCURRENCY_INSTAGRAM`) with its every-minute
  stuck-event pick-up on the same queue. The automation timers run in the `retention` family (AU6): the
  "next post" expiry every 15 minutes, the 7-day wait cancel every hour and the hourly deleted-automation
  purge (:47, WC-47, P92).
- **The hourly plain-table clean-up** (`workers/app-table-clean-up.*`, feat-instagram-dm-sending
  WC-53, WC-54, WC-62, R50, P92) — job `clean-up-app-tables` on the partition upkeep's queue at :07 (no
  pool place added): the unused file links of automations due for purge, deleted broadcasts and
  segments after 90 days, recipients and ended stops after 90 days, tag events after 8 days, month
  counts after 13 months; each table within its share of the 10-minute budget and its cap, with the
  `retention_cleanup_oldest_overdue_seconds` gauge (`runTimeBudgetedCleanUp`). Contacts are never
  removed by age.
- **The shared partition upkeep** (`workers/app-partition-upkeep.*`, feat-instagram-dm-sending WC-55,
  R49, P410) — the domain's one root `workers/` folder, family `retention`: the sixteen time-split
  tables (webhook events and keys, send attempts by day; messages and broadcast recipients by week;
  comment logs, conversation messages, comments, mentions, analytics day counts, insight snapshots,
  story insights, run events and runs by month) get their parts 14 days ahead (daily at 02:23 UTC and
  at worker start) and lose the expired ones every hour, through `app.fn_manage_time_partitions`
  (SECURITY DEFINER, the maintenance role only, `MAINTENANCE_SCOPE.APP_PARTITION_UPKEEP`); an alert
  on fewer than 7 ready days, any DEFAULT-part row, a runs part held by an open run, or a part over a
  day late. It replaces the launch's daily webhook-event, run and comment-log batch deletes. With
  `SCALED_SWEEPS_ENABLED` (fix-dm-engine-hardening R16 — AW1, AW2, AW4, WC-16, WC-18) the parts are
  made 60 days ahead, each part is made or dropped in its own short commit (a webhook insert waits for
  at most one), and the recipients' parts are dropped 98 days after their week (their batch delete
  stops); with the flag off the recipients' parts are made but the hourly batch delete keeps them 90
  days. Whatever the flags the hourly clean-up also clears the masked webhook payloads 72 h after
  processing (WC-17) and removes held echoes after 15 minutes, finished bulk actions and decided token
  checks after 90 days (WC-23) — rows a flag wrote while on still expire after it is turned off.
- **A read-only plan stops go-live and the broadcast send only** (P10, change-plan-gates RG3): the
  two routes declare `read_only` in `config.planGate`, and the one route hook in `src/routes.ts` puts
  the entitlement module's plan guard (`403 organization_read_only`) first on them; every other app
  write declares its own plan gate or open reason and stays open to a read-only organization.
- **The channel connection's token stays ciphertext** outside the Meta client (IA5, MC9) — pinned by
  `sub-domains/channel-connection/__tests__/unit/channel-connection-token-isolation.policy.unit.test.ts`.
- **A deleted organization's Instagram account is erased at once** (D54): tenancy's organization
  delete calls `InstagramAccountErasureService.eraseForOrganizationOffboarding` through its
  offboarding port before the soft delete — unsubscribed (best effort), revoked, token, profile and
  stored posts erased; the rest of its rows wait for the purge.
- **A contact's erase reaches every copy in one transaction** (CT8): the container hands the contact
  service a list of `ContactErasureStep`s other sub-domains register (sub-domain 3's, with its build),
  so contacts never import the sub-domains built after them. An automation's delete cancels its open
  runs the same way (AU12): the container hands the automation service a list of
  `AutomationOpenRunCancelStep`s. The run engine (`automation/automation-run/`) registers one step
  in each list; the contacts list's automation filter reaches the automation service through a third
  hook (`ContactAutomationFilterResolver`, CT5).
- **The inbox reaches the condition language and the contact detail through ports** (feat-audience
  AU-A9): the app-root `app-contact-inbox.repository.ts` holds the join-only reads of the
  conversation tables — `has_unread` / `is_unread` and `assignee`, correlated to `app.contacts`,
  and `countContactMessagesSent`, the detail's `counts.messages_sent` (automation, broadcast and
  team replies that reached `sent`, the Instagram app's included — CT10, AU-A13); the container
  hands the fragments to the condition service as its `inbox` port, the count to the contact
  service (`messagesSentCounter`) and the caller's membership lookup (`callerMembershipResolver`),
  so `contact/` and `broadcast/` import no `instagram-*` folder.
- **The rules every sub-domain follows** are fixed by the route review (`plans/routes-final.md`, rules
  K1–K10) and become invariants of this file as each sub-domain is built.

## Sub-domains

In build order (`iterations/launch-2026-11-20-ujai/plans/routes-final.md`):

| Sub-domain | Purpose |
| --- | --- |
| [channel-connection](src/domains/app/sub-domains/channel-connection/channel-connection.overview.md) | One provider login of an organization for one business (Meta Unified Login): the Meta adapter (`channel-connection-meta/` — the one Meta client, the login calls, the usage headers, the signature checks), the one-use login state, and Meta's usage kept per connection with its Redis copy (DM-sending iteration, ROUTE row R2; the tables and routes land in R3); Meta's PUBLIC deauthorize and data-deletion callbacks (routes 16–17, matched by account then business — ROUTE row R9). |
| [channel-account](src/domains/app/sub-domains/channel-account/channel-account.overview.md) | One connected inbox of an organization, whatever its channel (`app.channel_accounts`, `cha_`): its status, pause, suspend, plan stop and automation switch; routes 6–10; the capability list and the one feature check (CA11); the channel connection's account port (DM-sending iteration, ROUTE row R5). |
| [instagram-analytics](src/domains/app/sub-domains/instagram-analytics/instagram-analytics.overview.md) | Our own numbers of each Instagram account per day of its organization's time zone (`app.instagram_analytics_day_counts`, per automation, broadcast and post, kept 13 months): routes 182–184, the adds in the source commits through `AnalyticsDayCountPort` and the one-time fill (feat-instagram-insights ROUTE rows R1, R4, R6, R7). |
| [instagram-account](src/domains/app/sub-domains/instagram-account/instagram-account.overview.md) | The organization's one connected Instagram account and its encrypted token (connect, read, disconnect), the account tasks (set-up, subscription check, starter questions) and the reconnect notice; nested `instagram-account-settings` (the automation switch and public reply safety, changed by route 3) and `instagram-media` (the post and story pickers, read live on the account's Meta pace — routes 13–14 — and the stored posts `app.instagram_media`), `instagram-comment` (the comment inbox `app.instagram_comments`, routes 175–179, the unconfirmed reply's settle duty), `instagram-mention` (the @mentions `app.instagram_mentions`, routes 180–181, the `mention` trigger, the text re-read duty) and `instagram-insight` (Meta's numbers `app.instagram_insight_snapshots`, the daily snapshot with its missed-day catch-up, routes 185–187; nested `instagram-story-insight`, route 188); Meta's callbacks' per-organization erase. |
| [contact](src/domains/app/sub-domains/contact/contact.overview.md) | The people who interacted with each channel account (routes 18–23: list per account, open, the team's note / tags / pause, the bulk action, the tag list with counts, erase), written only through the contact service; activity times in `contact_activities` (S5), tag counts in `contact_tag_counts` (S7); every tag change an event in `contact_tag_events` (nested `contact-tag-event`, 3.B), written in its commit; the erase anonymises in place and the erase and pause run the registered steps. |
| [automation](src/domains/app/sub-domains/automation/automation.overview.md) | Automations shared by every channel (`app.automations`, keyed by `channel_account_id` — DM-sending iteration § 4, ROUTE row R13): one account's list, drafts, read, content saves, go-live with every check answered together, pause, duplicate, keyword test and delete (routes 27–35); the all-time counts in 16 slots (`app.automation_counts`) and the "Reply like a person" pacing (`app.automation_reply_states`); "next post" linking for event processing (no end date) and the daily deleted-automation purge; nested `automation-run` (runs, run events, comment logs and the run engine whose entry points event processing calls — no routes; rebuilt at R14) and nested `automation-backfill` (past-comments reads, `app.automation_backfills`, routes 38–39 — R15; the read job at R41). |
| [broadcast](src/domains/app/sub-domains/broadcast/broadcast.overview.md) | Broadcasts shared by every channel, built one ROUTE row at a time: nested `broadcast-segment` (saved audiences of one account, `app.segments`, `seg_`; routes 77–82 — list, save, open, change, delete, the audience count; PRO through the `segments` switch — ROUTE row R21); the broadcast at the folder root (`app.broadcasts`, `brc_`; routes 70–76 — list, draft, open, edit, delete, send, cancel; PRO through the `broadcasts` switch; the send's copy of the audience; the messages' `broadcast_id` key — ROUTE row R22); nested `broadcast-recipient` (`app.broadcast_recipients`, no routes — the audience piece, each message's result through the channel's port, the skips and her reply — ROUTE row R23); its duties (R47) to come. Since feat-audience R4 a broadcast's `skip_in_automation` (default on) records a contact who holds an open run at a `now` or `scheduled` audience build as `skipped` · `in_automation`, and the audience count's `skipped_in_automation` previews how many. |
| [instagram-conversation](src/domains/app/sub-domains/instagram-conversation/instagram-conversation.overview.md) | The team inbox (feat-instagram-inbox): one conversation per contact (`app.instagram_conversations`, `igcv_`, R2), every message both ways (nested `instagram-conversation-message`, split by month, R3), the team's notes (nested `instagram-conversation-note`, R4); routes 155–162 — the list, counts, the changes poll, one conversation, its change, take, release, mark read (R7); routes 163–166 — typing, the thread, the team reply sent directly, a reaction (R8); routes 167–169 — the notes (R9). |
| [saved-reply](src/domains/app/sub-domains/saved-reply/saved-reply.overview.md) | The organization's reusable reply texts shared across channels (`app.saved_replies`, `svr_`, R5); routes 170–174 — list, add, open, change, delete — and route 165's `saved_reply_id` (R10). |
| [tracked-link](src/domains/app/sub-domains/tracked-link/tracked-link.overview.md) | The owner's DM links, counted (`app.tracked_links` + monthly `app.tracked_link_clicks`, A4 R1); the public redirect `GET /l/:tracked_link_code` (302, R2) and the URL swap at send (R3). |
| [instagram-webhook](src/domains/app/sub-domains/instagram-webhook/instagram-webhook.overview.md) | Meta's Instagram webhook: the receiver at the folder root — the subscription check (route 60, verify token) and the delivery (route 61, `X-Hub-Signature-256` with the Meta app secret, at Meta's per-object path `/social/channel-connections/meta/webhooks/instagram`, each event saved once before the answer, save-only — ROUTE row R17) — and nested `instagram-webhook-event` — the day-split events and their key table, their list (route 62, masked payload) and the clean-up — and event processing (one account's events at a time, in order, through contacts and the run engine; the every-minute stuck-event pick-up). |
| [instagram-sending](src/domains/app/sub-domains/instagram-sending/instagram-sending.overview.md) | The paced sender (DM-sending iteration § 6). ROUTE row R18 built its folder root: four lanes per account and their stops (`app.instagram_send_lanes`, `app.instagram_send_stops`), gate 2's minute counts, the organization's month count in 16 slots (`app.message_month_counts`, shared) and an account's day counts, the tenantless global sending row (`app.sending_states`, maintenance scope `SENDING_STATE` — the environment id, the settings versions, Meta's app-level usage), routes 63–64 (sending status, DM meter), the sending settings file, and the lane steps of the connection, the channel account and route 12. ROUTE row R19 added the messages and attempts (`instagram-outgoing-message/`, Instagram's `ChannelSendingPort`); ROUTE row R20 the message files' Meta ids (`instagram-attachment/`, `app.instagram_attachments` — one upload per account and file) and `InstagramSendAccessService`, the one read before every Meta call (the pace from the connection's usage). Queues and workers come with later rows. |

## Patterns used

This domain implements the contracts documented in [src/PATTERNS.md](src/PATTERNS.md):

- [`tenant-isolation`](src/PATTERNS.md#tenant-isolation) / [`rls-context`](src/PATTERNS.md#rls-context) —
  every `app` table is organization-scoped with forced row-level security, reached only inside a
  database context; lookups before the organization is known go through narrow SECURITY DEFINER
  resolvers, then the organization's `VERIFIED` scope (IA6).
- [`idempotency`](src/PATTERNS.md#idempotency) — signed-in writes that create (route 1, connect; route
  12, create an automation) require `X-Idempotency-Key`.
- [`audit-emission`](src/PATTERNS.md#audit-emission) — `app.<resource>.<verb>` audit actions
  (`app.channel_connection.connect`, `.disconnect`, `app.channel_account.connect`, `.disconnect`,
  `.pause`, `.resume`,
  `app.channel_connection.deauthorize`, `app.channel_connection.data_deletion` — anonymous actor,
  `metadata.source = 'meta'` — `app.instagram_account_settings.update`, `app.contact.delete`,
  `app.automation.create`, `app.automation.update`, `app.automation.delete`).

## Cross-domain flows

- [`instagram-account-connect-flow`](src/FLOWS.md#instagram-account-connect-flow) — connect an Instagram
  account across `app` (the account, its token and settings), `tenancy` (the permission gate and the
  team check), `audit`, and the Instagram client.
- [`instagram-account-health-flow`](src/FLOWS.md#instagram-account-health-flow) — the daily account
  check and the reconnect notice across `app` (the account, its token, the two workers), `tenancy`
  (the recipients, the organization's language), `notify` (the in-app notification and its email,
  through the mail outbox) and the Instagram client. The worker process builds this domain's
  container too (`createDomainContainers` → `appDomain`).
- [`instagram-meta-callback-flow`](src/FLOWS.md#instagram-meta-callback-flow) — Meta's deauthorize
  and data-deletion callbacks across `app` (the accounts, their connection's token, their stored posts, in
  every organization the account or business resolver names) and `audit` (an anonymous entry per organization changed).
- [`instagram-comment-automation-flow`](src/FLOWS.md#instagram-comment-automation-flow) — a comment
  runs its automation across the sub-domains (webhook event → contact → run engine → Instagram
  client), proven end to end by `__tests__/e2e/instagram-comment-flow.e2e.test.ts`; on a dead token
  it leads into the account health flow (`notify`). What goes wrong or changes under a run — an event
  that ends failed, a step turned off, an automation deleted — is proven by
  `__tests__/e2e/instagram-engine-recovery.e2e.test.ts`.
- [`instagram-next-post-flow`](src/FLOWS.md#instagram-next-post-flow) — a waiting "next post"
  automation links to the first post commented on in its window and answers that same comment, or
  expires: the automation service, event processing, the stored posts, the run engine and the
  15-minute expiry worker, proven end to end by `__tests__/e2e/instagram-next-post-flow.e2e.test.ts`.
- [`instagram-retention-erasure-flow`](src/FLOWS.md#instagram-retention-erasure-flow) — how the data
  leaves: this domain's clean-up timers, a contact delete reaching every copy, Meta's data deletion,
  and the organization purge (`tenancy`) that cascades every `app` row; proved end to end by
  `__tests__/e2e/instagram-retention-erasure.e2e.test.ts`.
- [`instagram-message-flow`](src/FLOWS.md#instagram-message-flow) — a DM, a story reply or a button
  click, from Meta's delivery to the run's last message: event processing, the contact, the run
  engine and the Instagram client, proven end to end by
  `__tests__/e2e/instagram-message-flow.e2e.test.ts`.
- [`instagram-team-inbox-flow`](src/FLOWS.md#instagram-team-inbox-flow) — a person's DMs and the team's work on
  her conversation: the intake, the conversation writers, the send core's result save, the inbox upkeep (a release
  wakes her held automation messages), the DM file copy (`upload`) and the inbox notices (`notify`).
- [`instagram-comment-and-mention-inbox-flow`](src/FLOWS.md#instagram-comment-and-mention-inbox-flow) — comments and
  @mentions stored for the team, the mention writer's contact and run, the team's public reply kept unconfirmed and
  settled, the mention text re-read, and the live reads on the account's Meta pace.
- [`instagram-insights-flow`](src/FLOWS.md#instagram-insights-flow) — the hourly snapshot sweep, the daily task with
  its missed-day catch-up, Meta's insights refusal recorded on the account, and the `story_insights` webhook.

Cross-domain reads and writes go through the other domain's service, passed into `createAppContainer`
as parameters — never its repository or schema.
