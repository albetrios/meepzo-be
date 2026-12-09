# Flowdm API — final routes, sub-domain by sub-domain (feat-automation-triggers)

**Route review final — 2026-12-09.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/automation-triggers` at A1's frozen tip `2d6f7e2` (2026-12-09). One sub-domain changes: the
automation. Every decision says what the code does today, so it reads before → after.

## Legend

Paths are under `/api/v1/app`; `{automation_id}` is a public id (`aut_…`); **Gate** is the permission the caller needs;
**Idem** `req` = `X-Idempotency-Key` required; `*` = required. "Team" = team organizations only (unchanged).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Automations | `automation/` (+ `automation/automation-run/` matcher, `instagram-webhook/` reading, `instagram-sending/` untested lists — code only) | `automations` (+ `go-live`, `duplicate`, `keyword-test`, **`keyword-test` without an id**) | 8 (1 new, 7 changed) | channel accounts, Instagram media, A1 | final (rev 1, confirmed 2026-12-09) |

Domain total: **1 new route** (draft keyword test) and **7 changed** (create, change, list, read, go-live, saved keyword
test, duplicate); nothing removed.

## Code layout and tables without routes

No new folder, table or file. `app.automations` stays in `automation/` (folder root). The matcher lives in
`automation/automation-run/`; webhook reading in `instagram-webhook/`; the untested lists in `instagram-sending/` — all
Developer A's folders (plan v5 § 4).

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth; no new Redis state, no new background work (T-D8).
- **K2** — one pure matching function per mode, shared by the live matcher, both keyword tests and the catch-up
  workers (reuse before create).
- **K3** — every new user-facing message is an i18n key, `en` first, then `es`.
- **K4** — backward compatibility: existing rows match exactly as before after the backfill; new body fields are
  optional; responses only gain fields.

## Connections

```text
1) WHO POINTS AT WHOM
   app.channel_accounts ◄── app.automations ──(from_post: target_instagram_media_id)──► app.instagram_media

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   save (from_post) ──► target_starts_at = the picked stored post's published_at
   go-live ───────────► window checks · keyword check skipped for any · ad_id optional · clash warning by mode
   incoming event ────► candidates inside their window at the event's time → rank → match           [worker]
   shared story DM ───► story_repost automations first, then the usual message order               [worker]
   boosted-ad comment ► also comment automations targeting original_media_id                     [worker]
```

---

## 1. Automations — final (rev 1, confirmed 2026-12-09) — nested sub-domain 1.A

Code: the **`automation` sub-domain folder** — `app/sub-domains/automation/` (the automation at the folder root), plus
code-only changes in `automation/automation-run/` (the matcher), `instagram-webhook/` (classifier, dispatch, intake) and
`instagram-sending/` (the untested lists).

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes ·
1.12 Nested sub-domains · then **1.A Automations** with the same eleven sections.

Which events an automation answers: match modes, date windows, post and ad targets, story reposts. Reads
`intake-files/BRIEF.md`. Route numbers run 1–8.

### 1.1 Decisions (whole sub-domain)

Your answers of 2026-12-09 (T-D2 … T-D10) plus the recommendations inside them (T-D11 … T-D23).

| # | Decision |
| --- | --- |
| AT1 | **No new folder or table**: three new columns and one widened check on `app.automations`; one new action route. |
| AT2 | **Permissions unchanged**; the draft keyword test is gated like the saved one, `automation:read` (T-D23). |
| AT3 | **No background work added**: a window's end is checked at match time (T-D8). |

### 1.2 Open questions

None — every decision is answered or taken as a logged AMBER (`plans/decisions.md`).

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.automations` | one automation of a channel account | **`keyword_match`, `active_starts_at`, `active_ends_at` (new)**; `target_scope` adds `from_post` |

Detail in 1.A.3.

