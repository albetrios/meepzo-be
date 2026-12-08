# Flowdm API — final routes, sub-domain by sub-domain (change-automation-lifecycle)

**Route review final — 2026-12-08.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `change/automation-lifecycle` at `main` `5a3cd47` (2026-12-08). One sub-domain changes: the automation.
Every decision says what the code does today, so it reads before → after.

## Legend

Paths are under `/api/v1/app`; `{automation_id}` is a public id (`aut_…`); **Gate** is the permission the caller needs;
**Idem** `req` = `X-Idempotency-Key` required; `*` = required. "Team" = team organizations only (unchanged).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Automations | `automation/` (+ `automation/automation-run/` matcher, `instagram-sending/` reply lane — code only) | `automations` (+ `restore`, `go-live`, `pause`, `duplicate`, `keyword-test`) | 8 (1 new, 7 changed) | channel accounts | **final (rev 1, confirmed 2026-12-08)** |

Domain total: **1 new route** (restore) and **7 changed** (create, change, delete, go-live, pause, duplicate,
keyword test); nothing removed. The two read routes only gain response fields.

## Code layout and tables without routes

No new folder, table or file layout. `app.automations` stays in `automation/` (folder root). The matcher lives in
`automation/automation-run/`; the reply lane in `instagram-sending/` — both Developer A's folders (plan v5 § 4).

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth for the lock and the clash order (no Redis state).
- **K2** — every write keeps today's lock order: the organization's advisory lock (go-live) → the account
  `FOR UPDATE` → the automation `FOR UPDATE`.
- **K3** — every new user-facing message is an i18n key, `en` first, then `es`.

## Connections

```text
1) WHO POINTS AT WHOM
   app.channel_accounts ◄── app.automations (unchanged)

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   restore ────────► the automation back (draft / paused) · a free ref_code if needed · audit entry
   go-live ────────► published_at = now · state_changed_at = now
   pause ──────────► state_changed_at = now (when the status changes)
   incoming event ─► the matcher picks the newest published live automation        [worker]
   public reply ───► paced per automation unless its hour limit is 0              [worker]
```

---

## 1. Automations — final (rev 1, confirmed 2026-12-08) — nested sub-domain 1.A

Code: the **`automation` sub-domain folder** — `app/sub-domains/automation/` (the automation at the folder root), plus
code-only changes in `automation/automation-run/` (the matcher) and `instagram-sending/` (the reply lane).

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes ·
1.12 Nested sub-domains · then **1.A Automations** with the same eleven sections.

The automation lifecycle: save, delete, restore, go live, pause, duplicate, and which live automation wins an event.
Reads `intake-files/BRIEF.md`. Route numbers run 1–8.

### 1.1 Decisions (whole sub-domain)

Your answers of 2026-12-08 (L-D6 … L-D13) plus the recommendations inside them (L-D15 … L-D21).

| # | Decision |
| --- | --- |
| AL1 | **No new folder or table**: the changes sit on `app.automations` and its existing routes; one new action route `restore`. |
| AL2 | **Permissions unchanged**; restore is gated by `automation:delete` (the undo of a delete) — L-D15. |

### 1.2 Open questions

None — every decision is answered (`plans/decisions.md` L-D1 … L-D21).

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.automations` | one automation of a channel account | soft delete + **restore (new)**; `published_at`, `state_changed_at` (new) |

Detail in 1.A.3.

### 1.4 Permissions

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `automation:read` | Automations · View | read, keyword test | 8 | unchanged |
| `automation:create` | Automations · Create | create, duplicate | 1, 7 | unchanged |
| `automation:update` | Automations · Edit | change, go live, pause | 2, 5, 6 | unchanged |
| `automation:delete` | Automations · Delete | delete **and restore** | 3, 4 | unchanged |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>`; the active organization comes from the token; team organizations only |
| Writes | idempotency as today (create, duplicate `req`); **restore `req`** (new); `PATCH` keeps `expected_updated_at` |
| Success | `200` with `{ data, meta }` (`meta.warnings` where the route has warnings); `DELETE` → `204` |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `404`, `409`, `422` (idempotency) |

### 1.6 Objects returned

| Object | Where |
| --- | --- |
| Automation (+ `published_at`, `steps.tags.when`) | 1.A.6 |

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | POST | `/automations` | Create **(changed: hour limit 0, tag cleaning, `tags.when`)** | `automation:create` | req |
| 2 | PATCH | `/automations/{automation_id}` | Change **(changed: as 1, clash warning by trigger type)** | `automation:update` | |
| 3 | DELETE | `/automations/{automation_id}` | Delete with an optional reason **(changed: text — restorable)** | `automation:delete` | |
| 4 | POST | `/automations/{automation_id}/restore` | Undo a delete **(new)** | `automation:delete` | req |
| 5 | POST | `/automations/{automation_id}/go-live` | Go live / resume **(changed: newest wins, 10 s lock)** | `automation:update` | |
| 6 | POST | `/automations/{automation_id}/pause` | Pause **(changed: 10 s lock)** | `automation:update` | |
| 7 | POST | `/automations/{automation_id}/duplicate` | Duplicate **(changed: optional fresh reply lines)** | `automation:create` | req |
| 8 | POST | `/automations/{automation_id}/keyword-test` | Keyword test **(changed: newest-first order)** | `automation:read` | |

