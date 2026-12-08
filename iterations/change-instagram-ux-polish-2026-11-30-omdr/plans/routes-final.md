# Meepzo API — Instagram UX polish (reset date, insights reconnect and catch-up, mentions, unconfirmed replies, paced reads), final routes, sub-domain by sub-domain

**Route review final — 2026-11-30.** All five sub-domains confirmed by the user (rev 1); MNQ2 answered: `came_in_via` is written by her first run only ([U-D19](decisions.md)). Synced at Close: the two due indexes are keyed `(due, id)` (U-D29).

Started from branch `feat/instagram-automation` at `8465c3ed`. Every decision reads **today → after**; today is the
code as built (`src/domains/…`, `file:line`). Sources: [`coverage.md`](coverage.md) (U1–U6, U9; Reconciliation
RC1–RC10; `B:<line>` = `intake-files/BRIEF.md`), [`decisions.md`](decisions.md) (U-D1–U-D13 — the user's answers are
binding), [`route-changes.md`](route-changes.md) (RC-n), [`db-changes.md`](db-changes.md),
[`worker-changes.md`](worker-changes.md) (WC-n). Where this review improves a proposal of those three files, the
decision says so ("proposal: …").

## File header — legend

Paths are under `/api/v1/app`; `{x_id}` is a public id; **Gate** is the permission the caller needs; **Idem** `req` =
`X-Idempotency-Key` required, `-` = none (as built); `*` = required. Route numbers are the earlier reviews' (launch,
inbox, engage, insights); this iteration adds **no route** — every row below is an existing route whose behaviour or
answer changes, additively, on the same major version (B:46).

## File header — sub-domains (in build order)

Each sub-domain builds on the ones above it only where its "Builds on" cell says so; 1, 2 and 5 are independent and
may run in parallel lanes.

| # | Sub-domain | Folder (`src/domains/…`) | Paths (`/app/…`) | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Month-limit copy (U1) | `billing/sub-domains/entitlement/` (the refusal) — callers in `app/sub-domains/broadcast/`, `app/sub-domains/automation/` | `broadcasts/{broadcast_id}/send`, `automations/{automation_id}/go-live` | 2 changed (75, 32) | the month count (`instagram-sending/message-month-count.service.ts`) | **final (rev 1, confirmed 2026-11-30)** |
| 2 | Instagram insight (U2, U3) — with channel-account's permission write | `app/sub-domains/instagram-account/instagram-insight/` (+ `app/sub-domains/channel-account/`) | `social/channel-accounts/{channel_account_id}/capabilities` | 1 changed (153) | channel-account, channel-connection (reconnect) | **final (rev 1, confirmed 2026-11-30)** |
| 3 | Instagram mention (U4, U5) — with the webhook intake | `app/sub-domains/instagram-account/instagram-mention/` (+ `app/sub-domains/instagram-webhook/workers/`) | `social/instagram/accounts/{channel_account_id}/mentions` (answer unchanged) | 0 changed (180 fills in later, same contract) | contact, automation-run, instagram-sending repair duties | **final (rev 1, confirmed 2026-11-30)** |
| 4 | Instagram comment (U6) | `app/sub-domains/instagram-account/instagram-comment/` | `social/instagram/accounts/{channel_account_id}/comments…` | 2 changed (175, 176) | 3's repair-duty pattern, the Meta client | **final (rev 1, confirmed 2026-11-30)** |
| 5 | Instagram media — paced live reads (U9) | `app/sub-domains/instagram-account/instagram-media/` | `social/instagram/accounts/{channel_account_id}/media`, `…/stories`, `…/tagged-media` | 3 changed (13, 14, 181) | channel-connection usage | **final (rev 1, confirmed 2026-11-30)** |

