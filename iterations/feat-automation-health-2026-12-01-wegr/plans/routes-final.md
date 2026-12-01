# Meepzo API — automation health, final routes, sub-domain by sub-domain

**Route review final — 2026-12-01.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/instagram-automation` at `8944e4e3` (planning Step 4). Written at be-iteration-planning Step 5 from
[`routes-final-template.md`](../../../docs/design-workflow/process/routes-final-template.md); each sub-domain is
confirmed by you before the next.

## Legend

Paths are under `/api/v1/app`; `{x_id}` is a public id; **Gate** is the permission the caller needs; **Idem** `req` =
`X-Idempotency-Key` required (no route here writes, so none). Every route is a read. Route numbers run 1–7 in this file
(the catalog numbers come at kickoff).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Automation outcomes | `automation/automation-outcome/` (nested under automation) | `contacts/{contact_id}/automation-outcomes`, `social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/automation-outcomes` | 2 | automation, automation-run, instagram-sending, contact, instagram-comment, instagram-analytics | **final (rev 1, confirmed 2026-12-01)** |
| 2 | Health problems | `health-problem/` | `health/problems`, `automations/{automation_id}/health`, `automations` (CHANGED), `automations/{automation_id}` (CHANGED) | 4 | 1, automation, notify | **final (rev 1, confirmed 2026-12-01)** |
| 3 | Instagram account health | `instagram-account/instagram-account-health/` | `social/instagram/accounts/{channel_account_id}/health` | 1 | 2, instagram-account, channel-connection, instagram-sending | **final (rev 1, confirmed 2026-12-01)** |
| 4 | Ad window | `contact/` (the rule) and the 17 window callers (changes only) | — | 0 | contact, instagram-webhook, instagram-sending, broadcast | **final (rev 1, confirmed 2026-12-01)** |

Domain total: **7 routes** (5 new, 2 changed), all reads. Against today: nothing removed; the existing
`failed-messages/summary` and `contacts/{contact_id}/activity` routes stay as they are.

## Code layout and tables without routes

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `app.automation_outcome_day_counts` | `automation/automation-outcome/` | the analytics day-count seam, in each source commit (AO3) |
| 2 | `app.health_problems` | `health-problem/` (has routes) | the health evaluation and the checks (sub-domains 2, 3) |

## Rules for every sub-domain

| # | Rule |
| --- | --- |
| K1 | **Counts ride the source commit.** An outcome is counted in the same transaction that records it, so a rolled-back event counts nothing and a count never outlives its event (as the analytics day counts, feat-instagram-insights AN1). |
| K2 | **No personal data** in counts, problems, alerts or logs: ids, counts, reason codes, Meta codes only. The contact lookup returns what the contact routes already return (her automations and outcomes), nothing more. |
| K3 | **Reads only.** No route here sends, retries or changes anything; retry stays on the existing `failed-messages/retry` routes. |
| K4 | **Row-level security**: every new table organization-scoped, enabled and forced; workers carry `organizationPublicId` and use the context wrappers. |

## Connections

```text
1) WHO POINTS AT WHOM
   app.channel_accounts ◄── automation_outcome_day_counts · health_problems
   app.automations ◄─────── automation_outcome_day_counts · health_problems
   app.channel_connections ◄ health_problems

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   a run starts / is ignored ──► +1 triggered / ignored (reason)                      1
   a message settles ─────────► +1 sent / unknown / skipped / failed / expired (reason) 1
   she replies after our DM ──► +1 replied                                            1
   every few minutes ─────────► health evaluated, problems opened / resolved   [worker] 2
   a problem opens ───────────► owners and admins told (in-app, email)          [worker] 2
   the token check / silence check ► token / permission / silence problems       [worker] 3
   an ad-started first message ► the ad conversation's start time; window up to 7 days  4
