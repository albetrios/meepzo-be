# Domains — meepzo-be

Claude Code loads this file when it works in `src/domains/`. It holds sections moved out of the root [`CLAUDE.md`](../../CLAUDE.md), which keeps a pointer to each; the root rules apply here too.

## Domain Structure

Domains live under `src/domains/<domain>/`. Each domain has sub-domains with this layout:

### Canonical layout

```text
src/domains/<domain>/
  <domain>.routes.ts          # Route registration (FastifyPluginAsync)
  <domain>.container.ts       # DI container (repos → services); export services for routes/controllers
  events/                     # Optional: register<Domain>EventHandlers() aggregator
    index.ts
  seed/                       # Optional: present when this level owns tables (see Seeding)
    index.ts                  # Domain root: exports a DomainSeedModule (name + dependsOn)
    <domain>.reference.seed.ts  # Idempotent reference/bootstrap data
    <domain>.bulk.seed.ts     # Scaled rows for tables this level owns
    <domain>.faker.ts         # Level-specific faker generators
  __tests__/                  # Domain e2e, domain-level unit, domain factories (see Testing)
    <domain>.test.ts
    factories/                # Optional: cross-sub-domain test helpers (e.g. tenancy permission.factory)
    unit/
  sub-domains/                # Multi-resource domains only (omit for audit, upload)
    <sub-domain>/             # Top-level resource (sibling under sub-domains/)
      <sub-domain>.controller.ts
      <sub-domain>.service.ts
      <sub-domain>.repository.ts
      <sub-domain>.dto.ts
      <sub-domain>.validator.ts
      <sub-domain>.serializer.ts
      <sub-domain>.types.ts
      <sub-domain>.schema.ts  # When this resource owns tables
      seed/                   # Optional: present when this resource owns tables
        index.ts              # Sub-domain: exports a SeedContribution (parent composes it)
        <sub-domain>.reference.seed.ts
        <sub-domain>.bulk.seed.ts
        <sub-domain>.faker.ts
      __tests__/              # Sub-domain unit, nested e2e (see Testing)
        unit/                 # incl. events/ — leaf event-handler suites (never events/__tests__/)
        <sub-domain>.test.ts  # Optional: dedicated route suite (tenancy organization children)
      events/                 # Optional: types, handlers, *-emit.ts
      queues/                 # Optional: BullMQ enqueue helpers
      workers/                # Optional: BullMQ processors
      <nested-sub-domain>/    # Optional: aggregate child (lifecycle tied to parent)
        <nested-sub-domain>.controller.ts
        ...                   # Same layer files as parent sub-domain
        seed/                 # Optional: SeedContribution when this child owns tables
        __tests__/unit/       # Tests co-located on the nested resource
```

**Import path:** `@/domains/<domain>/sub-domains/<sub-domain>/...` or, for nested children, `@/domains/<domain>/sub-domains/<parent>/<nested>/...`.

Flat domains (`audit`, `upload`) keep layers at domain root (no `sub-domains/`). Bundled domains (`auth`, `user`) use `sub-domains/` for resources; domain root may also have `<domain>.controller.ts`, `<domain>.service.ts`, etc.

### Domain and sub-domain mapping