### 1.8 Request details

In 1.A.8.

### 1.9 Errors

Every route can answer the errors in 1.5; each route's own errors are in 1.A.9.

### 1.10 Rules worth knowing

- A restored automation is never `live`: going live always reruns every go-live check (ref code free, one live
  `first_message` / `default_reply`, starter-question total ≤ 4, files usable, the account connected).
- Restore works until the tombstone-retention purge (180 days); after the purge the row is gone → `404`.
- The 10-second lock reads only real status changes; repeats that change nothing answer `200` unchanged.
- The matcher, the keyword test and the clash warning all use the same order: newest `published_at`, then newest id.

### 1.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| ALC1 | One migration on `app.automations` (1.A.3): two columns, the backfill, the widened hour-limit check |
| ALC2 | Route text and OpenAPI copy (`en`, `es`) for routes 1–8; `docs/routes.txt` regenerated; the frontend route map at Close |

### 1.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/automation/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 1.A Automations | folder root (+ `automation-run/` matcher; `instagram-sending/` reply lane) | `app.automations` | 1–8 | final (rev 1) |

---

### 1.A Automations — `automation/` (folder root) — final (rev 1, confirmed 2026-12-08)

#### 1.A.1 Decisions

| # | Decision |
| --- | --- |
| AL3 | **Restore** (L-D6, L-D7, L-D8, L-D15, L-D16). Today: none — delete is soft and final. After: route 4 locks the **deleted** row `FOR UPDATE` (after the account, as delete), clears `deleted_at`, `delete_reason`, `delete_note`; `draft` stays `draft`, `live` / `paused` → `paused`; `published_at` untouched; `state_changed_at` cleared, so the restored automation may go live at once (L-D16; rev 2, L-D27). A `ref_code` taken meanwhile gets a free one (the duplicate's `freeRefCode` under `withRefCodeRace`) and warning `ref_code_changed`. Runs cancelled by the delete stay cancelled. Audit `app.automation.restore` (rev 2, L-D28). `404 automation_not_found` when missing, not deleted, purged, or another organization's. |
| AL4 | **10-second lock** (L-D10, L-D16, L-D17). Today: only the row lock and `expected_updated_at` on `PATCH`. After: go-live and pause, under the row lock they already take, compare `state_changed_at` with the **database** clock; inside 10 s (`AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS`) a real status change answers `409 automation_recently_changed` with `retry_after_seconds` (whole seconds left, ≥ 1) and a `Retry-After` header. A real status change sets `state_changed_at = now()`. Other option: a Redis key — rejected (L-D10). |
| AL5 | **Newest wins** (L-D11, L-D21). Today: oldest `created_at`, then `id` (`byAge`, and both candidate reads order `created_at` ASC). After: every go-live sets `published_at = now()`; the candidates read and the matcher order by `published_at` DESC, then `id` DESC; the keyword test reads in the same order. Migration backfill: `published_at = created_at` where `status IN ('live','paused')`. |
| AL6 | **Clash warning** (BRIEF.md:14). Today: `keyword_shared` for any live automation of the account whose keywords overlap, never for an empty list. After: only other live automations with the **same `trigger_type`**; an empty keyword list ("any") clashes with every one of that type — only for trigger types where the matcher accepts no keywords (comment-like; never `dm_keyword`, which requires keywords). The message names the automation that now wins. |
| AL7 | **"No cap"** (L-D12). Today: `public_reply_hour_limit` ∈ 10/20/30/60/100 or `null` (= 60); `0` would clamp to one reply an hour. After: `0` allowed (DTO, constants, `chk_`); the reply lane skips the per-automation box for `0` but keeps the 20 s account gap and the 80 % slow-down. |
| AL8 | **Tags** (L-D13, L-D19, L-D20). Today: `steps.tags.list` checked only at go-live. After: `normalizeWritableFields` trims, collapses inner spaces, drops case-only duplicates (first spelling kept); `steps.tags.when: 'sent'` optional, written on save, answered `sent` when absent. |
| AL9 | **Duplicate** (L-D9). Today: body strictly empty (shared with go-live). After: its own body schema, optional `public_reply_texts` (the save's rules: count and length), replacing the copied lines; without it, unchanged. |
| AL10 | **Docs** (L-D14, L-D8). The DELETE text says restorable for 180 days; the reply-like-a-person text says it skips 20 % of public replies at random; the ≥ 3 reply lines rule is unchanged. |

#### 1.A.2 Open questions

None.

#### 1.A.3 Tables and relations

`app.automations` (existing — only what changes):

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `published_at` | `timestamptz` | yes | | set to `now()` by every go-live; `null` = never live; backfilled from `created_at` for `live` / `paused` |
| `state_changed_at` | `timestamptz` | yes | | set to `now()` by a real status change of go-live or pause |
| `public_reply_hour_limit` | `smallint` (unchanged) | yes | | `chk_automations_public_reply_hour_limit`: `IN (0, 10, 20, 30, 60, 100)` |
| `steps` | `jsonb` (unchanged) | no | `{}` | `tags.when` = `sent` (application rule; no database check) |

Indexes: none added — the matcher reads one account's live candidates (`idx_automations_live_triggers`) and sorts
them in memory; restore reads by `public_id` (unique). RLS: unchanged (organization policy, enabled and forced).
Migration: one file — add the two columns, backfill `published_at` in the same file (a bounded `UPDATE` over the
table's live and paused rows), drop and re-add the check. Expand-only: old code ignores the new columns.

#### 1.A.4 Permissions

| Code | Routes |
| --- | --- |
| `automation:read` | 8 |
| `automation:create` | 1, 7 |
| `automation:update` | 2, 5, 6 |
| `automation:delete` | 3, 4 |

#### 1.A.5 Common to every route

As 1.5.

#### 1.A.6 Objects returned

**Automation**: unchanged, plus `published_at` (read-only; `null` when never live) and `steps.tags.when` (`sent`).
Warnings in `meta.warnings[]`: `keyword_shared` (changed rule), `ref_code_changed` (new, route 4), `account_private`
(unchanged).

#### 1.A.7 Routes (1–8)

As 1.7.

#### 1.A.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 1 | — | as today; `public_reply_hour_limit` ∈ `0`, 10, 20, 30, 60, 100 or `null`; `steps.tags.list` cleaned; optional `steps.tags.when` = `sent` | Automation |
| 2 | — | as 1 (any field); `expected_updated_at` | Automation + warnings |
| 3 | optional `reason` = `mistake` \| `duplicate` \| `not_needed` \| `other`, `note` (required for `other`) — unchanged | — | 204 |
| 4 | — | strictly empty | Automation + warnings (`ref_code_changed`) |
| 5 | — | strictly empty (unchanged) | Automation + warnings |
| 6 | — | `mode` = `keep` \| `cancel` (unchanged) | Automation |
| 7 | — | optional `public_reply_texts` (the save's count and length rules) | Automation |
| 8 | — | unchanged | unchanged shape; candidates newest first |

#### 1.A.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 1, 2 | `400` · `public_reply_hour_limit` / `steps.tags.list` / `steps.tags.when` | a value outside the list; tags still invalid after cleaning (go-live counts) |
| 4 | `404` · `automation_not_found` | missing, not deleted, purged, or another organization's |
| 5, 6 | `409` · `automation_recently_changed` (+ `retry_after_seconds`, `Retry-After`) | a status change within 10 s of the last one |
| 5 | `409` · `automation_not_ready` | unchanged (also for a restored one) |
| 6 | `409` · `transition_not_allowed` | unchanged (a draft) |
| 7 | `400` · `public_reply_texts` | over the count or length |

#### 1.A.10 Rules worth knowing

- Restore and the purge worker cannot both win: the purge deletes the row, restore locks it first or finds nothing.
- The lock's clock is Postgres `now()`, so app servers with skewed clocks agree.
- `0` never reaches the pace formula: the reply lane branches before computing a box.

#### 1.A.11 Code changes

| # | Change |
| --- | --- |
| ALC3 | AL3: `restoreAutomation` in the service; `lockDeletedByPublicId` + `restore` in the repository; route 4 (schema summary/description/tags, `idempotencyRequired`), controller handler, audit `app.automation.restore` (L-D28); i18n warning `ref_code_changed` |
| ALC4 | AL4: `state_changed_at` read and written by `changeState`; `AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS = 10` in `automation.constants.ts`; `409 automation_recently_changed` with `retry_after_seconds` + `Retry-After`; i18n key |
| ALC5 | AL5: `published_at` set by go-live's `changeState`; `listRunCandidates` and `listLiveOfAccount` order `published_at DESC NULLS LAST, id DESC`; `AutomationMatchCandidate` carries `published_at`; `byAge` → newest-first comparator; serializer field |
| ALC6 | AL6: `listOtherLiveSharingKeywords` takes `trigger_type` and the "any" rule; the warning text names the winner |
| ALC7 | AL7: `AUTOMATION_PUBLIC_REPLY_HOUR_LIMITS` gains `0`; the DTO; the reply lane skips the box for `0` |
| ALC8 | AL8: tag cleaning in `normalizeWritableFields`; `when` in `automation-steps.dto.ts`; the serializer default |
| ALC9 | AL9: `duplicateAutomationBodyDto` split from go-live's empty body; the service applies `public_reply_texts` |
| ALC10 | AL10: route text for 3 and the reply-like-a-person copy; tests per row (unit: validator, matcher order, pace; integration: routes 1–8) |
