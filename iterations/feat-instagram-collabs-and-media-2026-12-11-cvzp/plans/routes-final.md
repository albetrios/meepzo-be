# Flowdm API — final routes, sub-domain by sub-domain (feat-instagram-collabs-and-media)

**Route review final — 2026-12-11.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/instagram-collabs-and-media` at `main` `f7456ca` (2026-12-11; contains A1, A2, A3). Five sub-domains
change, none is new: the Instagram media pickers (collab partners, filters, carousel picture, cache, the collab-media
list, the "post gone" fact), the channel connection (the optional permission, the ads cache), health problems
(`post_unavailable`), the webhook's post reads (recording the fact and the partners) and uploads + sending
(`video/mp4` voice notes). Every decision says what the code does today, so it reads before → after.

## Legend

Paths are under `/api/v1/app` (uploads under `/api/v1`); `{channel_account_id}` / `{channel_connection_id}` /
`{automation_id}` are public ids; **Gate** is the permission the caller needs; **Idem** `req` = `X-Idempotency-Key`
required; `*` = required. "Team" = team organizations only (unchanged).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Instagram media | `app/sub-domains/instagram-account/instagram-media/` | `/app/social/instagram/accounts/{channel_account_id}/media`, `/stories`, `/collaborative-media` | 1 new, 2 changed | channel accounts, channel connection (permission read) | **final (rev 2, confirmed 2026-12-11)** — rev 2: IM7 invalidation by CC4 |
| 2 | Channel connection | `app/sub-domains/channel-connection/` | `/app/social/channel-connections`, `/{channel_connection_id}`, `/{channel_connection_id}/ads` | 3 changed | 1 (shared cache rules) | **final (rev 1, confirmed 2026-12-11)** |
| 3 | Health problems | `app/sub-domains/health-problem/` | `/app/health/problems`, `/app/automations/{automation_id}/health`, `/app/social/instagram/accounts/{channel_account_id}/health` | 3 changed | 1 (the fact) | **final (rev 1, confirmed 2026-12-11)** |
| 4 | Instagram webhook | `app/sub-domains/instagram-webhook/` | none (background only) | 0 | 1 | **final (rev 1, confirmed 2026-12-11)** |
| 5 | Uploads + Instagram sending | `upload/`, `app/sub-domains/instagram-sending/` | `/uploads` | 1 changed | — | **final (rev 1, confirmed 2026-12-11)** |

Domain total: **1 new route, 9 changed**, nothing removed — sub-domain 1 adds the collab-media list and changes the
two pickers; 2 caches the ads list and shows whether partners can be read; 3 adds a kind to the three health reads; 5 widens one upload purpose.

## Code layout and tables without routes

No new folder and no new table. `app.instagram_media` (sub-domain 1, `instagram-media/` folder root) gains two
columns; it has no routes of its own today (the pickers read Meta live) and stays written only by the media service.
The new collab-media list lives in `instagram-media/` beside the pickers (same controller, routes file and gate).

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `app.instagram_media` (+ `collaborators`, `unavailable_at`) | `instagram-media/` (folder root) | the media service (upsert, the "gone" mark and clear) |
| 3 | `app.health_problems` (+ kind `post_unavailable`) | `health-problem/` (folder root) | the health evaluation |

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth for facts (the "gone" time lives on the post row); Redis holds only
  the 60 s picker cache, which can be lost at any time without a wrong answer (fail-open).
- **K2** — no new background work and no new Meta call beyond the picker's collaborators fallback and the filter fill
  (C-D10, C-D12, C-D20); every Meta call keeps the account's pace check and usage recording.
- **K3** — nothing new can fail a picker, a login or a webhook: a refused or failed collaborators read is `[]`.
- **K4** — backward compatibility: every query field is optional; responses only gain fields; a connection without
  `pages_read_engagement` behaves exactly as today.
- **K5** — every new user-facing message is an i18n key, `en` first, then `es`; reason codes (`not_owner`) carry no
  copy.

## Connections

```text
1) WHO POINTS AT WHOM
   app.automations.target_instagram_media_id ──(same account)──► app.instagram_media.instagram_media_id
   app.health_problems (post_unavailable) ──► app.automations (subject)

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   picker read (1) ───────► access check → cache → pace → Meta (≤ 3 pages, + collaborators) → cache
   collab-media read (1) ─► access check → cache → pace → Meta collaborative_media → cache
   ads read (2) ──────────► connection check → cache → Meta → cache
   missed-comment check (4) ► post "not found" → unavailable_at set · a good read → cleared      [worker]
   comment intake (4) ────► unstored post read → stored with collaborators                    [worker]
   health evaluation (3) ─► live automation targeting a gone post → post_unavailable (degraded) [worker]
   connection break / reconnect / account removed (2) ► picker caches tombstoned