```

---

## 1. Automation outcomes — final (rev 1, confirmed 2026-12-01)

Code: the **`automation-outcome` nested sub-domain** — `app/sub-domains/automation/automation-outcome/` (schema,
repository, service, types, serializer; no controller of its own — its two routes are served by the contact and
instagram-comment routes, which call its service, as `failed-messages/summary` is served today).

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route · 1.6 Objects
returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes · 1.12 Nested
sub-domains.

What it is: the durable count of every automation outcome, by reason, per account and day (the funnel's numbers, kept
13 months), and the "why didn't she get it?" lookup for one contact or one comment. Sources: `BRIEF.md:5,13,61,66`;
coverage R1, R3. Routes 1–2.

### 1.1 Decisions (whole sub-domain)

Taken on your standing answer "go with the recommendation" — change any of them before you confirm.

| # | Decision |
| --- | --- |
| AO1 | **Folder**: a nested sub-domain of automation, `automation/automation-outcome/` — the counts belong to the automation (its table carries the parent prefix: `app.automation_outcome_day_counts`, H-D5). Today: no such folder; the closest counts are `app.instagram_analytics_day_counts` (account × day × automation × broadcast × post, no failed / skipped) and `app.instagram_send_day_counts` (per account only). Other option: inside `instagram-analytics/` — rejected, the outcomes are the automation's, not the channel's. |
| AO2 | **Outcomes and reasons** (each a stored value, lowercase snake_case): `triggered` (a run started) · `ignored` (a run did not start — reason = the run-ignored reason, the 26 values of `automation-run.constants.ts:188`) · `sent` · `unknown` (Meta did not answer; may have arrived) · `skipped` (reason = the message reason, `INSTAGRAM_MESSAGE_REASONS`, `instagram-outgoing-message.constants.ts:116`) · `failed` (reason = the send result group, `INSTAGRAM_SEND_RESULT_GROUPS`, `instagram-sending.constants.ts:321` — rate-limited, recipient unavailable, token, …) · `expired` (reason = the message reason) · `replied` (she answered after the automation's DM). Reason is empty for `triggered`, `sent`, `unknown`, `replied`. Today: the reasons exist on the raw rows only (8–90 days). |
| AO3 | **One seam, not two**: the counts are added through the existing analytics day-count seam — `AnalyticsDayCountAdd` gains `outcomes` (a list of outcome · reason · count) and the same port writes both tables in the caller's transaction (K1). Today the port is called by the contacts, the run engine and the conversation messages (`app.channel-ports.ts:297`); the message result save adds per-account send counts (`instagram-outgoing-message.service.ts` `recordSettledMessage`) — it calls the port too for `sent` / `unknown` / `skipped` / `failed` / `expired`. Other option: a second port beside it — rejected (two seams for one count, reuse before create). |
| AO4 | **Only automation messages count**: a message without an automation (broadcast, team reply) adds nothing here; broadcasts keep their own counts. |
| AO5 | **Contention**: rows carry a `slot` = contact id mod 8, as the analytics day counts do, so a busy automation's sends do not queue on one row; reads sum the slots. |
| AO6 | **The lookup reads what is kept, nothing new** (H-D8): for one contact — her runs and run events (90 days), her automation messages (about 30 days), her webhook events' ignore reasons (8 days), and the comment logs of her comments (90 days); for one comment — its comment log, its run, its messages and its webhook event. Each answer states the window each part covers. Up to 100 most recent entries, newest first, with `is_truncated` — no paging (the sources are merged, a cursor across four tables is not worth it). Other option: keyset paging across sources. |
| AO7 | **Retry hint, not retry**: each failed entry says whether a retry is possible and why not, from the same rules as `failed-messages/summary` (too old, chat closed, final for the person, text refused, broadcast, already retried); retrying stays on the existing retry routes (K3). |
| AO8 | **One-time fill** at deploy from the rows still kept (messages ~30 days, runs 90 days, webhook events 8 days), per organization, resumable and safe to rerun — through the analytics one-time fill's existing task, which gains an outcomes step. Days older than what is kept start at zero. |

### 1.2 Open questions

None — every decision follows the recommendation.

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.automation_outcome_day_counts` | per account × automation × day × outcome × reason × slot: a count | added only through the seam (AO3); split by month, kept 13 months (H-D9); no public id, no routes |

```text
tenancy.organizations
   └──< app.channel_accounts ──< app.automation_outcome_day_counts >── app.automations
A ──< B   one A has many B     A >── B   many A for one B
```

**PostgreSQL design** — `app.automation_outcome_day_counts` (no public id, no `updated_by`):

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `organization_id` | `bigint` | no | | → organizations `ON DELETE CASCADE` |
| `channel_account_id` | `bigint` | no | | → channel accounts `ON DELETE CASCADE` |
| `automation_id` | `bigint` | no | | → automations `ON DELETE CASCADE` (the deleted-automation purge removes its counts with it) |
| `day_date` | `date` | no | | the organization's day (its time zone), as the analytics counts |
| `outcome` | `varchar(16)` | no | | `CHECK` in AO2's eight values |
| `reason` | `varchar(48)` | no | `''` | `''` exactly when the outcome takes no reason; otherwise one of its list (`CHECK` per outcome) |
| `slot` | `smallint` | no | | `0–7` (AO5) |
| `count` | `integer` | no | `0` | `≥ 0` |
| `created_at`, `updated_at` | `timestamptz` | no | `now()` | |

