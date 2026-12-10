# Flowdm API — final routes, sub-domain by sub-domain (feat-notifications-links-tags-and-inbox)

Started from `feat/notifications-links-tags-and-inbox` at A3's frozen tip `ee1a756` (2026-12-10; contains A1, A2).
Every decision says what the code does today, so it reads before → after.

## Legend

Paths are under `/api/v1/app` unless shown in full; `{x_id}` is a public id; **Gate** is the permission the caller
needs; **Idem** `req` = `X-Idempotency-Key` required; `*` = required. "Team" = team organizations only.

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Tracked links | `tracked-link/` (+ `tracked-link/tracked-link-click/`); the URL rewrite in `instagram-sending/` | `/l/{tracked_link_code}` | 1 new | outgoing messages, A3 versions | final (rev 1, confirmed 2026-12-10) |
| 2 | Contact tags | `contact/contact-tag/` (+ one bulk action value in `contact/`) | `contact-tags` (+ `merge`) | 3 new, 1 changed | contacts, A1 tag rules | final (rev 1, confirmed 2026-12-10) |
| 3 | Inbox and sent content | `instagram-conversation/instagram-conversation-message/`, `instagram-sending/instagram-outgoing-message/` | `social/instagram/conversations/{…}/messages` (+ `retry`) | 1 new, 1 changed | 1 | draft |
| 4 | Notifications | `src/domains/notify/sub-domains/notification/`, `src/shared/constants/notification.constants.ts` | `/api/v1/users/me/notification-preferences` (behaviour only) | 2 changed | — | draft |
| 5 | Developer B tie-ins | `broadcast/broadcast-segment/`, `contact/` | `segments`, `segments/audience-count`, `contacts` | 4 changed | 1 | draft |

Domain total (planned): **5 new routes, 8 changed**, nothing removed.

## Code layout and tables without routes

- `tracked-link/` (new sub-domain, Developer A): `app.tracked_links` at the folder root; nested
  `tracked-link-click/` owns `app.tracked_link_clicks` (no routes). The public redirect route is the folder's only
  route.
- `app.contact_tags` — sub-domain 2.

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth; Redis only for rate limits and caches that fail open.
- **K2** — backward compatibility: responses only gain fields; with `LINK_REDIRECT_BASE_URL` unset everything sends
  exactly as today.
- **K3** — every new user-facing message is an i18n key, `en` first, then `es`.
- **K4** — new organization tables are FORCE RLS with USING + WITH CHECK on the organization; nothing tenant-owned is
  read outside an organization scope.
- **K5** — Developer B's files change only additively (L-D21) and are listed in the close notes.

## Connections

```text
1) WHO POINTS AT WHOM
   app.tracked_links ──(organization, channel account, contact, automation / run / broadcast)──► existing rows
   app.tracked_links ──(instagram_outgoing_message public id, kept as a value)──► the sent row (purged after 30 days)
   app.tracked_link_clicks ──► app.tracked_links

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   compose a send (automation, broadcast) ► owner URLs → /l/<code>; tracked links upserted per (message, slot)  [worker]
   GET /l/<code> ─────────────────────────► resolve organization (definer function) → read link → click row,
                                             first click / count on the link → 302 to the stored URL
   month rolls over ──────────────────────► click partitions older than 13 months dropped (existing upkeep)      [worker]
```

---

## 1. Tracked links — final (rev 1, confirmed 2026-12-10) — nested sub-domains 1.A–1.B

**What it is:** Instagram reports no tap on a `web_url` button, so every owner-typed URL we send is sent as our own
short link; opening it records the click and redirects to the stored URL.