```

---

## 1. Instagram media — final (rev 2, confirmed 2026-12-11)

Code: the **`instagram-media` nested sub-domain** of `instagram-account` —
`app/sub-domains/instagram-account/instagram-media/` (folder root; no nested sub-domain of its own). Also reads one
field from `instagram-account/` (the read access) and adds a column helper used by sub-domains 3 and 4.

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes ·
1.12 Nested sub-domains.

The builder's post, story and collab pickers. Today the post and story pickers read Meta live on every request
(`instagram-media.service.ts:165`, `:194`), store nothing, have no filter and no cache ("No read cache (IA16)",
`:147`). Design sources: `BRIEF.md` What changes 1–7, decisions C-D6–C-D20. Route numbers run 1–3.

### 1.1 Decisions

| # | Decision |
| --- | --- |
| IM1 | **Collab partners on the post picker** (C-D8, C-D19). Each post item gains `collaborators[]`: `{instagram_user_id, username, invite_status}` (`accepted` · `pending`, lowered), at most 5; `[]` when the post has none, the connection lacks `pages_read_engagement`, or Meta refused. Read by adding `collaborators{id,username,invite_status}` to the **picker's** field list — only when the connection holds the permission. Today the item has no partners and the field list is shared (`meta-graph.client.ts:103`). Other option: one call per post always (up to 25 calls a page). |
| IM2 | **Expansion refused → fallback, never a failure** (C-D20, F7). When Meta refuses the request because of the expansion, the page is read again without it, then one `GET /{ig_media_id}/collaborators` per feed / reel / carousel item on the page (stories never), each paced, each failing open to `[]`. The refusal is logged once per page. Today n/a. |
| IM3 | **The permission is read, not requested** (C-D7, C-D18). The account's read access gains whether its connection holds `pages_read_engagement` (from the connection's stored `scopes`), like `ads_read`. The owner adds the permission to Meta's login configuration. Today the read access has no scopes (`instagram-account.types.ts:90`). |
| IM4 | **Filters on the post picker** (C-D10). Query `kind` (`post` · `reel` · `ad_post`) and `media_type` (`image` · `video` · `carousel_album`), each one optional value, both may combine. Meta's media edge has no filter (docs, 2026-12-11), so: read a Meta page of `limit`, keep the matches; while fewer than `limit` matched, Meta has a next page and fewer than 3 Meta pages were read, read the next page **asking Meta only for the number still missing** — so no matched item is ever dropped between pages, and the answer is at most `limit`. `next` is Meta's cursor after the last page read (`null` at the end). Without a filter: exactly one Meta call, as today. Other option: one page only, short pages. |
| IM5 | **Carousel picture** (C-D14, F6). The children read adds `thumbnail_url`; a `carousel_album` with no top-level `thumbnail_url` answers its first child's `thumbnail_url` (a video child) or `media_url` (an image child). Each child item gains `thumbnail_url`. Today the child read is `children{id,media_type,media_url}` and the item falls back to `permalink`. |
| IM6 | **Collab media another creator owns** (C-D9). New route 3: Meta `GET /{ig_user_id}/collaborative_media`, paged like the picker (`limit` 1–50, default 25, `after`), no filter, nothing stored. Each item: the post's fields Meta gives plus `owner_username`, `is_automatable: false` and `not_automatable_reason: 'not_owner'` (the screen's copy, "Only the post's owner can automate its comments", is the frontend's). Same gate, team rule, pace and errors as the pickers. Today no such route. |
| IM7 | **60 s picker cache** (C-D11, supersedes IA16). Routes 1, 2 and 3 cache their answer for 60 s. Order: **the access check first** (database: organization, account, connection `connected`, token present — so a broken or revoked connection never reads a cached page), then the cache, then the pace check and Meta, then the cache write. Key: the verified organization's and channel account's public ids, the list (`media` · `stories` · `collaborative_media`), `limit`, `after`, `kind`, `media_type`, and whether the permission is held. *(rev 2, CC4)* Invalidation is § 2's per-connection generation, baked into every page key and bumped when the connection breaks, is reconnected or disconnected, or its accounts are picked or dropped. Redis down or failing → read Meta (fail-open, logged). Errors and `503`s are never cached. Reads and writes through the existing tombstone cache helper (`redis-tombstone-cache.util.ts`). Other option: first page only. |
| IM8 | **The "post gone" fact** (C-D12, C-D16, C-D17, F2). `app.instagram_media.unavailable_at`: set (first time only) by `markMediaUnavailable` when a post read gets Meta's code 100 / subcode 33; cleared by any good read of that post — an upsert or `clearMediaUnavailable`. One helper decides "Meta says this media does not exist" so the code can change in one place after the owner's test. The callers are sub-domain 4's two reads; the reader is sub-domain 3's evaluation. Today nothing records it. |
| IM9 | **Stored partners** (C-D8). `app.instagram_media.collaborators` holds the same list as IM1, written at every upsert (the webhook's post read, sub-domain 4); `[]` when the read had no partners. No route returns stored posts today, so it is kept for the automation read model and later screens. |

### 1.2 Open questions

None — every decision follows your answers (C-D6–C-D20). IM8's code 100 / subcode 33 is confirmed by your real Meta
test before the freeze (C-D6, C-D17).

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.instagram_media` (CHANGED) | a stored post | + `collaborators` (list of ≤ 5); + `unavailable_at` (set once on "not found", cleared on a good read) |