Key: primary key `(organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot)` — the upsert
target. Index `(organization_id, automation_id, day_date)` for the funnel read. Split by month on `day_date` (the
partition upkeep registry), parts dropped after 13 months. RLS: organization policy (USING + WITH CHECK), enabled and
forced; the retention arm as the analytics counts.

### 1.4 Permissions

No new code.

| Code | Routes |
| --- | --- |
| `contact:read` | 1 |
| `instagram-account:read` | 2 |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>`; the active organization comes from the token; team organizations only (as every app route) |
| Success | `200` with `{ data, meta }` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `401`, `403`, `404` |

### 1.6 Objects returned

**Automation outcomes** (routes 1, 2): `entries` (Outcome entry[], newest first, up to 100), `is_truncated`, `windows`
`{ runs_from, messages_from, events_from, comment_logs_from }` (the oldest moment each source still covers).

**Outcome entry**: `at`, `automation` `{ id, name }` (or `null` when a webhook event matched no automation), `outcome`
(AO2), `reason` (or `null`), `source` `run` · `message` · `event` · `comment_log`, `run_id` (or `null`), `message_type`
(for messages), `meta_error` `{ code, subcode }` (failed only, or `null`), `retry` `{ is_possible, why_not }` (failed
only, or `null`; AO7).

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/contacts/{contact_id}/automation-outcomes` | Why did (or didn't) she get each automation's DM **(new)** | `contact:read` | |
| 2 | GET | `/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/automation-outcomes` | The same for one comment **(new)** | `instagram-account:read` | |

### 1.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 1 | `automation_id` (optional — one automation only) | — | Automation outcomes |
| 2 | — | — | Automation outcomes |

### 1.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 1 | `404` | the contact is not in the organization, or erased |
| 1 | `400` · `automation_id` | not a valid automation public id |
| 2 | `404` | the account or the comment is not in the organization |

### 1.10 Rules worth knowing

- The counts are the funnel's source for 13 months; the lookup is limited by each raw source's keep time — the answer's
  `windows` says so, the frontend shows it.
- An erased contact's lookup is gone (404), as every read of her; her counts stay (they hold no personal data).
- Counts never change after the day ends, except through the one-time fill (AO8).

### 1.11 Code changes

| # | Change |
| --- | --- |
| AOC1 | AO1, AO5: new `app.automation_outcome_day_counts` (migration, Drizzle schema, month split in the partition upkeep registry, RLS enabled + forced with the retention arm, the FORCE-RLS and purge lists); folder `automation/automation-outcome/` (schema, repository, service, types, serializer, overview) |
| AOC2 | AO2: the outcome and reason value lists as constants in the folder, the per-outcome reason `CHECK`s derived from the existing lists |
| AOC3 | AO3, AO4: `AnalyticsDayCountAdd.outcomes`; the analytics service writes both tables in the caller's handle; callers — run start (`triggered`), the run-ignored write (`ignored`), the result save and the waiting-message end (`sent` / `unknown` / `skipped` / `failed` / `expired`), the reply count (`replied`) |
| AOC4 | AO6, AO7: the lookup service (four reads, merged, capped at 100), the retry hint from the failed-messages summary's rules; route 1 in `contact.routes.ts`, route 2 in the instagram-comment routes; OpenAPI schema blocks; the route catalog |
| AOC5 | AO8: the analytics one-time fill task gains the outcomes step (resumable per organization, no double counts) |
| AOC6 | Tests: the seam adds in the caller's commit and rolls back with it (db unit); each outcome from its source (db unit / integration); the lookup's merge, cap and windows (integration, also under `pnpm test:rls-role`); the fill is idempotent (db unit); index and partition policies (integration) |

### 1.12 Nested sub-domains

None — `automation-outcome` is itself nested under automation.

---

## 2. Health problems — final (rev 1, confirmed 2026-12-01)

Code: a new **`health-problem` sub-domain** — `app/sub-domains/health-problem/` (schema, repository, service, controller,
routes, dto, validator, serializer, types, workers) — plus the automation's health fields at the automation folder root.

What it is: one record per problem episode, the health evaluation that opens, refreshes and resolves them from recorded
facts, each automation's health status, the alerts, and the reads. Sources: `BRIEF.md:10,21–26,50–54,63,69`; coverage
R2, R6–R11. Routes 3–6.

### 2.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| HP1 | **Folder and table**: `health-problem/` (its own sub-domain — a problem may concern an automation, an account or a connection, so it belongs to none of them); `app.health_problems`, public-id prefix `hlpr_`. Today: no problem record; each check sends its own notice with a dedupe key (`notification-notice.service.ts:135`). |
| HP2 | **Kinds** (stored values): `token_expiring` · `token_expired` · `permission_missing` · `insights_refused` · `webhooks_silent` · `account_disconnected` · `delivery_failing` · `delivery_stopped`. Each has one subject: `channel_connection` (token_expiring, token_expired, permission_missing), `instagram_account` (insights_refused, webhooks_silent, account_disconnected) or `automation` (delivery_failing, delivery_stopped). |
| HP3 | **One evaluation decides everything, from recorded facts** (`BRIEF.md:50`): every 5 minutes, one job per organization with a live automation or a connected account reads what the checks already record — the connection's `status` and `last_check_error` (`token_expires_soon …`, refused codes), its token's `expires_at`, the granted `scopes` against what live features need (the capability list), the account's `connection_status`, the insights refusal on `channel_accounts.scopes`, the messages-webhook missing time and sub-domain 3's silence time, the automation messages of the last 24 hours and the runs of the last 24 hours — and opens, refreshes (`last_seen_at`) or resolves the episodes. The checks themselves (the daily token check, the subscription check, the insights read) are unchanged; they keep writing their facts. Other option: each check opens its own problems — rejected, eight writers for one record. |
| HP4 | **Thresholds** (H-D13, named constants): `delivery_failing` — at least 20 automation messages settled in the last 24 h and 25 % or more `failed`; `delivery_stopped` — runs triggered in the last 24 h but no message `sent` in that time. An automation is **stopped** when its own `delivery_stopped` is open, or any `token_expired`, `account_disconnected`, `permission_missing` (for a permission its trigger needs) or `webhooks_silent` of its account or connection is open; **degraded** when `delivery_failing` is open; otherwise **healthy**. The one deciding reason is the first open problem in that order. Draft and paused automations have no health (`null`). |
| HP5 | **The automation's health fields**: `health_status` · `health_reason` (the deciding problem kind) · `health_since` · `last_delivered_at` · `last_failed_at`, written by the evaluation only when they change, **without** touching `updated_at` (so a person's `expected_updated_at` save never meets a `409` the evaluation caused). Today: `status` draft / live / paused and `stopped_reason` bad_text / post_deleted (`automation.constants.ts:8,135`) — unchanged. Other option: a 1:1 `app.automation_health_states` table — rejected, one more join on every list for five fields. |
| HP6 | **Alerts: one per episode, never twice for one problem.** When an episode opens, the team is told once (`notified_at` set; dedupe key `health_problem:<hlpr_…>`), through the existing notifier and its preferences. A fixed problem that returns is a new episode, so it alerts again (H-D6). Where a check **already** sends a notice for the same problem — the reconnect notice on a broken token or a disconnected account (`instagram.reconnect_required`), the messages-webhook-missing notice — no second notice goes out; the episode records `notified_by_existing_notice`. No notice when an episode resolves (H-D12). |
| HP7 | **New notification types**, in the existing `automation_problem` kind (so the settings grid keeps one switch): `automation.delivery_failing`, `automation.delivery_stopped`, `instagram.token_expiring`, `instagram.permission_missing`, `instagram.insights_refused`, `instagram.webhooks_silent`. Copy as i18n keys (`en` then `es`), ids and counts only (K2). Defaults as the kind: email and in-app on. |
| HP8 | **Recipients**: the kind's existing rule, `AUTOMATION_EDITORS` — the holders of `automation:update`: Owner, Admin and Editor (`notification.constants.ts:72`). This is what H-D7 meant by "every owner and admin, not only the person who connected" — Editors are already in today's audience; see open question 2.2. |
| HP9 | **Funnel periods**: `today`, `last_7_days`, `last_30_days` in the organization's time zone, read from sub-domain 1's day counts (day-grained); the status (HP4) uses the exact last 24 hours from the messages and runs. The brief's "24 hours" for the funnel becomes "today" — the counts are per day. |
| HP10 | **Who reads problems** (H-D11): `automation:read` for the list and the automation health read; problems carry no personal data (K2), so no second code is needed for account problems — this replaces H-D11's "account problems also need `instagram-account:read`". |
| HP11 | **Retention** (H-D9): open episodes kept while open; resolved ones deleted 90 days after `resolved_at` by the daily clean-up. A deleted automation, account or connection takes its episodes with it. |