### 1.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| TL1 | **How the public route finds the organization** — *supersedes L-D11 (L-D33, your call)* | The Meta webhook (also public, no JWT) finds its organization with a narrow `SECURITY DEFINER` function, `app.resolve_organization_public_id_for_instagram_user` (`migrations/20261121064529_app_instagram_account.sql:471`), called through the context-free handle, then works in a `PRINCIPAL_SCOPE.VERIFIED` organization unit (`instagram-webhook.service.ts:815–828`) | **The same pattern:** `app.resolve_organization_public_id_for_tracked_link(code)` (definer, returns only the organization's public id, `EXECUTE` granted to the app and maintenance roles only), then one `VERIFIED` organization unit reads the link and writes the click under RLS. **No separate global code table** — the code is a column of `app.tracked_links` with a unique index. One table less; a pattern the RLS guard and the verified-usage ledger already know. Confidence 85% | The global `tracked_link_codes` table of L-D11 (one more table to keep in step, 70%); or one definer function that does lookup + click in one call (fastest, but writes past RLS, 55%) |
| TL2 | **Status of the redirect** | Success is 200 for every method but DELETE; the one exception is Apple's form callback (303) in `METHOD_STATUS_POLICY_EXCEPTIONS` | **302** with `Location`, registered as the second exception. 302 (not 301/308) so no browser caches it and every open reaches us | 303 (also fine for GET; 302 is what link shorteners use) |
| TL3 | **Path outside `/api/v1`** (L-D29) | Every route registers under `/api/v1/<domain>` (`src/routes.ts:43–51`) | A root plugin registers only `GET /l/:tracked_link_code` (no other route outside the prefix); the route catalog, OpenAPI and the route policy tests learn the one root path; `{tracked_link_code}` joins the non-entity param exemptions (like `{slug}`) | `/api/v1/l/{code}`: no exemptions, longer links (you chose the short path) |
| TL4 | **When a link row is made** | Compose happens at the last moment and may run again on a retry (`instagram-send-compose.service.ts:263`, `:397`) | At compose, in its own small write before the Meta call: an **upsert on (outgoing message, slot)** that returns the code — a retry or resend reuses the same code, never a second link | A deterministic code (HMAC of message + slot) with the row written after the send: no write before the call, but a click could arrive before the row exists |
| TL5 | **Which URLs are tracked** | Text buttons (`compose.util.ts:249`), the button template (`:360–365`), card buttons and the card's own `url` (`:396–405`, Meta opens it on a card tap), plus the hello's follow button to our own profile (`:263–265`) | **Owner-typed `http(s)` URLs only**: text buttons, button template, card buttons and card `url`, in every version (A3). **Not** the follow-our-profile button (our own link, not a click on content). A URL that isn't `http`/`https` is sent untouched | Track the profile button too (counts follows-intent; mixes two meanings) |
| TL6 | **Unique clicks** (L-D10) | — | A link is per (message × slot), so per person already: its first counted click sets `first_clicked_at` and adds 1 to `counted_click_count`; later clicks only add a raw row. **Not counted:** `HEAD` requests and known link-preview agents (`facebookexternalhit`, `meta-externalagent`, `Facebot`, `Twitterbot`, `Slackbot`, `WhatsApp`, `TelegramBot`, `Discordbot`, `LinkedInBot`, `bingbot`, `Googlebot`) — a list in constants | Count every click (you chose unique) |
| TL7 | **Rate limit** (L-D11) | `PUBLIC_READ_RATE_LIMIT` = 60 / min per IP (`rate-limit-presets.constants.ts:338`) — a 429 | **Never break a person's link:** over 300 / min per IP the redirect still happens but **no click is recorded** (a broadcast opened by many people behind one mobile carrier IP stays working). A hard 429 only past 3,000 / min per IP (abuse) | Reuse the 60 / min preset with 429 (simplest; can break real links behind carrier NAT) |
| TL8 | **Fail-open** | — | If resolving or recording fails (database slow, row lock), the redirect still happens when the link was read; a failure before the link is read answers 503 (we can't know where to send) | — |
| TL9 | **Retention** (L-D9, L-D29) | Partitioned tables drop old months through the app's partition upkeep (`app/workers/app-partition-upkeep.constants.ts:110`) | `app.tracked_links` kept forever (not partitioned); `app.tracked_link_clicks` **split by month, kept 13 months** through the existing upkeep — no new clean-up worker (WC-4 becomes a config row) | A daily delete job (slower, more WAL) |
| TL10 | **An erased contact** | Contacts are erased in place (personal fields cleared) | The link keeps redirecting (it holds the owner's URL, not personal data); its `contact_id` stays (the contact row stays as an erased tombstone); clicks keep counting toward nobody visible | Clear `contact_id` on erase (no gain: the row is already anonymous) |
| TL11 | **Env flag** (L-D7) | No API public base URL | `LINK_REDIRECT_BASE_URL` — optional URL; production `.refine()`: `https` only; runtime reads only "is it set" | — |

### 1.2 Open questions

None — TL1, TL5 and TL7 answered 2026-12-10 (L-D33).

### 1.3 Tables and relations

See 1.A.3 and 1.A.B (the clicks). No table outside this folder changes for this sub-domain.

### 1.4 Permissions

The redirect is **public** (no sign-in, no permission): the 12-character random code is the capability
(36¹² ≈ 4.7 × 10¹⁸ codes). No new permission code.

### 1.5 Common to every route

`Cache-Control: no-store`, `Referrer-Policy: no-referrer` (the destination never sees our code),
`X-Robots-Tag: noindex`. No body on the 302.

### 1.6 Objects returned

None (a redirect).

### 1.7 Routes

| # | Method | Path | Gate | Idem | Answers |
| --- | --- | --- | --- | --- | --- |
| 1 | GET (+ HEAD) | `/l/{tracked_link_code}` | public | — | 302 → the stored URL |

### 1.8 Request details

`tracked_link_code`* — exactly 12 of `[a-z0-9]`; anything else is 404 without touching the database. No query
string is read.

### 1.9 Errors

| Status | When | Reason |
| --- | --- | --- |
| 404 | malformed or unknown code | `tracked_link_not_found` |
| 429 | past the abuse limit (3,000 / min per IP) | standard rate-limit body |
| 503 | the link can't be read (database down) | `tracked_link_unavailable` |

### 1.10 Rules worth knowing

- **No open redirect:** the destination is only ever the `target_url` stored at send; nothing from the request is
  used.
- The click belongs to the link's contact even if the link was forwarded (the link can't know who tapped it).
- The same message's links are made once; a broadcast to 100,000 people makes 100,000 × (its URL slots) rows —
  indexed writes, no extra reads.

### 1.11 Code changes (whole sub-domain)

| # | Change | Lands |
| --- | --- | --- |
| TLC1 | Migration: `app.tracked_links`, `app.tracked_link_clicks` (monthly partitions), the resolver function + grants, RLS policies | TL1, TL9 |
| TLC2 | `tracked-link/` sub-domain: schema, repository, service (`ensureTrackedLinks`, `openTrackedLink`), constants (code length, crawler agents, limits), routes + controller, root registration | TL1–TL8 |
| TLC3 | `instagram-sending/`: the compose util takes a "link for (slot, URL)" map and swaps URLs; the compose service calls `ensureTrackedLinks` before the call for automation and broadcast sends | TL4, TL5 |
| TLC4 | `METHOD_STATUS_POLICY_EXCEPTIONS` + 302; param exemption `tracked_link_code`; route catalog / OpenAPI / policy tests learn the root path | TL2, TL3 |
| TLC5 | Env: `LINK_REDIRECT_BASE_URL` in `env-schema.ts`, `.env.example`, test setup | TL11 |
| TLC6 | Partition upkeep row for clicks (13 months); the verified-scope usage ledger entry | TL1, TL9 |
| TLC7 | Tests: compose rewrite (versions, untouched when unset, non-http untouched, profile button untouched), redirect (302, 404, crawler not counted, HEAD not counted, fail-open, rate-limit record-skip), RLS matrix, resolver grants | all |
| TLC8 | i18n (`en`, `es`): the two error reasons; OpenAPI summary/description; `docs/routes.txt` | — |

### 1.12 Nested sub-domains

| # | Nested sub-domain | Folder | Routes |
| --- | --- | --- | --- |
| 1.A | Tracked links | `tracked-link/` (folder root) | 1 |
| 1.B | Tracked link clicks | `tracked-link/tracked-link-click/` | 0 |

### 1.A Tracked links — `tracked-link/` (folder root) — final (rev 1)

#### 1.A.1 Decisions

TL1–TL11 above.

#### 1.A.2 Open questions

None.

#### 1.A.3 Tables and relations

`app.tracked_links` — organization-scoped, FORCE RLS (USING + WITH CHECK on the organization), not partitioned,
kept forever.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | bigserial PK | |
| `organization_id` | bigint FK → `tenancy.organizations` ON DELETE CASCADE | RLS key |
| `channel_account_id` | bigint | the sending account |
| `code` | varchar(12) | `[a-z0-9]{12}` CHECK; **unique** (global) |
| `instagram_outgoing_message_public_id` | varchar(28) | the sent row's public id, kept as a value (the sent rows are purged after 30 days, so no FK) |
| `slot` | varchar(24) | where the URL sat: `button_<n>`, `card_<n>`, `card_<n>_button_<n>` (letters, no digits in the key name — the value carries the number) |
| `contact_id` | bigint FK → `app.contacts` | |
| `automation_id` | bigint, nullable | set for automation sends |
| `automation_run_public_id` | varchar(28), nullable | the run (partitioned — kept as a value) |
| `broadcast_id` | bigint, nullable | set for broadcast sends; CHECK exactly one of `automation_id` / `broadcast_id` (`num_nonnulls = 1`) |
| `target_url` | varchar(2048) | CHECK `^https?://` |
| `first_clicked_at` | timestamptz, nullable | the first counted click |
| `counted_click_count` | integer default 0 | counted clicks (1 per person in practice; kept as a number for safety) |
| `created_at` | timestamptz | |

Indexes: unique `(code)`; unique `(organization_id, instagram_outgoing_message_public_id, slot)` (the upsert);
`(organization_id, contact_id) WHERE first_clicked_at IS NOT NULL` (contact `link_clicks`);
`(organization_id, automation_id, first_clicked_at) WHERE automation_id IS NOT NULL` and
`(organization_id, broadcast_id, first_clicked_at) WHERE broadcast_id IS NOT NULL` (the `clicked_link` segment
condition, sub-domain 5).

#### 1.A.4 Permissions

Public route (1.4). Reads/writes happen only inside the resolved organization's `VERIFIED` unit.

#### 1.A.5 Common to every route

1.5.

#### 1.A.6 Objects returned

None.

#### 1.A.7 Routes (1)

1.7.

#### 1.A.8 Request details

1.8.

#### 1.A.9 Errors

1.9.

#### 1.A.10 Rules worth knowing

- The resolver function returns only the organization's public id — never the URL — so the definer surface stays
  minimal; the URL is read under RLS.
- Code collisions (≈ 0) retry the insert with a new code.

#### 1.A.11 Code changes

TLC1–TLC5, TLC7, TLC8.

### 1.B Tracked link clicks — `tracked-link/tracked-link-click/` — final (rev 1)

#### 1.B.1 Decisions

TL6–TL9.

#### 1.B.2 Open questions

None.

#### 1.B.3 Tables and relations

`app.tracked_link_clicks` — organization-scoped, FORCE RLS, **split by month on `clicked_at`, kept 13 months**.

| Column | Type | Rule |
| --- | --- | --- |
| `id` | bigserial | PK `(id, clicked_at)` |
| `organization_id` | bigint | RLS key |
| `tracked_link_id` | bigint | the link (no FK across the partition boundary; the link is never deleted) |
| `clicked_at` | timestamptz | partition key |
| `is_counted` | boolean | first counted click of the link |
| `client` | varchar(8) | `person` · `crawler` (a hit over the soft rate limit is not stored — TL7) |

Index: `(organization_id, tracked_link_id, clicked_at)`.

#### 1.B.4 Permissions

No routes.

#### 1.B.5 – 1.B.9

None (no routes).

#### 1.B.10 Rules worth knowing

A crawler hit is stored with `is_counted = false` (useful to see previews); a rate-limited hit isn't stored.

#### 1.B.11 Code changes

TLC1, TLC6, TLC7.

---

## 2. Contact tags — final (rev 1, confirmed 2026-12-10) — nested sub-domain 2.A

**What it is:** a tag gets a row of its own (public id, colour) so the tags screen can rename, recolour, merge and
delete it; contacts keep holding tag **names** exactly as today.

### 2.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| CG1 | **Rename / merge must not start `tag_added` automations** | Every tag change records `app.contact_tag_events` rows (`source` `owner` · `automation`) that the intake hands to automations; the `tag_added` trigger exists (`automation.constants.ts:36`). A rename recorded as "added B" would start every "tag B added" automation for every contact — a DM wave | **Rename and merge record no tag events**: the contact's tag name is swapped and the counts move (`applyTagCountDeltas`), but nothing starts. **Delete** records `removed` events exactly like today's bulk remove (removing starts nothing). Confidence 90% | Record "added" events (renaming = tagging; starts automations — surprising and costly) |
| CG2 | **When a tag row exists** | Tags are only names on contacts plus a count row per (account, tag) in Developer B's `app.contact_tag_counts` | **Made on demand**: the deploy backfill (WC-3) makes one row per count row; after that, `GET /contact-tags` inserts a row for any listed tag that has none (`ON CONFLICT DO NOTHING`) before it answers — the screen can only act on ids it got from the list, so every acted-on tag has a row. **No change to Developer B's hot tag path** | Upsert a tag row inside `applyTagCountDeltas` (always in step, but edits B's hot path) |
| CG3 | **Rename** (`PATCH`, `name`) | — | `name` follows A1's rules (trim, lowercase, 1–50). A new name nobody holds: the row is renamed now and a `rename_tag` job swaps the name on contacts. A name another tag row holds: **a merge into that tag** (L-D32 — the target keeps id and colour) | Refuse a clash (409) and make the user call merge |
| CG4 | **Merge** (`POST …/merge`) | — | `{ source_tag_ids[1–20], target_tag_id }`, all of one channel account; each source's contacts get the target (held once — a contact holding both just loses the source); sources' rows are deleted when the job ends. A contact at the 50-tag maximum never blocks: the swap replaces, it never adds | Merge into a new name (use rename on the first, then merge) |
| CG5 | **Delete** | Bulk `remove_tag` exists | Removes the tag from every contact (bulk `remove_tag`, no 100k cap — L-D27), then deletes the row; a tag with 0 contacts is deleted at once | — |
| CG6 | **The `rename_tag` bulk action** (L-D25, Developer B's code — additive) | Bulk actions: `add_tag`, `remove_tag`, `pause_automations`, `resume_automations` (`contact.constants.ts:44`); the row holds one `tag` | Add `rename_tag` with a second column `target_tag` on `app.contact_bulk_actions` (CHECK: set only for `rename_tag`), and a `rename_tag` branch in `applyBulkActionPiece` that swaps the name per contact and moves both counts. Started by the tag service (internal), **never** offered on `POST /contacts/bulk-actions` | — |
| CG7 | **One change per tag at a time** | — | A rename / merge / delete of a tag (as source or target) while another tag job on it is `running` → `409 contact_tag_change_running` | Queue behind it (more state, little gain) |
| CG8 | **In-use warnings** (L-D13) | — | The answer's `meta.warnings` lists, by id and name, the automations whose `steps.tags.list` holds the old name and the segments whose conditions name it (read-only, same channel account). They are **not** changed — an automation keeps adding the old name, which then reappears as a new gray tag | Block (409) or rewrite them (you chose warn) |
| CG9 | **Colour** (L-D31) | — | `gray · red · orange · yellow · green · teal · blue · indigo · purple · pink`, default `gray`; a colour-only `PATCH` starts no job | Hex |
| CG10 | **Permission** | `GET /contact-tags` = `contact:read`; bulk tag changes = `contact:update` | All three new routes `contact:update` (deleting a tag deletes no contact) | `contact:delete` for DELETE |

### 2.2 Open questions

None — CG1, CG2, CG10 answered 2026-12-10 (L-D34).

### 2.3 Tables and relations

2.A.3. Changed elsewhere: `app.contact_bulk_actions` gains `target_tag` (CG6).

### 2.4 Permissions

`contact:read` (list), `contact:update` (rename, recolour, merge, delete). Team organizations only (as the list).

### 2.5 Common to every route

`channel_account_id` is implied by the tag; `POST` needs `X-Idempotency-Key`; `PATCH` takes optional
`expected_updated_at` (409 `contact_tag_changed` when stale). A change that starts a job answers the tag plus
`job: { is_queued, matched_count }`.

### 2.6 Objects returned

`contact_tag`: `{ id, name, color, contact_count, updated_at }` (the list today: `{ tag, contact_count }` — `tag`
stays as an alias of `name` for backward compatibility).

### 2.7 Routes

| # | Method | Path | Gate | Idem | Answers |
| --- | --- | --- | --- | --- | --- |
| 2 | GET | `/contact-tags` (changed) | `contact:read` | — | the list + `id`, `name`, `color`, `updated_at` |
| 3 | PATCH | `/contact-tags/{contact_tag_id}` | `contact:update` | — | the tag (+ `job`, `meta.warnings`) |
| 4 | POST | `/contact-tags/merge` | `contact:update` | req | the target tag (+ `job`, `meta.warnings`) |
| 5 | DELETE | `/contact-tags/{contact_tag_id}` | `contact:update` | — | 204 (the in-use warning comes from the list's `used_by` — 2.10) |

### 2.8 Request details

- `PATCH` — `name?` (1–50 after trim + lowercase), `color?` (CG9), at least one; `expected_updated_at?`.
- `POST /merge` — `source_tag_ids*` (1–20, distinct, not the target), `target_tag_id*`.
- `DELETE` — no body.

### 2.9 Errors

| Status | When | Reason |
| --- | --- | --- |
| 400 | body/params invalid | validation |
| 403 | no `contact:update` | standard |
| 404 | tag not this organization's (or already deleted) | `contact_tag_not_found` |
| 409 | another tag job on it is running · stale `expected_updated_at` | `contact_tag_change_running` · `contact_tag_changed` |
| 422 | tags of different channel accounts in one merge · personal organization | `contact_tag_account_mismatch` · team-only reason (as today) |

### 2.10 Rules worth knowing

- **Delete and warnings:** DELETE answers 204 (no body, by the status policy), so the in-use warning for a delete is
  the list's per-tag `used_by: { automation_count, segment_count }` — the screen shows it in the confirm dialog
  before calling DELETE. Rename and merge answer 200 with `meta.warnings` (full names).
- Counts move in the same commit as each piece (as today's bulk tag changes); the list is right after each piece.
- The source row of a rename-into-existing / merge is deleted only when its job ends; until then it lists with its
  falling count.

### 2.11 Code changes (whole sub-domain)

| # | Change | Lands |
| --- | --- | --- |
| CGC1 | Migration: `app.contact_tags` (+ RLS, backfill from `contact_tag_counts`); `contact_bulk_actions.target_tag` + CHECK; `rename_tag` in the action CHECK | CG2, CG6 |
| CGC2 | `contact/contact-tag/`: schema, repository (incl. the read-only in-use queries over automations and segments), service, validator, dto, serializer, controller, routes; public id prefix `ctag` + `PARAM_NAME_TO_ENTITY` | CG3–CG10 |
| CGC3 | Developer B's `contact/` (additive): `rename_tag` in `CONTACT_BULK_ACTIONS` (internal only — the public bulk DTO keeps its 4), its branch in `applyBulkActionPiece` (no tag events, CG1), the job schema's `targetTag`; the list route gains `id`, `name`, `color`, `updated_at`, `used_by` | CG1, CG6, CG8 |
| CGC4 | Tests: rename / merge / delete pieces (counts, no events on rename, removed events on delete, 50-tag contact), 409 running, in-use warnings, RLS matrix, list backward compatibility | all |
| CGC5 | i18n (`en`, `es`), OpenAPI, `docs/routes.txt`, seeds (a few coloured tags) | — |

### 2.12 Nested sub-domains

| # | Nested sub-domain | Folder | Routes |
| --- | --- | --- | --- |
| 2.A | Contact tags | `contact/contact-tag/` | 3 new (+ the list, which stays in `contact/`) |

### 2.A Contact tags — `contact/contact-tag/` — final (rev 1)

#### 2.A.1 Decisions

CG1–CG10.

#### 2.A.2 Open questions

2.2.

#### 2.A.3 Tables and relations

`app.contact_tags` — organization-scoped, FORCE RLS (USING + WITH CHECK).

| Column | Type | Rule |
| --- | --- | --- |
| `id` | bigserial PK | |
| `public_id` | varchar(28) | `ctag_<21>`, unique |
| `organization_id` | bigint FK → `tenancy.organizations` ON DELETE CASCADE | RLS key |
| `channel_account_id` | bigint FK → `app.channel_accounts` ON DELETE CASCADE | |
| `name` | varchar(50) | CHECK lowercase, trimmed, 1–50; **unique `(organization_id, channel_account_id, name)`** |
| `color` | varchar(8) | CHECK in the 10 names; default `gray` |
| `created_at`, `updated_at` | timestamptz | |

Hard-deleted (a tag has no history worth keeping; the contacts' tag events keep the history).

#### 2.A.4 – 2.A.9

2.4 – 2.9.

#### 2.A.10 Rules worth knowing

2.10.

#### 2.A.11 Code changes

CGC1–CGC5.