```text
app.channel_accounts ──< app.instagram_media ◄── app.automations.target_instagram_media_id (same account)
```

**PostgreSQL design** (standard columns unchanged; RLS already enabled and forced on the table)

| Column | Type | Null | Default | Rule |
| --- | --- | --- | --- | --- |
| `collaborators` | `jsonb` | no | `'[]'` | `chk_instagram_media_collaborators`: a JSON array of at most 5 |
| `unavailable_at` | `timestamptz` | yes | | set once per episode, cleared by a good read |

Index: `idx_instagram_media_unavailable` on `(organization_id, channel_account_id, instagram_media_id) WHERE
unavailable_at IS NOT NULL` — the health evaluation's join stays small (few posts are ever gone). One migration;
existing rows get `[]` and `null`.

### 1.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `instagram-account:read` | 1, 2, 3 (unchanged gate; 3 new) | unchanged |

No new code.

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer`; team organizations only (personal → `404 team_organization_required`) |
| Success | `200` with `{ data: [...], meta: { pagination: { per_page, next, has_more } } }` — the pickers' current shape |
| Meta | each Meta call: the account's pace check first (`503 instagram_unavailable` + `Retry-After` at Meta's wait), the usage recorded |
| Cache | IM7 — a cached answer is identical to the live one |

### 1.6 Objects returned

**Instagram media item** (routes 1; CHANGED) — today's fields (`instagram_media_id`, `kind`, `caption`, `media_type`,
`media_product_type`, `media_url`, `thumbnail_url`, `permalink`, `published_at`, `comments_count`, `like_count`,
`children`) plus **`collaborators`** (IM1); `thumbnail_url` follows IM5 for carousels; each `children[]` item gains
**`thumbnail_url`**.

**Collaborator**: `instagram_user_id`, `username`, `invite_status` (`accepted` · `pending`).

**Instagram story** (route 2) — unchanged.

**Collaborative media item** (route 3; NEW): `instagram_media_id`, `owner_username`, `kind`, `caption`, `media_type`,
`media_product_type`, `media_url`, `thumbnail_url`, `permalink`, `published_at`, `comments_count`, `like_count`,
`is_automatable` (`false`), `not_automatable_reason` (`not_owner`).

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/social/instagram/accounts/{channel_account_id}/media` | The post picker — **filters, partners, carousel picture, cache** | `instagram-account:read` | |
| 2 | GET | `/social/instagram/accounts/{channel_account_id}/stories` | The story picker — **cache** | `instagram-account:read` | |
| 3 | GET | `/social/instagram/accounts/{channel_account_id}/collaborative-media` | Other creators' collab posts, read-only **(new)** | `instagram-account:read` | |

### 1.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 1 | `limit` (1–50, default 25), `after`, **`kind`** (`post` · `reel` · `ad_post`), **`media_type`** (`image` · `video` · `carousel_album`) | — | Instagram media item[] |
| 2 | `limit`, `after` (unchanged) | — | Instagram story[] |
| 3 | `limit` (1–50, default 25), `after` | — | Collaborative media item[] |

### 1.9 Errors

| Route | Status · reason | When |
| --- | --- | --- |
| 1 | `400` · `kind` / `media_type` | a value outside its list |
| 1–3 | `404` · `team_organization_required` / `channel_account_not_found` / `instagram_reconnect_required` | as the pickers today |
| 1–3 | `503` · `instagram_unavailable` (+ `Retry-After`) / `instagram_not_configured` | as the pickers today |

No new reason: a refused collaborators read is `[]` (K3).

### 1.10 Rules worth knowing

- A filtered page can hold fewer than `limit` items while `has_more` is true (3 Meta pages read without filling it);
  the screen keeps paging with `next`.
- Collaborators exist only for feed images, reels and carousels we created; a story or a post we were only invited to
  has none.
- Route 3's posts can never be picked as an automation target; the automation validator is unchanged (it never sees
  them).
- A post can be gone and back (a Meta hiccup): the first good read clears `unavailable_at`, and sub-domain 3 resolves
  the problem.

### 1.11 Code changes

