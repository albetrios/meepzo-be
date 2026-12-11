# Flowdm API — final routes, sub-domain by sub-domain (feat-automation-messages)

**Route review final — 2026-12-10.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/automation-messages` at A2's frozen tip `963f53c` (2026-12-10; contains A1). Two sub-domains change:
the automation (what is saved and checked, and the run engine that draws versions) and Instagram sending (what is
composed and skipped at send time, and the broadcast's versions). Every decision says what the code does today, so it
reads before → after.

## Legend

Paths are under `/api/v1/app`; `{automation_id}` / `{broadcast_id}` are public ids; **Gate** is the permission the
caller needs; **Idem** `req` = `X-Idempotency-Key` required; `*` = required. "Team" = team organizations only
(unchanged).

## Sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Automations | `automation/` (+ `automation/automation-run/` run engine and matcher — code only) | `automations` (+ `go-live`, `duplicate`) | 5 changed | channel accounts, Instagram media, uploads, A1, A2 | final (rev 2, M-D24 2026-12-10 — database check only) |
| 2 | Instagram sending (+ broadcasts' messages) | `instagram-sending/` (+ `instagram-outgoing-message/`; the broadcast routes change only through the shared message schema) | `broadcasts` (+ `send`) | 3 changed | 1 | final (rev 1, confirmed 2026-12-10) |

Domain total: **0 new routes, 8 changed** (automations: create, change, list, read, go-live; broadcasts: create,
change, send), nothing removed. Duplicate copies `steps` as a whole, so it gains versions with no change.

## Code layout and tables without routes

No new folder, table or file. `app.automations` stays in `automation/` (folder root); its `steps` and the run's
`version_numbers` are `json` (no column added); one migration widens the Live scopes. The run engine lives in
`automation/automation-run/`; composing and sending in `instagram-sending/` — Developer A's folders (plan v5 § 4).

## Rules for every sub-domain

- **K1** — Postgres is the only source of truth; no new Redis state and no new background work (the Live end reuses
  the sending watch — M-D17).
- **K2** — one message schema and one set of message checks for automations and broadcasts (BC8 today): versions and
  `no_reply` are added there once.
- **K3** — every new user-facing message is an i18n key, `en` first, then `es`.
- **K4** — backward compatibility: a message without `versions`, `condition` or `hello.wait` behaves exactly as today;
  new body fields are optional; responses only gain fields; stored Live automations become `any_live` and match as
  before.
- **K5** — a draw is made once and stored (run, sent row); a retry, a resend or a replay never draws again.

## Connections

```text
1) WHO POINTS AT WHOM
   app.automations ──(next_live lock: target_instagram_media_id)──► app.instagram_media (a Live)
   app.automation_runs.version_numbers.messages ──► the version each message of the run sends
   app.instagram_outgoing_messages.version_number ──► the version that row sent

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)
   save ─────────────► steps parsed (versions, condition, hello.wait); a live save runs the content checks
   go-live ──────────► per-version checks · no_reply not first · Live wait rule · card picture untested · next_live waits
   run start ────────► draw hello, follow and one version per message → version_numbers           [worker]
   hello saved ──────► not_before = now / +30–90 s / +5 min                                         [worker]
   Live comment ─────► any_live: match · next_live: lock to this Live if waiting, else only the locked one [worker]
   send (sub-domain 2) ► compose the drawn version · card image_url · skip `replied`                 [worker]