### 2.2 Open questions

None — the recipients question was answered: Owner, Admin and Editor, today's audience ([H-D15](decisions.md)).

### 2.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.health_problems` | one problem episode | at most one open episode per subject and kind; opened, refreshed, resolved by the evaluation only (HP3); resolved kept 90 days |
| `app.automations` (CHANGED) | + the five health fields (HP5) | written by the evaluation only, never bumping `updated_at` |

```text
tenancy.organizations
   └──< app.health_problems ──┬──> app.automations        (subject automation)
                              ├──> app.channel_accounts   (the account concerned)
                              └──> app.channel_connections (subject connection)
```

**PostgreSQL design** — `app.health_problems` (standard columns `id`, `public_id varchar(28)` unique,
`organization_id` → organizations `ON DELETE CASCADE`, `created_at` / `updated_at`; no soft delete):

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `subject` | `varchar(24)` | no | | `automation` · `instagram_account` · `channel_connection` |
| `kind` | `varchar(32)` | no | | HP2's eight values; `CHECK` that the kind matches its subject |
| `automation_id` | `bigint` | yes | | → automations `ON DELETE CASCADE`; set exactly when `subject = automation` |
| `channel_account_id` | `bigint` | yes | | → channel accounts `ON DELETE CASCADE`; set for `automation` and `instagram_account` subjects |
| `channel_connection_id` | `bigint` | yes | | → channel connections `ON DELETE CASCADE`; set exactly when `subject = channel_connection` |
| `detail` | `jsonb` | no | `'{}'` | counts, Meta codes, permission names — no personal data (K2) |
| `opened_at` | `timestamptz` | no | `now()` | |
| `last_seen_at` | `timestamptz` | no | `now()` | `≥ opened_at` |
| `resolved_at` | `timestamptz` | yes | | `≥ opened_at` |
| `notified_at` | `timestamptz` | yes | | set by the alert; `notified_by_existing_notice boolean` beside it (HP6) |