| Domain (folder) | Sub-domains (folders)                                                                                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **audit**       | (single domain, no sub-domains)                                                                                                                                                                                                                                                             |
| **auth**        | auth-method (email verification-code, oauth as services in auth-method/; verification-token/ nested persistence module — service/repository/schema, no routes), auth-session, auth-mfa, auth-mfa-session (Redis MFA challenge-ticket store shared by auth-mfa/auth-webauthn), auth-webauthn, auth-trusted-device (the 30-day trusted devices — service/repository/schema/dto/validator/serializer; its two `/auth/me/trusted-devices` routes are registered in `auth.routes.ts`, handlers in `handlers/auth-trusted-device.handlers.ts`) |
| **user**        | user-settings, user-notification-preferences, user-data-export, user-bug-report                                                                                                                                                                                                             |
| **tenancy**     | organization (organization-settings, organization-notification-policy, organization-api-key), membership (membership-invitation, membership-additional-roles), member-roles (member-role-permission), permission                                                                                                             |
| **billing**     | plan, subscription, stripe-webhook, entitlement (the plan's features and limits, overrides, the plan refusal)                                                                                                                                                                                                                                                          |
| **notify**      | notification, webhook (webhook-event, webhook-delivery)                                                                                                                                                                                                                                     |
| **upload**      | (single domain, no sub-domains)                                                                                                                                                                                                                                                             |
| **app**         | channel-connection (the provider login — DM-sending iteration `iterations/feat-instagram-dm-sending-2026-11-23-oxak/`; nested adapter folder `channel-connection-meta/` — the one Meta client, login calls, usage headers, signature checks, no table and no route; the one-use login state and Meta's usage per connection with its Redis copy at the folder root; the connection, its token and its usage tables, routes 1–5, 40, 42 from ROUTE row R3, Meta's PUBLIC deauthorize / data-deletion callbacks (routes 16–17, `channel-connection-meta-callback.*` at the folder root) from ROUTE row R9 — the token is a persistence part at the folder root, schema/repository/service, no routes), channel-account (the common account row `app.channel_accounts`, routes 6–10 — route 11 removed by change-flowdm-no-limits CAC5 — the capability list `CHANNEL_CAPABILITIES` and the one feature check, the channel connection's account port — ROUTE row R5; no nested sub-domains), instagram-account (instagram-account-settings, instagram-media, instagram-comment — the comment inbox `app.instagram_comments`, split by month, kept 90 days, routes 175–179, feat-instagram-engage ROUTE rows R1, R3, R5; workers: the unconfirmed public reply's settle — up to 3 replies reads within the hour, change-instagram-ux-polish R4; instagram-mention — @mentions `app.instagram_mentions`, split by month, kept 90 days, routes 180–181 and the `mention` trigger, feat-instagram-engage ROUTE rows R2, R4, R6; workers: the text re-read — up to 3 more reads at +15 min, +2 h, +24 h, change-instagram-ux-polish R3; instagram-insight — Meta's numbers `app.instagram_insight_snapshots`, split by month, kept 13 months, the daily snapshot (workers: with its missed-day catch-up of up to 7 ended days and Meta's insights refusal recorded on the account — change-instagram-ux-polish R2), routes 185–187, feat-instagram-insights ROUTE rows R2, R5, R8 (nested instagram-story-insight — the ended stories' numbers `app.instagram_story_insights`, the `story_insights` webhook, route 188, R3, R5, R9); the Instagram part of a channel account, 1:1 since ROUTE row R5; workers: the account tasks — setup, starter-question sync, the webhook subscription check — and the reconnect notice (the daily account check went when the channel connection's token check replaced it, R51)), instagram-analytics (our own numbers — `app.instagram_analytics_day_counts`, per account × day × automation × broadcast × post, split by month, kept 13 months, routes 182–184, the adds in the source commits through `AnalyticsDayCountPort` and the one-time fill — feat-instagram-insights ROUTE rows R1, R4, R6, R7), contact (contact-tag — `app.contact_tags`, one row per account and tag name with its colour, routes 3–5 (rename / recolour, merge, delete) and the tag list's rows, feat-notifications-links-tags-and-inbox ROUTE rows R4–R5; contact-tag-event — `app.contact_tag_events`, one row per tag change in its commit, no routes, ROUTE row R11; contact-bulk-action — `app.contact_bulk_actions`, the row a bulk action resumes from, schema/repository/types, no routes, fix-dm-engine-hardening R11; workers: the bulk action, its resume and the tag-count fold), automation (the shared automation at the folder root — routes 27–35, its counts and reply-state persistence parts, the deleted-automation purge worker, ROUTE row R13; automation-run — runs, run events, comment logs and the run engine, no routes; automation-backfill — past-comments reads `app.automation_backfills`, routes 38–39, ROUTE row R15, the read job at R41; workers: the 7-day wait cancel, run and comment-log retention), broadcast (the broadcast at the folder root — `app.broadcasts`, routes 70–76, the send, the messages' `broadcast_id` key, ROUTE row R22; broadcast-segment — saved audiences `app.segments`, routes 77–82, the audience count, ROUTE row R21; broadcast-recipient — who a broadcast goes to `app.broadcast_recipients`, no routes, the audience piece and each message's result through the channel's port, ROUTE row R23), instagram-conversation (the team inbox — feat-instagram-inbox `iterations/feat-instagram-inbox-2026-11-26-bcar/`: one conversation per contact `app.instagram_conversations` at the folder root, ROUTE row R2; nested instagram-conversation-message — every message both ways `app.instagram_conversation_messages`, split by month, kept a year, ROUTE row R3; its writers (the intake, the result save) and routes 163–166 (the thread, the direct team reply, reactions, typing), ROUTE row R8; the inbox upkeep duty and the file copy task, ROUTE row R11; nested instagram-conversation-note — the team's notes `app.instagram_conversation_notes`, ROUTE row R4; routes 155–162 at the folder root, ROUTE row R7; routes 163–166 in the message folder, ROUTE row R8; routes 167–169 in the note folder, ROUTE row R9), automation-outcome (every automation outcome by reason `app.automation_outcome_day_counts`, split by month, kept 13 months, added through the analytics day-count seam, and the contact / comment lookups served by the contact and instagram-comment routes — a sibling of automation, not nested, so automation stays channel-neutral (AUC13); feat-automation-health ROUTE row R1), health-problem (one problem episode per row `app.health_problems` — opened, refreshed and resolved by the five-minute health evaluation from recorded facts — the automations' health fields, one alert per episode, routes 3–4 and the `health` of routes 5–6, feat-automation-health ROUTE row R2; workers: the sweep and the per-organization evaluation task), saved-reply (the organization's reusable reply texts `app.saved_replies`, shared across channels — feat-instagram-inbox ROUTE row R5; routes 170–174 and route 165's `saved_reply_id` — R10), instagram-webhook (instagram-webhook-event — the day-split events and their key table, route 62; the receiver — routes 60–61 at Meta's per-object path `/social/channel-connections/meta/webhooks/instagram`, save-only, ROUTE row R17 — and event processing with the stuck-event pick-up at the folder root, intake per kind from R38), instagram-sending (the paced sender — ROUTE row R18 built the folder root: the lanes, stops, minute / month / day counts, the tenantless `app.sending_states` row (maintenance scope `SENDING_STATE`), routes 63–64, the sending settings file `instagram-sending.constants.ts`; nested instagram-outgoing-message — `app.instagram_outgoing_messages` (was `app.instagram_messages`, renamed by feat-instagram-inbox R1, I-D21; automation and broadcast sends) split by week, `app.instagram_send_attempts` split by day, Instagram's `ChannelSendingPort`, the claim and the one result save, the failed-message summary and retry behind routes 25–26 / 36–37, no routes of its own, ROUTE row R19 — and instagram-attachment — `app.instagram_attachments`, Meta's id for a message file once per account and upload (the upload by public id only), no routes, ROUTE row R20; the root's `InstagramSendAccessService` is the one read before every Meta call, R20; the send core — `InstagramSendCoreService` behind the lane-turn and fast tickets, `InstagramSendGateService` for the gates and the month, the error groups in `instagram-send-error.util.ts` — ROUTE row R42; the slow and reply lanes' rules `InstagramSlowLaneRules` / `InstagramReplyLaneRules`, the last-moment composer `InstagramSendComposeService` and the pace arithmetic `instagram-send-pace.util.ts` — ROUTE row R43; the fast lane's rules `InstagramFastLaneRules` — ROUTE row R44) — Instagram automation, landing one ROUTE row at a time (`iterations/launch-2026-11-20-ujai/`) |