```

---

## 1. Automations — final (rev 2 — M-D24, 2026-12-10) — nested sub-domain 1.A

Code: the **`automation` sub-domain folder** — `app/sub-domains/automation/` (the automation at the folder root), plus
code-only changes in `automation/automation-run/` (the run engine's draw and hello wait, the Live matcher) and
`instagram-sending/instagram-sending.constants.ts` (the untested lists).

1.1 Decisions · 1.2 Open questions · 1.3 Tables and relations · 1.4 Permissions · 1.5 Common to every route ·
1.6 Objects returned · 1.7 Routes · 1.8 Request details · 1.9 Errors · 1.10 Rules worth knowing · 1.11 Code changes ·
1.12 Nested sub-domains · then **1.A Automations** with the same eleven sections.

What an automation sends and when it may go live: message versions, "only if they didn't reply", the hello wait, card
pictures (the go-live side), and the Live scopes. Reads `intake-files/BRIEF.md`. Route numbers run 1–5.

### 1.1 Decisions (whole sub-domain)

Your answers of 2026-12-10 (M-D5 … M-D17) plus the recommendations below (AM-…).

| # | Decision |
| --- | --- |
| AM1 | **No new folder or table**: `steps` and `version_numbers` are `json`; one migration widens the target-scope rules for the two Live scopes and moves stored Live rows to `any_live`. |
| AM2 | **Permissions unchanged.** |
| AM3 | **No background work added** (K1). |

### 1.2 Open questions

None — AM-Q1 answered (a): `versions` holds every version and replaces the top-level body (M-D18).

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.automations` | one automation | `steps` gains `messages[].versions`, `messages[].condition: no_reply`, `hello.wait`; `target_scope` adds `any_live`, `next_live` |
| `app.automation_runs` | one run | `version_numbers` gains `messages` |

Detail in 1.A.3.

### 1.4 Permissions

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `automation:read` | Automations · View | list, read | 3, 4 | unchanged |
| `automation:create` | Automations · Create | create | 1 | unchanged |
| `automation:update` | Automations · Edit | change, go live | 2, 5 | unchanged |

### 1.5 Common to every route

| Item | Value |
| --- | --- |
| Base | `/api/v1/app` |
| Auth | `Authorization: Bearer <access token>`; the active organization comes from the token; team organizations only |
| Writes | idempotency as today (create `req`) |
| Success | `200` with `{ data, meta }` (`meta.warnings` where the route has warnings) |
| Errors | `{ error: { type, code, reason?, detail, errors[] } }` — `400`, `401`, `403`, `404`, `409`, `422` (idempotency) |

### 1.6 Objects returned

| Object | Where |
| --- | --- |
| Automation (its `steps` with the new fields; `target_scope` may be `any_live` / `next_live`; the existing `next_post_status`, `next_post_linked_at`, `target_instagram_media_id` show the locked Live) | 1.A.6 |
| Automation list row (the same) | 1.A.6 |

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | POST | `/automations` | Create **(changed: versions, `no_reply`, hello wait, Live scopes)** | `automation:create` | req |
| 2 | PATCH | `/automations/{automation_id}` | Change **(changed: as 1; a live save runs the new checks)** | `automation:update` | |
| 3 | GET | `/automations` | List **(changed: the new fields)** | `automation:read` | |
| 4 | GET | `/automations/{automation_id}` | Read **(changed: the new fields)** | `automation:read` | |
| 5 | POST | `/automations/{automation_id}/go-live` | Go live **(changed: version, `no_reply`, Live and card-picture checks; `next_live` starts waiting)** | `automation:update` | |

### 1.8 Request details

In 1.A.8.

### 1.9 Errors

Every route can answer the errors in 1.5; each route's own errors are in 1.A.9.

### 1.10 Rules worth knowing

- Versions are drawn once per run at its start; with the plan's `message_versions` switch off, version 1 always goes
  (as hello and follow today).
- Only the **first** DM of a Live run is time-bound (Meta: a private reply only while the Live is on); later steps go
  as normal DMs in her 24 h window — so the Live rule checks only what would be that first DM.
- `next_live` stays `live` after its Live; it simply matches nothing more (M-D13).

### 1.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| AMC1 | One migration on `app.automations` (1.A.3): `chk_automations_target_scope` and `chk_automations_live_target` / the next-post rule widened for `any_live` / `next_live`; `UPDATE … SET target_scope = 'any_live' WHERE trigger_type = 'live_comment'` (incl. soft-deleted rows, so a restore stays valid). Expand / contract (M-D24): the check still accepts `any` on `live_comment` (what the previous release writes); the app writes only `any_live` / `next_live` and reads `any` as `any_live`; a later migration tightens it |
| AMC2 | Route text and OpenAPI copy (`en`, `es`) for routes 1–5; `docs/routes.txt` regenerated (no path change); the frontend route map at Close |
| AMC3 | The untested lists (`instagram-sending.constants.ts`): `live_comment` leaves `APP_UNTESTED_META_TRIGGER_TYPES` (`mention` stays); a new feature `card_images` joins `APP_UNTESTED_META_FEATURES` (M-D11) |