Indexes: partial unique `(organization_id, kind, automation_id, channel_account_id, channel_connection_id) NULLS NOT
DISTINCT WHERE resolved_at IS NULL` (one open episode per subject and kind); `(organization_id, opened_at DESC, id)`
for the list; `(organization_id, automation_id) WHERE resolved_at IS NULL`; `(resolved_at) WHERE resolved_at IS NOT
NULL` for the clean-up. RLS: organization policy (USING + WITH CHECK), enabled and forced; the retention arm for the
clean-up.

`app.automations` + `health_status varchar(16)` (`healthy` · `degraded` · `stopped`, null unless live) ·
`health_reason varchar(32)` (an HP2 kind, null when healthy) · `health_since timestamptz` · `last_delivered_at
timestamptz` · `last_failed_at timestamptz`; `CHECK` health fields null while not live.

### 2.4 Permissions

No new code.

| Code | Routes |
| --- | --- |
| `automation:read` | 3, 4, 5, 6 |

### 2.5 Common to every route

As 1.5. Lists: `limit` (1–100, default 25), `after` (cursor).

### 2.6 Objects returned

**Health problem**: `id` (`hlpr_…`), `subject`, `kind`, `automation` `{ id, name }` or `null`, `channel_account_id` or
`null`, `channel_connection_id` or `null`, `detail`, `opened_at`, `last_seen_at`, `resolved_at`, `notified_at`,
`is_open`.

