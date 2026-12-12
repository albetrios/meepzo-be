# Flowdm API — final routes, sub-domain by sub-domain (feat-notifications-links-tags-and-inbox)

**Route review final — 2026-12-10.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/notifications-links-tags-and-inbox` at A3's frozen tip `ee1a756` (2026-12-10; contains A1, A2).
Every decision says what the code does today, so it reads before → after.

## Legend

Paths are under `/api/v1/app` unless shown in full; `{x_id}` is a public id; **Gate** is the permission the caller
needs; **Idem** `req` = `X-Idempotency-Key` required; `*` = required. "Team" = team organizations only.

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Tracked links | `tracked-link/` (+ `tracked-link/tracked-link-click/`); the URL rewrite in `instagram-sending/` | `/l/{tracked_link_code}` | 1 new | outgoing messages, A3 versions | final (rev 1, confirmed 2026-12-10) |
| 2 | Contact tags | `contact/contact-tag/` (+ one bulk action value in `contact/`) | `contact-tags` (+ `merge`) | 3 new, 1 changed | contacts, A1 tag rules | final (rev 2, confirmed 2026-12-11) |
| 3 | Inbox and sent content | `instagram-conversation/instagram-conversation-message/`, `instagram-sending/` | `social/instagram/conversations/{…}/messages` (+ `retry`) | 1 new, 1 changed | 1 | final (rev 1, confirmed 2026-12-10) |
| 4 | Notifications | `src/domains/notify/sub-domains/notification/`, `src/shared/constants/notification.constants.ts` | `/api/v1/users/me/notification-preferences` (behaviour only) | 2 changed | — | final (rev 1, confirmed 2026-12-10) |
| 5 | Developer B tie-ins | `broadcast/broadcast-segment/`, `contact/` | `segments`, `segments/audience-count`, `contacts` | 4 changed | 1 | final (rev 1, confirmed 2026-12-10) |

Domain total: **5 new routes, 8 changed** (+ 2 changed in `user/`), nothing removed.

## Code layout and tables without routes

- `tracked-link/` (new sub-domain, Developer A): `app.tracked_links` at the folder root; nested
  `tracked-link-click/` owns `app.tracked_link_clicks` (no routes). The public redirect route is the folder's only
  route.
- `app.contact_tags` — sub-domain 2 (`contact/contact-tag/`).
- Changed without own routes: `app.contact_bulk_actions.target_tag` (§ 2, CG6); `app.instagram_conversation_messages.sent_content`, `.tap_payload` (§ 3).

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

## 2. Contact tags — final (rev 2, confirmed 2026-12-11; rev 1 2026-12-10) — nested sub-domain 2.A

**What it is:** a tag gets a row of its own (public id, colour) so the tags screen can rename, recolour, merge and
delete it; contacts keep holding tag **names** exactly as today.

### 2.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| CG1 | **Rename / merge must not start `tag_added` automations** | Every tag change records `app.contact_tag_events` rows (`source` `owner` · `automation`) that the intake hands to automations; the `tag_added` trigger exists (`automation.constants.ts:36`). A rename recorded as "added B" would start every "tag B added" automation for every contact — a DM wave | **Rename and merge record no tag events**: the contact's tag name is swapped and the counts move (`applyTagCountDeltas`), but nothing starts. **Delete** records `removed` events exactly like today's bulk remove (removing starts nothing). Confidence 90% | Record "added" events (renaming = tagging; starts automations — surprising and costly) |
| CG2 | **When a tag row exists** | Tags are only names on contacts plus a count row per (account, tag) in Developer B's `app.contact_tag_counts` | **Made on demand**: the deploy backfill (WC-3) makes one row per count row; after that, `GET /contact-tags` inserts a row for any listed tag that has none (`ON CONFLICT DO NOTHING`) before it answers — the screen can only act on ids it got from the list, so every acted-on tag has a row. **No change to Developer B's hot tag path** | Upsert a tag row inside `applyTagCountDeltas` (always in step, but edits B's hot path) |
| CG3 | **Rename** (`PATCH`, `name`) | — | `name` follows A1's rules as built (`normalizeContactTag`: comma → space, trim, 1–50, **case kept** — rev 2, L-D42). A new name nobody holds: the row is renamed now and a `rename_tag` job swaps the name on contacts. A name another tag row holds: **a merge into that tag** (L-D32 — the target keeps id and colour) | Refuse a clash (409) and make the user call merge |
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

- `PATCH` — `name?` (1–50 after comma → space + trim, case kept — L-D42), `color?` (CG9), at least one; `expected_updated_at?`.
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

### 2.A Contact tags — `contact/contact-tag/` — final (rev 2)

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
| `name` | varchar(50) | CHECK trimmed, no comma, 1–50, case kept (L-D42); **unique `(organization_id, channel_account_id, name)`** |
| `color` | varchar(8) | CHECK in the 10 names; default `gray` |
| `created_at`, `updated_at` | timestamptz | |

Hard-deleted (a tag has no history worth keeping; the contacts' tag events keep the history).

#### 2.A.4 – 2.A.9

2.4 – 2.9.

#### 2.A.10 Rules worth knowing

2.10.

#### 2.A.11 Code changes

CGC1–CGC5.

---

## 3. Inbox and sent content — final (rev 1, confirmed 2026-12-10) — nested sub-domains 3.A–3.B

**What it is:** the inbox shows the buttons, quick replies and cards we sent (not only their text), shows which
button or quick reply a person tapped, and lets a team member retry a failed reply.

### 3.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| IX1 | **Where "what we sent" is kept** — *supersedes L-D20 (L-D35, your call)* | The outgoing-message row deliberately stores **no text** (D53, `instagram-send-compose.service.ts:186` "no text is ever stored — only Meta's message id comes back", kept 30 days); after a send, the result save writes the **inbox message** with the sent text and the outgoing message's id (`recordSentMessage`, `instagram-conversation-message.service.ts:947`), kept a year | **`sent_content` on the inbox message** (`app.instagram_conversation_messages`), written in that same result save from the composed message — beside the text the inbox already keeps. D53 stays true; the inbox gets it for a year, not 30 days. Confidence 90% | `content` on the outgoing message (L-D20): breaks D53 and is purged after 30 days, so older inbox messages lose their buttons |
| IX2 | **The `sent_content` shape** | — | `{ version_number, buttons?: [{ title, kind: url · tap, url? }], quick_replies?: [{ title }], cards?: [{ title, subtitle?, image_upload_id?, url?, buttons? }] }` — the **original** URLs (not `/l/…`), our owner-typed titles; CHECK size ≤ 16 KB. Null for text/file-only sends and every older message | Store Meta's raw payload (leaks tracked codes, Meta's shape) |
| IX3 | **Retry a failed team reply** — *corrects L-D19 (L-D35)* | A team reply is **sent directly in the request** (`sendTeamReply`, `…message.service.ts:357`): an inbox row `sending` → Meta → `sent` / `failed`; it has **no outgoing-message row**, so "re-queue the same outgoing message" (L-D19) can't apply; the existing failed-message retry (routes 25/36) covers automation and contact sends only | **Re-send the same inbox message the same way**: lock the row, require `sender_type = team_member` and `send_status = failed`, the 24-hour window open (the reply's own check), set `sending`, call Meta with the stored text / file / reply-to, settle as a reply does. Same row, same id — never a second message | A new message (the failed one stays) |
| IX4 | **A reply that may have arrived** | A failure in group `no_answer` (Meta didn't answer — it may have delivered) is kept `failed` but the reply does not throw (`MAYBE_DELIVERED_GROUPS`, `…message.service.ts:116`) | Retry of a `no_answer` failure → **`409 instagram_message_maybe_delivered`** unless the body says `confirm_resend: true` (the screen asks "it may have arrived — send again?") | Always allow (can double-send) · never allow |
| IX5 | **Tap payload** (L-D23) | A button / starter tap is stored as `button_tap` with the button title as text; the payload is dropped (`instagram-webhook-conversation-message.util.ts:123–133`); a quick-reply tap arrives as a text message whose `quick_reply.payload` reaches the dispatcher (`instagram-webhook-event-dispatch.util.ts:110`) but not the inbox | Store the **raw payload** (internal, `tap_payload`) and return a **typed `tap`**: `{ source: button · quick_reply · starter, title, automation?: {id, name}, broadcast?: {id, name} }`, parsed from our own payload format — the frontend never parses our internal payload strings. A quick-reply tap keeps `kind: text` (unchanged) and gains `tap` | Return the raw payload string |

### 3.2 Open questions

None — IX1, IX3, IX4, IX5 answered 2026-12-10 (L-D35).

### 3.3 Tables and relations

`app.instagram_conversation_messages` (existing, split by month, kept a year, FORCE RLS — unchanged policies) gains
`sent_content` (jsonb, nullable, CHECK ≤ 16 KB) and `tap_payload` (varchar(1000), nullable). No change to
`app.instagram_outgoing_messages` (db-changes updated).

### 3.4 Permissions

Unchanged: list `contact:read`; retry `contact:update` (as sending a reply). Team organizations only.

### 3.5 Common to every route

As today's inbox message routes. Retry needs `X-Idempotency-Key`.

### 3.6 Objects returned

`instagram_conversation_message` gains `sent_content` (IX2, null when none) and `tap` (IX5, null when not a tap).
Everything else unchanged — the realtime/inbox event that carries a message carries the same two fields.

### 3.7 Routes

| # | Method | Path | Gate | Idem | Answers |
| --- | --- | --- | --- | --- | --- |
| 6 | GET | `/social/instagram/conversations/{instagram_conversation_id}/messages` (changed) | `contact:read` | — | messages + `sent_content`, `tap` |
| 7 | POST | `/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_conversation_message_id}/retry` | `contact:update` | req | the message (`sent` / `failed`) |

### 3.8 Request details

Retry body: `confirm_resend?: boolean` (default false; only meaningful for a `no_answer` failure).

### 3.9 Errors

| Status | When | Reason |
| --- | --- | --- |
| 404 | conversation or message not this organization's / not in the conversation | `instagram_conversation_not_found` · `instagram_conversation_message_not_found` |
| 409 | not a failed team reply · already `sending` · may have arrived without `confirm_resend` · window closed | `instagram_message_not_retryable` · `instagram_message_maybe_delivered` · today's window-closed reason |
| 422 | personal organization | today's team-only reason |
| 502-class | Meta fails again | as a reply today (the row stays `failed`, answered with its reason) |

### 3.10 Rules worth knowing

- A successful retry sets `sent_at` to the retry time so the
  thread order matches what the person saw (the failed bubble moves to the bottom when it goes through).
- `sent_content` is written only by our sends (automation, broadcast); team replies are text/file — null.

### 3.11 Code changes (whole sub-domain)

| # | Change | Lands |
| --- | --- | --- |
| IXC1 | Migration: the two columns on `app.instagram_conversation_messages` (+ CHECKs) | IX1, IX2, IX5 |
| IXC2 | `instagram-sending/`: the send core's `sent` gains the composed `content` (versions resolved, original URLs) → `recordSentMessage` writes `sent_content` | IX1, IX2 |
| IXC3 | `instagram-webhook/`: the inbound reader keeps the postback / starter / quick-reply payload; the inbox save writes `tap_payload` | IX5 |
| IXC4 | `instagram-conversation-message/`: serializer `sent_content` + `tap` (payload parser shared with the dispatcher's — reuse, not a copy); `retryTeamReply` service + controller + route + validator | IX3–IX5 |
| IXC5 | Tests: sent_content for text-with-buttons / quick replies / cards / versions; tap for button, starter, quick reply; retry happy path, not-retryable, maybe-delivered with/without confirm, window closed, concurrent retry, idempotent replay; RLS unchanged | all |
| IXC6 | i18n (`en`, `es`), OpenAPI, `docs/routes.txt` | — |

### 3.12 Nested sub-domains

| # | Nested sub-domain | Folder | Routes |
| --- | --- | --- | --- |
| 3.A | Inbox messages | `instagram-conversation/instagram-conversation-message/` | 1 new, 1 changed |
| 3.B | Sending (the composed content hand-over) | `instagram-sending/` (+ `instagram-outgoing-message/` compose util) | 0 |

### 3.A Inbox messages — final (rev 1)

#### 3.A.1 – 3.A.11

As 3.1 – 3.11 (IX1–IX5; IXC1, IXC3–IXC6). Tables: 3.3.

### 3.B Sending — final (rev 1)

#### 3.B.1 Decisions

IX1, IX2 (the composer already holds the drawn version and every URL — TL4 — so the content is built from the same
composed message, no second read).

#### 3.B.2 – 3.B.10

No routes, no table.

#### 3.B.11 Code changes

IXC2.

---

## 4. Notifications — final (rev 1, confirmed 2026-12-10) — nested sub-domain 4.A

**What it is:** the nine kinds of the settings grid (L-D24) become **email only**: no in-app rows, email on by
default, the inbox email at most once per conversation per 15 minutes, en + es copy for every kind.

### 4.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| NT1 | **How "email only" is expressed** (L-D28) | Each kind has `defaults` and `lockedChannels`; one resolver, `resolveNotificationKindChannel` (`notification.constants.ts:237`), is read by the dispatch (`notification-dispatch.service.ts:157`) **and** by Developer B's preferences serializer (`user-notification-preferences.serializer.ts:39`) | A third field per kind, **`offeredChannels`** (the nine kinds: `['EMAIL']`); the resolver answers `isEnabled: false, isOffered: false` for any channel not offered, whatever is stored. The dispatch then writes **no in-app row** for those kinds with no other change (`inApp = offered && isOn('IN_APP')` → false). Types in no kind (`system.*`, `security.alert`, `webhook.delivery_failed`) are untouched and keep in-app rows | Remove IN_APP from the dispatch per type (two places to keep in step) |
| NT2 | **Preferences write** (L-D18) | Turning a **locked** channel off → `422 notification_preference_locked` (`user-notification-preferences.service.ts:43`) | Turning a **not-offered** channel **on** → **`422 notification_channel_not_offered`** (same status family as the locked rule, not 400 — the body is valid, the value is refused); turning it off is accepted and writes nothing. Developer B's change: one `if` beside the locked one | 400 (L-D18 said "refused (400)"; 422 matches the existing locked rule) |
| NT3 | **Preferences read** | Each kind × channel: `is_enabled`, `is_default`, `is_locked` | Same shape; a not-offered channel reads `is_enabled: false` and gains **`is_offered: false`** (additive) so the screen hides it. Developer B's change: one field in the serializer | Drop the channels from the response (breaking) |
| NT4 | **Email on by default** (L-D16, L-D17) | `contact_details_left`, `broadcast_or_past_comments_done`, `instagram_conversation_new_message` default `EMAIL: false` (`notification.constants.ts:153`, `:192`, `:200`) | `EMAIL: true` for all nine. Only people with **no stored row** for the kind get it (the resolver's default rule — no migration) | Migrate everyone (you chose defaults only) |
| NT5 | **Inbox email throttle** (L-D16) | One notice per DM: `dedupeKey = instagram-conversation-new-message:<message id>` (`instagram-conversation-notice.service.ts:101`) | `dedupeKey = instagram-conversation-new-message:<conversation id>:<15-minute slot>` — the slot is the time floored to 15 min; the existing key lock + outbox key make it **one email per conversation per slot**, no new state. Worst case two emails a few seconds apart across a slot edge | A rolling 15 minutes (a Redis key per conversation, `SET NX EX 900`, fail-open) — exact, but new state |
| NT6 | **Once-check without in-app rows** (F6) | The key's once-check reads the in-app rows (`notification.service.ts:292`); the email outbox key `notification:<type>:<dedupe_key>:<user>` is unique (`notification-dispatch.service.ts:38–57`) | Keep the key lock; the once-check also looks for the key in the email outbox. Doubles are already impossible at the outbox; this keeps `deduplicated` true and skips needless work | Rely on the outbox key alone (still correct, less clear) |
| NT7 | **Copy** (job 9) | Notices use `common:notifications.<key>Title` / `…Message` (39 pairs in `en`); `es` lacks `contactDetailsLeft` | Check every type of the nine kinds against its emitter's copy key in `en` and `es`; add what is missing (today: `es` `contactDetailsLeft`); a test pins it. **No** copy for `direct_message_limit` / `billing.trial_ending` (B1 deletes them) | — |
| NT8 | **Existing in-app rows** | Kept by retention | Left as they are; the in-app routes stay (operators) | Delete them now |

### 4.2 Open questions

None — NT2, NT5 answered 2026-12-10 (L-D36).

### 4.3 Tables and relations

None (defaults and offered channels are code values).

### 4.4 Permissions

Unchanged (`/users/me/notification-preferences` — signed in).

### 4.5 Common to every route

Unchanged.

### 4.6 Objects returned

Preferences: each kind × channel gains `is_offered` (NT3).

### 4.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| 12 | GET | `/api/v1/users/me/notification-preferences` | signed in | — | new email defaults; `is_offered`; not-offered channels read false |
| 13 | PUT | `/api/v1/users/me/notification-preferences` | signed in | — | a not-offered channel turned on → 422 |

### 4.8 Request details

Unchanged.

### 4.9 Errors

| Status | When | Reason |
| --- | --- | --- |
| 422 | a not-offered channel set on | `notification_channel_not_offered` (new) |
| 422 | a locked channel set off | `notification_preference_locked` (as today) |

### 4.10 Rules worth knowing

- The in-app list, unread count and read routes keep working; for app kinds they only show rows written before this
  change.
- A person who had switched the inbox email **off** keeps it off (stored row wins).

### 4.11 Code changes (whole sub-domain)

| # | Change | Lands |
| --- | --- | --- |
| NTC1 | `notification.constants.ts`: `offeredChannels` on every kind, the resolver's `isOffered`, `EMAIL: true` defaults | NT1, NT4 |
| NTC2 | `notification.service.ts`: the once-check also reads the outbox key | NT6 |
| NTC3 | `instagram-conversation-notice.service.ts`: the slotted dedupe key | NT5 |
| NTC4 | Developer B's `user/user-notification-preferences/` (additive): the not-offered refusal, `is_offered` in the serializer | NT2, NT3 |
| NTC5 | Locales: missing `es` copy; error reason `notification_channel_not_offered` (`en`, `es`) | NT2, NT7 |
| NTC6 | Tests: no in-app row for each app kind and still one for `security.alert`; one email per key even with no in-app rows; slot throttle; defaults; refusal; copy coverage for every type of the nine kinds | all |

### 4.12 Nested sub-domains

| # | Nested sub-domain | Folder | Routes |
| --- | --- | --- | --- |
| 4.A | Notification | `src/domains/notify/sub-domains/notification/` (+ the constants; the preferences routes stay in `user/`) | 0 own (2 changed in `user/`) |

### 4.A Notification — final (rev 1)

#### 4.A.1 – 4.A.11

As 4.1 – 4.11.

---

## 5. Developer B tie-ins — final (rev 1, confirmed 2026-12-10) — nested sub-domains 5.A–5.B

**What it is:** the two small additions in Developer B's area that make link clicks usable: a `clicked_link`
segment condition and `counts.link_clicks` on contacts (L-D21: minimal, additive, listed in the close notes; the
B3 versions on `main` are merged at the final merge — F10, F11).

### 5.1 Decisions (whole sub-domain)

| # | Decision | Today | Recommendation | Other option |
| --- | --- | --- | --- | --- |
| BT1 | **The `clicked_link` condition** | This branch has 8 condition fields (`broadcast-segment.constants.ts:54`); `automation` conditions read runs of the last 90 days (`broadcast-segment.repository.ts:160–200`) | `{ field: 'clicked_link', state: clicked · not_clicked, automation_id? , broadcast_id?, within_days? }` — at most one of `automation_id` / `broadcast_id` (none = any of our links); `within_days` 1–90, default 90 (the same lookback as `automation`); reads `app.tracked_links.first_clicked_at` through the partial indexes of 1.A.3 | `clicked` only (no "didn't click" — but "sent a link, didn't click" is the classic follow-up) |
| BT2 | **Broadcast ids in conditions** | Conditions resolve automation public ids to internal ids before the SQL (`automationIdsOf`, `repository.ts:410`) | The same resolution for `broadcast_id` (404 `broadcast_not_found` when not this organization's) | — |
| BT3 | **`counts.link_clicks` on contacts** (F10) | No `counts` on this branch | `counts: { link_clicks }` on the list and the detail = the number of our links the contact opened (unique per sent button). Read **batched for the page** — one `GROUP BY contact_id` query through the tracked-link service, not a subquery in Developer B's list SQL | A correlated subquery inside the contact list query (edits B's hot SQL) |
| BT4 | **At the final merge** | `main` has B3's `counts: { messages_sent, comments, automations_triggered }` and 21 condition fields | Keep B3's code and add `link_clicks` + `clicked_link` to it (recorded in the close notes) | — |

### 5.2 Open questions

None — BT1, BT3 answered 2026-12-10 (L-D37).

### 5.3 Tables and relations

None new (reads `app.tracked_links`, § 1).

### 5.4 Permissions

Unchanged (segments: `automation:*`; contacts: `contact:read`).

### 5.5 Common to every route

Unchanged; the segment count cache (60 s) covers `clicked_link` like any condition.

### 5.6 Objects returned

Contact: + `counts: { link_clicks }`. Segment: its conditions may hold `clicked_link`.

### 5.7 Routes

| # | Method | Path | Gate | Change |
| --- | --- | --- | --- | --- |
| 8 | POST | `/segments` | `automation:create` | accepts `clicked_link` |
| 9 | PATCH | `/segments/{segment_id}` | `automation:update` | accepts `clicked_link` |
| 10 | POST | `/segments/audience-count` | `automation:read` | counts `clicked_link` |
| 11 | GET | `/contacts`, `/contacts/{contact_id}` | `contact:read` | + `counts.link_clicks` |

Broadcast send reads segments too — it gains `clicked_link` through the same SQL (no route change).

### 5.8 Request details

BT1.

### 5.9 Errors

| Status | When | Reason |
| --- | --- | --- |
| 400 | both `automation_id` and `broadcast_id`; `within_days` out of range | validation |
| 404 | the automation / broadcast isn't this organization's | `automation_not_found` · `broadcast_not_found` |

### 5.10 Rules worth knowing

A contact who opened a link whose message was later purged still counts (links are kept forever).

### 5.11 Code changes (whole sub-domain)

| # | Change | Lands |
| --- | --- | --- |
| BTC1 | `broadcast-segment/`: `clicked_link` in fields, DTO, the SQL builder, the id resolution; tests (DTO, SQL, count) | BT1, BT2 |
| BTC2 | `contact/`: the list and detail add `counts.link_clicks` from the tracked-link service's batched count; tests | BT3 |
| BTC3 | i18n validation messages (`en`, `es`), OpenAPI, close notes for the merge | BT4 |

### 5.12 Nested sub-domains

| # | Nested sub-domain | Folder | Routes |
| --- | --- | --- | --- |
| 5.A | Segments | `broadcast/broadcast-segment/` | 3 changed |
| 5.B | Contacts | `contact/` | 1 changed (list + detail) |

### 5.A Segments — final (rev 1)

#### 5.A.1 – 5.A.11

BT1, BT2, BT4; BTC1, BTC3.

### 5.B Contacts — final (rev 1)

#### 5.B.1 – 5.B.11

BT3, BT4; BTC2, BTC3.
