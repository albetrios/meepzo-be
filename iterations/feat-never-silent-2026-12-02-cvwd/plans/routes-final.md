# Meepzo API — never silent: final routes, sub-domain by sub-domain

**Route review final — 2026-12-02.** Every sub-domain is confirmed; the frontend may kick off on these routes.

Started from `feat/instagram-automation` at `7b793f4f` (2026-12-02). Paths are under `/api/v1/app`; `{x_id}` is a public
id; **Gate** is the permission the caller needs; **Idem** `req` = `X-Idempotency-Key` required; `*` = required.

## Sub-domains (in build order)

Each sub-domain builds on the ones above it. Every one changes existing folders — no new domain, no new table.

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Paths (`/app/…`) | Routes | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Automation trace | `automation-outcome/` (the trace service) · routes hosted by `contact/` and `instagram-account/instagram-comment/` (as routes 1–2 of automation health) · the no-match log in `automation/automation-run/` | `contacts/{contact_id}/trace`, `social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace` | 2 | automation health, comment logs | **final (rev 1, confirmed 2026-12-02)** |
| 2 | Automation test | `automation/` (folder root) | `automations/{automation_id}/test` | 1 | 1 | **final (rev 1, confirmed 2026-12-02)** |
| 3 | Routing guard | `instagram-sending/` (the reason) · `instagram-account/` (the facts) · `health-problem/` (the kind) · `instagram-webhook/` (the intake) | routes 7, 1–2 and 3 of automation health change | 0 new (3 changed) | 1 | **final (rev 1, confirmed 2026-12-02)** |
| 4 | Support diagnostics | `instagram-account/instagram-account-health/` | `social/instagram/accounts/{channel_account_id}/diagnostics` | 1 | 1, 3 | **final (rev 1, confirmed 2026-12-02)** |
| 5 | Meta fixes F1–F3 | `instagram-account/instagram-insight/` · `…/instagram-story-insight/` · `channel-connection/channel-connection-meta/` | none | 0 | — | **final (rev 3, confirmed 2026-12-02)** |

Domain total: **4 new routes, 3 changed** — the trace and test answer "why didn't it fire?" (1, 2), the routing guard names a
silent stop (3), diagnostics bundle it for support (4), and three Meta-side names are fixed (5).

## Code layout and tables without routes

No new table. The changed tables are persistence parts of their existing sub-domains; their owners write them.

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 1 | `app.automation_comment_logs` (+ `nothing_matched`) | `automation/automation-run/` | the run engine's comment handling |
| 3 | `app.instagram_outgoing_messages`, `app.instagram_send_attempts` (+ the routing reason) | `instagram-sending/instagram-outgoing-message/` | the send core's result save |
| 3 | `app.automation_outcome_day_counts` (+ the routing reason) | `automation-outcome/` | the analytics day-count seam |
| 3 | `app.instagram_accounts` (+ routing facts) | `instagram-account/` | the send core (2534037), the webhook intake (hand-off fields) |
| 3 | `app.health_problems` (+ a kind) | `health-problem/` | the health evaluation |

## Rules for every sub-domain

- **K1 Read-only explanations** — the trace, the test and diagnostics never send, never change a run, never write a row (BRIEF rules).
- **K2 No personal data where it is not needed** — diagnostics carry ids, counts and codes only; the trace shows the comment text
  only to callers who can already read that comment, as the comment inbox does.
- **K3 One reason vocabulary** — every "stopped here" reason is an existing outcome, comment-log or send reason, plus the one
  routing reason (3); no second list.
- **K4 Team-only, organization-scoped** — the active organization comes from the token; another organization's id is `404`.
- **K5 Only what Instagram sends** (N-D8) — routing facts are recorded only from Instagram's own signals.

## Connections