### 1.4 Permissions

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `automation:read` | Automations · View | read, both keyword tests | 3, 4, 6, 8 | unchanged |
| `automation:create` | Automations · Create | create, duplicate | 1, 7 | unchanged |
| `automation:update` | Automations · Edit | change, go live | 2, 5 | unchanged |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>`; the active organization comes from the token; team organizations only |
| Writes | idempotency as today (create, duplicate `req`); the draft keyword test writes nothing (no key) |
| Success | `200` with `{ data, meta }` (`meta.warnings` where the route has warnings) |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `404`, `409`, `422` (idempotency) |

### 1.6 Objects returned

| Object | Where |
| --- | --- |
| Automation (+ `keyword_match`, `active_starts_at`, `active_ends_at`, `window_state`) | 1.A.6 |
| Automation list row (+ the same four) | 1.A.6 |
| Keyword test result (unchanged shape) | 1.A.6 |

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | POST | `/automations` | Create **(changed: match mode, window, `from_post`)** | `automation:create` | req |
| 2 | PATCH | `/automations/{automation_id}` | Change **(changed: as 1; a live save runs the window checks)** | `automation:update` | |
| 3 | GET | `/automations` | List **(changed: 4 fields per row)** | `automation:read` | |
| 4 | GET | `/automations/{automation_id}` | Read **(changed: 4 fields)** | `automation:read` | |
| 5 | POST | `/automations/{automation_id}/go-live` | Go live **(changed: window checks, `any`, any ad, clash by mode)** | `automation:update` | |
| 6 | POST | `/automations/{automation_id}/keyword-test` | Saved keyword test **(changed: reads the mode and window)** | `automation:read` | |
| 7 | POST | `/automations/{automation_id}/duplicate` | Duplicate **(changed: copies the 3 new fields)** | `automation:create` | req |
| 8 | POST | `/automations/keyword-test` | Keyword test of an unsaved draft **(new)** | `automation:read` | |

### 1.8 Request details

In 1.A.8.

### 1.9 Errors

Every route can answer the errors in 1.5; each route's own errors are in 1.A.9.

### 1.10 Rules worth knowing

- Existing automations match exactly as before: rows with keywords become `similar` (today's rule), keyword-less
  "any" rows become `any`.
- A window never changes the status: an ended automation stays `live`, shows `window_state: ended`, and starts nothing.
- Order of a clash: the more exact target → own way before "also start from" → **keyword-matched before `any`** → the
  newest `published_at` (A1) → the newest id.
- Meta sends `original_media_id` (boosted posts) and the ad fields only under Facebook Login for Business — the login
  this branch connects with.

### 1.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| ATC1 | One migration on `app.automations` (1.A.3): three columns, the backfill, two checks added `NOT VALID` then validated, the target-scope check widened |
| ATC2 | Route text and OpenAPI copy (`en`, `es`) for routes 1–8; `docs/routes.txt` regenerated; the frontend route map at Close |
| ATC3 | The untested lists (`instagram-sending.constants.ts`): remove `ad_comment`, `ad_message`, `story_repost` (triggers), `cards`, `quick_replies` (kinds), `mark_seen` (features); keep `live_comment`, `mention` (T-D24) |

### 1.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/automation/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 1.A Automations | folder root (+ `automation-run/` matcher; `instagram-webhook/`; `instagram-sending/`) | `app.automations` | 1–8 | final (rev 1, confirmed 2026-12-09) |

---

### 1.A Automations — `automation/` (folder root) — final (rev 1, confirmed 2026-12-09)

#### 1.A.1 Decisions

| # | Today | Decision |
| --- | --- | --- |
| AT4 | One rule (`matchAutomationKeyword`): substring, then a one-letter typo on words of 5+ letters; no keywords = "any" on comment, story-reply and shared-post triggers only | **`keyword_match`**: `contains` = substring; `exact` = the normalised whole text equals a normalised keyword (T-D12); `similar` = today's rule; `any` = always (for `dm_keyword`: a DM with text, T-D22). Read only for the six keyword triggers (T-D15). Keywords kept but ignored under `any` (T-D13). "Also start from DM / story reply" still needs keywords (T-D14). |
| AT5 | No window; `between` on the post's publish time for comment triggers | **`active_starts_at` / `active_ends_at`** on every trigger, compared with the event's time (T-D16) in one filter applied to the candidates of every matcher path (comment, message, exact source, tag, catch-up, past comments). `story_reply` gains `between` on the stored story's publish time; an unknown story never matches. |
| AT6 | `between` needs both dates at go-live | Go-live problems (and every save of a live automation, T-D17): `window_order` (end not after start), `window_too_short` (< 1 hour), `window_ended` (end ≤ now) — for `between` (`target_*`) and the active window (`active_*`). A draft may hold any dates; the database still refuses end ≤ start. |
| AT7 | Post scopes `any`, `specific`, `next`, `between` | **`from_post`** (comment only, T-D19): a save stores the picked stored post's `published_at` in `target_starts_at` (T-D18); the matcher links a post when it is the picked one or published at or after that time. No stored post → `target_starts_at` stays empty and go-live answers `target_post_not_found`. |
| AT8 | `ad_comment` / `ad_message` need `ad_id`; an ad comment matches only by its ad | `ad_id` optional: `null` = any ad; a specific ad ranks before any ad, then newest. A comment carrying `original_media_id` also matches comment automations targeting that post (T-D10), with the original post's publish time for `between` / `from_post`. |
| AT9 | `keyword_shared` warning: same trigger type, overlapping keywords, an empty list clashes with all | Also by mode (BRIEF 7): `any` clashes with every live automation of the same type, in both directions; keywords compared as today otherwise. |
| AT10 | A shared story (`story` / `ig_story` attachment) is a plain `message`; `story_repost` never starts | The event stays `message` (T-D20); the dispatch marks it a story share; the run engine offers it to live `story_repost` automations first (T-D21), else the usual message order. |
| AT11 | Only `POST /automations/{automation_id}/keyword-test` (a saved automation) | **`POST /automations/keyword-test`**: the trigger fields of an unsaved draft, the same matcher, no writes (T-D23). |
| AT12 | Rankings: target exactness → own way → newest | Adds **keyword-matched before `any`** after own way (T-D9). |

#### 1.A.2 Open questions

None.

#### 1.A.3 Tables and relations

`app.automations` — CHANGED (diagram: `plans/db-changes.md`):

| Column | Type | Rule |
| --- | --- | --- |
| `keyword_match` | `varchar(10) NOT NULL DEFAULT 'contains'` | `chk_automations_keyword_match`: `IN ('contains','exact','similar','any')` |
| `active_starts_at` | `timestamptz NULL` | — |
| `active_ends_at` | `timestamptz NULL` | `chk_automations_active_dates`: `active_ends_at > active_starts_at` (passes when either is null) |
| `target_scope` | unchanged type (`varchar(10)`) | `chk_automations_target_scope` widened to `from_post` |

Backfill (same migration, one `UPDATE`): `cardinality(keywords) > 0` → `similar`; no keywords and `trigger_type` in the
"any" triggers (`comment`, `live_comment`, `ad_comment`, `story_reply`, `shared_post`) → read as `any` by the code (erratum: rev 1 stored `any`; dropped by T-D37); else the default.
No new index: matching reads the per-account live rows through `idx_automations_live_triggers` and filters in memory
(tens of rows per account). RLS unchanged (FORCE, organization-scoped).

#### 1.A.4 Permissions

As 1.4.

#### 1.A.5 Common to every route

As 1.5.

#### 1.A.6 Objects returned

Automation and its list row gain:

| Field | Type | Meaning |
| --- | --- | --- |
| `keyword_match` | `contains` · `exact` · `similar` · `any` | how its keywords match |
| `active_starts_at` | ISO date-time or `null` | runs start from here |
| `active_ends_at` | ISO date-time or `null` | runs stop here |
| `window_state` | `upcoming` · `active` · `ended` · `null` | computed at read time; `null` when neither date is set |

The keyword test result keeps its shape; its reasons read the mode (and say when the window rules the automation out).

#### 1.A.7 Routes (1–8)

As 1.7.

#### 1.A.8 Request details

| Route | Body / query |
| --- | --- |
| 1, 2 | + `keyword_match` (one of the four), `active_starts_at`, `active_ends_at` (ISO with offset, nullable), `target_scope: from_post`; `ad_id: null` accepted at go-live |
| 8 | `channel_account_id`* (`cha_…`), `trigger_type`*, `keywords` (≤ 50 × ≤ 100), `keyword_match` (default `contains`), `text`* (1–1,000), `source` (`comment` · `dm` · `story_reply`, optional); strict |

#### 1.A.9 Errors

| Route | Code | When |
| --- | --- | --- |
| 1, 2 | `400 validation_failed` | a value outside the lists; a live save failing a window check (`window_order`, `window_too_short`, `window_ended`) |
| 5 | `409 automation_not_ready` (existing go-live problems list — erratum: rev 1 said 400, T-D36) | + `window_order`, `window_too_short`, `window_ended`, `target_post_not_found`; `keywords` `missing` no longer for `any` |
| 8 | `400 validation_failed` | bad body; `channel_account_id` unknown or another organization's (a field error, as create answers it) |

#### 1.A.10 Rules worth knowing

- `exact` example: "  Price!! " matches keyword `price`; "price please" does not.
- `contains` example: keyword `link` matches "send the link"; "lnk" matches only under `similar`.
- `from_post` includes the picked post; a post whose publish time is unknown never matches (as `between`).
- A story repost has no story id, so its scope is `any` only.

#### 1.A.11 Code changes

| # | Change |
| --- | --- |
| ATC4 | `automation.constants.ts`: the match-mode list and its keyword triggers; `from_post` for comment; `between` for `story_reply`; the 1-hour minimum |
| ATC5 | `automation.dto.ts`, `automation.validator.ts`, `automation.types.ts`, `automation.serializer.ts`, `automation.schema.ts`: the fields, the go-live and live-save problems, `window_state` |
| ATC6 | `automation-run-matching.util.ts`: modes, the window filter, keyword-before-any, `from_post`, any ad, boosted post, story repost |
| ATC7 | `automation-run.service.ts` (+ the two catch-up processors): pass the event's time and the new inputs |
| ATC8 | `instagram-webhook/`: the classifier/dispatch mark a story share; dispatch reads `original_media_id`; intake looks up the original post and the story's publish time |
| ATC9 | `automation-test.service.ts` / `automation-test.util.ts` + controller and routes: the draft test (route 8) and the mode in the saved test |
| ATC10 | `automation.repository.ts` / `automation.service.ts`: the clash condition by mode; `from_post` resolving the post on save |
| ATC11 | Tests at each layer, seeds, locales (`en`, `es`), OpenAPI, `docs/routes.txt`, the overview docs |