**Permission resolution** (tenancy domain, not under `shared/`):

- `src/domains/tenancy/sub-domains/permission/authorization.service.ts` — resolve user organization permissions (Redis-cached)
- `src/domains/tenancy/sub-domains/permission/permission-cache.service.ts` — Redis cache helpers for permission sets

### File naming

- Domain/sub-domain folders: **singular** or **kebab-case** for multi-word (`member-roles`, `membership-invitation`).
- Files inside a sub-domain: **singular** for the main resource (`user.service.ts`, `organization.repository.ts`).
- Controllers export: `create<Resource>Controller(service)` or `create<Resource>Controller(container)` when multiple sub-domain services are wired.
- Always prefix sub-domain directories with parent domain name.

### Sub-domain nesting (sub-domains may contain sub-domains)

A **top-level sub-domain** is a direct child of `sub-domains/<name>/`. A **nested sub-domain** is a folder inside a parent sub-domain when the child’s lifecycle is tied to the parent aggregate.

| Rule                                                                                      | Example                                                                             |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Sibling resources** live under `sub-domains/` only                                      | `sub-domains/plan/`, `sub-domains/subscription/`                                    |
| **Nested sub-domains** live inside the parent sub-domain folder                           | `sub-domains/webhook/webhook-event/`                                                |
| **Organization children** nest under `organization/`                                      | `sub-domains/organization/organization-api-key/`, `organization-settings/`          |
| **Membership / member-roles children** nest under parent                                  | `sub-domains/membership/membership-invitation/`, `member-roles/member-role-permission/` |
| **Prefix** multi-word names with domain/resource name                                     | `organization-settings`, `membership-invitation`, `webhook-event`                       |
| **Implementation modules** (not separate API resources) stay as services in parent folder | `auth-method/email-login.service.ts`, `oauth/` under `auth-method/`                 |
| Prefer depth ≤ 4 under `domains/<domain>/` for new work                                   | Flatten if a nested folder has no distinct routes or tests                          |

