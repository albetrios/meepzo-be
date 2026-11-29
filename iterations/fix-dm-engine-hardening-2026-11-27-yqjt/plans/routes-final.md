# meepzo-be API — final routes, sub-domain by sub-domain (fix-dm-engine-hardening)

**Route review final — 2026-11-27.** Every sub-domain is confirmed (D25–D34). Backend only, so there is no frontend kickoff signal; meepzo-fe reads RC-1, RC-2 and RC-5 from `frontend-route-map.md` later.

Started from `feat/instagram-automation` at `2909391` (the frozen Instagram DM iteration). This is a reliability fix,
so most sub-domains change **behaviour and tables, not routes**. Four routes change, none are added or removed.
Every section is kept; "None" means nothing changes there.

## File header — legend

Paths are under `/api/v1`. `{x_id}` is a public id. **Gate** is the permission the caller needs. **Idem** `req` means the
`X-Idempotency-Key` header is required. Decision ids per sub-domain: `BP` billing period · `CC` channel connection ·
`IA` Instagram account · `CT` contact · `AU` automation · `SN` sending · `BC` broadcast · `WH` webhook · `AW` app workers ·
`K` cross-cutting. Code-change ids add `C` (`SNC1`).

## File header — sub-domains (in build order)

| # | Sub-domain | Folder (`src/domains/…`) | Paths | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Billing period | `billing/sub-domains/subscription/`, `…/entitlement/` | `billing/entitlements` | 1 (RC-2) | — | **final (rev 2, confirmed 2026-11-27)** |
| 2 | Channel connection | `app/sub-domains/channel-connection/` | `app/social/channel-connections/{provider}/deauthorize`, `…/data-deletion` | 2 (RC-3, RC-4) | — | **final (rev 1, confirmed 2026-11-27)** |
| 3 | Instagram account | `app/sub-domains/instagram-account/` | — | 0 | 2 | **final (rev 1, confirmed 2026-11-27)** |
| 4 | Contact | `app/sub-domains/contact/` (+ `contact-bulk-action/`, `contact-tag-event/`) | `app/contacts/bulk-actions` (behaviour only) | 0 | 3 | **final (rev 1, confirmed 2026-11-27)** |
| 5 | Automation | `app/sub-domains/automation/` (+ `automation-run/`) | — | 0 | 3, 4 | **final (rev 1, confirmed 2026-11-27)** |
| 6 | Instagram sending | `app/sub-domains/instagram-sending/` (+ `instagram-message/`) | `app/social/instagram/accounts/{channel_account_id}/sending-status` | 1 (RC-1) | 1, 2, 3, 5 | **final (rev 1, confirmed 2026-11-27)** |
| 7 | Broadcast | `app/sub-domains/broadcast/` (+ `broadcast-recipient/`) | — | 0 (RC-5 dropped, D47) | 4, 6 | **final (rev 2, confirmed 2026-11-27: BC4 reuses `is_counting`, D47)** |
| 8 | Instagram webhook | `app/sub-domains/instagram-webhook/` | — | 0 | 4, 5, 6 | **final (rev 1, confirmed 2026-11-27)** |
| 9 | App workers | `app/workers/` (partition upkeep, table clean-up) | — | 0 | all | **final (rev 1, confirmed 2026-11-27)** |