### 1.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/automation/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 1.A Automations | folder root (+ `automation-run/`) | `app.automations`, `app.automation_runs` | 1–5 | final (rev 2 — M-D24) |

---

### 1.A Automations — `automation/` (folder root) — final (rev 2 — M-D24)

#### 1.A.1 Decisions

| # | Today | Decision |
| --- | --- | --- |
| AM4 | `steps.messages[]` is one body per kind (`automation-steps.dto.ts`); hello and follow have `versions` | Each message kind gains **`versions`**: an array of bodies **of that same kind** (text: `text`, `image_upload_id?`, `buttons?`; quick replies: `text`, `replies`; cards: `cards`; image / audio / file: `upload_id`; post: `media_id`). Shape per M-D18: when `versions` is present the top-level body is left out; `kind`, `wait_minutes`, `condition` stay on the message. A version of another kind is a `400` at save (the per-kind schema). |
| AM5 | `condition: z.enum(['always'])` | `condition: 'always' \| 'no_reply'` (default `always`). Go-live (and a live save) refuse `no_reply` on `messages.0` (`no_reply_first`). The skip itself is sub-domain 2's. |
| AM6 | The hello is saved with no wait of its own (`answerDelay` + the account's extra delay) | **`steps.hello.wait`**: `now` · `human` · `slow` (default `now`). The run engine saves the hello with `not_before` = now / now + a random 30–90 s (the engine's `drawInteger`) / now + 5 min; the account's extra delay still applies on top (M-D10). Constants in `automation.constants.ts`. |
| AM7 | `pickVersions` draws hello and follow (`pickVersionNumber`, plan switch `message_versions`) into `version_numbers` | Also one draw per message whose `versions` has ≥ 2 entries, into **`version_numbers.messages`** (`{ "<message number>": <version> }`), same helper and gate (M-D6, M-D8). The list message is saved with `versionNumber` and `stepPath` `steps.messages.<n>` (compose picks the version by the row's number — sub-domain 2). `listAutomationProFeatures`: a message with ≥ 2 versions counts as `message_versions`. |
| AM8 | Content checks per message (`listAutomationMessageProblems`); uploads listed from top-level bodies (`listAutomationUploads`, `uploadPublicIdsOf`) | The checks run **per version** with path `steps.messages.<n>.versions.<v>`; `versions` must hold 1–3 entries (`count`); `versions_and_body` when both are set. `listAutomationUploads` lists every version's files (go-live file check, pre-upload); `uploadPublicIdsOf(message, versionNumber)` answers the drawn version's files for the waiting row. Broadcasts inherit all of this through the shared helpers (K2). |
| AM9 | `live_comment` has no scope choice (stored `any`, the matcher answers "any post"); on the untested list | `target_scope` for `live_comment`: **`any_live`** (every Live — today's behaviour, the default) or **`next_live`**. `next_live` reuses the `next` lock: go-live sets `next_post_status = waiting`; the first Live comment whose time is at or after `published_at` locks it (`linked`, `target_instagram_media_id` = the Live's media id, `next_post_linked_at`) in the same unit as the match; afterwards only that media id matches. `live_comment` leaves the untested list. |
| AM10 | No Live timing rule | Go-live (and a live save) refuse **`live_wait_not_allowed`** on a `live_comment` automation when what would be its first DM waits: the hello is on and `hello.wait ≠ now` (field `steps.hello.wait`), or no hello / follow / email / phone ask is on and `messages.0.wait_minutes > 0` (field `steps.messages.0.wait_minutes`) (M-D12). |
| AM11 | Card pictures stored, never sent | Go-live: an automation with any card picture (top-level or a version) needs the feature **`card_images`**, which is on the untested list → the existing `feature_not_offered` problem until the owner's real send (M-D11). |

#### 1.A.2 Open questions

None (M-D18).

#### 1.A.3 Tables and relations

`app.automations` — CHANGED (diagram: `plans/db-changes.md`):

| Column | Type | Rule |
| --- | --- | --- |
| `steps` | `jsonb` (unchanged) | new keys validated by the DTO, not the database |
| `target_scope` | `varchar(10)` (unchanged) | `chk_automations_target_scope` adds `any_live`, `next_live`; the live-target rule: `live_comment` uses `any_live` / `next_live` (and, for this release only, the previous release's `any` — M-D24), other triggers never `any_live` / `next_live`; `next_live` follows the `next` rules (`next_post_status` set, `target_starts_at` = go-live, no story id; `linked` ⇔ media id) |

Migration: the checks dropped and re-added `NOT VALID`, the `UPDATE` of `live_comment` rows to `any_live`, then
`VALIDATE CONSTRAINT`. The partial index on `next_post_status = 'waiting'` (live, not deleted) already covers the
`next_live` lookup. RLS unchanged (FORCE, organization-scoped).

`app.automation_runs` — `version_numbers` (`jsonb`, `chk_automation_runs_version_numbers`: an object) gains the
`messages` key; no migration.

#### 1.A.4 Permissions

As 1.4.

#### 1.A.5 Common to every route

As 1.5.

#### 1.A.6 Objects returned

Automation and its list row: `steps` returns the new keys as saved; `target_scope` may read `any_live` / `next_live`;
for `next_live` the existing `next_post_status` (`waiting` · `linked`), `next_post_linked_at` and
`target_instagram_media_id` (the locked Live) say where it stands. No new field.

#### 1.A.7 Routes (1–5)

As 1.7.

#### 1.A.8 Request details

| Route | Body |
| --- | --- |
| 1, 2 | `steps.messages[].versions` (array of bodies of the message's kind), `steps.messages[].condition` (`always` · `no_reply`), `steps.hello.wait` (`now` · `human` · `slow`); `target_scope: any_live` · `next_live` for `live_comment` (a `live_comment` created without a scope gets `any_live`) |

#### 1.A.9 Errors

| Route | Code | When |
| --- | --- | --- |
| 1, 2 | `400 validation_failed` | a value outside the lists; a version of another kind; a Live scope on another trigger; a live save failing a new content check (`errors:automationContentInvalid`) |
| 5 | `409 automation_not_ready` (the go-live problems list) | + `count` on `steps.messages.<n>.versions`, `versions_and_body`, every per-version content problem, `no_reply_first`, `live_wait_not_allowed`, `feature_not_offered` (`card_images`) |

#### 1.A.10 Rules worth knowing

- Example: message 2 has versions A, B; run 1 draws B → `version_numbers.messages = { "2": 2 }`; a retry of message 2
  sends B again.
- A text version with a picture sends its picture and its text from the same version (both rows carry the number).
- A version removed by a live edit: its waiting row skips `cancelled_by_owner` (as a removed hello version today).
- `next_live` example: live at 10:00; Live X comment at 10:05 locks X; Live Y next day never matches.

#### 1.A.11 Code changes

| # | Change |
| --- | --- |
| AMC4 | `automation-steps.dto.ts`: per-kind body schemas reused for `versions`; `condition` enum; `hello.wait` |
| AMC5 | `automation.constants.ts`: hello-wait values; `any_live` / `next_live` and the Live scopes per trigger; `automation.schema.ts` checks; the migration |
| AMC6 | `automation.validator.ts`: per-version checks, `versions_and_body`, `no_reply_first`, `live_wait_not_allowed`, `card_images` feature part, `message_versions` for message versions, `listAutomationUploads` over versions; default `any_live` on save |
| AMC7 | `automation-run/automation-run-step.util.ts` (`uploadPublicIdsOf` by version) and `automation-run.service.ts` (`pickVersions` per message, the list message's `versionNumber`, the hello's `not_before`); `automation-run.types.ts` (`messages`) |
| AMC8 | `automation-run/automation-run-matching.util.ts` + `automation.repository.ts`: `any_live` / `next_live` (lock reusing `linkNextPost`) |
| AMC9 | `instagram-sending.constants.ts`: `live_comment` off the trigger list; `card_images` on the feature list (and the `ChannelFeature` type) |
| AMC10 | Tests at each layer, seeds (a Live and a versions example), locales (`en`, `es`), OpenAPI, `docs/routes.txt`, the overview docs |

---

## 2. Instagram sending (+ broadcasts' messages) — final (rev 1, confirmed 2026-12-10) — nested sub-domain 2.A

Code: the **`instagram-sending` sub-domain folder** — `app/sub-domains/instagram-sending/` (the compose service, the lane
rules), `instagram-outgoing-message/` (the port's save, the compose util, the reasons) and `instagram-attachment/`
(unchanged: the pre-upload reads `listAutomationUploads`, which sub-domain 1 widens). The three broadcast routes change
only through the shared message schema and checks (K2); Developer B's `broadcast-recipient.service.ts` gets the per-recipient draw (M-D21, told first).

2.1 Decisions · 2.2 Open questions · 2.3 Tables and relations · 2.4 Permissions · 2.5 Common to every route ·
2.6 Objects returned · 2.7 Routes · 2.8 Request details · 2.9 Errors · 2.10 Rules worth knowing · 2.11 Code changes ·
2.12 Nested sub-domains · then **2.A Instagram sending** with the same eleven sections.

What goes out at send time: the drawn version, the card picture, the `replied` skip; the broadcast's version.
Route numbers run 6–8.

### 2.1 Decisions (whole sub-domain)

| # | Decision |
| --- | --- |
| AS1 | **No new folder or table**; one value (`replied`) added to the outgoing message's reason check (migration). |
| AS2 | **Permissions unchanged** (the broadcast routes keep `automation:*`). |
| AS3 | **No background work added** — every change runs inside today's send path (compose, lane rules, result save). |

### 2.2 Open questions

None — AS-Q1 (F2) fix in A3 in the port (M-D20); AS-Q2 one draw per recipient (M-D21); AS-Q3 reuse the 15-min link
(M-D22).

### 2.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.instagram_outgoing_messages` | one waiting / sent message | reason check adds `replied`; `version_number` (exists, 1–3) set for list and broadcast messages with versions |
| `app.broadcast_recipients` | one broadcast recipient (Developer B's) | `version_number` (exists, 1–3) filled by the draw — M-D21 |

### 2.4 Permissions

| Code | Roles matrix | Allows | Routes | Held by default |
| --- | --- | --- | --- | --- |
| `automation:create` | Automations · Create | create a broadcast | 6 | unchanged |
| `automation:update` | Automations · Edit | change, send a broadcast | 7, 8 | unchanged |

### 2.5 Common to every route

As 1.5 (create a broadcast and send: `req`).

### 2.6 Objects returned

Broadcast: its `messages` return the new keys as saved. No new field.

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 6 | POST | `/broadcasts` | Create **(changed: messages may carry `versions`, `condition: no_reply`)** | `automation:create` | req |
| 7 | PATCH | `/broadcasts/{broadcast_id}` | Change **(changed: as 6)** | `automation:update` | |
| 8 | POST | `/broadcasts/{broadcast_id}/send` | Send **(changed: per-version file check; the version draw)** | `automation:update` | req |

### 2.8 Request details

In 2.A.8.

### 2.9 Errors

Every route can answer the errors in 1.5; each route's own errors are in 2.A.9.

### 2.10 Rules worth knowing

- "No reply" reads `contact_activity.last_direct_message_received_at` (her newest DM, story reply or tap) against the
  waiting row's `created_at` — the row is saved the moment the previous message came back `sent`, as the nudge's
  `answered` check does today.
- A `replied` skip moves on: the run counts that message and goes to the next (or completes); a broadcast goes to its
  next message. It is not a failure and never feeds delivery health.
- A broadcast's message 2 or 3 already needs her chat window open — usually opened by her reply — so `no_reply` there
  mostly skips; that is the owner's choice to make.

### 2.11 Code changes (whole sub-domain)

| # | Change |
| --- | --- |
| ASC1 | One migration: `chk_instagram_outgoing_messages_reason` adds `replied` (dropped and re-added `NOT VALID`, then validated) |
| ASC2 | Route text and OpenAPI copy (`en`, `es`) for routes 6–8 |

### 2.12 Nested sub-domains

| Nested sub-domain | Folder (`src/domains/app/sub-domains/instagram-sending/…`) | Tables | Routes | Status |
| --- | --- | --- | --- | --- |
| 2.A Instagram sending | folder root + `instagram-outgoing-message/` | `app.instagram_outgoing_messages` | 6–8 (through the shared schema) | final (rev 1, confirmed 2026-12-10) |

---

### 2.A Instagram sending — `instagram-sending/` — final (rev 1, confirmed 2026-12-10)

#### 2.A.1 Decisions

| # | Today | Decision |
| --- | --- | --- |
| AS4 | `composeListMessage` reads the message's top-level body | Reads **`versions[version_number − 1]`** when the message has `versions` (the row's `version_number`; none → 1); a version that no longer exists → `skip` · `cancelled_by_owner` (as a removed hello version). Automations and broadcasts alike. |
| AS5 | Card elements carry no `image_url` | A card with `image_upload_id` gets **`image_url`** = the upload's presigned GET (M-D22), read by the compose service through the file port before the pure compose; an unusable upload (deleted since go-live) sends the card **without** that picture and logs a warning (the card's other fields still go). |
| AS6 | The nudge is cancelled `answered` when her DM is newer than the nudge row | A list or broadcast message with **`condition: no_reply`** is ended `skipped` · **`replied`** at its send when `last_direct_message_received_at` is newer than the row's `created_at`; checked in the compose step (which already holds the steps and the contact) and again inside the claim (SNM1). |
| AS7 | A skipped list message ends the run (`endStepFailedOrSkipped`) | A **`replied`** result moves on instead: `last_message_number` + 1, then `proceed` from `messages`; the broadcast's result save treats it like `sent` for "save the next message" but counts it as skipped. |
| AS8 | A text's picture is never saved as its own row (F2) | Per M-D20: the port's save adds an `image` row (same message number and version, `not_before` as the text's) just before the text row when the text's drawn version carries a picture; only the text row's result moves the run or the broadcast; a failed picture does not stop the text. |
| AS9 | Broadcast messages have no version (`recipient.version_number` empty) | Per M-D21: one draw per recipient when the recipient is made (`crypto.randomInt`, only when some message has ≥ 2 versions), passed as `versionNumber` on every message save; a message with fewer versions sends version 1. |

#### 2.A.2 Open questions

None (M-D20, M-D21, M-D22).

#### 2.A.3 Tables and relations

`app.instagram_outgoing_messages` — reason check adds `replied` (migration ASC1); `version_number` unchanged.
`app.broadcast_recipients` — no schema change (M-D21 fills the existing column).

#### 2.A.4 Permissions

As 2.4.

#### 2.A.5 Common to every route

As 1.5.

#### 2.A.6 Objects returned

As 2.6.

#### 2.A.7 Routes (6–8)

As 2.7.

#### 2.A.8 Request details

| Route | Body |
| --- | --- |
| 6, 7 | `messages[].versions`, `messages[].condition` — the automation message shape (1.A.8) |

#### 2.A.9 Errors

| Route | Code | When |
| --- | --- | --- |
| 6, 7 | `400 validation_failed` | a version of another kind; a broadcast message's own checks (every save, BC8): per-version problems, `count` on `versions`, `versions_and_body`, `no_reply_first` |
| 8 | as today | a version's file not usable → the existing file problem with the version's path |

#### 2.A.10 Rules worth knowing

- Example: broadcast with message 1 (A, B) and message 2 (one body); recipient draws 2 → message 1 sends B, message 2
  sends its body.
- Card picture: Meta's generic template takes `image_url` only (no `attachment_id`), so the picture is not pre-uploaded.

#### 2.A.11 Code changes

| # | Change |
| --- | --- |
| ASC3 | `instagram-outgoing-message-compose.util.ts`: the version pick; cards' `image_url` from a passed map |
| ASC4 | `instagram-send-compose.service.ts`: read card picture links through the file port; the `replied` check (direct and broadcast compose) and its claim re-check |
| ASC5 | `instagram-outgoing-message.service.ts` / `.repository.ts`: the picture row beside a text (AS8); `instagram-outgoing-message.constants.ts`: `replied` |
| ASC6 | `automation-run.service.ts` (`applyBlockingResult`): `replied` moves on (AS7) |
| ASC7 | `broadcast-recipient.service.ts` (Developer B's — told first): the per-recipient draw and `replied` as move-on (AS7, AS9) |
| ASC8 | Tests: compose per version and card picture; `replied` in a run and a broadcast; the picture row; the broadcast draw; locales; the overview docs |