Nested resources use the **same layer files** (controller, service, repository, validator, serializer, dto, types, schema) and the **same optional** `events/`, `queues/`, `workers/`, `__tests__/` as top-level sub-domains.

See **`docs/reference/architecture/domains-and-public-api-design.md`** for route strategies, tests, and examples.

## Queue Infrastructure — Domain-Owned Jobs and Processors

Adding or changing a queue, worker, cron or sweep: follow **[`docs/reference/runtime/queue-and-worker-rules.md`](../../docs/reference/runtime/queue-and-worker-rules.md)** — every rule (registration, job data, enqueue after commit, job identity and deduplication, lost-enqueue sweeps, provider outage pause, failure choice, database contexts, scheduler, capacity, tests) with the test that enforces it (rule: `agent-os/rules/be-queue-worker-conventions.mdc`; procedure: **be-workers-events**).

- **Infrastructure only**: Connection (Redis), **scheduler** (repeatable retention cron registry), **bootstrap** that registers schedulers and starts each worker.
- **Jobs and processors**: Live in **respective domains only** — never in `common` or `shared`.
- Layout:
  - `infrastructure/queue/`: `connection.ts`, `health.ts`, `scheduler.ts` (all `upsertJobScheduler` calls for retention), `dlq/dead-letter.ts` (per-queue `<name>-dlq` + final-failure Sentry), `worker-runtime/` (worker options + lifecycle), `bootstrap.ts`
  - `domains/<domain>/<sub-domain>/queues/*`: Queue definition + enqueue helpers
  - `domains/<domain>/<sub-domain>/workers/*`: BullMQ processor(s)
- **No** `infrastructure/queue/processors/` — processors live in domains.

## Domain events (in-process) vs BullMQ workers

These are **not** the same:

- **Event bus** (`src/core/events/event-bus.ts`): in-process, runs in the API process immediately after a successful service write. Handlers enqueue side effects and **must not** fail the HTTP request.
- **BullMQ workers** (`src/infrastructure/queue/bootstrap.ts`, `pnpm dev:worker`): async, durable jobs in Redis processed in a separate worker process (retries, DLQ).

Typical flow: `service` → `eventBus.emit` → handler → `recordOutboxEmail()` (+ `dispatchOutboxEmail()` on commit) → mail worker. Worker/runtime paths (no request transaction) call `recordOutboxEmail()` + `dispatchOutboxEmail()` directly.

- **Registration (two paths)** — bootstrap order matters:
  1. `buildApp()` → `registerEventHandlers()` ([`register-event-handlers.ts`](../core/events/register-event-handlers.ts)) **before** routes — auth + tenancy email handlers only.
  2. `registerRoutes()` → [`domain-containers.plugin.ts`](domain-containers.plugin.ts) → `registerNotifyContainer()` → `registerNotifyEventHandlers()` — notify handlers registered after the DI container is composed.
- **Rule:** Handlers that only enqueue mail (`recordOutboxEmail()`) or have no container deps → register via `register-event-handlers.ts`. Handlers that need repositories from the composition root → register in the domain’s `register*Container()` (notify today).
- **Example (core path):** `tenancy/sub-domains/membership/membership-invitation/` — service emits; handler calls `recordOutboxEmail()`.
- **Example (container path):** `notify/events/notify.event-handlers.ts` → `registerWebhookDeliveryEventHandlers()` — subscribes to `NOTIFY_EVENT.WEBHOOK_DELIVERY_REQUESTED` and enqueues outbound webhook delivery.