Domain total: **4 routes changed, 0 added, 0 removed**: two `resets_on` outputs (1, 6) and two callback behaviours (2). (RC-5's `is_stale` was dropped by D47.)

## File header — code layout and tables without routes

None of the five new tables has routes. Each is a persistence part of its parent: schema and repository in the parent's
folder, no controller and no routes file.

| Sub-domain | Table | Lives in | Written by |
| --- | --- | --- | --- |
| 2 | `app.channel_connection_checks` | `channel-connection/` (folder root) | the callback service; the paced check duty |
| 4 | `app.contact_bulk_actions` | `contact/contact-bulk-action/` (new nested folder) | the contact service (bulk route); the resume duty |
| 4 | `app.contact_tag_count_deltas` | `contact/` (folder root, beside `contact-tag-count`) | intake and contact writes; the fold duty |
| 5 | `app.automation_count_deltas` | `automation/` (folder root, beside `automation-count`) | intake and run writes; the fold duty |
| 6 | `app.instagram_unmatched_echoes` | `instagram-sending/instagram-message/` | webhook intake (through the sending port); the echo duty |

## File header — rules for every sub-domain (K)

Shared infrastructure (L1, `src/infrastructure/**`) is not a sub-domain. Its changes are listed here once, and every
sub-domain below uses them (D15).

| # | Rule / shared change | Today | After | Decision |
| --- | --- | --- | --- | --- |
| K1 | Layers | fixes were written inside the Instagram code | each fix in the lowest correct layer; L1 imports no `app` domain code (a global test); L2 reaches Instagram only through the channel ports | D15 |
| K2 | One flag per step | — | `BACKLOG_ALERTS_ENABLED` · `BILLING_PERIOD_COUNTERS_ENABLED` · `SEND_FENCE_ENABLED` · `RESUME_SWEEPS_ENABLED` · `SCALED_SWEEPS_ENABLED` · `FAIR_SENDING_ENABLED` · `META_CALLBACK_VERIFY_ENABLED`, each defaulting off, on in `.env.example` and tests (be-env-schema-add) | D9, D22 |
| K3 | Repair duties report backlog age | `repair-duty.util.ts` returns `backlog`; nothing exports it | each duty exports `backlog` + the oldest-due age; alerts per D14 | D14 |
| K4 | Retry with jitter | `retry-with-backoff.util.ts` has jitter; the app never uses it | the app's retries use it, with a new **deadline** option (the 24 h window caps the delay) | v3 X3 |
| K5 | Fair database slots | `worker-database-slot-limiter.ts`: one queue, first come | strict priority classes (saves/results › repair and sweeps › claims › intake reads), round-robin by organization inside a class; one slot reserved for repair | v3 §1, X6 |
| K6 | Worker drain | `worker-close.util.ts`: close within 15 s, then pools end | stop taking jobs, let started steps finish, put unstarted ones back; pools close last | F8, A5 |
| K7 | Per-tenant provider stop | `provider-pause.util.ts` pauses the whole provider | pause scoped to an organization when the cause is that organization's | F6 |
| K8 | Circuit per class | one global Meta circuit | a circuit per endpoint class (send, read, token) | F27 |
| K9 | Atomic Redis steps | GET-then-DEL lock release; gate 1 check-then-add | reuse `redis-lock.util.ts` and `redis-semaphore.util.ts` | F17, F34 |
| K10 | Versioned write-through cache | `redis-tombstone-cache.util.ts` tombstones on every write | a versioned SET (write only if newer) beside the tombstone | F21 |
| K11 | New L1 helpers (only 3) | — | **leased claim** (attempt token + `assertLeaseHeld`, facts unfenced) · **due-date queue** (`next_*_at` + SKIP LOCKED batches) · **delta counter** (append + fold with `DELETE … RETURNING`) | D15 |
| K12 | Every duty resolves the organization first | some duties write without checking | a deleted, suspended or erased organization drops the work | v3 X7 |
| K13 | Database clock | some cutoffs use `new Date()` | cutoffs from the database's `now()` | F37 |

## File header — connections

```text
1) WHO POINTS AT WHOM                         A ──► B = a column on A points at B

   billing.subscriptions ◄── (read) 6 the quota period
   2 CHANNEL CONNECTION ◄── channel_connection_checks
   3 CHANNEL ACCOUNT ◄──── 4 contact_bulk_actions · contact_tag_count_deltas · 6 unmatched echoes
   5 AUTOMATION ◄──────── automation_count_deltas

2) WHAT ONE ACTION SETS OFF (same transaction unless marked worker)

   a send is claimed ───────► 6 counts it in the period's slot · the attempt records the period
   Meta answers ────────────► 6 the attempt records Meta's id (unfenced)
   an echo arrives ─────────► 8 → 6 matched, or held 15 min; a duplicate is counted
   a callback arrives ──────► 2 a check is queued                       [worker: paced debug_token]
   a bulk action starts ────► 4 its row, then pieces                    [worker: resume duty]
   a tag changes ───────────► 4 a delta row                             [worker: fold every minute]
```

---

## 1. Billing period — final (rev 2, confirmed 2026-11-27: BP1 monthly window, D40)

Code: `billing/sub-domains/subscription/` (the period read) and `billing/sub-domains/entitlement/` (route RC-2).
What it is: billing becomes the one source of an organization's **quota period**. The app reads it through billing's
service (a cross-domain read, CLAUDE.md dependency rules) instead of computing a calendar month from the time zone.

### 1.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| BP1 | One period read: `readQuotaPeriod(organization)` → `{ start, end, source }` (**rev 2**, D40) | the app computes `date_trunc('month', now() AT TIME ZONE organizations.timezone)` (`message-month-count.repository.ts`) | billing answers it: the **monthly window** anchored on the most recent cycle-billing subscription's `current_period_start` (`ACTIVE`, `TRIALING`, `PAST_DUE`, `UNPAID`), else on the organization's creation day (D24), clamped in short months. A monthly plan gets Stripe's own dates; a yearly plan gets 12 monthly windows a year |
| BP2 | Roll forward, never wait for Stripe | — | when `now()` is past the stored end, the next period of the same length is answered until the webhook updates the row (D2) |
| BP3 | Anchor changes carry `used` | — | a trial converting to paid (Stripe resets the anchor) starts the new period with the old period's `used` unless a full period has passed. An upgrade keeps the anchor (`stripe.client.ts:591`). Other option: a fresh period at conversion (gives a free partial month) |
| BP4 | RC-2 `resets_on` | the first day of the next calendar month, from the app's month read | the period's `end` from BP1 (date only, the organization's time zone for display) |

### 1.2 Open questions

None. D2, D8 and D24 decided the rules.

### 1.3 Tables and relations

No table change. `billing.subscriptions.current_period_start` / `current_period_end` already exist (NOT NULL, indexed
on `current_period_end`). The synthetic period reads `tenancy.organizations.created_at`.

### 1.4 Permissions

Unchanged. RC-2 keeps its gate as built.

### 1.5 Common to every route

Unchanged.

### 1.6 Objects returned

**Entitlements** (RC-2): `direct_messages.resets_on` now means the end of the current quota period. Shape unchanged.

### 1.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-2 | GET | `/billing/entitlements` | as built | — | output meaning (BP4) |

### 1.8 Request details

Unchanged.

### 1.9 Errors

Unchanged.

### 1.10 Rules worth knowing

- The period read is pure. It takes `now` from the database clock (K13) and never calls Stripe.
- Behind `BILLING_PERIOD_COUNTERS_ENABLED` (K2): off, the app keeps today's calendar month.

### 1.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| BPC1 | Subscription service: the `readQuotaPeriod` read (period, roll-forward, synthetic Free period) + unit tests for month-end days (31st → 30th / 28th), a trial → paid conversion, a late webhook | BP1–BP3 |
| BPC2 | Entitlement service: `resets_on` from the period; the e2e asserts the new date | BP4 |
| BPC3 | TSDoc + `@remarks`; the overview doc; `docs/reference/data/data-lifecycle-deletion.md` unchanged | — |

### 1.12 Nested sub-domains

None.

---

## 2. Channel connection — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/channel-connection/` (the callbacks, the token check, Meta usage, the Meta client).
What it is: Meta's two callbacks stop guessing which connection they mean. They ask Meta. Meta usage stops being written
to Postgres and Redis on every call.

### 2.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| CC1 | Verify before revoke (RC-3) | `resolveOrganizations` matches the signed id as an account id, then a business id (`channel-connection-meta-callback.service.ts:117-140`), revokes what it reaches, and emails the team when nothing matches | the callback **queues checks**: the matched connections first; when nothing matches, every live Meta connection, paced. A connection is revoked only when Meta's `debug_token` says its token is invalid. Still `200 { data: null }` (D3, A1) |
| CC2 | Person-scoped erasure (RC-4) | erases the matched business account's profile and stored posts | erases **that person's** data: what we hold under the signed Meta id (`provider_user_id` and the login details of the connections they made), in every organization. Instagram contacts are stored by their Instagram-scoped id, which can never equal this id, so they are not touched. Business data goes only when CC1 revokes the business's connection. Still Meta's `{ url, confirmation_code }` (D3) |
| CC3 | Store Meta's `/me` id | the connect flow already calls `/me?fields=client_business_id` (`meta-graph.client.ts:1301`) | it also stores the `id` field as `provider_user_id` and matches it first; `token_verified_at` is set by each check (A1) |
| CC4 | Paced token checks | the daily token check covers every connection once a day | the same check also works `app.channel_connection_checks` every minute, at most N per minute (N from the Meta usage share, K5) |
| CC5 | Meta usage in memory | `buildUsageRecorder` upserts usage rows and **invalidates** the cache after every call, and the Meta client awaits it before returning (`meta-graph.client.ts:219`) | an in-memory meter per process takes the max per asset, writes Postgres and the cache at once on an 80 / 95 % crossing, otherwise every 10 s; **not awaited** on the call path; a versioned SET (K10) (F3, F20, F21) |
| CC6 | Brake the top callers first | app-wide usage is written, never read | a sliding window of Meta calls per organization in memory: at ≥ 80 % app usage the top consumers slow first, in proportion; above 95 % every tenant slows (A2) |
| CC7 | Circuit per class | one Meta circuit | send · read · token classes (K8) |

### 2.2 Open questions

None for the owner. A1 (the id Meta signs) and A2 (whether `X-App-Usage` arrives) stay AMBER: CC1 and CC6 work either way.

### 2.3 Tables and relations

- `app.channel_connections` CHANGED: + `provider_user_id` (text, nullable), + `token_verified_at` (datetime, nullable).
- `app.channel_connection_checks` NEW: `id`, `organization_id`, `channel_connection_id` FK, `reason` (`deauthorize` ·
  `data_deletion` · `scheduled`), `result` (`pending` · `valid` · `invalid` · `failed`), `requested_at`, `checked_at`.
  FORCE RLS with an organization policy (USING + WITH CHECK). The paced duty reads it in maintenance scope by ids, then
  writes inside each organization's scope (K12). Kept 90 days (D23).

**PostgreSQL design:** one partial index on pending checks by `requested_at` for the paced duty. Constraint names per
be-sql-design-guard.

### 2.4 Permissions

Unchanged. The callbacks stay public and Meta-signed.

### 2.5 Common to every route

Unchanged.

### 2.6 Objects returned

Unchanged shapes (RC-3 `{ data: null }`, RC-4 `{ url, confirmation_code }`).

### 2.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-3 | POST | `/app/social/channel-connections/{provider}/deauthorize` | public (signed) | — | behaviour (CC1) |
| RC-4 | POST | `/app/social/channel-connections/{provider}/data-deletion` | public (signed) | — | behaviour (CC2) |

### 2.8 Request details

Unchanged.

### 2.9 Errors

Unchanged (400 `instagram_signed_request_invalid`, 413, 503 `instagram_not_configured`).

### 2.10 Rules worth knowing

- A callback never revokes on its own. Only a confirmed-invalid token does.
- When an ex-employee's removal leaves every token valid, the owner gets a notice: "a person removed the app; your
  connection is still active".
- Behind `META_CALLBACK_VERIFY_ENABLED` (CC1–CC4) and `BILLING_PERIOD_COUNTERS_ENABLED` (CC5–CC6, step 1). CC7 is in step 5.

### 2.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| CCC1 | Migration: the two columns + `app.channel_connection_checks` (RLS, index, retention in the clean-up) | CC3, CC4 |
| CCC2 | Callback service: queue checks instead of revoking; person-scoped erasure of what is held under the signed id | CC1, CC2 |
| CCC3 | Token-check worker: work the checks table, paced; revoke on invalid; the owner notice (i18n key) | CC4 |
| CCC4 | Connect flow: store `/me` `id` | CC3 |
| CCC5 | The usage meter (L1 helper for any rate-limited provider) + the Meta recorder fire-and-forget | CC5 |
| CCC6 | Per-organization call window and the proportional brake | CC6 |
| CCC7 | Tests: callback e2e (matched, unmatched, ex-employee), the paced duty, the meter's edge flush, the contract test for `debug_token` | all |

### 2.12 Nested sub-domains

None. `channel-connection-meta/` stays the Meta client folder.

---

## 3. Instagram account — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/instagram-account/` (with `instagram-media/`, which holds the sweep's query).
What it is: the missed-comment sweep becomes a **due-date queue**. Every account has its next check time, so none is skipped.
(The channel account itself, `app.channel_accounts`, has **no change**: the account test lives on the send lanes,
sub-domain 6.)

### 3.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| IA1 | A due time per account | the sweep reads connected Instagram accounts `ORDER BY channel_accounts.id LIMIT 5000` with no cursor (`instagram-media.repository.ts:~231`, `INSTAGRAM_MISSED_COMMENT_SWEEP_ACCOUNT_LIMIT = 5000`) | `instagram_accounts.next_comment_check_at`: the sweep takes due accounts (`<= now()`) in batches with SKIP LOCKED (the due-date queue, K11), oldest due first, within the 40 s budget (K3), then sets the next time (F13) |
| IA2 | Sooner when something looks missed | every account at the same cadence | a webhook gap on a normally busy account (no events for 10 min) brings its check forward (v3 4.5) |
| IA3 | A Meta usage share for the sweep | stops at 60 % usage (P93) | keeps the 60 % stop, and at most 20 % of a connection's calls in a window go to the sweep, so sends always win (v3 4.6) |

### 3.2 Open questions

None.

### 3.3 Tables and relations

`app.instagram_accounts` CHANGED: + `next_comment_check_at` (datetime, NOT NULL, default `now()` at connect, backfilled
to `now()` for existing rows). The table already has FORCE RLS. **PostgreSQL design:** a partial index on
`next_comment_check_at` for connected accounts.

### 3.4 Permissions

Unchanged.

### 3.5 Common to every route

Unchanged.

### 3.6 Objects returned

Unchanged.

### 3.7 Routes

None changed.

### 3.8 Request details

None.

### 3.9 Errors

None.

### 3.10 Rules worth knowing

- Behind `SCALED_SWEEPS_ENABLED` (K2): off, the old sweep runs.
- The k6 test (D13) seeds 10k accounts: every account must be checked within its cadence, with backlog age under the
  sweep's 10 / 30 min thresholds (D14).

### 3.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| IAC1 | Migration: the column, the backfill, the partial index | IA1 |
| IAC2 | The media repository: the due-date read (SKIP LOCKED) via the due-date helper; the 5,000 limit removed | IA1 |
| IAC3 | The sweep processor on `repair-duty.util.ts` (budget, backlog export); the gap trigger; the usage share | IA1–IA3 |
| IAC4 | Tests: the due-date unit test, a 6,000-account e2e (beyond the old cap), the k6 scenario | IA1 |

### 3.12 Nested sub-domains

None changed (`instagram-account-settings/`, `instagram-media/` keep their routes).

---

## 4. Contact — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/contact/` + a new nested `contact-bulk-action/` (persistence part, no routes of its own).
What it is: a bulk action becomes a **row that can resume**, and tag counts stop being locked in the intake transaction.

### 4.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| CT1 | A bulk action is a row (D16) | `POST /app/contacts/bulk-actions` (ids 1–500 or a filter, P66) enqueues a job; between pieces its state lives only in the job (`contact-bulk-action.processor.ts:62-70`, one attempt) | the route writes an `app.contact_bulk_actions` row in its commit, then enqueues the first piece. Each piece commits its contacts **and** the row's cursor together; the next piece is enqueued after that commit |
| CT2 | Resume duty (the row is the outbox) | none: a lost piece leaves the action half-done | a repair duty every minute re-enqueues `running` actions whose last piece is older than 2 min (unique job id + dedup), within the 40 s budget (K3) |
| CT3 | Tag counts through the delta helper (D17) | `applyTagCountDeltas` upserts `app.contact_tag_counts` inside the intake transaction (`contact.repository.ts:987`), locking increments then decrements (F14) | intake and contact writes **append** `app.contact_tag_count_deltas` rows; a fold every minute applies them with `DELETE … RETURNING` in one statement (K11). No count row is locked by intake |
| CT4 | Readers that need exact counts | the tag list reads `contact_tag_counts` | the tag list reads the folded count (≤ 1 min stale); the segment count adds unfolded deltas when exactness matters (v3 5.6) |
| CT5 | Drift repair | nothing reconciles counts | the fold duty also recounts one random tag per round from `contact_tags`, and a mismatch is corrected and logged |

### 4.2 Open questions

None.

### 4.3 Tables and relations

- `app.contact_bulk_actions` NEW: `id`, `public_id` (prefix per `generatePublicId`), `organization_id`,
  `channel_account_id` FK, `action` (`add_tag` · `remove_tag` · `delete` · `opt_out`… as the route allows today),
  `selection` (json: ids or the filter), `status` (`running` · `done` · `failed`), `cursor`, `done_count`,
  `started_at`, `finished_at`. FORCE RLS + organization policy. Kept 90 days after `finished_at` (D23).
- `app.contact_tag_count_deltas` NEW: `id`, `organization_id`, `channel_account_id`, `tag_id`, `change` (+1 / −1),
  `created_at`. FORCE RLS. Rows are deleted by the fold.

**PostgreSQL design:** a partial index on running bulk actions by last-piece time. The deltas are append-only with an
index on `(organization_id, tag_id)` for the fold.

### 4.4 Permissions

Unchanged (`contact:update` on the bulk route).

### 4.5 Common to every route

Unchanged (`X-Idempotency-Key` required on the bulk route).

### 4.6 Objects returned

The bulk route's response is unchanged. Other option: also return the action's `id`, for a later status route (not
in scope, D10 spirit).

### 4.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| — | POST | `/app/contacts/bulk-actions` | `contact:update` | req | behaviour only (CT1): the response is the same |

### 4.8 Request details

Unchanged.

### 4.9 Errors

Unchanged.

### 4.10 Rules worth knowing

- A piece is safe to repeat: it applies to the contacts after its cursor, and each contact change is idempotent.
- A deleted, suspended or erased organization's action is marked `failed` by the duty (K12).
- Behind `RESUME_SWEEPS_ENABLED` (CT1–CT2) and `BILLING_PERIOD_COUNTERS_ENABLED` (CT3–CT5, the counters step).

### 4.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| CTC1 | Migration: both tables (RLS, indexes, public-id prefix), retention in the clean-up | CT1, CT3 |
| CTC2 | `contact-bulk-action/`: schema, repository, service; the bulk route writes the row; the processor commits contacts + cursor together | CT1 |
| CTC3 | The resume duty (a repair duty) | CT2 |
| CTC4 | Tag counts: append deltas (contact and intake paths), the fold duty with the drift recount | CT3–CT5 |
| CTC5 | Tests: a lost piece resumes in 2 min; a concurrent tag swap without deadlock; the fold applies exactly once after a crash; the drift recount | all |

### 4.12 Nested sub-domains

**4.A `contact-bulk-action/`**: new, a persistence part (schema, repository, service), no routes; sections as above.
`contact-tag-event/` is unchanged.

---

## 5. Automation — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/automation/` (counts at the folder root) and `automation-run/` (runs, open-run keys, the 7-day expiry).
What it is: one way to end a run, an expiry that keeps up and is judged by Meta's time, and counts that never lock the
automation row.

### 5.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| AU1 | One `endRun(reason)` | the sweep, the cancel and intake each end runs their own way. The 7-day cancel locks runs → keys without the contact lock (`automation-run.repository.ts:369`), and the bulk `recordEndedRuns` path never fires the `wait_expired` / `automation_deleted` end hooks (F31) | one end path: under her contact lock (contact → automation → runs), status, open-run key delete, run event, counts (deltas) and the end hook, in one commit. A global test: nothing else writes a run's end status |
| AU2 | The expiry keeps up (F4) | the hourly sweep cancels at most 500 runs across all tenants in one batch (`automation-run-wait-expiry.constants.ts:8`); `AUTOMATION_RUN_WAIT_MAX_MILLISECONDS` is unused | every minute on `repair-duty.util.ts`: batches with SKIP LOCKED, oldest first, until the 40 s budget is spent; backlog exported (K3) |
| AU3 | Expiry by Meta's time | the cutoff is `new Date()` minus 7 days (`…wait-expiry.processor.ts:76-78`) | a run is expired when `waiting_since_at + 7 d` is past by the database's `now()`, **and** no unprocessed event of hers older than that deadline is waiting (an answer processed late still counts, v3 4.1) |
| AU4 | Also checked on read | a stale run resumes when her next DM arrives | intake loading a waiting run past its deadline (AU3) ends it through `endRun('wait_expired')` first, then treats the event as new (v3 4.2–4.3) |
| AU5 | Automation counts as deltas (D17) — **dropped, rev 2 (D46)** | run and send counts upsert `app.automation_counts`, already sharded by slot (`runId % AUTOMATION_COUNT_SLOTS`) with `ON CONFLICT`, never locking the automation row | unchanged: the shards already remove the hot row; no `app.automation_count_deltas` |

### 5.2 Open questions

None.

### 5.3 Tables and relations

`app.automation_count_deltas` NEW: `id`, `organization_id`, `automation_id` FK, `counter` (the count it changes, the
names `automation_counts` has today), `change`, `created_at`. FORCE RLS. Deleted by the fold (D23).
`app.automation_runs` unchanged. **PostgreSQL design:** an index for the expiry on waiting runs by `waiting_since_at`
(check that the partitioned table's index covers it, A6).

### 5.4 Permissions

Unchanged.

### 5.5 Common to every route

Unchanged.

### 5.6 Objects returned

Unchanged (the automation's counts read the folded values, ≤ 1 min stale).

### 5.7 Routes

None changed.

### 5.8 Request details

None.

### 5.9 Errors

None.

### 5.10 Rules worth knowing

- `endRun` is the only writer of a run's end. The sweep, lazy expiry, cancel, replace, delete and unsend (sub-domain 8)
  all call it.
- An expired run frees its open-run key in the same commit, so a later comment can start a new run, and a "when her
  chat opens" broadcast can reach her.
- Behind `SCALED_SWEEPS_ENABLED` (AU1–AU4) and `BILLING_PERIOD_COUNTERS_ENABLED` (AU5).

### 5.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| AUC1 | `endRun` in the run service, plus the global test; the existing end paths moved onto it; the missing hooks fire | AU1 |
| AUC2 | The expiry processor on the repair duty (loop, SKIP LOCKED, the DB clock, the unprocessed-event check) | AU2, AU3 |
| AUC3 | Lazy expiry in intake's run load | AU4 |
| AUC4 | Migration: `app.automation_count_deltas`; the counts through the delta helper and the fold duty | AU5 |
| AUC5 | Tests: 20k expired runs drain within the budget rounds; a late answer is honoured; lazy expiry frees the key; two intakes on one automation, no lock wait on the automation row | all |

### 5.12 Nested sub-domains

`automation-run/` changes as above (AU1–AU4). `automation-backfill/` is unchanged.

---

## 6. Instagram sending — final (rev 2, confirmed 2026-11-27: SN1, SN3, D41–D42)

Code: `app/sub-domains/instagram-sending/` (lanes, gates, the month count, sending state, the send core) and its nested
`instagram-message/` (6.A: messages, attempts, the claim and the result save, the echo match).
What it is: the send itself. **Every DM once, or a duplicate caught.** Counts land in the right period, refusals stop
polling, and one tenant can no longer stop the platform. This is the incompatible release of the iteration (SN14).

### 6.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| SN1 | Count by the quota period (D2, D24) (**rev 2**, D41) | `message_month_counts` keyed by `(organization, month_start, slot)`, `month_start` from the editable time zone | `month_start` renamed `period_start` (the period's start date, the day-1 check dropped, no `period_end`); keyed by `(organization, period_start, slot)` from billing's `readQuotaPeriod` (BP1). The hard cap's far / near guard is unchanged |
| SN2 | Cutover (D8) | — | a one-time step at release copies each organization's current calendar-month sum into its current period (idempotent; WC-3) |
| SN3 | The give-back goes to the claim's bucket (F10) (**rev 2**, D42) | `subtractFromMonth` recomputes the month from `now()` and the slot from today's constant | the give-back resolves the period containing its `claimedAt` and the slot from the account (the slot constant pinned by a test); no stored columns |
| SN4 | Notices once per period line | the 80 / 100 % notice could repeat after a give-back across the line | the dedupe key is `(organization, period_start, line)` (P88's mechanism) (v3 5.3) |
| SN5 | The month meter cache | tombstoned on every claim and give-back (F21) | a versioned write-through after commit (K10) |
| SN6 | No 500 ms loop (F2) | a refused fast ticket returns every 500 ms with no jitter (`instagram-send-core.service.ts:939-943`) | **admission before enqueue**: a refused ticket parks (the message stays `waiting`, no re-queue); the lane turn wakes parked messages as `sending_count` drops; a lane turn's job id carries its turn number (the existing model) |
| SN7 | Gate 1 atomic, given back (F17) | check-then-add across round trips, never given back | `redis-semaphore.util.ts` (atomic prune + count + add); the entry is removed on a give-back; when gate 1 refuses, Postgres (gate 2) decides instead of refusing outright |
| SN8 | Backoff with jitter and a deadline (F9) | `never_connected` retries every 5 s, because `tries` never grows | `connection_failures` drives exponential backoff with full jitter (K4), capped by the 24 h window minus its margin. Past the margin, the existing private-reply fallback applies at once. `tries` stays for real attempts |
| SN9 | The app-limit stop is per organization (F6) | Meta code 4 from two **channel accounts** in a window stops every tenant (`sending-state.service.ts:444-447`) | code 4 stops **that organization's** lanes (K7) and records it; two **different organizations** in the window start the platform stop |
| SN10 | One owned account test (D18, D19, F29, F33) | any lane can end the test (`instagram-send-lane.repository.ts:497`); an idle lane taking it pushes the stop back 60 s | the test lives on the slow lane's `testing_lane` as today; **only the holder** may end it; taking it never extends the stop; passing wakes every held lane; a repair duty wakes held lanes whose account is free (WC-15) |
| SN11 | `resets_on` (RC-1) | the first of the next calendar month | the period end (BP4) |
| SN12 | Ship as an incompatible settings release (D9) | P95: older servers keep sending | `SENDING_MINIMUM_COMPATIBLE_SETTINGS_VERSION` is raised, so older servers take no tickets. A rollback across this release pauses sending until rolled forward; the runbook says so. Behind `SEND_FENCE_ENABLED` |
| SN13 | Every duty resolves the organization first (K12) | — | lanes of a deleted, suspended or erased organization are stopped, not worked |

### 6.2 Open questions

None for the owner. A3 (the echo fingerprint fields) and A4 (no Meta idempotency key) stay AMBER; SN and 6.A work with
the safe defaults.

### 6.3 Tables and relations

- `app.message_month_counts` CHANGED: `month_start` → `period_start` (+ `period_end`); the unique key becomes
  `(organization_id, period_start, slot)`. The migration renames in place; the cutover (SN2) fills the current periods.
- `app.sending_states` CHANGED: + `app_limit_organization_id` (the organization whose code 4 was last seen).
- `app.instagram_send_lanes`: no column change (SN10 is behaviour).
- Nested tables: 6.A.3.

**PostgreSQL design:** the existing composite key, re-led by `period_start`. No new index on `sending_states` (one row).

### 6.4 Permissions

Unchanged.

### 6.5 Common to every route

Unchanged.

### 6.6 Objects returned

**Sending status** (RC-1): `direct_messages.resets_on` is the period end. Shape unchanged.

### 6.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-1 | GET | `/app/social/instagram/accounts/{channel_account_id}/sending-status` | `instagram-account:read` | — | output meaning (SN11) |

### 6.8 Request details

Unchanged.

### 6.9 Errors

Unchanged.

### 6.10 Rules worth knowing

- **Flags:** SN1–SN5 behind `BILLING_PERIOD_COUNTERS_ENABLED`; SN12 and 6.A behind `SEND_FENCE_ENABLED`; SN6–SN10 and
  SN13 behind `FAIR_SENDING_ENABLED`.
- The hard month cap stays exact: give-backs only add room, so the far / near guard needs no change.

### 6.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| SNC1 | Migration: the month count key and period columns; the cutover step; `sending_states.app_limit_organization_id` | SN1, SN2, SN9 |
| SNC2 | The month repository and the gate read the period from billing; the give-back to the stored bucket; notice dedupe; write-through cache | SN1, SN3–SN5 |
| SNC3 | Fast admission: park on refusal, wake by the lane turn; the 500 ms retry removed | SN6 |
| SNC4 | Gate 1 on `redis-semaphore.util.ts` with give-back; Postgres decides on a refusal | SN7 |
| SNC5 | `connection_failures` + jittered deadline backoff through `retry-with-backoff.util.ts` | SN8 |
| SNC6 | The organization-scoped app-limit stop | SN9 |
| SNC7 | The owned account test; no stop extension; the held-lane wake duty | SN10 |
| SNC8 | Raise the minimum compatible settings version; the rollback runbook (`docs/deployment/runbooks/`) | SN12 |
| SNC9 | Tests: a give-back across the period boundary; a refused ticket never polls; gate 1 after an outage; a code 4 from two accounts of one organization stops only it; two lanes cannot test at once; a test never extends a stop | all |

### 6.12 Nested sub-domains

#### 6.A Instagram message — `instagram-sending/instagram-message/` — final (rev 1, confirmed 2026-11-27)

##### 6.A.1 Decisions

| # | Decision | Today | After |
| --- | --- | --- | --- |
| SNM1 | The claim is the fence (F1, F16) | the claim commits, then compose (up to 120 s waiting for a DB slot), the upload and the call. Nothing re-checks the lease; the save only checks `status='sending'` | **compose reads and the attachment upload happen before the claim**. Compose's writes (the reply lane's `waiting_count`, `instagram-reply-lane.service.ts:379-386`) and the last-moment checks (opt-out, erasure, automation or broadcast state) run **inside** the claim commit. The claim writes the attempt with `call_started_at` and the lease, and the Meta call follows at once (leased claim, K11) |
| SNM2 | Facts are never fenced (F3) | the Meta id is written only in the final save; a failed save loses it (`instagram-message.repository.ts:473`) | Meta's id is written first, in its own small commit, on the attempt and the message `WHERE provider_message_id IS NULL`, and may move `unknown` → `sent`. The result save is fenced by the attempt id |
| SNM3 | Duplicate net 1, at save (D1) | — | the id write finds a different id already there → `duplicate_delivery_total{net="save"}` + a team alert; the message stays `sent`; the run's follow-up is written once (idempotent key `message:<id>:advance`) |
| SNM4 | Duplicate net 2, at the echo (F15) | an echo matching a `sending` message is dropped (`in_flight`, `instagram-message.service.ts:698`) | each attempt stores a payload fingerprint (recipient + text + attachment id, A3). An unmatched echo is held in `app.instagram_unmatched_echoes` for 15 min; a later save claims it. Two echoes with one fingerprint → `net="echo"`. A single time-window match is never taken as proof |
| SNM5 | Duplicate net 3, before a resend | `unknown` reopens on her next message (D17) | before reopening, look for a held echo with the attempt's fingerprint: found → `sent` (`net="resend"` counts a prevented duplicate), not sent again |
| SNM6 | The repair settles by facts (F1, F8) | a lease expired → `unknown`·`worker_lost` | an attempt with Meta's id → `sent`; a claim whose call never began (drain put it back) → `waiting`; a call that began without an id → `unknown` |
| SNM7 | An opening private reply after a 5xx (F18) | retried, because Meta's "already replied" code is unmapped | `unknown`; net 2 resolves it when the echo arrives |
| SNM8 | Deploy drain (F8, K6) | after 15 s the pools close and in-flight sends turn `unknown` | on shutdown: take no new tickets, finish the calls that started (save included), put the rest back as `waiting` |
| SNM9 | The reopen job id (F33) | `fast-<id>-0` is reused, so BullMQ drops the add | the job id carries a reopen counter |

##### 6.A.2 Open questions

None (A3, A4 AMBER).

##### 6.A.3 Tables and relations

- `app.instagram_send_attempts` CHANGED (split by day): + `call_started_at`, `provider_message_id`, `payload_fingerprint`
  (`counted_period_start` / `counted_slot` dropped, D42). Facts live on the append-only attempt, so there are no extra message-row updates (v3 X9).
- `app.instagram_messages` CHANGED (split by week): + `connection_failures` (number, default 0).
- `app.instagram_unmatched_echoes` NEW: `id`, `organization_id`, `channel_account_id`, `contact_id`,
  `provider_message_id` (unique per account), `payload_fingerprint`, `received_at`. FORCE RLS + organization policy.
  Kept 15 min (D23).

**PostgreSQL design:** an index on held echoes by `(channel_account_id, contact_id, payload_fingerprint)`; a partial
index on attempts with no Meta id for the repair.

##### 6.A.4 Permissions — unchanged.
##### 6.A.5 Common to every route — none (no routes).
##### 6.A.6 Objects returned — the failed-message summary is unchanged (duplicates are a metric only, D10).
##### 6.A.7 Routes — none.
##### 6.A.8 Request details — none.
##### 6.A.9 Errors — none.

##### 6.A.10 Rules worth knowing

- A rare duplicate is **detected and alerted, not prevented** (D1). The alert fires above 0.1 % of an hour's sends, or on any
  spike for one organization.
- Echo matching stays a Postgres lookup (P62); the held-echo table is that lookup's memory.

**Rev 2 (built, R8 — AMBER [D49](decisions.md), reviewed at Close):** WC-9 is a piece of `repair-stuck-sends`; net 3 runs
in the send core before a resend; no separate advance key (the guarded `unknown` → `sent` update tells the run once);
the save fence is `sending_at` = the attempt's `started_at`; the fingerprint is SHA-256 of [recipient id, text,
attachment type] (A3).

##### 6.A.11 Code changes

| # | Change | Decisions |
| --- | --- | --- |
| SNMC1 | Migration: the attempt and message columns, `app.instagram_unmatched_echoes` (RLS, index, 15-min clean-up) | SNM1–SNM5 |
| SNMC2 | The leased-claim helper (L1) and the send core: compose before, writes and checks inside, the call after | SNM1 |
| SNMC3 | The Meta id commit first (unfenced) and the fenced result save; the reconcile and the idempotent follow-up | SNM2, SNM3 |
| SNMC4 | Fingerprints; the held-echo store; the matches for nets 2 and 3; the metric and alert | SNM4, SNM5 |
| SNMC5 | The repair's fact-based settle; the 5xx on an opening private reply → `unknown` | SNM6, SNM7 |
| SNMC6 | Worker drain in `worker-close.util.ts` + the send core's in-flight tracking | SNM8 |
| SNMC7 | The reopen counter in the job id | SNM9 |
| SNMC8 | Tests: a lease expiring mid-compose never calls Meta; the id survives a failed save; each of the three nets; a deploy mid-send (chaos); a Postgres failover mid-send (chaos); a reopened reply is answered at once | all |

---

## 7. Broadcast — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/broadcast/` (the broadcast, its start and end duties) and `broadcast-recipient/` (the audience
pieces, recipients). `broadcast-segment/` is unchanged apart from the count cache (BC4).
What it is: a broadcast never stays stuck in `sending`, never ends while someone is being added, and its recipients
leave by time-split parts.

### 7.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| BC1 | The row is the outbox (F5) | "send now" and the start duty commit `sending`, then add the audience job; a failed add is only logged (`app.tasks.ts:185-200`, `broadcast-start.processor.ts:81`). The promised repair doesn't exist: the end duty needs `audience_built_at` (`broadcast.repository.ts:568`) | each audience piece commits its recipients **and** `audience_cursor` / `audience_piece_at` together, then enqueues the next. A resume duty every minute re-enqueues `sending` broadcasts with no `audience_built_at` whose last piece is older than 2 min (unique job id + dedup) |
| BC2 | No end while someone is being added (F25) | `addChatOpenedRecipient` reads the broadcast without a lock; `markDone` relies on a READ COMMITTED `NOT EXISTS (waiting)` | adding a "chat opened" recipient takes the broadcast row `FOR SHARE` and re-checks `ends_at` under it; `markDone` takes it `FOR UPDATE`, so the two serialize |
| BC3 | Recipients by time-split (F36) | `app.broadcast_recipients` is a plain table, deleted in 2M-row batches after 90 days | split by time like `instagram_messages`; old parts are dropped by partition upkeep (sub-domain 9) |
| BC4 | The segment count stampede (F24) | a cache miss always runs the 2 s inline count, with no single-flight, and the result is never cached (`broadcast-segment.service.ts:476-517`) | a Redis `SET NX PX` lease for the recount: followers get the stale value flagged; the inline result is cached (versioned write-through, K10); without Redis, a per-process single-flight |
| BC5 | Resolve the organization first (K12) | — | the resume and end duties drop deleted, suspended or erased organizations' broadcasts (marked `cancelled`) |

### 7.2 Open questions

None.

### 7.3 Tables and relations

- `app.broadcasts` CHANGED: + `audience_cursor` (text), + `audience_piece_at` (datetime).
- `app.broadcast_recipients` CHANGED: physically split by time (agent-os picks the key and period at kickoff; the keep time stays 90 days, P75).

**PostgreSQL design:** a partial index for the resume duty on `sending` broadcasts with `audience_built_at IS NULL`.
The split migration moves the existing rows in a time-budgeted backfill.

### 7.4 Permissions

Unchanged.

### 7.5 Common to every route

Unchanged.

### 7.6 Objects returned

**Audience count** (RC-5): + `is_stale` (boolean): true while one recount runs and the value shown is the last one (D32).

### 7.7 Routes

| # | Method | Path | Gate | Idem | Change |
| --- | --- | --- | --- | --- | --- |
| RC-5 | POST | `/app/segments/audience-count` | `automation:read` | req | output adds `is_stale` (BC4, D32) |

### 7.8 Request details

None.

### 7.9 Errors

None.

### 7.10 Rules worth knowing

- An audience piece is safe to repeat (one recipient per person per broadcast, as today).
- Opt-out, pause and the chat window are still re-checked at send time (as built).
- Behind `RESUME_SWEEPS_ENABLED` (BC1, BC2, BC5), `SCALED_SWEEPS_ENABLED` (BC3), `BILLING_PERIOD_COUNTERS_ENABLED` (BC4).

### 7.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| BCC1 | Migration: the two broadcast columns, the resume index; the recipients split with its backfill | BC1, BC3 |
| BCC2 | Audience pieces commit the cursor; the resume duty (repair duty) | BC1, BC5 |
| BCC3 | `FOR SHARE` / `FOR UPDATE` on the add and done paths | BC2 |
| BCC4 | The segment count: recount lease, stale flag, cached result | BC4 |
| BCC5 | Tests: a lost audience job resumes in 2 min; the add / done race; parts dropped at 90 days; 20 viewers trigger one recount | all |

### 7.12 Nested sub-domains

`broadcast-recipient/` as above (BC1–BC3); `broadcast-segment/` (BC4).

---

## 8. Instagram webhook — final (rev 1, confirmed 2026-11-27)

Code: `app/sub-domains/instagram-webhook/` (the receiver and store, intake per kind, the stuck-event pick-up) and
`instagram-webhook-event/` (the day-split events and their keys).
What it is: intake that is fair to every tenant, ordered per conversation, honest about late events, and able to
replay a bug from the last 72 hours.

### 8.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| WH1 | A closed flood window (F11) | `countContactMessageEventsSince` counts `created_at >= event − 1 min` with no upper bound (`instagram-webhook-event.repository.ts:442-462`), so a late event counts every later message and is skipped for good | `created_at BETWEEN event − 1 min AND event.created_at` |
| WH2 | Ordered per conversation (F12) | DM intake runs one head event per **account** (`instagram-webhook-event.service.ts:312`); a stuck head blocks every DM of the account for 75 s – 5 min | one head per **(account, contact)**; comments and Live stay as today. Built **last**, after the deltas (D17, v3 X4), behind `FAIR_SENDING_ENABLED` |
| WH3 | A fair store (D20, F23) | up to 8 store connections per API process, first come (`instagram-webhook.service.ts:283-296`) | 8 per process, capped at a quarter of the API pool; **at most 2 per organization at once**; the rest wait up to 2 s, then 503 (Meta redelivers) |
| WH4 | Masked payload for 72 h (D7, F37) | the payload is nulled when processed (`…repository.ts:532-545`) | the payload is **masked** with the existing masking util when processed and kept until `payload_expires_at` (processed + 72 h), then removed (WC-17). An operator replay script reprocesses events in that window (maintenance scope, audited) |
| WH5 | Unsend (F28) | `is_deleted` is skipped as `unsupported` (`instagram-webhook-event-classifier.util.ts:281-287`) | an unsend ends the run that the message started (`endRun('unsent')`, sub-domain 5) and cancels its waiting reply. If the unsend arrives first, a marker keeps the later message from starting anything (24 h) |
| WH6 | No recreated contact (F30) | retried events from before an erasure recreate her ("starts her afresh", `instagram-webhook-intake.processor.ts:932`) | an event whose Meta time is before her erasure is skipped as `erased` |
| WH7 | Dedupe without a race (F35) | the cross-day "seen nearby" check is SELECT-then-INSERT; two writers around UTC midnight both pass | the check and insert run under a transaction-scoped advisory lock on (account, Meta id), so the second writer sees the first. The comment-log backstop stays |
| WH8 | An echo during a send is held, not dropped (F15) | `in_flight` echoes are ignored (`…intake.processor.ts:945`) | intake hands them to 6.A's held-echo store through the sending port (net 2) |
| WH9 | Database clock (K13) | the replay guard and the event day use `new Date()` (`…event.service.ts:193`) | from the database's `now()` |
| WH10 | Visible backlog (F22) | queue depth stays flat while events pile up in Postgres | the oldest waiting event's age per account group is exported, with the intake thresholds (D14: 2 / 5 min); the stuck-event pick-up reads an indexed due scan instead of re-aggregating the whole backlog |

### 8.2 Open questions

None.

### 8.3 Tables and relations

- `app.instagram_webhook_events` CHANGED (split by day): `payload` kept masked until + `payload_expires_at` (datetime).
- The unsend marker: a row in the existing event-key table with kind `unsend`, kept 24 h (no new table).

**PostgreSQL design:** an index for the pick-up's due scan on waiting events by `(channel_account_id, contact, created_at)`;
an index on `payload_expires_at` for the clean-up.

### 8.4 Permissions

Unchanged (the receiver is Meta-signed).

### 8.5 Common to every route

Unchanged.

### 8.6 Objects returned

Unchanged.

### 8.7 Routes

None changed (the receiver keeps its contract: 200 only after a durable commit; 5xx makes Meta redeliver).

### 8.8 Request details

None.

### 8.9 Errors

Unchanged (503 when the whole store is full, as today).

### 8.10 Rules worth knowing

- HMAC over the raw body and the 200-after-commit contract stay as built.
- Behind `SCALED_SWEEPS_ENABLED` (WH1, WH4–WH7, WH9, WH10), `FAIR_SENDING_ENABLED` (WH2, WH3) and
  `SEND_FENCE_ENABLED` (WH8).

### 8.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| WHC1 | Migration: `payload_expires_at`, the two indexes | WH4, WH10 |
| WHC2 | The flood window; the erasure skip; the DB clock | WH1, WH6, WH9 |
| WHC3 | The per-conversation head (last) and the fair store slots | WH2, WH3 |
| WHC4 | Masked payload retention + the operator replay script + the data-lifecycle doc note | WH4 |
| WHC5 | Unsend handling and its marker | WH5 |
| WHC6 | The advisory-locked dedupe; the indexed pick-up | WH7, WH10 |
| WHC7 | `in_flight` echoes to the held store | WH8 |
| WHC8 | Tests: a late event is not a flood; one stuck conversation doesn't block another; a viral tenant can't take more than 2 store slots; replay within 72 h; unsend in both orders; no recreated contact; the midnight dedupe race | all |

### 8.12 Nested sub-domains

`instagram-webhook-event/` as above (WH4, WH7, WH10).

---

## 9. App workers — final (rev 1, confirmed 2026-11-27)

Code: `app/workers/` (partition upkeep, the time-budgeted table clean-up) and the partition-upkeep migration function.
What it is: the split tables never fall back to their default part, drops never block webhook intake, and the new
tables are cleaned on time.

### 9.1 Decisions (whole sub-domain)

| # | Decision | Today | After |
| --- | --- | --- | --- |
| AW1 | Make parts 60 days ahead (F26) | at least 14 days ahead (S17); when upkeep is down longer, runs land in `automation_runs_default`, which can't be split (the open-run key FK) or dropped (`20261125190000_app_partition_upkeep.sql:143-147, 211`) | 60 days ahead for every split table; an alert as soon as any default part holds a row (D14 clean-up tier: warn 1 h, page 6 h); a runbook step to move default rows with the referencing keys handled in one transaction |
| AW2 | One part per transaction (F32) | every overdue part of a table is detached in one transaction holding the parent's lock for the whole loop, with up to 3 × (2 s + 0.5 s) per part | each part detaches in its own short transaction (lock timeout 2 s, retried next round); webhook inserts wait at most one detach |
| AW3 | The new tables in the clean-up (D23) | — | held echoes after 15 min, bulk actions 90 days after `finished_at`, connection checks after 90 days, masked webhook payloads after 72 h (by `payload_expires_at`), on the existing hourly time-budgeted clean-up with its overdue gauge (P92) |
| AW4 | `broadcast_recipients` joins the split tables (BC3) | deleted in 2M-row batches | made ahead and dropped by part like the others |

### 9.2 Open questions

None.

### 9.3 Tables and relations

No new tables. The upkeep function's list gains `broadcast_recipients`. `app.instagram_unmatched_echoes`, `app.contact_bulk_actions`
and `app.channel_connection_checks` are plain tables cleaned by batch delete (small by design).

### 9.4 Permissions — unchanged.
### 9.5 Common to every route — none.
### 9.6 Objects returned — none.
### 9.7 Routes — none.
### 9.8 Request details — none.
### 9.9 Errors — none.

### 9.10 Rules worth knowing

- Upkeep stays in the maintenance scope (P33 / P96).
- Behind `SCALED_SWEEPS_ENABLED` (AW1, AW2, AW4) and `RESUME_SWEEPS_ENABLED` (AW3, with the tables it cleans).

### 9.11 Code changes (whole sub-domain)

| # | Change | Decisions |
| --- | --- | --- |
| AWC1 | Migration: the upkeep function's lead time, one detach per transaction, `broadcast_recipients` added | AW1, AW2, AW4 |
| AWC2 | The default-part gauge and alert; the runbook step | AW1 |
| AWC3 | The clean-up registrations for the four new removals | AW3 |
| AWC4 | Tests: upkeep after a simulated 20-day outage leaves no default rows; a detach under insert load (no insert waits longer than one detach); each clean-up removes only expired rows | all |

### 9.12 Nested sub-domains

None.