Total: **0 new routes, 8 changed, 0 removed** — 1 the refusal's copy and the go-live problem carry the reset date; 2
route 153's `insights` turns to reconnect after Meta's refusal (the read is unchanged, the stored list changes); 3 no
route contract changes (route 180's blank rows fill in); 4 route 175 shows `unconfirmed`, route 176 answers it and
refuses a second reply meanwhile; 5 routes 13, 14 and 181 record Meta usage and wait on the pace.

## File header — code layout and tables without routes

No new table and no new folder of routes. Every table below is an existing one; the "Written by" cell is who writes
the change.

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 2 | `app.channel_accounts` (`scopes`, `scopes_read_at`) | `channel-account/` | the channel-account service — the insights refusal from the snapshot task (IS1), cleared by a reconnect (IS3) |
| 2 | `app.instagram_insight_snapshots` | `instagram-account/instagram-insight/` | the snapshot task — the day's read and the catch-up (IS5) |
| 3 | `app.instagram_mentions` | `instagram-account/instagram-mention/` | the webhook mention intake (MN1, MN2) and the new text re-read task (MN4) |
| 3 | `app.contacts` | `contact/` | the contact service through the inbound seam (`recordInboundContactEvent`, MN2) |
| 4 | `app.instagram_comments` | `instagram-account/instagram-comment/` | route 176 (CM1) and the new reply-settle task (CM3) |

New worker files: `instagram-account/instagram-mention/workers/instagram-mention-text-reread.processor.ts` (MN4) and
`instagram-account/instagram-comment/workers/instagram-comment-reply-settle.processor.ts` (CM3) — each a due-date duty
on `instagram-sending-repair` plus its task handler on `instagram-tasks`.

## File header — rules for every sub-domain

| # | Rule |
| --- | --- |
| K1 | **Additive, same major** (B:46): no new route; new values (`reply_state` `unconfirmed`, `answered` `unconfirmed`) and new fields (`unconfirmed_reply`, `resets_on` on `automation_not_ready`) only add; nothing is renamed or removed. `docs/routes.txt` is unchanged; the OpenAPI descriptions of the eight routes are updated. |
| K2 | **i18n** (B:48): every new or reworded message is a key in `src/shared/locales/en/errors.json` first, then `es`; no raw string. |
| K3 | **Forward migrations only** (B:58): new columns, indexes and keys in one forward migration per table; a new `CHECK` on a split table in a migration of its own (as engage's partitioned CHECK swaps); FORCE RLS and every organization policy stay as built — the new columns ride the existing policies, the cross-organization duty reads use the retention arm already in each table's `USING`. |
| K4 | **Workers pull-based** (B:51): every new background read is a due time stored in Postgres, listed every minute by a repair duty (`runDueDateQueue`, the missed-comment sweep's pattern), claimed per organization `FOR UPDATE SKIP LOCKED` and moved on in that commit, then handed to `instagram-tasks` after the commit with a job id that names the row and its try (a repeat adds nothing). Off unless `env.SENDING_ENABLED` (the task worker runs only then), as the snapshot sweep. Tenant tasks carry `organizationPublicId`. |
| K5 | **Every Meta call records usage and respects the pace** (B:24, B:56): a read a person waits on stops at the senders' `wait` (≥ 95 %); a background read stops at 80 % (`readUsagePercent`, P93 — the missed-comment look's line), so DMs always win. Only Meta's code 190 breaks a connection or account, as today. |
| K6 | **Text never reaches a log or Sentry** (engage K2): mention text, comment and reply text, usernames — ids, kinds and Meta codes only. |
| K7 | **Unverified with Meta**: owner test **EO1** (the mention payload and reads — now also the author's id), **NO1** (the insight metric names and a past day's read) and the comment replies read (the D64 class). The design holds whichever way they land; a failing test changes a Meta call or a default, not a route. |

| Sub-domain | Pointer | On delete | When the user is purged |
| --- | --- | --- | --- |
| 4 | `instagram_comments.unconfirmed_reply_by_user_id` **new** | → `auth.users` `ON DELETE SET NULL` (as `replied_by_user_id`) | emptied; a later settle to `team` keeps `replied_by_user_id` null (shown as no replier) |

## File header — connections

```text
1) WHO POINTS AT WHOM                       A ──► B = a column on A points at B
   app.channel_accounts ◄── app.instagram_insight_snapshots · app.instagram_mentions · app.instagram_comments
   app.channel_connections ◄── app.channel_accounts (its scopes stand while the account's are null)
   app.contacts ◄────────── app.instagram_mentions (contact_id — now also a new person, U4)
   auth.users ◄──────────── app.instagram_comments (replied_by_user_id · unconfirmed_reply_by_user_id new)

2) THE GRAPH — each row points at the columns marked ●  (○ = writes there through its service)

                        Accounts  Connections  Contacts  Users  Month count
   1  Month-limit copy                                          ●
   2  Instagram insight  ●○        ●
   3  Instagram mention  ●                      ●○
   4  Instagram comment  ●                      ●         ●
   5  Instagram media    ●         ● (usage)

3) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   75 send / 32 go-live at the limit ► 409 naming resets_on
   snapshot read refused (auth, not 190) ► 2 the account's scopes lose instagram_manage_insights       [worker]
   reconnect (routes 1–5) ───────────► 2 the account's scopes cleared — the new login's list stands
   the day's snapshot stored ────────► 2 the account's missed days (≤ 7 ended days) read once a day     [worker]
   webhook mention with author id ───► 3 one contact (seam kind mention) · the mention run (as today)   [worker]
   mention stored without text ──────► 3 up to 3 text re-reads (+15 min, +2 h, +24 h)                   [worker]
   176 reply, Meta silent ───────────► 4 unconfirmed · up to 3 replies reads (+2, +6, +15 min)          [worker]
   13 / 14 / 181 ────────────────────► 5 usage recorded; a pace wait answers 503 + Retry-After
```

---

## 1. Month-limit copy — rev 1 (2026-11-30) — no nested sub-domains; final (rev 1, confirmed 2026-11-30)

Code: the **entitlement sub-domain** of billing — `billing/sub-domains/entitlement/entitlement-refusal.util.ts`, the one
producer of plan refusals (`buildPlanRefusal`) — and its two callers: the broadcast send (route 75,
`broadcast.service.ts:714-731`) and the automation go-live (route 32, `automation.service.ts:1311-1323`). The section
lives with the refusal's owner; the callers change only what they pass.

1.1 Decisions (whole sub-domain) · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes (whole sub-domain) ·
1.12 Nested sub-domains.

When an organization's DMs are used up, the refusal's copy names the day sending resumes — the refusal's own
`resets_on`, which is already right for both counting modes (RC1). Route numbers: 75 and 32.

### 1.1 Decisions (whole sub-domain)

Taken on U-D11 (AMBER, the recommendation) — change any of them before you confirm.

| # | Decision |
| --- | --- |
| ML1 | **Where it lives**: the copy belongs to the refusal's owner, billing's entitlement module (`buildPlanRefusal`, `entitlement-refusal.util.ts:82-85`). Today `message_month_limit_reached` is produced in exactly one place — route 75's `assertMonthLimitNotReached` (`broadcast.service.ts:714-731`); the go-live problem is a separate list item (`automation.service.ts:1311-1323`); the plan guard enforces `read_only` only (`entitlement-plan-guard.util.ts:43`), so the `limit:message_month_limit` declarations on routes 32, the two failed-message retries and 75 answer nothing of their own. After: the same two producers, nothing new. |
| ML2 | **The refusal's message interpolates `resets_on`** ([U-D11](decisions.md)). Today the builder passes no message params (`new ConflictError('errors:messageMonthLimitReached')`, `:83`) and both locales say "wait until the 1st" (`en/errors.json:398`, `es/errors.json:398`) — wrong under `BILLING_PERIOD_COUNTERS_ENABLED`, where `resets_on` is the billing period's end (`message-month-count.service.ts:227-251`). After: `new ConflictError('errors:messageMonthLimitReached', { resets_on: input.resetsOn })`; en "You used all your DMs for this period. Upgrade, or wait until {{resets_on}}." · es "Usaste todos tus DM de este periodo. Mejora tu plan o espera al {{resets_on}}." The date is interpolated as the field spells it (`YYYY-MM-DD`); the frontend formats it from the `resets_on` field. The body (`limit`, `used`, `resets_on`) is unchanged. Other option: format the date per locale inside the copy — no message formats dates today, so not now. |
| ML3 | **The go-live problem carries the date** ([U-D11](decisions.md)). Today go-live's month check calls `readOrganizationPlanStop` (`message-month-count.service.ts:210-214`), which answers `'plan_limit'` only, so the `month_limit_reached` problem has no date (`automation.service.ts:1316-1321`, key `automationProblems.month_limit_reached`, `errors.json:379`). After: the automation's month port (`AutomationMonthLimitPort`, `automation.types.ts:324-332`) reads `readMonthLimitReached` (already built, `:227-251`, answers `{ limit, used, resetsOn }`); the problem gets `messageParams: { resets_on }` (problems already carry params, `automation.types.ts:70`), and the `409 automation_not_ready` body gains the top-level field `resets_on` when that problem is listed — an existing shared field (`APP_ERROR_FIELD_KINDS`), additive (K1); `errors[]` items keep `field`, `reason`, `message` only (`validation.error.ts:4-16`). Copy: en "You used all your DMs for this period. Upgrade, or wait until {{resets_on}}." · es "Usaste todos tus DM de este periodo. Mejora tu plan o espera al {{resets_on}}." Other option: the message only, no top-level field. |
| ML4 | **The notes that say "the 1st of next month"** are corrected: the `resetsOn` field note (`entitlement-refusal.util.ts:26`) and the `resets_on` field note (`app.error.ts:45`) now say "the day the count starts again — the next 1st in calendar counting, the billing period's end with `BILLING_PERIOD_COUNTERS_ENABLED`". No behaviour. |

### 1.2 Open questions

None — U-D11 answers it.

### 1.3 Tables and relations

None — no table changes. The date comes from the month count as built (`app.message_month_counts`, calendar or
billing period, `message-month-count.repository.ts:96-117`).

### 1.4 Permissions

Unchanged.

| Code | Routes | Held by default |
| --- | --- | --- |
| `automation:update` | 75 (broadcast send), 32 (go-live) | as today |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>`; the active organization from the token; team organizations only |
| Writes | route 75 needs `X-Idempotency-Key`; route 32 takes none (as built, AU3) |
| Success | `200` with `{ data, meta }` |
| Errors | `{ error: { type, code, reason, detail, errors[], …fields } }` — `400`, `401`, `403`, `404`, `409`, `422` as each route's description lists |

### 1.6 Objects returned

| Object | Shape |
| --- | --- |
| Month-limit refusal (route 75) | `409` · `reason: message_month_limit_reached` · `detail` (now names the date) · `limit`, `used`, `resets_on` — unchanged fields |
| Go-live refusal (route 32) | `409` · `reason: automation_not_ready` · `errors[]` (`field`, `reason`, `message`) · **+ `resets_on`** when a `month_limit_reached` item is listed |

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 75 | POST | `/broadcasts/{broadcast_id}/send` | Send a broadcast — the month refusal's copy names `resets_on` **(changed)** | `automation:update` | req |
| 32 | POST | `/automations/{automation_id}/go-live` | Go live — the `month_limit_reached` problem names the date; the body carries `resets_on` **(changed)** | `automation:update` | - |

### 1.8 Request details

Unchanged — no query or body changes on either route.

### 1.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 75 | `409` · `message_month_limit_reached` | the DMs of the period are used up — `detail` now "… wait until <resets_on>" (ML2) |
| 32 | `409` · `automation_not_ready`, item `month_limit_reached` | the same — the item's message names the date, the body carries `resets_on` (ML3) |

Every other answer of both routes is as built.

### 1.10 Rules worth knowing

- The date is the count's own: the calendar month's next 1st in the organization's time zone, or the billing period's
  end with `BILLING_PERIOD_COUNTERS_ENABLED` — the copy never computes a date.
- The send claim's own month guard (`InstagramSendGateService`, a run ending on `plan_limit`) shows no copy and is
  unchanged.

### 1.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| MLC1 | ML2: `buildPlanRefusal`'s `message_month_limit_reached` case passes `{ resets_on }`; `messageMonthLimitReached` reworded in `en` then `es`; the unit test of the builder asserts the params |
| MLC2 | ML3: `AutomationMonthLimitPort` reads `readMonthLimitReached`; the go-live problem's `messageParams` and the top-level `resets_on`; `automationProblems.month_limit_reached` reworded in `en`, `es`; the container wiring of the port; route 32's OpenAPI description names `resets_on` |
| MLC3 | ML4: the two field notes; tests — route 75 and route 32 at the limit in calendar and billing-period counting (the message carries the date, the body `resets_on`), `es` copy rendered |

### 1.12 Nested sub-domains

None.

---

## 2. Instagram insight — rev 1 (2026-11-30) — no nested sub-domains changed; final (rev 1, confirmed 2026-11-30)

Code: the **`instagram-insight` sub-domain folder** — `app/sub-domains/instagram-account/instagram-insight/` — its
snapshot task and sweep (`workers/instagram-insight-snapshot.processor.ts`) and repository; with **a write into
channel-account through its service** (the refusal) and channel-account's reconnect writes
(`channel-account.repository.ts`). Its nested `instagram-story-insight/` is unchanged.

2.1 Decisions (whole sub-domain) · 2.2 Open questions · 2.3 Tables and relations · 2.4 Permissions · 2.5 Common to every route ·
2.6 Objects returned · 2.7 Routes · 2.8 Request details · 2.9 Errors · 2.10 Rules worth knowing · 2.11 Code changes (whole sub-domain) ·
2.12 Nested sub-domains.

A refused insights permission is remembered on the account, so route 153 asks for a reconnect and the sweep stops
tasking it (U2); a missed account day is read on a later day (U3). Route number: 153.

### 2.1 Decisions (whole sub-domain)

Taken on U-D7 and U-D8 (your answers) — change any of them before you confirm.

| # | Decision |
| --- | --- |
| IS1 | **The refusal is recorded on the account** ([U-D7](decisions.md)). Today a Meta permission refusal (`auth`, not code 190 — `isMetaPermissionRefused`, `instagram-insight-snapshot.processor.ts:156-160`) on a post read (`:341`) or the account read (`:485`) only ends the task `skipped · permission_not_granted`; nothing is stored, so the next hour reads Meta again. After: both places call the channel-account service's new `recordFeaturePermissionRefused` (feature `insights`) in the task's database slot, its own unit: one guarded `UPDATE app.channel_accounts SET scopes = array_remove(coalesce(scopes, <its connection's scopes>), 'instagram_manage_insights'), scopes_read_at = now()` on the live account, only `WHERE scopes IS NULL OR 'instagram_manage_insights' = ANY(scopes)` — a repeat changes nothing. Code 190 still breaks the account (`markAccountBroken`, `:487-501`) as today. The write is channel-account's (its repository owns the SQL); the insight processor never touches the table. |
| IS2 | **Route 153 reads it as built**. Today the feature check reads `account.scopes ?? connection.scopes` (`channel-account.service.ts:1857`) and a missing permission already answers `is_allowed: false`, `reason: permission_not_granted`, `permission: instagram_manage_insights`, `fix: reconnect` (`:200-227`, `CHANNEL_FEATURE_REFUSAL_FIXES` `channel-account-capabilities.constants.ts:187-195`). After: no code change to the read — the stored list now lacks the permission, so route 153's `insights` turns to reconnect; the answer's shape is unchanged (K1); the insight routes 185–188 are unchanged (the screens show the prompt from route 153). Other option: a new blocker `insights_refused` — rejected, the feature's `fix` already says it. |
| IS3 | **A reconnect clears it** ([U-D7](decisions.md): "a reconnect that grants it rewrites the list"). Today no code writes `channel_accounts.scopes` (`null` everywhere, so the connection's stand — schema note `channel-account.schema.ts:83-91`); a reconnect rewrites only the connection's `scopes` from the login (`channel-connection.service.ts:518`), and neither account write of the reconnect touches the account's (`upsertConnected` `channel-account.repository.ts:404-436`, `attachToConnection` `:442-458`). After: both set `scopes = NULL, scopes_read_at = NULL`, so the new login's list stands for the account: granted → `insights` allowed again; not granted → still reconnect. Proposal: "rewrites the list" → cleared to `null` (the schema's own meaning of "the connection's stand"). Other option: copy the login's list onto the account. |
| IS4 | **The sweep skips a refused account** (WC-2). Today the hourly sweep lists every connected account still without its ended day (`listConnectedForInsightSnapshotSweep`, `instagram-account.repository.ts:664-693`), and each task then skips at its feature check (`instagram-insight-snapshot.processor.ts:244-251`) — one task per refused account every hour. After: the listing also requires `'instagram_manage_insights' = ANY(coalesce(channel_accounts.scopes, channel_connections.scopes))` (a join on the account's connection; both tables carry the retention arm in `USING`, `channel-connection.schema.ts:142`, `channel-account.schema.ts:175`). The task's own check stays (the listing is a filter, the check is the rule). |
| IS5 | **The account's missed days are read once a day** ([U-D8](decisions.md), WC-3). Today the task reads yesterday only (`readOrganizationDay` `instagram-insight.repository.ts:81-100`; the handler's note "a day still missing is a gap, never back-filled", processor `:543-544`). After: inside the same task, once the day's rows are stored (`storeSnapshots`, `:525`), the account's missing days among the **seven ended days before today** (yesterday and the six before it) that are later than the account's oldest account snapshot (holes only — never history from before the first snapshot) are read one by one: `readInstagramAccountInsights` with that day's `since` / `until` in the organization's time zone (`meta-graph.client.ts:816-847`), no demographics (lifetime only, `:861-893`), no posts; each day stored in its own unit through `recordSnapshot` (the once-per-day key makes it an upsert, `instagram-insight.schema.ts` `idx_instagram_insight_snapshots_once`). Before each read the account's usage: ≥ 80 % → stop (K5). Meta answering no numbers → nothing stored (the day stays "no data"); Meta down or busy → stop. A day is so read at most once a day while it is in the window — at most six tries in the worst case, only when a hole exists. Proposal: WC-3 said "the sweep also reads" → the sweep's listing is unchanged for U3; the catch-up rides the account's one successful task of the day. Other option: store an empty row after one empty answer so a day is read exactly once. |
| IS6 | **A post's missed day stays "no data"** ([U-D8](decisions.md), RC3): post numbers are lifetime only (`readInstagramMediaInsights`, `meta-graph.client.ts:905-927`), so a past day cannot be read again. No change to the post reads. |

### 2.2 Open questions

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| ISQ1 | Does Meta answer a **past** day's `period=day&metric_type=total_value&since&until` read with that day's numbers (owner test **NO1**, K7)? | yes · only recent days · no | plan as yes; an empty answer stores nothing and the day shows "no data" — if NO1 says no, IS5 is turned off by its window constant, no route changes |

Until you answer, the plan follows the recommendation.

### 2.3 Tables and relations

| Table | Holds | Change |
| --- | --- | --- |
| `app.channel_accounts` | the account and its own Meta permissions | **no new column** — `scopes` loses `instagram_manage_insights` on a refusal (IS1), `scopes_read_at` is written for the first time; both cleared on a reconnect (IS3) |
| `app.instagram_insight_snapshots` | Meta's daily numbers per account and post (split by month, 13 months) | **unchanged shape** — catch-up account rows for past days (IS5), `demographics` null on them |

```text
app.channel_connections ──< app.channel_accounts ──< app.instagram_insight_snapshots (subject account | media)
   scopes (the login's)       scopes (null = the connection's stand; refused → without the permission)
```

**PostgreSQL design**: no migration. The catch-up's read of the window's stored days uses
`idx_instagram_insight_snapshots_read` (`organization_id, channel_account_id, subject, snapshot_date DESC`) and names
`snapshot_date`, so the month parts are pruned. The sweep's join reads `channel_connections` by its key. RLS
unchanged: both tables organization policy with USING and WITH CHECK, enabled and forced; the sweep stays on the
retention arm. `scopes` keeps its bound (`META_PERMISSION_NAMES_MAX`); the schema note on `scopes_read_at` changes to
"when Meepzo last learned the account's permissions (a Meta refusal, later the token check); empty while the
connection's stand".

### 2.4 Permissions

Unchanged.

| Code | Routes | Held by default |
| --- | --- | --- |
| `channel-account:read` | 153 | as today |
| `instagram-account:read` | 185–188 (unchanged) | as today |

### 2.5 Common to every route

As 1.5; route 153 is a read (never Meta, never a write).

### 2.6 Objects returned

| Object | Shape |
| --- | --- |
| Capabilities (route 153) | unchanged — each feature `{ feature, is_allowed, reason, permission, plan_switch, fix }`; after a refusal `insights` is `{ is_allowed: false, reason: permission_not_granted, permission: instagram_manage_insights, fix: reconnect }` |
| Account insights (route 185) | unchanged — the series now has the filled days; a day never read is absent, as today ("no data") |

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 153 | GET | `/social/channel-accounts/{channel_account_id}/capabilities` | What the account can do — `insights` says reconnect after Meta refused the permission **(changed)** | `channel-account:read` | - |

### 2.8 Request details

Unchanged.

### 2.9 Errors

None new — route 153 answers as built (`404 channel_account_not_found`, `404 team_organization_required`).

### 2.10 Rules worth knowing

- **The refusal is written into channel-account through its service**, never by the insight repository; only an
  `auth` refusal that is not code 190 records it — 190 still breaks the whole account (B:49).
- Every catch-up read passes the connection's usage recorder (the task's `call.recordUsage`) and runs at the task's
  priority, below every other task on the queue (`INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY`, B:51).
- A refused account costs nothing per hour until a reconnect clears the refusal (IS3, IS4).

### 2.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| ISC1 | IS1: `ChannelAccountService.recordFeaturePermissionRefused` + the guarded repository update (`scopes`, `scopes_read_at`); the snapshot processor's two refusal paths call it (the `InstagramInsightSnapshotServices` pick gains it); the result outcome stays `skipped · permission_not_granted` |
| ISC2 | IS3: `upsertConnected` and `attachToConnection` clear `scopes` and `scopes_read_at`; the schema notes of both columns |
| ISC3 | IS4: the sweep listing's permission filter (join on the connection) |
| ISC4 | IS5: the catch-up after `storeSnapshots` — the repository's read of the window's stored account days and the account's oldest day, the per-day read and store, the 80 % stop; the window constant `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 7` in `instagram-insight-snapshot.constants.ts`; the handler's notes |
| ISC5 | Tests: a refused read records the permission once (a repeat changes nothing) and route 153 then says reconnect; a reconnect with and without the permission; the sweep lists no refused account; a hole filled, an empty answer stores nothing, the 80 % stop, no catch-up before the first snapshot; another organization's account untouched; the `test:rls-role` lane |

### 2.12 Nested sub-domains

None changed — `instagram-story-insight/` (route 188, the story webhook) is untouched.

---

## 3. Instagram mention — rev 1 (2026-11-30) — no nested sub-domains; final (rev 1, confirmed 2026-11-30)

Code: the **`instagram-mention` sub-domain folder** — `app/sub-domains/instagram-account/instagram-mention/` (schema,
repository, service, a new `workers/` folder) — and the webhook mention intake (`takeInMention`,
`instagram-webhook/workers/instagram-webhook-intake.processor.ts:1631-1726`), which writes the contact through the
contact service's inbound seam.

3.1 Decisions (whole sub-domain) · 3.2 Open questions · 3.3 Tables and relations · 3.4 Permissions · 3.5 Common to every route ·
3.6 Objects returned · 3.7 Routes · 3.8 Request details · 3.9 Errors · 3.10 Rules worth knowing · 3.11 Code changes (whole sub-domain) ·
3.12 Nested sub-domains.

A mention from someone new becomes one contact when Meta names her (U4); a mention stored without its text gets it
from a bounded later read (U5). No route changes its contract; route 180's blank rows fill in.

### 3.1 Decisions (whole sub-domain)

Taken on U-D9 (your answer) and U-D12 (AMBER, the recommendation) — change any of them before you confirm.

| # | Decision |
| --- | --- |
| MN1 | **The mention read asks for the author's Instagram user id** ([U-D9](decisions.md), RC5). Today the caption read asks `mentioned_media.media_id(…){caption,username,timestamp,permalink,media_type}` (`meta-graph.client.ts:722`) and the comment read `mentioned_comment.comment_id(…){text,username,timestamp}` (`:762`); the intake stores `mentioned_by_instagram_user_id: null` always (`instagram-webhook-intake.processor.ts:1681`). After: the caption read adds `owner{id}`, the comment read `from{id,username}` ⚠️ unverified (owner test **EO1**, K7); `InstagramMentionGraphText` gains `authorInstagramUserId` (digits, the shared `INSTAGRAM_ID_*` rule, else `null`); it is stored in `mentioned_by_instagram_user_id`. A mention whose author id is the account's own is skipped `own_comment`, as the username check does today (`:1648-1650`). |
| MN2 | **With an id, one contact** ([U-D9](decisions.md), B:53). Today a mention links a contact only when one exists by username (`findLiveContactByUsername`, `:1665-1674`); a new person is never created. After: inside the intake's one unit — her lock first (`lockInboundContact`, the lock order's first lock, WH26), then the event marked, then `recordInboundContactEvent` (`contact.service.ts:1309-1340`) with a new seam kind **`mention`**: public like a comment — it moves her last-message time and opens **no** chat window, adds no comment count and sets no first message. Exactly one contact under concurrent events: the upsert on `idx_contacts_organization_account_instagram_user` (`contact.schema.ts:118-122`), the comment path's key. A new contact gets the comment path's after-commit steps (the profile read, `new_contacts` +1 — `contact.service.ts:1280-1290`). Without an id → as today (the username link only, no contact). |
| MN3 | **The run, within today's rules** (RC6, B:15). Today `startMentionRun` (`automation-run.service.ts:549-574`) runs when the account's automations are on, the row is new and her contact is known; a caption mention needs her open window, else `no_message_path`; and `mention` is still in `APP_UNTESTED_META_TRIGGER_TYPES` (`instagram-sending.constants.ts:74-86`), so go-live refuses it and no live `mention` automation can exist until EO1 passes. After: unchanged — the call now also happens for a new person. Because a mention opens no window (MN2), a new person from a **caption** mention ends `no_message_path`; a **comment** mention takes the private-reply path (EO1). Her `came_in_via` is written by her first run as for every contact (`recordFirstRun`, `contact.repository.ts:945-975`, CT3) — `mention` when the mention run is her first (see MNQ2). |
| MN4 | **The text is read again, at most 3 more times** ([U-D12](decisions.md), WC-4). Today a failed or usage-held read stores the row with `text` null and `is_text_read = false` (`readMentionText`, `:1570-1617`), never retried (IM2). After: two columns (3.3) — the intake sets `next_text_read_at = mentioned_at + 15 minutes` when the text was not read; a new repair duty `mention-text-reread` (every minute, `instagram-sending-repair`, K4) lists the due rows across organizations, claims them per organization and moves each on, then hands each a task on `instagram-tasks` at the snapshot's priority (the lowest); the task reads the account's usage (≥ 80 % → moved on 15 minutes, not counted), makes the same one read as the intake (with MN1's fields), and counts it in `text_reread_count`. Read → `text`, `permalink`, `media_type`, `mentioned_by_username`, `mentioned_by_instagram_user_id` filled, `is_text_read = true`, `next_text_read_at = NULL`. Not read → next at +2 hours, then +24 hours; after the third, `NULL` (given up — the list keeps "open on Instagram"). Code 190 → the account breaks and the row is given up; the account not connected → given up. Bounded by the 90-day keep (the part is dropped). Proposal: `text_read_count` → **`text_reread_count`** (it counts the repair's reads, 0–3, not the intake's). |
| MN5 | **A re-read fills, never starts**: it links her contact when one exists by then (by id, else username) but creates no contact and starts no run — the mention is at least 15 minutes old and a late first DM would surprise her. Other option: create the contact and start the run while within her window. |
| MN6 | **Rows stored before this ship get the same reads**: the forward migration sets `next_text_read_at = now()` on rows with `is_text_read = false` (all within the 90-day keep). Other option: new rows only. |
| MN7 | **The contact erase** (IM5) also sets `next_text_read_at = NULL`, so a re-read never refills an erased person's mention. |

### 3.2 Open questions

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| MNQ1 | Does Meta return the author's id — `owner{id}` on `mentioned_media`, `from{id}` on `mentioned_comment` (owner test **EO1**)? | both · comment only · neither | plan as both; whatever Meta leaves out reads `null` and that mention is stored as today, with no contact — MN1 changes its fields, no route changes |
| MNQ2 | `came_in_via` when no run starts (today always — the `mention` trigger cannot go live before EO1). U-D9 says the contact comes in `via mention`. | set by her first run only (CT3) · also set at creation | **by her first run only** — set at creation, it would stop `recordFirstRun` (`WHERE came_in_via IS NULL`) from ever writing her first automation; a mention contact with no run then has no `came_in_via`, as a commenter with no run **Answered 2026-11-30: by her first run only ([U-D19](decisions.md)).** |
| MNQ3 | Is the author id the same Instagram-scoped id the comment path and DMs key her by, so one person stays one contact (EO1)? | yes · no | plan as yes (the comment path keys by `from.id`); if not, MN2 links by username only and creates no contact |

Until you answer, the plan follows the recommendations and every row that rests on them says so.

### 3.3 Tables and relations

| Table | Holds | Change |
| --- | --- | --- |
| `app.instagram_mentions` | each @mention (split by month on `mentioned_at`, 90 days) | `contact_id` and `mentioned_by_instagram_user_id` now set for a new person (MN1, MN2); **+ `text_reread_count`, `next_text_read_at`** (MN4) |
| `app.contacts` | the people of the account | **unchanged shape** — a contact from a mention (`came_in_via` `mention` already allowed, `20261128110300`) |

`app.instagram_mentions` — added columns

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `text_reread_count` | `smallint` | no | `0` | `BETWEEN 0 AND 3` — the repair's reads done |
| `next_text_read_at` | `timestamptz` | yes | | when the next read is due; `NULL` = none due; never set while `is_text_read` |

```text
app.channel_accounts ──< app.instagram_mentions ──> app.contacts (contact_id — known, or new from the author id)
```

**PostgreSQL design**: forward migration `<timestamp>_app_instagram_mentions_text_reread.sql` — `ALTER TABLE
app.instagram_mentions ADD COLUMN …` on the split parent (the parts take it), the back-fill of MN6, and index
`idx_instagram_mentions_text_reread_due (next_text_read_at, id) WHERE next_text_read_at IS NOT NULL` —
the duty's oldest-due-first listing, local to each month part (small parts, 90 days). The two checks
`chk_instagram_mentions_text_reread_count` (`text_reread_count BETWEEN 0 AND 3`) and
`chk_instagram_mentions_text_reread_due` (`next_text_read_at IS NULL OR NOT is_text_read`) in a migration of their own
(K3). Drizzle schema and its notes updated. RLS unchanged: organization policy with USING and WITH CHECK, enabled and
forced, the retention arm in USING (`instagram-mention.schema.ts:175`) — the duty's listing reads through it; the claim
and the task write in the organization's own context. Branch: none (accounts have none).

### 3.4 Permissions

Unchanged.

| Code | Routes | Held by default |
| --- | --- | --- |
| `instagram-account:read` | 180 | Owner, Admin, Editor, Viewer |

### 3.5 Common to every route

As 1.5; route 180 is a read that never calls Meta.

### 3.6 Objects returned

| Object | Shape |
| --- | --- |
| Instagram mention (route 180) | unchanged — `text` and `is_text_read` fill in after a re-read; `mentioned_by.contact_id` is now set for a new person too |

### 3.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 180 | GET | `/social/instagram/accounts/{channel_account_id}/mentions` | The mention list — **contract unchanged** (blank rows fill in later; no new field) | `instagram-account:read` | - |

No route of this sub-domain changes its contract (route count 0). Other option: an additive `is_text_pending` on the
mention — not needed: the frontend shows "open on Instagram" for `is_text_read: false` as today.

### 3.8 Request details

Unchanged.

### 3.9 Errors

None new.

### 3.10 Rules worth knowing

- **The contact is written through the contact service's inbound seam**, in the intake's one unit — the mention
  sub-domain never touches `app.contacts`; contacts import no channel sub-domain (the seam kind is the seam's).
- A mention never opens a chat window, so nobody is messaged who has not written to the account — except a comment
  mention's private reply, behind EO1 (B:15).
- The re-read task passes the connection's usage recorder; it never blocks a DM (K5).

### 3.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| MNC1 | MN1: the two Meta reads' fields and `InstagramMentionGraphText.authorInstagramUserId`; the own-mention check by id |
| MNC2 | MN2, MN3: seam kind `mention` (`ChannelInboundEventKind` in `app.channel-ports.ts`, the contact service's interaction rule); `takeInMention` — the lock, `recordInboundContactEvent` when the id is known, the author id stored, the run as today |
| MNC3 | MN4, MN6: the migration, schema, repository (due listing, claim, the re-read's update); the duty `mention-text-reread` in `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` and `scheduler.ts`, its task handler in `instagram-mention/workers/`, registered with the `instagram-tasks` handlers; the intake's first due time |
| MNC4 | MN7: the contact erase step clears `next_text_read_at` |
| MNC5 | Tests: a mention with an author id creates one contact under two concurrent events and starts the run (switch on, a comment mention); a caption mention from a new person ends `no_message_path`; no id → as today; the re-read fills the text, counts, spaces and gives up after 3, holds at 80 % without counting, never starts a run, skips an erased person; the back-fill; another organization's rows untouched; the `test:rls-role` lane |

### 3.12 Nested sub-domains

None.

---

## 4. Instagram comment — rev 1 (2026-11-30) — no nested sub-domains; final (rev 1, confirmed 2026-11-30)

Code: the **`instagram-comment` sub-domain folder** — `app/sub-domains/instagram-account/instagram-comment/` (schema,
repository, service, serializer, constants, a new `workers/` folder) and one new Meta client read.

4.1 Decisions (whole sub-domain) · 4.2 Open questions · 4.3 Tables and relations · 4.4 Permissions · 4.5 Common to every route ·
4.6 Objects returned · 4.7 Routes · 4.8 Request details · 4.9 Errors · 4.10 Rules worth knowing · 4.11 Code changes (whole sub-domain) ·
4.12 Nested sub-domains.

A public reply Meta may have taken without answering is shown `unconfirmed`, settled by up to three reads of the
comment's replies, and cannot be posted twice meanwhile (U6). Route numbers: 175, 176.

### 4.1 Decisions (whole sub-domain)

Taken on U-D10 (your answer) — change any of them before you confirm.

| # | Decision |
| --- | --- |
| CM1 | **An unanswered reply is kept as unconfirmed** ([U-D10](decisions.md), RC8). Today Meta's `no_answer` is the one "maybe delivered" reading (`MAYBE_DELIVERED_GROUPS`, `instagram-comment.service.ts:69`); route 176 then answers `200` with the comment unchanged (`:409-410`, `answerUnchanged` `:533-554`) and `reply_state` stays `none` — the reply looks lost and the team posts it again. After: on `maybe`, one update stores the reply as unconfirmed — `unconfirmed_reply_text`, `unconfirmed_reply_at = now()`, `unconfirmed_reply_by_user_id`, `reply_check_count = 0`, `reply_check_at = now() + 2 minutes` — and route 176 answers `200` with the comment `reply_state: unconfirmed`. A database failure there is logged and answered as today (never an error, so the key replays and the reply is never posted twice). |
| CM2 | **`unconfirmed` is shown, not stored in `reply_state`**. Today the stored `reply_state` is `none` · `team` (`INSTAGRAM_COMMENT_REPLY_STATES`, `instagram-comment.constants.ts:13`; `chk_instagram_comments_reply_state`, `chk_instagram_comments_replied` `instagram-comment.schema.ts:144-163`) and the serializer derives `automation` (`instagram-comment.serializer.ts:13-20`). After: the stored states and their checks stay; the serializer answers `unconfirmed` while `unconfirmed_reply_at` is set — `unconfirmed` › `team` › `automation` › `none`. So a second reply to a comment the team already answered keeps its `team` when Meta never posted it, and no check on the split table is swapped. Proposal: db-changes "`reply_state` gains `unconfirmed`" (stored) → derived from the new columns. Other option: store it — a partitioned CHECK swap, and a not-found settle could not tell `none` from an earlier `team`. |
| CM3 | **The settle: up to 3 replies reads over about 15 minutes** ([U-D10](decisions.md), WC-5). Today nothing reads a comment's replies (the client lists a post's comments with replies, `listInstagramMediaComments` `meta-graph.client.ts:1006+`, unverified D64; `readInstagramComment` `:1753-1773` reads `id,hidden` only). After: a new client read `listInstagramCommentReplies` — `GET /{comment_id}/replies?fields=id,text,timestamp,username,from` ⚠️ unverified (K7) — and a repair duty `comment-reply-settle` (every minute, K4) handing each due comment a task on `instagram-tasks` (`INSTAGRAM_INTAKE_LOW_PRIORITY` — a person waits on it). **Found** = a reply by the account (`from.id` its Instagram user id, else its username) with the same text once trimmed, timestamped at or after `unconfirmed_reply_at` less 5 minutes → `reply_state = team`, `replied_at` = Meta's time, `replied_by_user_id` = `unconfirmed_reply_by_user_id`, the unconfirmed columns cleared. **Not found** → the next read at +6, then +15 minutes after the reply; after the third, cleared — the comment shows its stored state again (`none` for a first reply). Meta down, busy, the pace at `wait` → read again in 5 minutes without counting, but never later than 1 hour after the reply, then cleared as not found. The comment gone (`comment_gone`) → marked deleted, cleared. Code 190 → the connection breaks (as the writes, K4 of engage), cleared. Meepzo never re-sends the reply (B:55). Other option: count every try, also Meta's failures (simpler, but a 15-minute outage would clear it and invite a double post). |
| CM4 | **A second reply is refused while unconfirmed** ([U-D10](decisions.md)). Today a reply is always allowed (`isAlreadyDone: () => false`, `:246`). After: route 176 with a **new** key on a comment with an unconfirmed reply → `409 instagram_comment_reply_unconfirmed` before any Meta call — a state conflict, the 409 of `docs/reference/api/response-codes.md`; i18n `instagramCommentReplyUnconfirmed`. The **same** key replays the first answer (`200`, `unconfirmed`) — idempotency as built (`idempotencyRequired`, `instagram-comment.routes.ts:56-60`; B:55). Hide, unhide and delete are unaffected; a delete clears the unconfirmed reply with the row. |
| CM5 | **Route 175 shows it**: `reply_state` gains `unconfirmed` and the comment gains `unconfirmed_reply: { text, at } \| null`; the `answered` filter gains `unconfirmed` (`answered=none` no longer lists an unconfirmed comment). All additive (K1). The list never calls Meta (as built). |
| CM6 | **The contact erase** (IC5) also clears the unconfirmed columns (the reply may quote her). |

### 4.2 Open questions

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| CMQ1 | Does `GET /{comment_id}/replies` list the account's own reply with `from` and `text` (unverified, the D64 class)? | yes · only through the post's comments with `replies` · no | plan as yes; a read Meta refuses (`refused`) counts as "not found", so the comment goes back to its state after three reads — an owner check before kickoff of CMC3 |

### 4.3 Tables and relations

| Table | Holds | Change |
| --- | --- | --- |
| `app.instagram_comments` | each comment and the team's reply (split by month on `commented_at`, 90 days) | **+ five columns** for the unconfirmed reply and its settle (CM1–CM3); `reply_state` and its checks unchanged (CM2) |

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `unconfirmed_reply_text` | `text` | yes | | the reply Meta may hold; ≤ 2,200 characters (`INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS`); never logged (K6) |
| `unconfirmed_reply_at` | `timestamptz` | yes | | when route 176 sent it |
| `unconfirmed_reply_by_user_id` | `bigint` | yes | | → `auth.users` `ON DELETE SET NULL` (as `replied_by_user_id`) |
| `reply_check_count` | `smallint` | no | `0` | `BETWEEN 0 AND 3` — the settle's answered reads |
| `reply_check_at` | `timestamptz` | yes | | the next settle read; `NULL` = none |

Checks: `chk_instagram_comments_unconfirmed` — `num_nonnulls(unconfirmed_reply_text, unconfirmed_reply_at,
reply_check_at) IN (0, 3)`; `chk_instagram_comments_unconfirmed_text` (length); `chk_instagram_comments_reply_check_count`
(range).

```text
app.channel_accounts ──< app.instagram_comments ──┬──> app.contacts (contact_id)
                                                ├──> auth.users (replied_by_user_id)
                                                └──> auth.users (unconfirmed_reply_by_user_id) new
```

**PostgreSQL design**: forward migration `<timestamp>_app_instagram_comments_unconfirmed_reply.sql` — the five
columns on the split parent, the user key `instagram_comments_unconfirmed_reply_by_user_fk` (`ON DELETE SET NULL`),
index `idx_instagram_comments_unconfirmed_reply_by_user (unconfirmed_reply_by_user_id) WHERE … IS NOT NULL` (the user
purge's SET NULL, as `idx_instagram_comments_replied_by_user`), index `idx_instagram_comments_reply_check_due
(reply_check_at, id) WHERE reply_check_at IS NOT NULL` (the duty's listing); the three checks in a
migration of their own (K3). Proposal: db-changes had `unconfirmed_reply_text` and `reply_check_at` → plus
`unconfirmed_reply_at`, `unconfirmed_reply_by_user_id`, `reply_check_count`, and no `reply_state` change. RLS
unchanged: organization policy with USING and WITH CHECK, enabled and forced, the retention arm in USING
(`instagram-comment.schema.ts:192-205`).

### 4.4 Permissions

Unchanged.

| Code | Routes | Held by default |
| --- | --- | --- |
| `instagram-account:read` | 175 | Owner, Admin, Editor, Viewer |
| `instagram-comment:manage` | 176 | Owner, Admin, Editor |

### 4.5 Common to every route

As engage's 1.5: base `/api/v1/app/social`, team organizations only (a personal one: read `404
team_organization_required`, write `422`); `{channel_account_id}` a `cha_` id of this organization's Instagram account,
not revoked; `{instagram_comment_id}` our `igco_` id.

### 4.6 Objects returned

| Object | Shape |
| --- | --- |
| Instagram comment | `{ id, channel_account_id, media, parent_id, commenter, text, commented_at, is_hidden, reply_state (none · automation · team · **unconfirmed**), replied_at, replied_by_user_id, automation_reply, **unconfirmed_reply: { text, at } \| null** }` — the write answers (176–178) keep leaving out the post's thumbnail |

### 4.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 175 | GET | `/social/instagram/accounts/{channel_account_id}/comments` | The comment inbox — `reply_state` may be `unconfirmed`, `answered=unconfirmed` **(changed)** | `instagram-account:read` | - |
| 176 | POST | `/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies` | Reply publicly — Meta silent → `unconfirmed`; a second reply refused meanwhile **(changed)** | `instagram-comment:manage` | req |

### 4.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 175 | `media_id`, `answered` = `none` \| `automation` \| `team` \| **`unconfirmed`** \| `any` (default), `limit` (≤ 50), `after` | — | Instagram comment[] |
| 176 | — | `text*` (1–2,200 once trimmed) — unchanged | Instagram comment |

### 4.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 176 | `409` · `instagram_comment_reply_unconfirmed` **new** | a new key while the comment's last reply is unconfirmed (CM4) |
| 176 | `200` | Meta did not answer — the comment `unconfirmed` (was: unchanged) |
| 175 | `400` · `answered` | a value outside the list |

Every other answer is as built (`404 channel_account_not_found`, `404 instagram_comment_not_found`, `409
instagram_not_connected`, `503 instagram_unavailable`, `400 text`).

### 4.10 Rules worth knowing

- The settle task is the only writer of a settle; it never posts anything (B:55).
- Its replies read passes the connection's usage recorder and waits on the pace (`wait`, K5).
- `unconfirmed_reply_text` is team text but may quote her — never logged, cleared on settle and by the erase.

### 4.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| CMC1 | CM1, CM4: route 176's `maybe` save; the `409` check before Meta; i18n `instagramCommentReplyUnconfirmed` (`en`, `es`); route 176's OpenAPI description |
| CMC2 | CM2, CM5: the migration, schema, repository (view row with the new columns, the `answered=unconfirmed` filter); the serializer's precedence and `unconfirmed_reply`; constants (`INSTAGRAM_COMMENT_ANSWERED_BY` gains `unconfirmed`); route 175's OpenAPI description |
| CMC3 | CM3: Meta client `listInstagramCommentReplies`; the duty `comment-reply-settle` (job names, `scheduler.ts`) and its task handler in `instagram-comment/workers/`; the timing constants (2 / 6 / 15 minutes, 5-minute retry, 1-hour cap) in `instagram-comment.constants.ts` |
| CMC4 | CM6: the contact erase step and the user purge's SET NULL list |
| CMC5 | Tests: route 176 with Meta silent answers `unconfirmed` and a replayed key the same; a new key `409`; found → `team` with the replier; not found ×3 → back to `none` (and to `team` for a second reply); Meta down → not counted, cleared at 1 hour; gone → deleted; route 175's filter and field; another organization `404`; the `test:rls-role` lane |

### 4.12 Nested sub-domains

None.

---

## 5. Instagram media — paced live reads — rev 1 (2026-11-30) — no nested sub-domains; final (rev 1, confirmed 2026-11-30)

Code: the **`instagram-media` sub-domain folder** — `app/sub-domains/instagram-account/instagram-media/` — its one live
reader `readLivePage` (`instagram-media.service.ts:378-406`), used by routes 13 and 14 and, through the mention
service (`instagram-mention.service.ts:149-152`, route at `instagram-mention.routes.ts:43`), route 181.

5.1 Decisions (whole sub-domain) · 5.2 Open questions · 5.3 Tables and relations · 5.4 Permissions · 5.5 Common to every route ·
5.6 Objects returned · 5.7 Routes · 5.8 Request details · 5.9 Errors · 5.10 Rules worth knowing · 5.11 Code changes (whole sub-domain) ·
5.12 Nested sub-domains.

The pickers and the tagged-media list record their Meta usage and wait when the pace says so, so browsing cannot use up
the budget DMs need (U9). Route numbers: 13, 14, 181.

### 5.1 Decisions (whole sub-domain)

Taken on U-D13 (AMBER, the recommendation) — change any of them before you confirm.

| # | Decision |
| --- | --- |
| MD1 | **Which reads** ([U-D13](decisions.md), RC9): routes 13 (posts and reels), 14 (live stories) and 181 (tagged media) — every call of `readLivePage`. There is no "live picker" route. |
| MD2 | **Usage recorded**. Today `readLivePage` calls Meta with no recorder (`:394-398`), so the answers' usage headers are dropped (`callMetaGraph` hands them only to a given `recordUsage`, `meta-graph.client.ts:217-291`) and the pace the senders read never sees the pickers. After: each read passes the connection's usage recorder for the account's `channelConnectionPublicId` (the read access already carries it and `clientBusinessId`, `instagram-account.types.ts:82-100`). |
| MD3 | **The pace waits with `503` + `Retry-After`** ([U-D13](decisions.md), RC10). Today nothing is checked. After: before the Meta call, the account's pace from the same one usage read the senders use (`readConnectionUsage` over the account's Instagram user id and business — what `readSendPace` does, `instagram-send-access.service.ts:82-99`); `wait` (≥ 95 %) → `503 instagram_unavailable` with `Retry-After` = the seconds to Meta's time, else `INSTAGRAM_OUTAGE_RETRY_AFTER_SECONDS`, and no Meta call — the answer these routes already give when Meta is down (`:415-440`) and the comment writes give on a pace wait (`instagram-comment.service.ts:590-596`). A usage read that fails is logged and the read goes on (fail open — never a `500`, B:56). Other option: stop at `slow` (≥ 80 %) to leave DMs more room; or `429 meta_usage_wait` (route 165's) — two shapes for one wait. |
| MD4 | **Wiring**: `InstagramMediaService` takes a small usage port — the channel connection usage service (`readConnectionUsage`, `buildUsageRecorder`), the one `InstagramSendAccessService` delegates to — not the send access service itself, which `createAppContainer` builds later (`app.container.ts:917` against the media service at `:576`) and whose access shape is the sender's. |

### 5.2 Open questions

None — U-D13 answers it.

### 5.3 Tables and relations

None — the usage is kept where it is today (the connection's usage rows and their Redis copy, channel-connection).

### 5.4 Permissions

Unchanged.

| Code | Routes | Held by default |
| --- | --- | --- |
| `instagram-account:read` | 13, 14, 181 | Owner, Admin, Editor, Viewer |

### 5.5 Common to every route

As 4.5; each route reads Meta live with the connection's token and stores nothing.

### 5.6 Objects returned

Unchanged — posts and reels (13), live stories (14), tagged media (181), Meta's cursor paging.

### 5.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 13 | GET | `/social/instagram/accounts/{channel_account_id}/media` | The post picker — usage recorded, waits on the pace **(changed)** | `instagram-account:read` | - |
| 14 | GET | `/social/instagram/accounts/{channel_account_id}/stories` | The story picker — same **(changed)** | `instagram-account:read` | - |
| 181 | GET | `/social/instagram/accounts/{channel_account_id}/tagged-media` | Tagged media — same **(changed)** | `instagram-account:read` | - |

### 5.8 Request details

Unchanged (`limit` 1–50, `after` = Meta's cursor).

### 5.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 13, 14, 181 | `503` · `instagram_unavailable` + `Retry-After` | **also** when the account's Meta pace says wait (MD3) — no Meta call |

Every other answer is as built (`404 channel_account_not_found`, `404 instagram_reconnect_required`, `503
instagram_unavailable` on Meta down or the circuit open).

### 5.10 Rules worth knowing

- The pace is checked once per page, before the call; a page already being read is never cut.
- These reads stop only at `wait`, so they still work while the senders slow down at 80 % — DMs keep their pace rules.

### 5.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| MDC1 | MD2–MD4: the usage port on `InstagramMediaService` and its wiring in `createAppContainer`; `readLivePage` reads the pace and passes the recorder to the three readers; the OpenAPI descriptions of routes 13, 14, 181 name the pace wait |
| MDC2 | Tests: each route records usage from Meta's headers; a `wait` pace answers `503` with `Retry-After` and makes no Meta call (nock asserts none); a failing usage read still answers the page; another organization `404` |

### 5.12 Nested sub-domains

None.

---

## Before you hand a sub-domain over for its OK

- Every table row has its header's number of columns; every sub-domain has sections 1–12.
- No decision or code-change id is used twice (`ML`, `IS`, `MN`, `CM`, `MD`; `MLC`, `ISC`, `MNC`, `CMC`, `MDC`), and every id the text cites exists.
- The route count matches the sub-domains table and the total (8 changed: 75, 32, 153, 175, 176, 13, 14, 181).
- Every route has a gate and an Idem cell; the `POST` routes are as built (75 and 176 `req`, 32 none).
- Every changed table states its RLS and every new pointer's `ON DELETE`.
- `plans/route-changes.md`, `plans/db-changes.md` and `plans/worker-changes.md` say the same as each sub-domain once the lead syncs the proposals this review changed.