| # | Change |
| --- | --- |
| IMC1 | IM1, IM2, IM5: `meta-graph.client.ts` — a picker field list (the shared one + `collaborators{…}` when allowed; children `thumbnail_url`), `listInstagramMediaCollaborators`; the graph item types; the serializer (`collaborators`, carousel picture, child `thumbnail_url`) |
| IMC2 | IM3: `InstagramAccountReadAccess` gains the permission flag (from the connection's `scopes`); a `META_PAGES_ENGAGEMENT_PERMISSION` constant beside `META_ADS_PERMISSION` (`channel-connection.constants.ts`) |
| IMC3 | IM4: `ListInstagramMediaQueryDto` + validator (`kind`, `media_type`); the fill loop in `listMedia` (≤ 3 Meta pages, the missing count asked) |
| IMC4 | IM6: route 3 (routes file with `schema` summary / description / tags, controller handler, DTO reuse), `listInstagramCollaborativeMedia` in the Meta client, `listCollaborativeMedia` in the service, the serializer; the route catalog, OpenAPI copy `en` + `es` |
| IMC5 | IM7: `instagram-media-picker.cache.ts` on the tombstone helper; `INSTAGRAM_PICKER_CACHE_TTL_SECONDS = 60` in `ttl.constants.ts`; the access check moved before the cache; the page key includes § 2's per-connection generation (CCC4) *(rev 2)*; the class doc's "No read cache (IA16)" replaced |
| IMC6 | IM8, IM9: migration (`collaborators`, `unavailable_at`, the check, the partial index), Drizzle schema, the repository's mark / clear / upsert, `isMetaMediaNotFound` in `meta-graph-error.util.ts` |
| IMC7 | Tests: unit (serializer, fill loop, not-found helper, cache key), integration (routes 1–3 with nock), the cache rules (be-read-cache-guard); `instagram-media.overview.md` |

### 1.12 Nested sub-domains

None — `instagram-media/` is itself a nested sub-domain of `instagram-account`; it has none of its own.

---

## 2. Channel connection — final (rev 1, confirmed 2026-12-11)

Code: the **`channel-connection` sub-domain** — `app/sub-domains/channel-connection/` (folder root; its
`channel-connection-meta/` Meta client is shared code, already changed by § 1). No nested sub-domain changes.

2.1 Decisions · 2.2 Open questions · 2.3 Tables and relations · 2.4 Permissions · 2.5 Common to every route ·
2.6 Objects returned · 2.7 Routes · 2.8 Request details · 2.9 Errors · 2.10 Rules worth knowing · 2.11 Code changes ·
2.12 Nested sub-domains.

The Meta login and its connections. Today: the login sends a Facebook Login for Business `config_id`
(`meta-login.ts:18`), so the permissions asked for live in Meta's login configuration; the connection stores the
granted `scopes` and answers `has_ads_access` (`channel-connection.serializer.ts:79`); the ads list (route 15,
`channel-connection.service.ts:987`) makes two live Meta calls per request — the ad accounts (to check the
`ad_account_id`) and the ads page — then maps each ad to its channel account, with no cache. Design sources:
`BRIEF.md` What changes 2 and 6, decisions C-D7, C-D11, C-D15, C-D18. Route numbers run 4–6.

### 2.1 Decisions

| # | Decision |
| --- | --- |
| CC1 | **`pages_read_engagement` is optional** (C-D7, C-D18). A constant beside `META_ADS_PERMISSION`; never added to `META_REQUIRED_PERMISSIONS`, so a login without it still succeeds (no `422 provider_permissions_missing`) and the health check never reports it missing. The owner adds it to Meta's login configuration; a connection gains it at its next login or reconnect. Today the code knows nothing of it. |
| CC2 | **The connection shows whether partners can be read**: the connection object gains `has_collaborators_access` (`scopes` holds the permission), beside `has_ads_access`, so the screen can say "Reconnect to show collab partners". Additive; `scopes` is already returned. Other option: no flag — the frontend reads `scopes` itself. |
| CC3 | **60 s cache on the ads list** (C-D11, C-D15). Order: the connection check first (database — `readAdAccess`: organization, connection `connected`, `ads_read` held; without it the answer is the empty `missing` page, not cached), then the cache, then the two Meta calls and the channel-account mapping, then the cache write. The **whole answer** is cached (so a hit skips both Meta calls); key: the verified organization, the verified connection, `ad_account_id`, `limit`, `after`. `404 ad_account_not_found` and `503`s are never cached. The ad-account list (route 41) stays live (C-D15). |
| CC4 | **One generation per connection invalidates every cached list of it** (reopens § 1 IM7's "per-account tombstone"). A tombstone clears one key, but a list has one key per `limit` / `after` / filter, so: a small Redis counter per connection, read before the Meta call and baked into every page key of the pickers (§ 1 routes 1–3) and the ads list; invalidating = bumping it after commit, so every older page is never read again and expires within 60 s. A slow reader writes under the old generation and is never served (the read-through race the tombstone rule guards against). Bumped at every change that alters an answer: a login or reconnect finishing (`finishLogin` — new scopes), accounts picked or dropped (`pickAccounts`), a break (`markConnectionBroken`) and a disconnect (`disconnectConnection`). A Redis error → no cache for that read (fail-open). Other option: per-key tombstones for the first page only, deeper pages stale ≤ 60 s. |
| CC5 | **Key from verified data only** (be-read-cache-guard rule 1). The organization comes from the verified scope and the connection from the database row the access check just read — never from the path; the query parts (`ad_account_id`, `limit`, `after`, filters) are hashed into the key's tail after validation. |

### 2.2 Open questions

None — CC4's change to § 1 IM7 was confirmed with § 2 (§ 1 rev 2).

### 2.3 Tables and relations

None — no table changes. Redis only: the cached pages and one generation counter per connection (K1).

### 2.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `channel-account:read` | 4, 5, 6 (unchanged) | unchanged |

### 2.5 Common to every route

As § 1.5 (base, auth, team rule); the ads list's envelope is unchanged (`meta.ad_access`, `meta.pagination`).

### 2.6 Objects returned

**Channel connection** (routes 5, 6; CHANGED): today's fields plus **`has_collaborators_access`** (boolean).

**Meta ad** (route 4): unchanged.

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 4 | GET | `/social/channel-connections/{channel_connection_id}/ads` | The ad picker — **cache** | `channel-account:read` | |
| 5 | GET | `/social/channel-connections` | List connections — **`has_collaborators_access`** | `channel-account:read` | |
| 6 | GET | `/social/channel-connections/{channel_connection_id}` | Get one — **`has_collaborators_access`** | `channel-account:read` | |

### 2.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 4 | `ad_account_id*`, `limit`, `after` (unchanged) | — | Meta ad[] |
| 5, 6 | unchanged | — | Channel connection(s) |

### 2.9 Errors

Unchanged — no new reason. A cache failure never surfaces (fail-open).

### 2.10 Rules worth knowing

- A cached ads page may name a channel account picked or dropped in the last 60 s only if the generation bump failed
  (Redis down); every other change clears it at once.
- Gaining `pages_read_engagement` needs a new login or reconnect: Meta grants it then, `finishLogin` stores the
  `scopes` and bumps the generation, so the next picker read shows partners.

### 2.11 Code changes

| # | Change |
| --- | --- |
| CCC1 | CC1: `META_PAGES_ENGAGEMENT_PERMISSION` in `channel-connection.constants.ts` (shared with § 1 IMC2) and its doc; `META_REQUIRED_PERMISSIONS` unchanged |
| CCC2 | CC2: `has_collaborators_access` in the serializer, the output type and the route response schema; OpenAPI copy `en` + `es` |
| CCC3 | CC3, CC5: `channel-connection-ads.cache.ts` (key, TTL constant `CHANNEL_CONNECTION_ADS_CACHE_TTL_SECONDS = 60` in `ttl.constants.ts`, get / set), wired into `listAds` after `readAdAccess` |
| CCC4 | CC4: the per-connection generation (`channel-connection-list-cache-generation` read / bump, logical key, fail-open), bumped after commit in `finishLogin`, `pickAccounts`, `markConnectionBroken`, `disconnectConnection`; § 1's picker cache reads it (replaces IMC5's tombstone port); `POLICIES.md` entries for both caches |
| CCC5 | Tests: unit (keys, generation bump, fail-open), integration (ads list hit / miss, a bump clears it, `has_collaborators_access`), the five cache tests of be-read-cache-guard |

### 2.12 Nested sub-domains

None changed.

---

## 3. Health problems — final (rev 1, confirmed 2026-12-11)

Code: the **`health-problem` sub-domain** — `app/sub-domains/health-problem/` (folder root, its evaluation worker
unchanged in shape). Also touches the shared notification list (`src/shared/constants/notification.constants.ts`,
Developer A's) and the automation schema's health-reason check.

3.1 Decisions · 3.2 Open questions · 3.3 Tables and relations · 3.4 Permissions · 3.5 Common to every route ·
3.6 Objects returned · 3.7 Routes · 3.8 Request details · 3.9 Errors · 3.10 Rules worth knowing · 3.11 Code changes ·
3.12 Nested sub-domains.

One problem episode per row, opened, refreshed and resolved by the five-minute evaluation from recorded facts
(`health-problem.service.ts:128`); the evaluation never calls Meta. Today 9 kinds: 2 automation (`delivery_failing`
degrades, `delivery_stopped` stops), 4 account, 3 connection (`health-problem.constants.ts:22`); each new episode
not covered by an existing notice gets one `automation_problem` notice (`NOTICE_OF_KIND`,
`health-problem.service.ts:52`). The last kind added (`conversation_routing`, migration `20261202120000`) used the
same shape planned here: a fact column on a row, read by the evaluation. Design sources: `BRIEF.md` What changes 7,
decisions C-D12, C-D16, C-D17. Route numbers run 7–9.

### 3.1 Decisions

| # | Decision |
| --- | --- |
| HL1 | **New kind `post_unavailable`, subject `automation`, degrading** (C-D12). Added to the kind list after `delivery_stopped` and to `AUTOMATION_DEGRADING_KINDS` after `delivery_failing` (a stopping kind still wins; between two degrading kinds the first in order is the reason). Never stopping: the automation keeps matching its other posts' comments if any, and the team decides. Today n/a. |
| HL2 | **The fact the evaluation reads** (F2). `readAutomationFacts` adds, per live automation, the time its **targeted** post went missing: a left join from `app.automations` to `app.instagram_media` on the same organization, channel account and `target_instagram_media_id`, keeping `unavailable_at`. Only for `target_scope` `specific` and a linked `next` — the scopes whose matching depends on that one post. Not for `from_post` (the post is only a start time), Live scopes (a Live's media ends by design), story replies (stories expire by design) or ad triggers (they target an ad). A present `unavailable_at` → the problem, detail `{ instagram_media_id, unavailable_since }`. Today the facts are delivery counts only. |
| HL3 | **Resolution is automatic**: the existing pass resolves any open episode the facts no longer show — the post read again (`unavailable_at` cleared, § 1 IM8), the automation paused, deleted or moved to another post. One open episode per automation (the existing same-problem match on kind + automation). Not skipped while Meta is down for every account: it is not a delivery kind and its fact only comes from an explicit "not found". |
| HL4 | **One notice per episode** through the existing alert step: type `automation.post_unavailable` in the `automation_problem` notification kind (so the existing preference switch covers it), copy `healthPostUnavailableTitle` / `…Message` — "An automation's post was deleted" / "The Instagram post one of your automations answers is no longer available. Pick another post or pause the automation." — `en` and `es`. Not covered by an existing notice. Email templates for every kind are A4's work (out of scope here). |
| HL5 | **Database checks follow the list**: one migration rewrites `chk_health_problems_kind_subject` (automation: + `post_unavailable`) and `chk_automations_health_reason` (built from the kind list). Notification types have no database check. |

### 3.2 Open questions

None — HL4's copy confirmed as proposed.

### 3.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.health_problems` (CHANGED) | one problem episode | kind `post_unavailable` allowed for subject `automation` |
| `app.automations` (check only) | the automation's health fields | `health_reason` may be `post_unavailable` |

```text
app.automations ──(same organization, account, target_instagram_media_id)──► app.instagram_media.unavailable_at   (fact)
app.health_problems (post_unavailable) ──► app.automations                                                          (episode)
```

The join uses § 1's partial index on `app.instagram_media` (only gone posts are in it) and the automations' existing
`idx_automations_target_media`; the per-organization evaluation stays one query per fact list.

### 3.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| `automation:read` | 7, 8 (unchanged) | unchanged |
| `instagram-account:read` | 9 (unchanged) | unchanged |

### 3.5 Common to every route

As § 1.5.

### 3.6 Objects returned

**Health problem** (routes 7–9): unchanged shape; `kind` may be `post_unavailable`, its `detail`
`{ instagram_media_id, unavailable_since }`. **Automation health** (route 8): `status` `degraded` with `reason`
`post_unavailable`.

### 3.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 7 | GET | `/health/problems` | The organization's problems — **new kind** (also accepted by the `kind` filter) | `automation:read` | |
| 8 | GET | `/automations/{automation_id}/health` | An automation's health — **may be degraded by `post_unavailable`** | `automation:read` | |
| 9 | GET | `/social/instagram/accounts/{channel_account_id}/health` | An account's health — its open problems include the new kind | `instagram-account:read` | |

### 3.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 7 | unchanged; `kind` takes `post_unavailable` | — | Health problem[] |
| 8, 9 | unchanged | — | unchanged |

### 3.9 Errors

Unchanged — no new reason.

### 3.10 Rules worth knowing

- The alert can only fire for a post we stored and read after it was deleted — § 4's missed-comment check reads every
  watched post at least every 30 minutes, so a deleted target is usually flagged within about 35 minutes (one round
  + one evaluation).
- Until your real Meta test confirms code 100 / subcode 33 (C-D17), the alert may stay silent; it never false-fires.

### 3.11 Code changes

| # | Change |
| --- | --- |
| HLC1 | HL1: `post_unavailable` in `HEALTH_PROBLEM_KIND_SUBJECTS` and `AUTOMATION_DEGRADING_KINDS`; the kind list in the DTO follows |
| HLC2 | HL2: `readAutomationFacts` join + `HealthAutomationFacts.targetUnavailableAt`; `targetProblems()` in `health-problem-evaluation.util.ts`, added to `decidePresentHealthProblems` (outside the Meta-down skip) |
| HLC3 | HL4: `automation.post_unavailable` in `NOTIFICATION_TYPES` and the `automation_problem` kind; `NOTICE_OF_KIND` entry; copy keys in `src/shared/locales/{en,es}/common.json` |
| HLC4 | HL5: migration — both checks rewritten (`DROP … IF EXISTS` / `ADD`), the Drizzle schema's check follows the list |
| HLC5 | Tests: unit (the evaluation decides `post_unavailable` for `specific` / linked `next` only, resolves when cleared, degrades not stops), integration (the three health routes show the kind; the notice is sent once); `health-problem.overview.md` |

### 3.12 Nested sub-domains

None.

---

## 4. Instagram webhook — final (rev 1, confirmed 2026-12-11)

Code: the **`instagram-webhook` sub-domain** — `app/sub-domains/instagram-webhook/workers/` (the comment intake and
the missed-comment check). No route, no table; the account type it reads gains one field
(`instagram-account/instagram-account.types.ts`).

4.1 Decisions · 4.2 Open questions · 4.3 Tables and relations · 4.4 Permissions · 4.5 Common to every route ·
4.6 Objects returned · 4.7 Routes · 4.8 Request details · 4.9 Errors · 4.10 Rules worth knowing · 4.11 Code changes ·
4.12 Nested sub-domains.

The two background paths that read one post from Meta. Today: (a) the **comment intake** reads a commented post only
when it is **not stored yet** (`readCommentedPost`, `instagram-webhook-intake.processor.ts:653`), stores it
(`upsertFromInstagram`) and goes on if the read fails (fail-open); (b) the **missed-comment check** reads the
comments of each watched post every 30 minutes, at most 25 posts per account, the ones read longest ago first
(`instagram-missed-comment-check.processor.ts:990`); a Meta refusal is logged and the post skipped **without moving
its next check**, so a post that always fails stays first in line every round (`:1043`). Design sources: `BRIEF.md`
What changes 1 and 7, decisions C-D8, C-D12, C-D16, C-D17. No route numbers.

### 4.1 Decisions

| # | Decision |
| --- | --- |
| WK1 | **The missed-comment check records "gone"** (C-D16, C-D17). When a post's comment read fails with Meta's "does not exist" (§ 1 IM8's helper, code 100 / subcode 33), the post's `unavailable_at` is set (first time only) and the post moves to the next one. When a read succeeds and the post had `unavailable_at`, it is cleared. Every other failure keeps today's handling. |
| WK2 | **A gone post backs off to one read every 6 hours** (new). Its next check moves to now + 6 h, so a deleted post never takes a place in the 25-post round again and costs at most 4 Meta calls a day until its automation stops targeting it (the watch then ends as today). A good read returns it to the 30-minute round. Today a failing post keeps its old next-check time and is first in line every round. Other option: keep 30 minutes (up to 48 failed calls a day per gone post, and it crowds out live posts). |
| WK3 | **The comment intake stores partners, never "gone"** (F11, new finding). It reads Meta only for a post that is not stored, so it can never mark a stored post gone; "gone" comes from WK1 alone (C-D16 still holds — post reads only). Its read asks for `collaborators{…}` only when the account's connection holds `pages_read_engagement`; if Meta refuses the expansion, the post is read again without it and stored with `[]` — the comment is always matched (fail-open, as today). No per-post collaborators call in the background. |
| WK4 | **The account the workers read carries the permission flag**: `InstagramWebhookProcessingAccount` gains whether its connection holds `pages_read_engagement` (from the connection's stored `scopes`, read in the same query as its token). |

### 4.2 Open questions

None.

### 4.3 Tables and relations

None — writes `app.instagram_media.collaborators` / `unavailable_at` through the media service (§ 1); the next-check
time is the existing `comments_next_check_at`.

### 4.4 Permissions

n/a — background only.

### 4.5 Common to every route

n/a — no route.

### 4.6 Objects returned

None.

### 4.7 Routes

None.

### 4.8 Request details

None.

### 4.9 Errors

None surface: every new failure is logged and the work goes on (K3).

### 4.10 Rules worth knowing

- Both paths keep the account's Meta pace and usage recording; WK1 and WK2 add no Meta call (WK3's retry without the
  expansion is one extra call, only when Meta refuses it).
- The same post can be marked gone and cleared again by a Meta hiccup; § 3 then opens and resolves one episode.

### 4.11 Code changes

| # | Change |
| --- | --- |
| WKC1 | WK1, WK2: the failure branch of the per-post read calls `markMediaUnavailable` and sets `comments_next_check_at` = now + `INSTAGRAM_GONE_POST_RECHECK_HOURS` (6, new constant with its rationale); the success branch clears `unavailable_at` when set |
| WKC2 | WK3: `readCommentedPost` passes the permission flag to `readInstagramMediaItem` (§ 1 IMC1's field list) and retries once without the expansion on its refusal; the upsert stores `collaborators` |
| WKC3 | WK4: the processing account's query and type gain the flag |
| WKC4 | Tests: unit (gone → marked and backed off 6 h, good read → cleared, other errors unchanged; the intake stores partners and survives a refused expansion); `instagram-webhook.overview.md` |

### 4.12 Nested sub-domains

None changed.

---

## 5. Uploads + Instagram sending — final (rev 1, confirmed 2026-12-11)

Code: the **`upload` domain** (flat — `src/domains/upload/`) and the **`instagram-sending` sub-domain** —
`app/sub-domains/instagram-sending/` (folder root, its settings file). No table, no worker.

5.1 Decisions · 5.2 Open questions · 5.3 Tables and relations · 5.4 Permissions · 5.5 Common to every route ·
5.6 Objects returned · 5.7 Routes · 5.8 Request details · 5.9 Errors · 5.10 Rules worth knowing · 5.11 Code changes ·
5.12 Nested sub-domains.

Message files. Today the `message_media` upload purpose takes `image/png`, `image/jpeg`, `audio/aac`, `audio/mp4`,
`audio/x-m4a`, `audio/wav` and `application/pdf`, each checked by its leading bytes (`upload.constants.ts:121`); the
sender maps each type to Meta's attachment type — image, audio or file (`INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE`,
`instagram-sending.constants.ts:309`), used by the attachment service (automations, broadcasts) and the inbox's
direct reply. `video/mp4` is already known to the leading-bytes check (`file-magic.util.ts:66`) and the extension list
(`upload-content-type.util.ts:24`), because Instagram's inbound files use it. Meta's Send API (2026-12-11) lists
audio as aac, m4a, wav, mp4 — 25 MB — and no mp3. Design sources: `BRIEF.md` What changes 8, decision C-D13. Route
number 10.

### 5.1 Decisions

| # | Decision |
| --- | --- |
| UP1 | **`video/mp4` is a voice note** (C-D13). `message_media` accepts `video/mp4` at the audio limit (`MESSAGE_AUDIO_MAX_BYTES`, 25 MB), checked by its leading bytes like the others; the sender maps it to Meta's **`audio`** attachment (F5) — both places, or the upload would be accepted and never sendable. Today refused at upload. |
| UP2 | **MP3 stays refused** (C-D13): `audio/mpeg` is not added to `message_media`; the prototype drops MP3. The inbound list (`instagram_inbound_media`, Meta's files to us) keeps `audio/mpeg` unchanged. |
| UP3 | **No track check**: the backend cannot tell an MP4 with sound only from one with video without decoding it; an MP4 with a video track is sent as audio and Meta decides (a refusal ends the message `failed` · `attachment_failed`, as any refused file today). Other option: decode the file's tracks on upload — a media library for one edge case. |

### 5.2 Open questions

None.

### 5.3 Tables and relations

None.

### 5.4 Permissions

| Code | Routes | Held by default |
| --- | --- | --- |
| signed in (unchanged) | 10 | — |

### 5.5 Common to every route

As today for uploads: `/api/v1/uploads`, `X-Idempotency-Key` required on the `POST`.

### 5.6 Objects returned

**Upload**: unchanged.

### 5.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 10 | POST | `/uploads` (under `/api/v1`) | Start an upload — **`message_media` takes `video/mp4`** | signed in | req |

### 5.8 Request details

| # | Query | Body | Response |
| --- | --- | --- | --- |
| 10 | — | unchanged; `content_type` may be `video/mp4` for `purpose` `message_media` | Upload |

### 5.9 Errors

Unchanged: `audio/mpeg` (and any other type) for `message_media` keeps today's refusal; a `video/mp4` over 25 MB
keeps today's size refusal.

### 5.10 Rules worth knowing

- An automation's, a broadcast's or an inbox reply's `audio` message can now carry an MP4 voice note; nothing else
  changes in how it is sent.

### 5.11 Code changes

| # | Change |
| --- | --- |
| UPC1 | UP1: `video/mp4` in `message_media`'s `allowedTypes` and `maxSizeByContentType` (`upload.constants.ts`) and the comment above it; `'video/mp4': 'audio'` in `INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE` and its doc |
| UPC2 | Mirrors: `upload.overview.md`; the OpenAPI copy where the purpose's types are listed |
| UPC3 | Tests: unit (the purpose accepts `video/mp4`, refuses `audio/mpeg`; the map sends it as `audio`), integration (`POST /uploads` with `video/mp4` for `message_media`) |

### 5.12 Nested sub-domains

None changed.
