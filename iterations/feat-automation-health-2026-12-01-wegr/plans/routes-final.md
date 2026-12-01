# Meepzo API — automation health, final routes, sub-domain by sub-domain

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
| 1 | Automation outcomes | `automation/automation-outcome/` (nested under automation) | `contacts/{contact_id}/automation-outcomes`, `social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/automation-outcomes` | 2 | automation, automation-run, instagram-sending, contact, instagram-comment, instagram-analytics | **rev 1 — awaiting your OK** |
| 2 | Health problems | `health-problem/` | `health/problems`, `automations/{automation_id}/health`, `automations` (CHANGED), `automations/{automation_id}` (CHANGED) | 4 | 1, automation, notify | draft |
| 3 | Instagram account health | `instagram-account/instagram-account-health/` | `social/instagram/accounts/{channel_account_id}/health` | 1 | 2, instagram-account, channel-connection, instagram-sending | draft |
| 4 | Ad window | `automation/automation-run/` and `contact/` (changes only) | — | 0 | contact, instagram-webhook | draft |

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
   an ad referral arrives ────► the ad-started conversation's start time              4
```

---

## 1. Automation outcomes — rev 1 (2026-12-01) — awaiting your OK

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

## 2. Health problems — draft

Written after sub-domain 1 is confirmed: `app.health_problems`, the health evaluation, the automation health fields,
alerts (WC-3, WC-6), routes 3–6.

## 3. Instagram account health — draft

Written after sub-domain 2: the account-health read (route 7), webhook-silence detection, the token-check and insights
problems (WC-4, WC-5).

## 4. Ad window — draft

Written after sub-domain 3: Meta's policy check first (H-D10), then the stored start time and the 7-day rule (WC-7).