```text
1) WHO POINTS AT WHOM
   automation_comment_logs ──► automations (none for nothing_matched) · contacts · the comment's media
   instagram_outgoing_messages ──► automation runs · contacts
   health_problems ──► instagram account (conversation_routing)

2) WHAT ONE ACTION SETS OFF
   a comment with no match ─────► one comment log nothing_matched                    [intake worker]
   a send refused 2534037 ──────► message skipped · conversation_owned_elsewhere,
                                  routing fact on the account                          [send worker]
   a hand-off notice arrives ───► routing fact on the account                          [intake worker]
   the health evaluation ───────► opens / resolves conversation_routing               [5-minute worker]
```

---

## 1. Automation trace — final (rev 2, confirmed 2026-12-02)

Code: the trace service in **`automation-outcome/`** (a sibling of `automation/`, so automation stays channel-neutral — AUC13), its
two routes hosted where routes 1–2 of automation health already live (`contact/` and `instagram-account/instagram-comment/`), and
the no-match log written by the run engine (`automation/automation-run/`). Answers "why didn't it fire?" for one comment or one
contact, from our own records only (BRIEF.md:7, :27, :36–38). Routes 1–2.

### 1.1 Decisions

| # | Decision |
| --- | --- |
| TR1 | **Where it lives** — today the outcome lookups (routes 1–2 of automation health) are a service in `automation-outcome/` with routes in `contact/` and `instagram-comment/`. The trace follows the same split: `AutomationTraceService` beside `AutomationOutcomeService`, routes beside the lookups. Other option: a new `automation-trace/` sibling folder — more files for one service. |
| TR2 | **The steps, in order** — `received` (the comment inbox row, or found later by the missed-comment look) → `matched` (the chosen automation, or `nothing_matched`, or answered by an older automation) → `allowed` (the comment gate: own comment, thread reply off, paused contact, opted out, waiting for another email) → `started` (or held: once per post, already waiting, run in progress) → `public_reply` → `opening_dm` (sent / skipped / failed / expired with Meta's reason) → `replied`. Each step: `passed`, `stopped`, `not_reached` or `unknown`, with a reason code from K3 and a short fix key. |
| TR3 | **Today vs after** — a comment no automation matched writes no log today (`automation-run.service.ts:1399`). After (N-D7): a `nothing_matched` comment log is written when the account has a live comment automation, so the trace can say so; without any live comment automation nothing is logged and the trace says "no live comment automation". |
| TR4 | **How far back** — runs and comment logs are kept 90 days, comments 90 days; past that the trace answers `older_than_kept` (RC-f). |
| TR5 | **The contact trace** — her comments' traces (newest first) plus her messages' sends, capped at 20 entries, with `is_truncated`. Other option: paging — not needed for a 90-day window of one person. |
| TR6 | **Comment text** — shown in the comment trace (the caller can already read the comment on route 175); not in the contact trace list (counts and reasons only) to keep it short. |

### 1.2 Open questions

None — TR1–TR6 follow the recommendation; N-D7 is yours.

### 1.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.automation_comment_logs` | one comment's handling per automation | **changed:** `overall_status` adds `nothing_matched`; `automation_id` may be null **only** for that status (a CHECK); month-split, 90 days, as today |

```text
instagram_comments (90 d) ─┐
automation_comment_logs ───┼─► the comment trace (read only)
automation_runs + events ──┤
instagram_outgoing_messages┘
```

**PostgreSQL design** — one migration: the overall-status CHECK gains `nothing_matched`; the automation key's NOT NULL becomes a
CHECK tied to that status; the existing indexes serve the reads (by comment id, by contact). No new index unless kickoff's plan check
says so.

### 1.4 Permissions

| Code | Allows | Routes | Held by default |
| --- | --- | --- | --- |
| `instagram-account:read` | the comment trace | 1 | as today (route 2 of automation health) |
| `contact:read` | the contact trace | 2 | as today (route 1 of automation health) |

### 1.5 Common to every route

As the outcome lookups: `Authorization: Bearer`; team organizations only (`404 team_organization_required` for a personal one);
`200` with `{ data }`; no write, so no idempotency key; rate-limited like the lookups.

### 1.6 Objects returned

**Trace**: `subject` (`comment` | `contact`), `comment` (`id`, `media_id`, `text`, `commented_at`) or `null` (rev 2: no
`found_by` — nothing stored tells a webhook from a missed-comment find, N-D18), `automation` (`id`, `name`) or `null`, `run_id` or `null`, `steps[]` (`step`, `state`, `reason`,
`fix`, `at`), `outcome` (the last state), `window` (`kept_from`), `is_older_than_kept`.
**Contact trace**: `contact_id`, `entries[]` (a comment trace without the comment text, or a message's send summary), `is_truncated`.

### 1.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 1 | GET | `/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace` | Why this comment did or did not get a DM **(new)** | `instagram-account:read` | |
| 2 | GET | `/contacts/{contact_id}/trace` | Her recent comments' and messages' traces **(new)** | `contact:read` | |

### 1.8 Request details

Route 1: path ids only (`{instagram_comment_id}` is the comment's public id, as route 2 of automation health — rev 2, N-D18).
Route 2: optional `automation_id` filter (as route 1 of automation health).

### 1.9 Errors

`404 channel_account_not_found`, `404 instagram_comment_not_found` (no row in the inbox and no log), `404 contact_not_found`,
`404 automation_not_found` (filter), `400 invalid_field`.

### 1.10 Rules worth knowing

- A comment Meta never delivered and the missed-comment look never found has no row: route 1 answers `404`, never a guessed trace.
- The steps come only from stored rows; nothing calls Meta.

### 1.11 Code changes

| # | Change |
| --- | --- |
| TRC1 | TR3: the run engine writes a `nothing_matched` comment log (account with a live comment automation); the migration (CHECKs); the comment-log types and constants |
| TRC2 | TR1, TR2: `AutomationTraceService` (steps from the comment row, the comment logs, the run and its events, the outgoing messages), with the reason → fix-key map |
| TRC3 | Routes 1–2 in `instagram-comment/` and `contact/`, DTO / validator / serializer, OpenAPI, route catalog, the authorization model, i18n for the fix keys |
| TRC4 | Tests: the trace service (each stop reason), the no-match log, both routes (BOLA 404, team-only) |

### 1.12 Nested sub-domains

None.

---

## 2. Automation test — final (rev 2, 2026-12-02 — N-D19)

> **Rev 2 (N-D19, R2 build):** route 35 `POST /automations/{automation_id}/keyword-test` already answered the keyword half, so
> route 3 folds into it instead of a second route: `text` becomes optional (exactly one of `text` / `instagram_comment_id`),
> every field of its answer stays and `would_start`, `steps[]`, `checked_with` are added; `400 automation_not_testable` is
> dropped — a kind outside the gate check answers `allowed` / `started` `not_checked` (`kind_not_checked`); a stored comment's
> commenter is her contact when `contact_id` is not given. Route 35 is served by `AutomationTestService`. Rev 1 text below
> is kept for the record; where it says route 3 / `/test` / `automation_not_testable`, rev 2 wins.

Code: the **`automation/` folder root** — the test runs the run engine's own pure matching (`automation-run-matching.util.ts`) and
reads the same limits, so the answer can never drift from what the engine does. Channel-neutral (AUC13): it matches text against
the automation; Instagram facts come only through the ports the engine already uses. Route 3 (BRIEF.md:8, :39).

### 2.1 Decisions

| # | Decision |
| --- | --- |
| AT1 | **What it tests** — today nothing lets a team member check an automation without a real comment. After: given a comment text (or one stored comment), the answer walks `matched` → `allowed` → `started` with the same step object as the trace (1.6), each `passed`, `stopped` or `not_checked`, and says which keyword matched (exact or close). |
| AT2 | **Which automations** — comment, Live-comment and ad-comment automations, and keyword DM automations (text matching is the same). Other kinds (first message, story reply without keywords, tag change, …) answer `400 automation_not_testable` with the reason. Other option: comment automations only — narrower, but keyword DMs are the same check. |
| AT3 | **Optional context** — `instagram_media_id` (for an automation tied to a post or a "posts between" window) and `contact_id` (to check her once-per-post, paused, opted-out and waiting-for-email limits). Without them those steps are `not_checked`, never guessed. |
| AT4 | **Never writes, never sends** (K1) — no run, no comment log, no outcome count, no Meta call; `POST` only because it takes a body, so no idempotency key (nothing to replay). Gate `automation:read` (N-D9). |
| AT5 | **A paused or draft automation** can be tested — the answer adds a first step `live` = `stopped · automation_not_live`, then still shows what the rest would do, so a draft can be checked before going live. |

### 2.2 Open questions

None — AT1–AT5 follow the recommendation; N-D9 is yours.

### 2.3 Tables and relations

None changed — reads `app.automations`, and with `contact_id` her contact, her open runs and comment logs.

### 2.4 Permissions

| Code | Allows | Routes | Held by default |
| --- | --- | --- | --- |
| `automation:read` | test an automation | 3 | every role that views automations |

### 2.5 Common to every route

As 1.5; the body is JSON; rate-limited like the other automation reads.

### 2.6 Objects returned

**Automation test**: `automation` (`id`, `name`, `status`), `would_start` (boolean), `matched_keyword` (`keyword`, `kind` exact |
close) or `null`, `steps[]` (as 1.6, states `passed` | `stopped` | `not_checked`), `checked_with` (`text`, `instagram_media_id`,
`contact_id` — what was given).

### 2.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 3 | POST | `/automations/{automation_id}/test` | Would this automation start for this text? **(new)** | `automation:read` | |

### 2.8 Request details

Body: exactly one of `text*` (1–1,000 characters) or `instagram_comment_id` (the public id of a stored comment of the automation's
account — its text and post are used); optional `instagram_media_id`, `contact_id`. Unknown fields → `400`.

### 2.9 Errors

`404 automation_not_found`, `404 instagram_comment_not_found`, `404 contact_not_found`, `400 automation_not_testable`,
`400 invalid_field`.

### 2.10 Rules worth knowing

- The same pure functions as the engine decide the match, so a change to matching changes the test with it.
- The test never says "it will send": sending depends on Meta, the window and pacing at send time; it says whether a run would start.

### 2.11 Code changes

| # | Change |
| --- | --- |
| ATC1 | AT1–AT5: `AutomationTestService` (match, gate and limit checks without writes); the engine's gate and limit checks made callable read-only where today they are bound to a write unit (no behaviour change for the engine) |
| ATC2 | Route 3 in `automation.routes.ts`, DTO / validator / serializer, OpenAPI, route catalog, authorization model, i18n |
| ATC3 | Tests: each step state, `automation_not_testable`, no row written (row counts before = after), BOLA 404 |

### 2.12 Nested sub-domains

None.

---

## 3. Routing guard — final (rev 1, confirmed 2026-12-02)

Code: the reason in **`instagram-sending/`** (the error table and the result save), the facts on the **`instagram-account/`** row,
the hand-off notice in the **`instagram-webhook/`** intake, the kind in **`health-problem/`**. No new route; routes 5–7 below are
automation health's routes 7, 1–2 and 3, changed. Only what Instagram sends is recorded (N-D8, K5) (BRIEF.md:9, :31, :40–41).

### 3.1 Decisions

| # | Decision |
| --- | --- |
| RG1 | **Its own reason** — today Meta's error 100 / subcode 2534037 (and 10 / 2018300) map to the result group `other_app`, which settles the message **skipped · `person_error`**, the same as a person who blocked us (`instagram-send-error.util.ts:437–439`). After: 2534037 gets its own group and reason **`conversation_owned_elsewhere`** (skipped), so the funnel, the trace and the inbox can name it. 2018300 stays `other_app` · `person_error` (a different Meta case). Other option: keep the group and add only a reason — the attempts table would still hide it. |
| RG2 | **Counted once, never retried blindly** — a skipped message is final today; it stays so. The next message to the same person tries again (Meta may have passed control back) — no per-conversation block (N-D8). |
| RG3 | **Account facts, from Instagram only** — two fields on the Instagram account: `routing_owned_elsewhere_at` (the last time Instagram refused a send with 2534037 or sent a hand-off notice) and `last_handoff_reason` (Meta's `handoff_reason` when a notice carried one: `purchase_intent`, `payment_received`, `human_requested`, `other`). Today the intake recognises hand-off notices and drops them (`instagram-webhook-event-classifier.util.ts:254`); after, it records the fact, then still ignores the notice for automations. |
| RG4 | **The problem** — a new account kind **`conversation_routing`**: the health evaluation opens it when `routing_owned_elsewhere_at` is newer than the account's last sent message, and resolves it when a message is sent after it. One alert per episode, as every other kind (existing notice mechanism, a new notification type and its copy). |
| RG5 | **Standby / handover webhooks** — Meta lists `standby` and `messaging_handover` for Instagram Login, not for our Unified Login (catalog v6 F4). Recorded as **owner test OT-1**: try the subscription on the developer app. Until it passes, they are not subscribed; if it passes, a standby event updates `routing_owned_elsewhere_at` the same way (a later small change, no new design). |
| RG6 | **No automatic fix** — becoming the default app in Conversation Routing is the business's own setting (out of scope); the problem's fix text says where to change it. |

### 3.2 Open questions

None — RG1–RG6 follow the recommendation and N-D8. OT-1 is an owner test, not a question.

### 3.3 Tables and relations

| Table | Holds | Key rules |
| --- | --- | --- |
| `app.instagram_send_attempts` | each Meta call's result | **changed:** `result_group` adds `conversation_owned_elsewhere` |
| `app.instagram_outgoing_messages` | each message | **changed:** `reason` adds `conversation_owned_elsewhere` (skipped only) |
| `app.automation_outcome_day_counts` | the funnel | **changed:** the skipped reason list adds it (the CHECK is built from the constants) |
| `app.instagram_accounts` | the account's Instagram part | **added:** `routing_owned_elsewhere_at` (timestamp, null), `last_handoff_reason` (text, null, one of four values) |
| `app.health_problems` | problem episodes | **changed:** `kind` adds `conversation_routing` (account subject) |

**PostgreSQL design** — one migration: the value CHECKs regenerated from the constants (as automation health did), the two nullable
columns with a CHECK on the hand-off values; no backfill (old rows keep `person_error`); no new index (the evaluation reads one
account row).

### 3.4 Permissions

No new code — routes 5–7 keep their gates.

### 3.5 Common to every route

As 1.5.

### 3.6 Objects returned

**Instagram account health** (route 5, changed): adds `conversation_routing` — `owned_elsewhere_since` (or `null`), `last_handoff_reason`
(or `null`), `fix` (`check_conversation_routing` or `null`).
**Automation outcomes** (route 6, changed): `reason` may be `conversation_owned_elsewhere`.
**Health problem** (route 7, changed): `kind` may be `conversation_routing`.

### 3.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 5 | GET | `/social/instagram/accounts/{channel_account_id}/health` | Account health **(changed: routing state)** | `instagram-account:read` | |
| 6 | GET | `/contacts/{contact_id}/automation-outcomes` and `…/comments/{instagram_comment_id}/automation-outcomes` | Outcome lookups **(changed: one reason)** | as today | |
| 7 | GET | `/health/problems` | Problems list **(changed: one kind)** | `automation:read` | |

### 3.8 Request details

Unchanged; route 7's `kind` filter accepts the new kind.

### 3.9 Errors

Unchanged.

### 3.10 Rules worth knowing

- A refusal with 2534037 is **not** a failure of our app or of her: the funnel shows it apart from `person_error`, and the trace's
  fix says "Meta's Business Agent or another app owns this conversation — check Instagram Conversation Routing".
- Nothing here calls Meta beyond the sends that already happen.

### 3.11 Code changes

| # | Change |
| --- | --- |
| RGC1 | RG1: the error table entry for 2534037 → the new group; the decision → skipped · `conversation_owned_elsewhere`; the group and reason lists and every list built from them (outcome reasons, run skip reasons, broadcast recipient reasons); the migration for their CHECKs |
| RGC2 | RG3: the two account fields (schema + migration); the send core writes the fact on a 2534037 result; the intake writes it on a hand-off notice |
| RGC3 | RG4: the kind (constants, schema CHECK, evaluation decide + facts read), the notification type and en / es copy, the dedupe key |
| RGC4 | Routes 5–7 serializers and OpenAPI; i18n for the fix key |
| RGC5 | RG5: owner test OT-1 in `plans/pending-and-deferred.md`; no subscription change until it passes |
| RGC6 | Tests: the error mapping, the settled reason and its outcome count, the facts from both sources, the problem's open / resolve, routes 5–7 |

### 3.12 Nested sub-domains

None.

---

## 4. Support diagnostics — final (rev 1, confirmed 2026-12-02)

Code: **`instagram-account/instagram-account-health/`** — beside route 7 (account health), which it reuses. One read that bundles
what support needs to answer "why isn't it working?" without seeing anyone's messages (BRIEF.md:11, :30, :45). Route 4.

### 4.1 Decisions

| # | Decision |
| --- | --- |
| SD1 | **What it bundles** — today support asks the customer for screenshots. After: one answer with (a) the account health (route 7's object, unchanged), (b) the open health problems of the account and its automations, (c) the account's funnel by outcome and reason for today and the last 7 days, and (d) when `instagram_comment_id` is given, that comment's trace **without** the comment text. |
| SD2 | **No personal data** (K2) — ids, counts, reason codes, Meta's numeric codes and timestamps only: no comment or message text, no usernames, no names, no profile pictures. The trace part drops `comment.text`. |
| SD3 | **Read-only, nothing stored** (K1) — no "support ticket" record; the caller copies or sends the JSON through their own support channel. Other option: store a snapshot with a short reference code — more data kept, not needed yet. |
| SD4 | **Gate** — `instagram-account:read`, like route 7: whoever can see the account's health can produce its diagnostics. |

### 4.2 Open questions

None — SD1–SD4 follow the recommendation.

### 4.3 Tables and relations

None changed — reads what routes 1, 5 and 7 read, plus `app.automation_outcome_day_counts` summed by account.

### 4.4 Permissions

| Code | Allows | Routes | Held by default |
| --- | --- | --- | --- |
| `instagram-account:read` | the diagnostics | 4 | as route 7 |

### 4.5 Common to every route

As 1.5.

### 4.6 Objects returned

**Account diagnostics**: `generated_at`, `channel_account_id`, `account_health` (route 5's object), `open_problems[]` (the Health
problem object), `funnel` (`today`, `last_7_days` — each outcome's count and its reasons' counts), `comment_trace` (1.6 without
`comment.text`) or `null`.

### 4.7 Routes

| # | Method | Path | Purpose | Gate | Idem |
| --- | --- | --- | --- | --- | --- |
| 4 | GET | `/social/instagram/accounts/{channel_account_id}/diagnostics` | Everything support needs, no personal data **(new)** | `instagram-account:read` | |

### 4.8 Request details

Optional query `instagram_comment_id` (a comment's public id on this account — N-D18).

### 4.9 Errors

`404 channel_account_not_found`, `404 instagram_comment_not_found` (only when the id is given and unknown), `400 invalid_field`.

### 4.10 Rules worth knowing

- The answer is the same data the team already sees on routes 1, 5 and 7 — nothing new is exposed, only bundled and stripped of
  personal data.

### 4.11 Code changes

| # | Change |
| --- | --- |
| SDC1 | SD1–SD3: `InstagramAccountDiagnosticsService` composing account health, problems, the account funnel (a sum by account in the outcome repository) and the trace without text |
| SDC2 | Route 4, query DTO / validator / serializer, OpenAPI, route catalog, authorization model |
| SDC3 | Tests: the bundle, the no-personal-data rule (no text or username anywhere in the JSON), BOLA 404, team-only |

### 4.12 Nested sub-domains

None.

---

## 5. Meta fixes F1–F3 — final (rev 3, confirmed 2026-12-02)

Code: **`instagram-account/instagram-insight/`** (F1), **`…/instagram-story-insight/`** (F3), **`channel-connection/channel-connection-meta/`**
(F2), plus the carried-over TSDoc line in **`instagram-conversation/`**. No new route, no response shape change: stored metrics are
returned by the names Meta gave, so only the names we ask for and the route 188 description text change (catalog v6 § 11a,
BRIEF.md:10, :12, :32, :42–44).

### 5.1 Decisions

| # | Decision |
| --- | --- |
| MF1 | **F1 account metrics** (rev 2, your call) — today the daily snapshot asks for `reach`, `views`, `profile_views`, `accounts_engaged`, `total_interactions`, `website_clicks` in one call; Meta retired the time-series form of `profile_views` and `website_clicks` (effective 2025-01-08), so the call can fail as a whole. After: the two retired names are **dropped, with no replacement** — `reach`, `views`, `accounts_engaged`, `total_interactions`. Old snapshot rows keep their old names (BRIEF.md:32). Rev 1 proposed adding `profile_links_taps` and `follows_and_unfollows`; not taken. |
| MF2 | **F2 edited DMs** — today `message_edit` is parsed but not subscribed. After: it joins the subscribed fields (connect and the 10-minute subscription check). If Meta refuses the field for our login type, the check records the refusal and keeps the other fields — owner test **OT-2** confirms an edit arrives. |
| MF3 | **F3 story metrics** (rev 3, your call — same rule as F1) — today the stored-story constants list `impressions`, `reach`, `taps_forward`, `taps_back`, `exits`, `replies`; Meta retired `impressions` (2025-04-21) and `taps_forward` / `taps_back` / `exits`. After: the retired names are **removed, with no replacement** — `reach`, `replies`. The intake still stores whatever Meta sends (as today); route 188's description lists the two. Still owner test NO1 for the real payload. |
| MF4 | **Carried-over fix** — the route 155 service's TSDoc says "bounds"; it becomes "the window-closing moment for the shared closing condition". |

### 5.2 Open questions

None — MF1–MF4 follow catalog v6 § 11a; OT-2 and NO1 are owner tests.

### 5.3 Tables and relations

None changed (metric names are values, not columns).

### 5.4 Permissions

No change.

### 5.5 Common to every route

No route.

### 5.6 Objects returned

Unchanged shapes; route 188's metric keys follow whatever Meta sends (now documented with the current names).

### 5.7 Routes

None new; route 188's description text changes.

### 5.8 Request details

None.

### 5.9 Errors

None.

### 5.10 Rules worth knowing

- A metric Meta does not return for an account (under 100 followers, for example) stays absent, as today.

### 5.11 Code changes

| # | Change |
| --- | --- |
| MFC1 | MF1: the account metric list without the two retired names; its test and the contract fixture |
| MFC2 | MF2: `message_edit` in the subscribed fields, the subscription check's expected list, the refusal tolerance; tests |
| MFC3 | MF3: the story metric list without the retired names, route 188's description, OpenAPI regenerated |
| MFC4 | MF4: the TSDoc line |
| MFC5 | Owner tests OT-2 (an edit arrives) beside NO1 in `plans/pending-and-deferred.md` |

### 5.12 Nested sub-domains

None.