**Automation health** (route 4): `status` `{ health_status, health_reason, health_since, last_delivered_at,
last_failed_at }`; `funnel` `{ today, last_7_days, last_30_days }`, each `{ triggered, ignored, sent, unknown, skipped,
failed, expired, replied }` where `ignored`, `skipped`, `failed`, `expired` are `{ total, by_reason: [{ reason, count }] }`;
`open_problems` (Health problem[], the automation's own and its account's and connection's).

**Automation** (routes 5, 6, CHANGED): + `health` `{ status, reason, since }` (all `null` while not live).

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 3 | GET | `/health/problems` | The organization's problems **(new)** | `automation:read` | |
| 4 | GET | `/automations/{automation_id}/health` | One automation's status, funnel and open problems **(new)** | `automation:read` | |
| 5 | GET | `/automations` | List automations — + `health` **(changed)** | `automation:read` | |
| 6 | GET | `/automations/{automation_id}` | One automation — + `health` **(changed)** | `automation:read` | |

### 2.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 3 | `state` = `open` (default) \| `resolved` \| `all`; `subject`, `kind` (several), `automation_id`, `channel_account_id`; `limit`, `after`; newest first | — | Health problem[]; `meta.totals` `{ healthy, degraded, stopped }` (live automations by status) |
| 4 | — | — | Automation health |
| 5 | as today, + `health_status` filter (several) | — | Automation[] |
| 6 | — | — | Automation |

### 2.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 3 | `400` · `state` / `subject` / `kind` / `automation_id` / `channel_account_id` | not one of its values, or not a valid public id |
| 5 | `400` · `health_status` | not one of its values |
| 4, 6 | `404` | the automation is not in the organization |

### 2.10 Rules worth knowing

- A status is never set by hand and never guessed: it follows the open problems (HP4); fixing the cause resolves the
  problem on the next evaluation, within about 5 minutes, and the status follows.
- Meta's own outage (`sending_states.all_stop_reason = instagram_down`) opens no account or automation problem: the
  evaluation skips delivery problems while it lasts, and sub-domain 3's account read shows it as Meta's (`BRIEF.md:54`).
- The month limit keeps its own 80 % / 100 % notices (unchanged, `message-month-notice.service.ts:53`).

### 2.11 Code changes

| # | Change |
| --- | --- |
| HPC1 | HP1, HP2, HP11: new `app.health_problems` (migration, schema, RLS + retention arm, FORCE-RLS and purge lists, the clean-up); prefix `hlpr` in the public-id registry; the sub-domain folder and overview |
| HPC2 | HP5: the five automation health fields (migration, schema, `CHECK`); the repository's guarded health update that leaves `updated_at` alone |
| HPC3 | HP3, HP4: the evaluation — a duty every 5 minutes that lists organizations to evaluate (maintenance scope, as the repair duties) and one organization-scoped job each (`organizationPublicId`), safe to repeat; the thresholds as constants in `src/POLICIES.md` |
| HPC4 | HP6, HP7, HP8: the six notification types in the `automation_problem` kind; the alert step after an episode opens; i18n keys `en`, `es`; the existing-notice map |
| HPC5 | HP9, HP10: routes 3–4 (controller, dto, validator, serializer, OpenAPI blocks, route catalog); routes 5–6 serializers gain `health` and route 5 the `health_status` filter |
| HPC6 | Tests: thresholds and the deciding reason (unit); an episode opens once, refreshes, resolves, and a return opens a new one that alerts again (db unit); no second notice where an existing one covers the problem (db unit); the evaluation never bumps `updated_at` (db unit); routes 3–6 (integration, also under `pnpm test:rls-role`); Meta's outage opens no delivery problem (db unit) |

### 2.12 Nested sub-domains

None.

## 3. Instagram account health — final (rev 1, confirmed 2026-12-01)

Code: a new **`instagram-account-health` nested sub-domain** — `app/sub-domains/instagram-account/instagram-account-health/`
(service, controller, routes, serializer, types; no table) — plus two fields on `app.instagram_accounts` and small
changes to webhook intake and the missed-comment look.

What it is: one read of everything about an account's health, and the facts the evaluation (sub-domain 2) needs to
detect silent webhooks. Sources: `BRIEF.md:15,19,54,67`; coverage R4, R5, R11. Route 7.

### 3.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| AH1 | **Folder**: nested under instagram-account (the read is the account's), `instagram-account/instagram-account-health/`, no table of its own. Today: the pieces are spread over route 63 (`sending-status`), route 64 (`usage`), the channel-account read and `capabilities`, and the channel-connection read. |
| AH2 | **One read composes the existing services** — no logic copied: the channel connection (status, since, token expiry, last check and its error code), the capability list (permissions granted against what the account's live features need, and the fix), the account's webhook facts, message access, the sending status service (pause, suspend, plan stop, the four lanes' stops), the connection's Meta usage, Meta's own state (`sending_states.all_stop_reason`) and the account's open problems (sub-domain 2). |
| AH3 | **The last event received**: webhook intake stamps `instagram_accounts.last_event_received_at` when it stores an event, at most once every 5 minutes per account (a guarded `UPDATE … WHERE last_event_received_at < now() - 5 min OR IS NULL`), so a busy account does not queue on its row. Today: only `messages_webhook_seen_at` (the messages field, set by the subscription check). |
| AH4 | **Silence, from the missed-comment look** (`instagram-missed-comment-check.processor.ts`): when the 30-minute look finds comments Meta has that never arrived as webhooks, it sets `webhooks_silent_since` (the oldest missed comment's time, kept if already set); the next event intake stores for the account clears it. No new Meta read. The evaluation opens `webhooks_silent` when it is set, or when the subscription check's `messages_webhook_missing_at` is set (today's messages-webhook signal). Today: the look sends `automation.stopped` "missed comments found" at most every 6 hours — kept as is, and it is the existing notice for this problem (HP6), so no second notice. |
| AH5 | **Meta's state apart from the account's** (`BRIEF.md:54`): `meta_state` is the app-wide stop (`instagram_down`, `app_limit`) with its since — shown beside, never as, the account's problems. |
| AH6 | **Permission names, not raw errors**: the connection's `last_check_error` is shown as a code (`token_expires_soon`, `permission_missing`, the Meta code) — never the raw Meta message. |

### 3.2 Open questions

None — every decision follows the recommendation.

### 3.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.instagram_accounts` (CHANGED) | + `last_event_received_at`, `webhooks_silent_since` | AH3 (throttled stamp), AH4 (set by the look, cleared by intake) |

`app.instagram_accounts` + `last_event_received_at timestamptz` (null until the first event) · `webhooks_silent_since
timestamptz` (null when not silent). No index needed (read per account by key). RLS unchanged.

### 3.4 Permissions

No new code.

| Code | Routes |
| --- | --- |
| `instagram-account:read` | 7 |

### 3.5 Common to every route

As 1.5.

### 3.6 Objects returned

**Instagram account health** (route 7): `channel_account_id`, `connection` `{ status, status_changed_at, token_expires_at,
token_expires_in_days, last_checked_at, last_check_error }` (AH6); `permissions` `{ granted, needed, missing, fix }`;
`webhooks` `{ subscribed_at, last_event_received_at, messages_webhook_seen_at, messages_webhook_missing_at, silent_since }`;
`message_access` `{ state, checked_at }`; `sending` (the sending status object of route 63, reused as is); `meta_usage`
`{ percent, band, wait_until }` (`normal` < 80, `slow` 80–94, `wait` ≥ 95); `meta_state` `{ stop_reason, since }` or
`null`; `open_problems` (Health problem[]).

### 3.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 7 | GET | `/social/instagram/accounts/{channel_account_id}/health` | One account's health in one read **(new)** | `instagram-account:read` | |

### 3.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 7 | — | — | Instagram account health |

### 3.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 7 | `404` | the account is not in the organization |

### 3.10 Rules worth knowing

- A disconnected or revoked account still answers route 7 (that is when it matters most); only an account not in the
  organization is `404`.
- The read makes no Meta call; every value is what the checks last recorded, with its time.

### 3.11 Code changes

| # | Change |
| --- | --- |
| AHC1 | AH1, AH2, AH5, AH6: the folder; the composing service (calls the connection, capability, sending-status, usage and problem services); route 7 (controller, serializer, OpenAPI block, route catalog) |
| AHC2 | AH3: the two fields (migration, schema); the throttled stamp in webhook intake |
| AHC3 | AH4: the missed-comment look sets `webhooks_silent_since`; intake clears it; the evaluation reads both silence signals |
| AHC4 | Tests: route 7 composes every part and makes no Meta call (integration, also under `pnpm test:rls-role`); the stamp is written at most once per 5 minutes (db unit); the look sets and intake clears the silence (db unit); a disconnected account still answers (integration) |

### 3.12 Nested sub-domains

None — `instagram-account-health` is itself nested under instagram-account.

## 4. Ad window — final (rev 1, confirmed 2026-12-01)

Code: no new folder — the contact (`app/sub-domains/contact/`: the field and the one window rule), webhook intake (sets
the field) and every place that computes the standard window today (it changes to call the rule).

What it is: Meta's standard messaging window for a conversation started from a Click-to-Direct ad — up to 7 days from
the person's first message after the ad, instead of 24 hours. Sources: `BRIEF.md:27,55,71`; coverage R12. No routes.

**Meta check (H-D10) — done 2026-12-01:** the Instagram API with Instagram Login messaging page: "For most user actions,
it lasts 24 hours" and, "When the user action is a person sending their first message after clicking a Click-to-Direct
ad, … the window may last up to 7 days from that message"
([Meta](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api)); the
same in the platform policy ([Meta policy](https://developers.facebook.com/docs/messenger-platform/policy/policy-overview)).
Neither page dates the rule or names the webhook field.

### 4.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| AW1 | **Build it** (H-D10's condition is met — the Meta check above). |
| AW2 | **What starts it**: an inbound message that carries an ad referral — intake's existing `referral` classification with an ad id (`instagram-webhook-event-classifier.util.ts:219`, dispatch's `adId` and `carriedMessage`, `instagram-webhook-event-dispatch.util.ts:121`). Its time is stored as `contact_activities.ad_conversation_started_at`; a later ad-started first message replaces it. A referral with no message (a click without a message) starts nothing. Today: the ad is stored only as `contacts.came_in_via` / `came_in_ref` on the first run and the run's `trigger_type = ad_message` — no time. The exact field Meta uses is confirmed at kickoff against a recorded webhook (the pages above do not name it). |
| AW3 | **One rule, used everywhere**: the standard window ends at the later of the last message received + 24 h and `ad_conversation_started_at` + 7 days, each minus today's 15-minute safety margin (`AUTOMATION_RUN_CHAT_WINDOW_MILLISECONDS`, 24 h − 15 min). It lives once in the contact sub-domain — a function and its SQL expression — and every one of the 17 places that compute the window today calls it: the run engine, the four sending lanes, the result save, the repair, the inbox send and its window end, the window-closing notice, the contact and conversation serializers, and the broadcast audience and recipient reads. Today: two constants (`AUTOMATION_RUN_CHAT_WINDOW_MILLISECONDS`, `CONTACT_CHAT_WINDOW_MS`) applied to `last_direct_message_received_at` in each place. Other option: the run engine only — rejected: the senders would then skip, as `window_closed`, the messages the engine decided to send. |
| AW4 | **Only the standard window**: private replies to comments (one, within 7 days of the comment) and comment replies keep their own rules (`instagram-outgoing-message.constants.ts:209–212`); no message tag (the human agent tag stays out of scope). |
| AW5 | **Visible where windows already are**: the contact's and conversation's existing window-end fields now carry the longer end for ad-started conversations — same fields, a later value; the inbox's "window closing" notice follows it. No new output field. |

### 4.2 Open questions

None — every decision follows the recommendation.

### 4.3 Tables and relations

`app.contact_activities` + `ad_conversation_started_at timestamptz` (null when the current conversation did not start
from an ad). No index (read with the contact's activity row, by key). RLS unchanged.

### 4.4 Permissions

None — no routes.

### 4.5 Common to every route

n/a — no routes.

### 4.6 Objects returned

No new object; the existing window-end fields of the contact and conversation objects follow AW3 (AW5).

### 4.7 Routes

None.

### 4.8 Request details

n/a.

### 4.9 Errors

n/a — the window-closed refusals keep their codes; only when the window ends changes.

### 4.10 Rules worth knowing

- The 7 days run from her first message after the ad, not from the ad click.
- Each later message from her still gives 24 hours; the window ends at whichever is later.
- A contact who came from an ad weeks ago gets no longer window unless she starts a new ad conversation.

### 4.11 Code changes

| # | Change |
| --- | --- |
| AWC1 | AW2: the field (migration, schema); webhook intake sets it from an ad-carrying message in the event's own commit |
| AWC2 | AW3: the window rule in the contact sub-domain (function + SQL expression, named constants for 24 h, 7 d and the 15-minute margin in `src/POLICIES.md`); the 17 callers switched to it — no other window computation left (a policy test greps for the old pattern) |
| AWC3 | AW5: the contact and conversation serializers' window ends; the window-closing notice |
| AWC4 | Tests: the rule's cases (24 h only, ad 7 d, a later message after the ad, the margin) (unit); intake sets the time only for a message with an ad referral (db unit); the engine, a lane and the broadcast audience agree on one ad-started contact (integration); the policy test for a single window rule |

### 4.12 Nested sub-domains

None.