| Registrar                               | Event types (examples)                                                                | Side effect             |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ----------------------- |
| `registerAuthMethodEventHandlers`       | `AUTH_EVENT.EMAIL_VERIFICATION_CODE_REQUESTED`, `AUTH_EVENT.ACCOUNT_SECURITY_NOTICE_REQUESTED` | Mail queue              |
| `registerMembershipInvitationEventHandlers` | `MEMBERSHIP_INVITATION_EVENT.CREATED`, `RESENT`                                           | Mail queue              |
| `registerNotifyEventHandlers`           | `NOTIFY_EVENT.WEBHOOK_DELIVERY_REQUESTED`                                             | BullMQ webhook delivery |
| `registerNotifyEventHandlers`           | `ORGANIZATION_EVENT.*`, `MEMBERSHIP_EVENT.*`, `SUBSCRIPTION_EVENT.*`                  | Webhook delivery attempts |
| `registerNotifyEventHandlers`           | `MEMBERSHIP_INVITATION_EVENT.ACCEPTED`, `DECLINED`                                    | In-app notification     |

## Drizzle ORM Conventions

- **Always use `snake_case`** for column property names in Drizzle schema definitions
- Column names must match the actual Postgres column names exactly
- Table names: plural, snake_case (`organizations`, `subscriptions`)
- Schema files are **co-located in domains**: `src/domains/<domain>/<sub-domain>/<sub-domain>.schema.ts`
- Shared `pgSchema` definitions live in `src/infrastructure/database/pg-schemas.ts`

## Seeding

- **Per-domain `seed/` dir**: Every folder that owns tables (domain, sub-domain, nested sub-domain) gets a co-located `seed/` directory holding `<name>.reference.seed.ts` (idempotent reference data), `<name>.bulk.seed.ts` (scaled rows for that level's tables), `<name>.faker.ts` (level-specific generators), and `index.ts`. Each domain still seeds **only its own tables** — no cross-domain insert logic inside domains.
- **Seed contract** (`src/scripts/seed/seed-contract.ts`): Each `seed/index.ts` exports a `SeedContribution` (`seedReference?` / `seedBulk?` hooks) **except** a top-level domain's, which exports a `DomainSeedModule` (`SeedContribution` plus `name` + `dependsOn`). Parents fold their children up with `composeContributions(...)` (nested sub-domain → sub-domain → domain). Cross-domain parent ids (organizations/users) flow through a `SeedRegistry` on the `SeedContext`: the user/tenancy seeders append created parents; downstream domains read them. This preserves "no cross-domain insert logic inside domains" — cross-domain wiring lives only in the orchestrator/context.
- **Orchestrator** (`src/scripts/seed/bulk.ts` + `bulk-config.ts`): Registers one `DomainSeedModule` per domain (`SEED_MODULES` in `src/scripts/seed/modules.ts`), topologically orders them by `dependsOn` (`orderModules` in `seed-contract.ts`), runs every `seedReference` first, then every `seedBulk`. Behind a production guard (`production-guard.ts`, `assertBulkSeedAllowed`); reproducible via `SEED`; idempotent (count-and-resume or `onConflictDoNothing`).
- **Three tiers** (all share the contract/seeders): `pnpm db:seed` (minimal/reference only), `pnpm db:seed:full` (fixed demo data), `pnpm db:seed:bulk` (scaled volume via profiles). Profiles `demo` / `edge` / `load` set base counts; `SCALE` multiplies volume-bearing counts (bounded by `HARD_CAP`); per-knob env overrides `BULK_ORGS`, `BULK_USERS_PER_ORG`, `BULK_AUDIT_MONTHS`, `BULK_AUDIT_PER_ORG_PER_MONTH`, and `BULK_SWEEP_LOAD_ACCOUNTS` (0 in every profile, never scaled — the sweep load proof's extra Instagram accounts, `pnpm load:sweeps`). Example: `BULK_PROFILE=load SCALE=5 pnpm db:seed:bulk`.
- **Route alignment**: Seed data should support what the API exposes. When routes are added, removed, or updated, run **be-route-catalog** skill (`pnpm routes:catalog`) and **be-seed-maintainer** so seeds stay aligned with routes.
- **Conventions and detail**: scoped rule `.cursor/rules/be-seed-conventions.mdc` (auto-attaches under `src/domains/**` and `src/scripts/seed/**`); skill `.cursor/skills/be-seed-maintainer/SKILL.md`; overview `src/scripts/seed/seed.overview.md`. The domain-structure validator allows `seed/` at domain root.
