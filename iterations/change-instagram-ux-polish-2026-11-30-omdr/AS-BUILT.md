# change-instagram-ux-polish-2026-11-30-omdr — as built

Baseline: none · KICKOFF.md approved 2026-11-30 ([U-D20](plans/decisions.md)) · built under the user's go (2026-11-30):
every row runs on, each reviewed at Close; commits stay local until the freeze ([U-D1](plans/decisions.md)).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | § 1 Month-limit copy, MLC1–MLC3: route 75's month refusal and route 32's `month_limit_reached` item name `resets_on`; route 32's `409 automation_not_ready` gains a top-level `resets_on`; the field notes corrected | As planned. MLC1: `buildPlanRefusal` (`billing/sub-domains/entitlement/entitlement-refusal.util.ts`) passes `{ resets_on }` to `errors:messageMonthLimitReached`. MLC2: `AutomationMonthLimitPort` (`automation.types.ts`) is now `readMonthLimitReached` (the month count's existing read); go-live's item carries `messageParams: { resets_on }` and the refusal `withFields(monthLimitRefusalFields(problems))` (`automation.service.ts`) — `resets_on` only when that item is listed. Copy `en` then `es`, both keys, exactly as ML2/ML3. MLC3: the two field notes (`entitlement-refusal.util.ts`, `app.error.ts` `APP_ERROR_FIELD_KINDS`), the mirror row in `docs/reference/api/response-codes.md`, and routes 75 and 32's OpenAPI descriptions | none from routes-final. Left open there and decided here: (1) the top-level `resets_on` is taken from the listed item's own params, so the two never differ; (2) the container wiring needs no edit — `createAppContainer` already passes `messageMonthCountService`, which has `readMonthLimitReached`; only the port type changed | (1) one source for the date; (2) reuse before create | [U-D11](plans/decisions.md), [U-D14](plans/decisions.md) | `3a3e0dde` (local) | 2026-11-30 · user (go / goal) · 496950c8 |
| R2 | § 2 Instagram insight, ISC1–ISC5: Meta's insights refusal recorded on the account (WC-1), route 153 then says reconnect (shape unchanged), both reconnect writes clear the account's list, the hourly sweep skips a refused account (WC-2), the account's missed days filled inside its daily task (WC-3) | As planned. ISC1: `ChannelAccountService.recordFeaturePermissionRefused` (feature → `CHANNEL_FEATURES[feature].permission`, one unit) over `ChannelAccountRepository.recordPermissionRefused` — one guarded `UPDATE` of the live account: `scopes = array_remove(coalesce(scopes, <its connection's scopes>), permission)`, `scopes_read_at = now()`, only `WHERE scopes IS NULL OR permission = ANY(scopes)`; the snapshot's post-read and account-read refusals call it in the task's database slot (`InstagramInsightSnapshotServices` picks it), outcome still `skipped · permission_not_granted`; code 190 still `markAccountBroken`. IS2: no change to the read; route 153's OpenAPI description names the refusal and the reconnect (K1). ISC2: `upsertConnected` and `attachToConnection` set `scopes`, `scopes_read_at` to null; both schema notes rewritten (`channel-account.schema.ts`). ISC3: `listConnectedForInsightSnapshotSweep` joins the account's connection and requires `'instagram_manage_insights' = ANY(coalesce(account.scopes, connection.scopes))`. ISC4: after `storeSnapshots`, `catchUpMissedDays` — `InstagramInsightService.listAccountMissedDays` (repository `listOrganizationDayBounds`, `listAccountSnapshotDates`, `findOldestAccountSnapshotDate`) gives the window's holes later than the oldest account snapshot; each day: `readUsagePercent` ≥ `INSTAGRAM_INSIGHT_CATCH_UP_USAGE_STOP_PERCENT` (80) → stop, then `readAccountInsights` with the day's `since`/`until`, empty answer → nothing stored, else `recordSnapshot` (account, `demographics` null) in its own unit; `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 7`; the handler's and the result's notes rewritten ("a day still missing is a gap" gone). Overviews `instagram-insight.overview.md`, `channel-account.overview.md` | none from routes-final. Left open there and decided here: (1) a refusal on the catch-up's own account read is recorded too, a 190 there breaks the account, Meta down / busy / a refused metric stops the catch-up — the day's rows stay stored; (2) the missed days are read oldest first; (3) the window and each day's bounds come from SQL in the organization's time zone (days 1–7 back, a clock-change day keeps its length); the oldest-day read is an index-ordered `LIMIT 1` with no `snapshot_date` bound (it is the account's oldest), the window's stored-day read names `snapshot_date` (pruned); (4) the 80 % line is the missed-comment look's constant (`INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT`, K5) read through `readUsagePercent`, before every catch-up day; (5) the `taken` result gains `filledDayCount`; logs `app.instagram_insight.permission_refused` (`isRecorded`) and `…catch_up_stopped` (reason, day, count) — ids only; (6) the refusal write is generic by feature (a feature without a permission writes nothing) and skips a revoked account; (7) the `scopes_read_at` note reads "when the account's permissions were last learned (…)" — § 2.3's "when Meepzo last learned" without the product name, which the project-identity gate refuses in source | (1) WC-1 says "on the account read or a post read", and the catch-up is an account read; (2) the day leaving the window soonest gets its try first; (3) K4, one source of the organization's day; (4) reuse before create; (5) the outcome log shows the fill; (6) one guarded write per refusal; (7) `tool:generate-project-identity --check` | [U-D7](plans/decisions.md), [U-D8](plans/decisions.md), [U-D15](plans/decisions.md) | `dc50443e` (local) | 2026-11-30 · user (go / goal) · 496950c8 |
| R3 | § 3 Instagram mention, MNC1–MNC5: the writer's Instagram user id read on both mention reads, with it her one contact through the seam kind `mention` (no chat window) and the run under today's rules; `came_in_via` by her first run only (U-D19); the text repair (WC-4) — `text_reread_count` 0–3, `next_text_read_at` due +15 min, +2 h, +24 h, ≥ 80 % usage postpones uncounted, within the 90-day keep, only while sending is on, lowest priority — with its forward migration, checks, due index and back-fill; the contact erase clears the due read | As planned. MNC1: `readInstagramMentionedMedia` asks `…media_type,owner{id}}`, `readInstagramMentionedComment` `…timestamp,from{id,username}}`; `InstagramMentionGraphText.authorInstagramUserId` (digits by `INSTAGRAM_ID_REGEX`, else `null`); the own-mention check by id, else username (`isOwnMention`). MNC2: `ChannelInboundEventKind` + `mention` (`app.channel-ports.ts`); `recordInboundContactEvent` takes it as a comment-type interaction (last-message time, no window) with no comment count, no story activity, no first message; `takeInMention` — with the id: `lockInboundContact` → mark → `recordInboundContactEvent` (kind `mention`) → the mention with `mentioned_by_instagram_user_id` → `startMentionRun` as before; without: the username link as before; a new contact's profile read after the commit (`enqueueNewContactProfileRead`, shared with the comment path), `new_contacts` +1 in the commit (the seam's existing port). MNC3: migrations `20261130035930_app_instagram_mentions_text_reread.sql` (the two columns on the split parent, the back-fill `next_text_read_at = now() WHERE NOT is_text_read` inside NO FORCE / FORCE RLS, `idx_instagram_mentions_text_reread_due`) and `20261130035931_app_instagram_mentions_text_reread_checks.sql` (`chk_instagram_mentions_text_reread_count`, `chk_instagram_mentions_text_reread_due`); schema, constants (`INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT = 3`, `…_AFTER_MINUTES = [15, 120, 1440]`, `…_HOLD_MINUTES = 15`); repository `listTextRereadsDue` (retention handle), `claimTextRereads` (`FOR UPDATE SKIP LOCKED`, the missed-comment claim's CTE), `findTextReread`, `saveTextReread`, `countTextRereadMiss`, `moveTextReread`; service `recordMention` sets the first due time, `findDueTextReread`, `recordTextReread`, `moveTextReread`; `instagram-mention/workers/instagram-mention-text-reread.processor.ts` (+ `.constants.ts`) — the duty `runInstagramMentionTextRereadDuty` (`runDueDateQueue`) in `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.MENTION_TEXT_REREAD` (scheduler `instagram-repair-mention-text-reread`, every minute, ungated, off unless `SENDING_ENABLED`) and the task `createInstagramMentionTextRereadTaskHandler` registered in `createInstagramIntakeTaskHandlers` (`app.container.ts`), priority `INSTAGRAM_INSIGHT_SNAPSHOT_PRIORITY`, usage line `INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT` (80). MNC4: `eraseContactMentions` sets `next_text_read_at = NULL` too. Repair concurrency 23 → 24; the D39 registry gains `mention-text-reread` → `repair-mention-text-reread`; the worker registry's plan gates declare the task `open: READ` and the duty `open: FAN_OUT`. Docs: the mention and sending overviews, `queue.overview.md`, `workers-and-events.md`, `queue-and-worker-rules.md`, `observability.md`, `resource-limits.md`, `data-lifecycle-deletion.md` | none from routes-final. Left open there and decided here: (1) the duty's job name is `repair-mention-text-reread` — MN4's `mention-text-reread` with the repair duties' `repair-` prefix (the scheduler test lists the duties by it); the `instagram-tasks` task is `mention-text-reread`; (2) each read is due its step after the mention but at least the gap between two steps from now (`greatest(mentioned_at + step, now() + gap)`), so a late or back-filled read keeps the spacing; every due time past the 90-day keep is `NULL`; (3) the claim holds a row 15 minutes (the usage hold) — a lost task brings it due again; job id `mention-text-reread-<igmn_…>-<count>-<due minute>`; (4) every unanswered read counts — Meta down, busy, the circuit open, a refusal — only the ≥ 80 % usage hold does not; 190 breaks the account and gives up uncounted; an account in `error` / `revoked` or without a token gives up; (5) every repair write is guarded by the try it was handed (count, unread, still due), so an erase in between or a repeat task writes nothing; (6) the task reads the account with `findWebhookProcessingAccount` (the intake's read) and links her contact by id with `lockInboundContact` (the lock order's first lock), else by username; (7) a re-read whose writer turns out to be the account itself fills the row (it is stored already; the intake still skips it); (8) the comment read's username falls back to `from.username`; (9) with the id, a repeat delivery of the same mention touches her contact's last-message time again before the once-only insert finds the row (the lock order puts the contact first) | (1) the scheduler's `repair-` filter; (2) WC-4's "after intake" plus MN6's back-fill, which would otherwise read three times in three minutes; (3) the missed-comment sweep's pattern (K4); (4) MN4 counts only the usage hold out; (5) MN7 with no new lock; (6) reuse before create; (7) no delete path for one row; (8) the same writer; (9) WH26's lock order | [U-D9](plans/decisions.md), [U-D12](plans/decisions.md), [U-D16](plans/decisions.md), [U-D19](plans/decisions.md) | `0e6444c5` (local); follow-ups `50b9edb9` (U-D21–U-D23), `132ee87f` (U-D24) | 2026-11-30 · user (go / goal) · 496950c8 |
| R4 | § 4 Instagram comment, CMC1–CMC5: route 176 keeps a reply Meta did not answer as unconfirmed (CM1) and refuses a second one meanwhile (`409 instagram_comment_reply_unconfirmed`, CM4); `unconfirmed` derived, not stored (CM2); route 175 shows `unconfirmed_reply` and filters `answered=unconfirmed` (CM5); the settle (WC-5) — up to 3 replies reads at +2, +6, +15 min, a Meta failure uncounted, 1-hour cap, found → team, never re-sends (CM3) — with its forward migrations; the contact erase clears it (CM6) | As planned. CMC1: `write()` in `instagram-comment.service.ts` refuses a reply on a comment with `unconfirmed_reply_at` set before the token and pace reads (`instagramCommentReplyUnconfirmedError`, i18n `instagramCommentReplyUnconfirmed` `en` then `es`); on `maybe` `keepUnconfirmedReply` — one guarded `saveUnconfirmedReply` (text, `now()`, the user, count 0, due `now() + 2 min`, only on a live comment with no unconfirmed reply) and the comment read back; a database failure logged (`app.instagram_comment.reply_unconfirmed_save_failed`, ids only) and answered as before; route 176's OpenAPI description. CMC2: migrations `20261130050000_app_instagram_comments_unconfirmed_reply.sql` (the five columns on the split parent, `instagram_comments_unconfirmed_reply_by_user_fk` `ON DELETE SET NULL`, `idx_instagram_comments_unconfirmed_reply_by_user`, `idx_instagram_comments_reply_check_due`) and `20261130050001_app_instagram_comments_unconfirmed_reply_checks.sql` (`chk_instagram_comments_unconfirmed`, `…_unconfirmed_text`, `…_reply_check_count`); schema, the view row's new columns, `answeredCondition` (`unconfirmed` = `unconfirmed_reply_at` set; `none` / `automation` / `team` require it unset); serializer precedence `unconfirmed` › `team` › `automation` › `none` and `unconfirmed_reply: { text, at } \| null`; `INSTAGRAM_COMMENT_ANSWERED_BY` + `unconfirmed`; the response schema (`tooling/openapi/response-map/schemas/app.ts`) and route 175's description. CMC3: `listInstagramCommentReplies` (`meta-graph.client.ts`, `GET /{comment_id}/replies?fields=id,text,timestamp,username,from&limit=50`); `instagram-comment/workers/instagram-comment-reply-settle.processor.ts` (+ `.constants.ts`) — the duty `runInstagramCommentReplySettleDuty` (`runDueDateQueue`) in `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES.COMMENT_REPLY_SETTLE` (scheduler `instagram-repair-comment-reply-settle`, every minute, ungated, off unless `SENDING_ENABLED`) and the task `createInstagramCommentReplySettleTaskHandler` registered in `createInstagramIntakeTaskHandlers` (`app.container.ts`), priority `INSTAGRAM_INTAKE_LOW_PRIORITY`; repository `listReplyChecksDue` (retention handle), `claimReplyChecks`, `findReplyCheck`, `settleReplyFound`, `countReplyCheckMiss`, `moveReplyCheck`, `clearReplyCheck`; service `findDueReplyCheck`, `recordReplyCheck`; constants `INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT = 3`, `…_AFTER_MINUTES = [2, 6, 15]`, `…_RETRY_MINUTES = 5`, `…_CAP_MINUTES = 60`, `INSTAGRAM_COMMENT_REPLY_MATCH_EARLY_MINUTES = 5`, `INSTAGRAM_COMMENT_REPLY_CHECK_MAX_PAGES = 4`. CMC4: `eraseContactComments` clears the five columns (`UNCONFIRMED_REPLY_CLEARED`); the user purge's SET NULL is the new key. Repair concurrency 24 → 25; the D39 registry gains `comment-reply-settle` → `repair-comment-reply-settle`; the worker registry's plan gates declare the task `open: READ` and the duty `open: FAN_OUT`; the scheduler test 72 jobs, 109 queue closes. Docs: the comment and sending overviews, `queue.overview.md`, `workers-and-events.md`, `queue-and-worker-rules.md`, `observability.md`, `resource-limits.md`, `data-lifecycle-deletion.md`, `response-codes.md` (the new reason), the dbml and the structure tree | none from routes-final. Left open there and decided here: (1) the duty's job name is `repair-comment-reply-settle` (CM3's `comment-reply-settle` with the repair duties' `repair-` prefix, as R3); the task is `comment-reply-settle`, job id `comment-reply-settle-<igco_…>-<count>-<due minute>`; (2) the claim holds a row 5 minutes (CM3's retry) and clears — settles as not found, no read — a reply sent an hour or more ago, so a lost task, a gone account or a gone organization never keeps a comment `unconfirmed` past the hour; (3) the 1-hour cap bounds every next read, counted or not: a next read due after `unconfirmed_reply_at + 60 min` clears instead; a "not found" next read is `greatest(unconfirmed_reply_at + step, now())`; (4) a read looks through up to 4 pages of 50 replies; a match needs a readable Meta time (`replied_at` is Meta's); the writer is the account by `from.id`, else by username (`username` or `from.username`, case-insensitive) against the account's stored username; the text compared trimmed; (5) Meta's answer is read with the send error groups (`classifyInstagramSendError`, channel `comment_reply`): `login_expired` breaks the connection (`markConnectionBroken`) and clears; `comment_gone` marks the comment deleted and clears; route 176's 503 groups (now exported as `INSTAGRAM_COMMENT_META_UNAVAILABLE_GROUPS`) are "not read"; every other refusal — `account_not_shared` included (only 190 breaks, K5) — counts as not found (CMQ1); (6) the pace check is the senders' `readSendPace` `wait` (CM3, § 4.10), not the 80 % background line — a person waits on it; (7) an account that cannot send (error, revoked, no token) gives the read up and clears; (8) every settle write is guarded by the try (count) and the reply's send time (matched within its millisecond), so a contact erase, a delete or a repeat task writes nothing; every clear resets `reply_check_count` to 0; (9) route 176's maybe answer stays `changed: false` (no audit entry, as built); (10) a delete (route 179) and every "gone" mark clear the unconfirmed reply with the row (CM4); (11) the `409` is checked before the token and pace reads, after the comment read — a new key's second reply never reaches Meta | (1) the scheduler's `repair-` filter, R3's pattern; (2) CM3's "never later than 1 hour" without a sweep of its own; (3) the same; (4) CM3's match rule, a bounded read; (5) reuse before create, CMQ1's default; (6) CM3 names the pace at `wait`; (7) R3's not-connected rule; (8) R3's guard (MN7); (9) as built; (10) CM4; (11) CM4 "before any Meta call" | [U-D10](plans/decisions.md), [U-D17](plans/decisions.md) | `c5093bed` (local) | 2026-11-30 · user (go / goal) · 496950c8 |
| R5 | § 5 Instagram media — paced live reads, MDC1–MDC2: routes 13, 14 and 181 record Meta usage and wait on the pace (`503 instagram_unavailable` + `Retry-After`, no Meta call); a failing usage read fails open | As planned. MDC1: `InstagramMediaUsagePort` (`instagram-media.types.ts`, a `Pick` of `ChannelConnectionUsageService` — `readConnectionUsage`, `buildUsageRecorder`) is the media service's fourth constructor port, wired in `createInstagramMediaAndErasureServices` with `sending.channelConnectionUsageService` (MD4). `readLivePage` now runs `assertPaceAllowsRead` — the one usage read over the account's Instagram user id and its business id, `wait` → `instagramUnavailableError(seconds to waitUntil)` — then passes the connection's recorder to the three readers (MD2, MD3). OpenAPI descriptions of routes 13, 14 (`instagram-media.routes.ts`) and 181 (`instagram-mention.routes.ts`, description text only) name the pace wait and the usage record. Overview `instagram-media.overview.md` updated | none from routes-final. Left open there and decided here: (1) the pace check runs after the reconnect and configuration checks, right before the call — a connection with no public id (gone) reads no pace and gets no recorder, as `readSendPace` reads `normal`; (2) `Retry-After` = `ceil` seconds to Meta's time, at least 1, else the outage window — the comment writes' arithmetic; (3) the fail-open log is `warn` with the connection's public id and the error's name only (K6); (4) the test stub for suites that never read live, `createIdleInstagramMediaUsagePort`, lives in the existing `instagram-account/__tests__/factories/instagram-account.factory.ts` | (1) the senders' semantics; (2) one wait answer for one wait; (3) no text in logs; (4) reuse before create | [U-D13](plans/decisions.md), [U-D18](plans/decisions.md) | `59e2acbe` (local) | 2026-11-30 · user (go / goal) · 496950c8 |
| R6 | Acceptance and close — every BRIEF criterion, the frontend route map, pending and deferred | `plans/acceptance.md` (23 pass, 10 partial on owner tests NO1 / EO1 / CMQ1), `plans/frontend-route-map.md` (`--check` passes), `plans/pending-and-deferred.md`, the Summary and Standing deviations | none | — | — | `8e426400` | 2026-11-30 · user (go / goal) · 496950c8 |

### R1 verification

- `pnpm exec vitest run` broadcast integration + automation integration + `entitlement-refusal.util.unit` + `broadcast.service.unit` → 4 files, 68 tests passed. New: route 75 in calendar counting (`resets_on` the next 1st, `en` and `es` detail naming it) and billing-period counting (a period anchored on the 15th — `resets_on` the period's end, the detail naming it); route 32 the same pair (item message and top-level `resets_on`, `en` and `es`); the existing route 75 limit test asserts the new detail.
- Existing tests of everything touched: `src/tests/global` + automation, broadcast and entitlement unit dirs → 62 files, 357 tests passed; `instagram-month-limit.e2e` + `entitlements.integration` → 2 files, 10 passed; `error-handler.middleware.unit` + `app.error.unit` → passed.
- `pnpm validate` green (Biome, typecheck, markdown lint); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in sync (no route added — K1).
- Acceptance: BRIEF-1, AC-1.1 (route 75, both modes), AC-1.2 (route 32 item + field), AC-1.3 (`es` rendered on both).
- Follow-up (outside R1's routes, not changed): other notes still say `resets_on` is "the 1st of next month" — route 64's description (`instagram-sending.routes.ts`), `GET /billing/entitlements`' description and `entitlement.types.ts`, `message-month-count.repository.ts`'s `resetsOn` note. Corrected at Close prep (R6, description and comment text only — see Summary).

### R2 verification

- New: `instagram-insight-snapshot.integration.test.ts` (6 tests, the app container's services, fake Meta reads, nock
  login) — AC-2.1 the refusal recorded once (the list = the connection's minus the permission, `scopes_read_at` set; a
  repeat returns `false` and leaves `scopes_read_at`; the next task makes no Meta call) and route 153's `insights`
  `{ is_allowed: false, permission_not_granted, instagram_manage_insights, fix: reconnect }`, `scopes_source: account`;
  AC-2.2 the real sweep (`runInstagramInsightSnapshotSweepJob`) lists and tasks only the granted account; AC-2.3 a
  reconnect (routes 40, 2) without the permission → `scopes` null, still reconnect; with it → allowed; AC-2.4 a 190
  breaks the account (`error`, no refusal written) and another organization's account keeps `scopes` null; AC-3.1–3.3
  the holes 7, 6, 5, 3 and 2 days back read after yesterday, oldest first, day 3's empty answer stores nothing, days
  before the window and before the first snapshot never read, a second task the same day `already_taken`, route 185's
  series shows the filled day and not the empty one; no first snapshot → no past read.
- Unit `instagram-insight-snapshot.processor.unit.test.ts` (17): the refusal recorded on a post read and on the account
  read, 190 → broken without a refusal, the catch-up's order, bounds, no posts / audience, the empty day, the 80 % stop,
  no read without a hole, a refusal / 190 / outage ending the catch-up with the day's rows kept. DB unit
  `instagram-insight.schema.db.unit.test.ts` (7): the sweep's permission filter (the account's list over the
  connection's), the window's bounds, stored days and oldest day. `channel-account.integration.test.ts`: a pick bringing
  the row back clears `scopes` / `scopes_read_at`.
- Existing tests of everything touched: `instagram-account` (insight, media, comment, mention, settings …),
  `channel-account`, `channel-connection`, `src/tests/global`, the reconnect-flow e2e and the webhook worker unit → 122
  files, 1228 of 1229 passed; the one failure is R5's route 181 usage-record assertion
  (`instagram-media.integration.test.ts:692`), which passes alone and in a 10-file run (93 tests) — a load-timing flake
  of the usage write, outside R2's code (open for Close).
- App role (`pnpm test:rls-role` with the insight and channel-account integration dirs and the reconnect-flow e2e) →
  5 files, 51 tests passed.
- `pnpm validate` green (the two Biome notes are `createAppContainer`'s length and an analytics `useTemplate` info, both
  there before); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated (route 153's description); `pnpm
  routes:catalog:check` in sync (no route added — K1). No migration (§ 2.3).
- Acceptance: BRIEF-2 (AC-2.1–AC-2.4), BRIEF-3 (AC-3.1–AC-3.3). ISQ1 (owner test NO1, a past day's read) stays open —
  built as "yes"; `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 1` turns the catch-up off.
- For Close: after a refusal routes 185–187 answer empty data with `insights_status: permission_not_granted` (their
  existing feature check, unchanged by § 2) — the stored numbers are hidden until a reconnect grants the permission.

### R3 verification

- New: `instagram-mention-text-reread.db.unit.test.ts` (10, the real table, duty and task with fake Meta reads) — the
  two CHECKs; the duty claims every due mention across two organizations once, holds it 15 min and hands it its read
  (a not-due row left; off without `SENDING_ENABLED`; a second round finds nothing); a read fills the text, writer and
  id and links an existing contact by id with no contact created and no run (AC-5.1); a new person's read creates no
  contact (MN5); three misses counted, due +2 h then +24 h after the mention, then given up; a late read keeps the gap
  from now; 80 % usage moves it 15 min uncounted, no call (AC-5.2); 190 breaks the account and gives up, a broken
  account gives up with no call; the contact erase after the hand-off leaves the row unread and not due (MN7); the
  migration's back-fill statement makes unread rows due and leaves read ones (MN6, AC-5.3).
  `instagram-webhook-intake.processor.db.unit.test.ts` + 3 (the real run engine) — two comment mentions of one new
  person taken in by two jobs at once → one contact (`instagram_user_id` = the writer, no chat window), both rows
  linked with the id, her `mention` run started, `came_in_via = 'mention'` by that run, one profile read (AC-4.1,
  AC-4.3); a caption mention from a new person → her contact, no run, `came_in_via` empty (AC-4.2, AC-4.3); no id →
  no contact, no run, first read due +15 min (AC-4.2). Intake unit + 3 (the lock → mark → seam order, kind `mention`,
  the profile read; a caption mention reaching the engine; the own-mention check by id). Contract
  `meta-graph.contract.test.ts`: both reads ask the writer's fields and map `authorInstagramUserId`.
- Existing tests of everything touched: the mention, instagram-webhook and contact sub-domains, the repair worker
  unit, the Meta contract, `src/tests/security/rls`, `src/tests/global`, `src/tests/unit/infrastructure/queue`,
  `src/domains/app/__tests__/unit`, `src/tests/integration/database` → 153 files, 1516 of 1518 passed; the two
  failures: the plan-gate registry missing the two new jobs (fixed, `src/tests/global` + queue unit then 43 files,
  210 passed) and `app-query-plans.db.unit` A6 (the 7-day run expiry's plan, outside R3), which passes alone — a load
  flake.
- App role (`pnpm test:rls-role` with the mention, instagram-webhook and contact integration dirs) → 4 files, 152
  passed.
- `pnpm validate` green (the one Biome warning is `createAppContainer`'s length, there before); `pnpm tsdoc:check`
  0/0; `pnpm db:migrate:lint` 0 violations (199 files); `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in
  sync (no route changed — route 180's contract unchanged); `pnpm tool:project-structure-tree:check` in sync.
- Acceptance: BRIEF-4 (AC-4.1–AC-4.3), BRIEF-5 (AC-5.1–AC-5.3). MNQ1 / MNQ3 (owner test EO1 — the writer's id on
  both reads, the same id the comment path keys by) stay open, built as "yes": a read without the id stores the
  mention as before.
- For Close: (1) a mention's writer erased before her mention event is taken in is made a contact afresh — the
  comment path's `erased` skip (WH6, `findContactErasedAt`, `SCALED_SWEEPS_ENABLED`) is not applied to mentions
  (routes-final names only the lock, the mark and the seam); (2) an unread mention with no link and no username (the
  intake read failed, so no writer is known) is not found by the contact erase, so a later re-read may fill an erased
  person's text on it; (3) the repair task skips a mention whose organization is no longer live
  (`findWebhookProcessingAccount` answers none) — it is listed again after each 15-minute hold until its part is
  dropped.

### R3 follow-ups (U-D21–U-D24)

Built after R4 under the user's /goal, on the three R3 "For Close" points ([U-D21](plans/decisions.md)–[U-D23](plans/decisions.md),
AMBER); commit `50b9edb9` (`fix(app): ux-polish R3 follow-ups — U-D21–U-D23`, local); U-D24 `132ee87f`.

- **U-D21** — `takeInMention` (`instagram-webhook-intake.processor.ts`): with the writer's id, under her lock and
  after the mark, `isMentionWriterErased` applies the comment and message path's `erased` rule (WH6,
  `readLockedSkipReason`): only with `SCALED_SWEEPS_ENABLED` (the flag that writes the marker), her erase marker
  (`findContactErasedAt`, the same helper) later than the mention's time (`occurred_at`, else `created_at`) → no
  contact (`recordInboundContactEvent` not called), no run, no profile read; the event `processed`, the mention still
  stored with `contact_id` null. Logged `isWriterErased` on `app.instagram_webhook.mention_taken_in`. Decided here:
  the mention keeps what Meta read — text, username, writer id — as every unlinked mention does (U-D21 names only
  the contact); open for Close whether an erased writer's mention should be stored without them (the contact erase
  already ran, so nothing empties it later) — **superseded by U-D24** below.
- **U-D22** — the text re-read task (`instagram-mention-text-reread.processor.ts`): after Meta's answer, when it
  names a writer and the same rule holds (flag on, her marker later than `mentioned_at`), the read is given up
  (`next_text_read_at` NULL, not counted) and nothing is stored — outcome `given_up · writer_erased`. The task's
  services gain `instagramWebhookEventService.findContactErasedAt` (wired in `createInstagramIntakeTaskHandlers`).
- **U-D23** — the same task: when `findWebhookProcessingAccount` answers none (the organization deleted, or the
  account gone), `giveUpTextRereadOfGoneAccount` clears the next read by the mention's public id inside the job's
  organization (`InstagramMentionRepository.giveUpTextRereadByPublicId` — the organization's id read by its public
  id, as the policy does; guarded by the try) — outcome `given_up · not_live`; it is never listed again.
- **U-D24** (R4 open point 4, decided after these three) — `takeInMention`: the same check (`isMentionWriterErased`,
  under her lock) now runs **before** the mark, and a writer erased after the mention skips the event whole —
  `markEventSkipped` with the existing skip reason `erased` (in `INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS`,
  `INSTAGRAM_WEBHOOK_EVENT_FINAL_SKIP_REASONS` and `chk_instagram_webhook_events_skip_reason` since
  fix-dm-engine-hardening — no migration), its masked payload kept as every skip's; no mention row, no contact, no
  run, no profile read — nothing of hers is stored after her erase. Logged `app.instagram_webhook.event_skipped`
  (`skipReason: erased`), as `skipClaimedEvent` does; the `isWriterErased` log field is gone. The mention's db unit
  test now expects the event `skipped · erased` and no mention row. Overviews `instagram-mention.overview.md` (stored
  once; the trigger) and `instagram-webhook.overview.md` (WH6). Commit `132ee87f` (`fix(app): ux-polish — an erased
  writer's mention is skipped (U-D24)`). Verification: the intake unit + db suites → 2 files, 63 passed; the mention and
  instagram-webhook sub-domains + `src/tests/global` → 74 files, 725 passed; app role (`pnpm test:rls-role` with the
  mention and instagram-webhook integration dirs) → 3 files, 91 passed; `pnpm validate` green (the two Biome notes
  there before); `pnpm tsdoc:check` 0/0; no migration, no route change.
- Tests: `instagram-webhook-intake.processor.db.unit.test.ts` + 1 (a comment mention of an erased writer: processed,
  stored without a contact, no live contact made afresh, no run, no profile read); `instagram-mention-text-reread.db.unit.test.ts`
  + 2 (an erased writer's re-read gives up with no text, writer or contact stored; a deleted organization's mention
  given up with no Meta call and never listed again) → 12 passed.
- Existing tests of everything touched: the mention and instagram-webhook sub-domains, `src/tests/global`,
  `src/domains/app/__tests__/unit` → 82 files, 783 passed; app role (`pnpm test:rls-role` with the mention and
  instagram-webhook integration dirs) → 3 files, 91 passed.
- `pnpm validate` green; `pnpm tsdoc:check` 0/0; no migration, no route change (`pnpm routes:catalog:check` in sync).
- R3's "For Close" (1) and (3) are resolved by these (U-D24 closes U-D21's own open point); (2) — an unread mention with no link and no username is not
  found by the contact erase — stays open (U-D22 now keeps a later re-read from filling an erased writer's text when
  Meta names her id).

### R4 verification

- New: `instagram-comment-reply-settle.db.unit.test.ts` (12, the real table, duty and task with a fake replies read)
  — the three CHECKs; the duty claims every due comment across two organizations once, holds it 5 min, clears a reply
  an hour old without a read, leaves a not-due row, is off without `SENDING_ENABLED`, a second round finds nothing;
  found → `team` with Meta's time and the sender, only the account's reply with the same text (trimmed) counting, by
  username on a later page when Meta names no id; not found ×3 → due +6 then +15 min after the reply, then back to
  `none` (an older reply of the same text not counting); a second reply to a team-answered comment settles back to
  `team` as it was; a refused read counts (CMQ1); Meta down and the pace at `wait` → 5 min on, uncounted, cleared past
  the hour; gone → deleted; 190 → the connection breaks and the reply clears; an account that cannot send gives up
  with no call; the contact erase after the hand-off leaves nothing to write (CM6); the user purge empties the sender
  and a later find settles to `team` with no replier (AC-6.3). `instagram-comment.integration.test.ts` + 1, 1
  rewritten — route 176 with Meta silent answers `200 unconfirmed` (`unconfirmed_reply`), the stored state `none`, the
  first read due +2 min, the same key replays the first `200`, a new key `409 instagram_comment_reply_unconfirmed`
  (the `en` detail) with no Meta call, hide unaffected, route 175's `answered=unconfirmed` lists it and `answered=none`
  does not, a delete clears it (AC-6.1, AC-6.2, AC-6.4); an unconfirmed second reply on a team-answered comment lists
  `unconfirmed` and leaves `answered=team`; a bad `answered` `400`. Service unit + 2, 2 changed (the unconfirmed
  save, its failure answered as before, the `409` before Meta, a delete / gone mark clearing it). Serializer unit +
  1 (the precedence, `unconfirmed_reply`). Contract `meta-graph.contract.test.ts` + 1 (the replies read's fields, its
  cursor, an answer without `data`) → 41 passed.
- Existing tests of everything touched: the comment sub-domain, the repair worker unit, the month-wake unit,
  `src/tests/unit/infrastructure/queue`, `src/tests/global`, `src/tests/security/rls`, `src/domains/app/__tests__/unit`,
  `src/tests/integration/database` → 113 files, 793 passed; the contact sub-domain (the erase) → 13 files, 237 passed.
- App role (`pnpm test:rls-role` with the comment and contact integration dirs) → 2 files, 77 passed.
- `pnpm validate` green (the one Biome warning is `createAppContainer`'s length, there before); `pnpm tsdoc:check`
  0/0; `pnpm db:migrate:lint` 0 violations (201 files); `pnpm docs:all` regenerated (routes 175, 176, the response
  schema); `pnpm routes:catalog:check` in sync (no route added — K1); `pnpm tool:generate-dbdiagram` and
  `pnpm tool:project-structure-tree` regenerated.
- Acceptance: BRIEF-6 (AC-6.1–AC-6.4). CMQ1 (the replies read lists the account's own reply with `from` and `text`,
  unverified, the D64 class) stays open — built as "yes"; a refused read counts as not found.
- For Close: (1) two replies with two new keys sent at the same moment both pass the `409` check before either is
  kept unconfirmed — the guarded save keeps the first, the second may reach Meta (the window is one request's Meta
  call; routes-final names no lock); (2) AC-6.3's "sent" / "failed" read as `team` / the earlier state (CM2, no stored
  `failed`).

### R5 verification

- `pnpm exec vitest run` the `instagram-media` sub-domain (unit + integration) + the `instagram-mention` sub-domain → 8 files, 115 tests passed. New integration (routes 13, 14, 181 each): Meta's `x-business-use-case-usage` header at 96 % is stored on the connection's usage row, the next page answers `503 instagram_unavailable` with `Retry-After` ≤ 300 s (Meta's 5 minutes) and nock sees no call; a `slow` 85 % still reads; another organization's account `404 channel_account_not_found` without a Meta call. New unit: the pace read's asset ids, the recorder passed and fed, a `wait` with and without Meta's time, the fail-open read (AC-7.3), a gone connection.
- Existing tests of everything touched: the media, mention, webhook hygiene / intake and sending-watch database suites, `src/domains/app/__tests__/unit`, the channel-connection suites and `src/tests/global` → 81 files, 659 tests passed (final code state).
- `pnpm validate` green (the one Biome warning is `createAppContainer`'s length, there before this row); `pnpm tsdoc:check` 0/0; `pnpm docs:all` regenerated; `pnpm routes:catalog:check` in sync (no route added — K1).
- Acceptance: BRIEF-7, AC-7.1 (usage recorded on all three), AC-7.2 (wait → 503 + Retry-After, no call), AC-7.3 (fail open).

## Revisions to upcoming rows

- R4 (after R3): no scope change. Its settle (WC-5) follows R3's built shape — a duty in
  `INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES` over `runDueDateQueue` (`instagram-mention-text-reread.processor.ts` is the
  nearest example: retention listing, `FOR UPDATE SKIP LOCKED` claim with a hold, a task on `instagram-tasks` with a
  try-named job id, every write guarded by its try). Its mirrors move again: `INSTAGRAM_SENDING_REPAIR_CONCURRENCY`
  24 → 25, the scheduler unit test's counts (71 jobs, 108 queue closes) and duty list, the D39 recovery registry, the
  worker registry's plan gates, and the duty lists in `workers-and-events.md`, `observability.md`,
  `resource-limits.md` and `instagram-sending.overview.md`. R3 added no shared helper beyond the existing
  `runDueDateQueue`.

- R6 (after R4): no scope change. Close traces BRIEF-6 to the R4 verification above; CMQ1 stays an owner check
  (a refused replies read counts as not found, so a comment never stays `unconfirmed` past the hour).

## Summary

- Planned, not built (deferred — user OK): none. Every ROUTE row R1–R5 is built as planned (no difference from
  routes-final); R6 is the Close. What stays unverified with Meta is built as the plan's default and listed as owner
  tests — NO1 (ISQ1), EO1 (MNQ1, MNQ3), CMQ1 ([`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 1);
  the acceptance items resting on them are `partial` ([`plans/acceptance.md`](plans/acceptance.md): 23 pass, 10
  partial, 0 out-of-scope).
- Built, not planned: the R3 follow-ups decided after the rows under the user's /goal — **U-D21** (a mention's writer
  erased before intake gets no contact and no run, `50b9edb9`), **U-D22** (a re-read naming an erased writer gives up
  without storing, `50b9edb9`), **U-D23** (a re-read of a mention whose account or organization is gone gives up,
  `50b9edb9`) and **U-D24** (an erased writer's mention is skipped whole, `skipped · erased`, no row stored,
  `132ee87f`). At Close prep, the stale "the 1st of next month" notes outside R1's routes were corrected (comment and
  description text only): route 64's description (`instagram-sending.routes.ts`), `GET /billing/entitlements`'
  description (`entitlement.routes.ts`), `entitlement.types.ts`, `message-month-count.repository.ts`'s
  `MessageMonthCountRead` notes and the two OpenAPI response-schema notes (`responses-builder.ts`,
  `response-map/schemas/billing.ts`). The rows' own build-time choices are in each row's Difference column.
- Follow-ups for the next iteration: the concurrent two-key reply race on route 176 (a per-comment lock); an unread
  mention with no link and no username that the contact erase cannot find; the flaky usage-record assertion of routes
  13 / 14 / 181 (wait for the row); `createAppContainer`'s length; the owner tests NO1, EO1 and CMQ1 — a failing one
  changes a Meta call or a default, not a route (K7). The frontend screens are meepzo-fe's
  ([`plans/frontend-route-map.md`](plans/frontend-route-map.md), [U-D4](plans/decisions.md)). Detail:
  [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md).

## Close — pre-merge review round one

`/be-pre-merge-review` round one on the built rows; the decisions U-D25–U-D29 are binding. One line per finding:
reviewer · severity · file · fix · decision · commit. Reviewers: `be-sql-design-reviewer` (incl. RLS) and
`be-production-hardening-reviewer` (incl. idempotency).

| # | Reviewer | Severity | File | Fix | Decision | Commit |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | be-production-hardening-reviewer | major | `instagram-comment.service.ts` `write()`, `instagram-comment.serializer.ts` `replyStateOf`, `instagram-comment.repository.ts` `answeredCondition` | the 1-hour cap enforced where read: the serializer derives `unconfirmed` (and `unconfirmed_reply`) only while `unconfirmed_reply_at` is less than `INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES` old (`openUnconfirmedReplyAt`); the `answered` filter's `unconfirmed` / `none` / `team` / `automation` read `unconfirmed_reply_at > now() - cap` (past it the earlier state); route 176 refuses `409` only within the cap — past it `settleExpiredUnconfirmedReply` clears the row in the request's unit (`clearExpiredUnconfirmedReply`, guarded by the reply's send time and the database's clock) and the reply proceeds; the database's clock has the last word (not yet past → still `409`). Tests: serializer (at 59:59.999 vs 60:00), service (settled then sent; DB not yet past → `409`), integration (lists as `none` / `team`, the filters, a new reply `200 team`, the columns cleared) | [U-D25](plans/decisions.md) | `a8efa038` (local) |
| 2 | be-sql-design-reviewer | major | `migrations/20261130035930_app_instagram_mentions_text_reread.sql`, `instagram-mention.repository.ts` `textRereadGuard` / `findTextReread` | the back-fill skips a row linked to an erased contact (`NOT EXISTS … contacts.deleted_at IS NOT NULL`) and, since it now reads `app.contacts` (FORCE RLS), brackets it with NO FORCE / FORCE too (`db:migrate:lint` caught it); `findTextReread` reads `is_contact_erased` and the task gives such a row up (`given_up · contact_erased`, no Meta call); every filling write's guard also requires the linked contact not erased. Tests (db unit): the back-fill leaves it, a due one is given up, a filling write after the erase is refused | [U-D26](plans/decisions.md) | `a8efa038` (local) |
| 3 | be-sql-design-reviewer | minor | the two R3 / R4 migrations, `instagram-mention.schema.ts`, `instagram-comment.schema.ts` | edited in place: `idx_instagram_mentions_text_reread_due` `(next_text_read_at, id)`, `idx_instagram_comments_reply_check_due` `(reply_check_at, id)` (partial `WHERE` kept; the schema mirrors match — `index-hygiene.integration.test.ts`); the user key after both index builds; both migration-safety reasons reworded (a build still scans every part; the parts are small). Local databases rebuilt (`pnpm db:migrate --reset`, the test template and worker clones dropped) | [U-D29](plans/decisions.md) | `a8efa038` (local) |
| 4 | be-sql-design-reviewer | minor | `channel-connection.repository.ts` `recordTokenCheck` (`channel-connection-token-check.processor.ts`) | when the token check replaces the connection's `scopes`, the same unit narrows every account of the connection whose own list is non-null to the intersection, in its order (`NULL` stays `NULL`). Test: integration (permission-missing list read → the connection's and the account's lists narrowed, the other account `NULL`) | [U-D27](plans/decisions.md) | `a8efa038` (local) |
| 5 | be-production-hardening-reviewer (idempotency) | minor | `instagram-comment-reply-settle.processor.ts`, `instagram-mention-text-reread.processor.ts` | duplicate tasks: each claim stores its hold end at millisecond precision and returns it; the task input carries it (`heldUntil`, ISO); `findDueReplyCheck` / `findDueTextReread`, `replyCheckGuard`, `textRereadGuard` and the U-D23 give-up match it, so only the latest claim's task reads and writes. Tests (db unit): the hold end carried exactly; of two claims' tasks only the later reads and writes | — (review fix, no new decision) | `a8efa038` (local) |
| 6 | be-production-hardening-reviewer | minor | `instagram-comment-reply-settle.processor.ts` `readSettleAnswer` | an account that cannot send (error, revoked, no token) is `not_read` — 5 minutes on, uncounted — and the 1-hour cap clears it; `given_up` stays for Meta's code 190 only. Test (db unit): moved on uncounted, then cleared past the cap, no Meta call | — (review fix) | `a8efa038` (local) |
| 7 | be-production-hardening-reviewer | minor | `instagram-insight-snapshot.processor.ts` `catchUpMissedDays` | the catch-up's body in try/catch: a failure logs `app.instagram_insight.catch_up_failed` (ids, `filledDayCount`, `errorName` only) and the task answers `taken` with the days filled so far. Test (unit): a store failing on the second missed day → `taken`, 1 filled, the third not read, no message in the log; a failing listing → `taken`, 0 | — (review fix) | `a8efa038` (local) |
| 8 | be-production-hardening-reviewer | nit | `instagram-media.service.ts`; `instagram-sending.overview.md`; `docs/reference/runtime/workers-and-events.md` | the fail-open log is `logger.warn({ organizationPublicId, channelConnectionPublicId, errorName }, 'app.instagram_media.live_read_usage_failed')` (unit test asserts it); the overview's "nineteen" every-minute jobs and concurrency 25; `workers-and-events.md`'s stale "twenty duties" → twenty-five, the list completed | — (review fix) | `a8efa038` (local) |
| 9 | be-production-hardening-reviewer | minor | `instagram-comment-reply-settle.processor.ts` (pace) | no code change: the settle keeps the senders' 95 % `wait` line, not the 80 % background line — a person waits on the reply's state; the reads are few and capped | [U-D28](plans/decisions.md) | — |
| 10 | be-sql-design-reviewer | minor | deploy | the deploy window's back-fill (mentions stored by the previous release between the migration and the rollout) — a deploy step with its SQL in [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 4 | — (deploy step) | docs |

U-D28: the settle keeps reading at the senders' 95 % `wait` line (no code change) — a person waits on the reply's
state, and its reads are few and capped at the hour.

Verification (`a8efa038`): the touched and cross-cutting suites (comment, mention, insight, media, channel-account,
channel-connection incl. the token check, webhook intake, the repair duties, `src/tests/unit/infrastructure/queue`
incl. the scheduler, `src/domains/app/__tests__/unit`, `src/tests/global`, `src/tests/security/rls`,
`src/tests/integration/database` incl. index-hygiene) → 195 files, 2016 of 2017 passed — the one failure is the known
A6 query-plan flake ([`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 2), 4 of 4 alone;
`pnpm test:rls-role` on the comment, mention, media, insight and channel-connection integration folders → 10 files,
178 passed; `pnpm validate` green (the one Biome warning is `createAppContainer`'s length, there before);
`pnpm tsdoc:check` 0/0; `pnpm db:migrate:lint` 0 violations (201 files); `pnpm docs:all` regenerated;
`pnpm routes:catalog:check` in sync. Local databases rebuilt after the in-place migration edits (`pnpm db:migrate
--reset`; the test template and its four worker clones dropped for the harness to recreate).

SonarQube at Close: 4 issues fixed in `c205a7c7` (local) — `pnpm sonar:scan` 0 issues / 0 hotspots.

## Close — gates

Run on `496950c8`, the final code (after the pre-merge review fixes `a8efa038`, the test fix `a6d5a3df` and the
SonarQube fixes `c205a7c7`):

| Gate | Result |
| --- | --- |
| `pnpm ci:local` (includes `pnpm validate`, `tsdoc:check`, the route and domain gates) | passed — 37 steps; 1,449 test files, 13,163 tests, 0 failed |
| `pnpm test:rls-role` | passed — 232 files, 2,068 tests, 0 failed |
| `pnpm sonar:scan` | 0 issues, 0 hotspots |
| `pnpm iteration:frontend-map change-instagram-ux-polish-2026-11-30-omdr --check` | passes |
| Pre-merge review | round one: 0 critical; 2 major and 6 minor fixed or decided (U-D25–U-D29), above |

Rows reviewed at Close under the user's go (2026-11-30): every `Reviewed` cell names `496950c8`.

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty: Baseline `none`), minus what
this iteration resolved, plus its new ones. Baseline `none`, so the list is the frozen iterations' built behaviour this
change touched (KICKOFF § 8), as it stands after this iteration — the rows this iteration changed or resolved say so;
the kept ones carry on unchanged.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Who a mention starts a run for | the person | **changed**: when Meta names the writer's id, her one contact (a new person too, `came_in_via` by her first run) and the run; without the id, an existing contact only, matched by username (as before); a writer erased after the mention is skipped `erased` and nothing is stored | feat-instagram-engage ([E-D12](../feat-instagram-engage-2026-11-26-suzw/plans/decisions.md)); changed here | [U-D9](plans/decisions.md), [U-D19](plans/decisions.md), [U-D21](plans/decisions.md), [U-D24](plans/decisions.md) — the id unverified (EO1) |
| A caption mention without an open window | the run ends with no message path | **kept**: no message; a new person's caption mention makes her contact but sends nothing; the trigger gated on owner test EO1 | feat-instagram-engage | [E-D11](../feat-instagram-engage-2026-11-26-suzw/plans/decisions.md) (MN3) |
| A comment's "answered by automation" state | stored | **kept**: derived at read — and `unconfirmed` is derived the same way, from `unconfirmed_reply_at` (CM2) | feat-instagram-engage | [AS-BUILT R1](../feat-instagram-engage-2026-11-26-suzw/AS-BUILT.md) |
| A reply Meta may have taken (route 176) | not stated | **changed**: kept `unconfirmed` (`unconfirmed_reply`), settled by up to 3 replies reads within the hour (found → `team`, else back to its earlier state; never re-sent); a second reply meanwhile `409 instagram_comment_reply_unconfirmed` — two simultaneous new-key replies may both reach Meta; past the hour it counts as settled wherever it is read (list, filter, the `409` check), whatever the settle duty did | feat-instagram-engage ([AS-BUILT R3 (2)](../feat-instagram-engage-2026-11-26-suzw/AS-BUILT.md)); changed here | [U-D10](plans/decisions.md), [U-D25](plans/decisions.md) — the replies read unverified (CMQ1) |
| The mention text read | not stated | **changed**: read at intake, then up to 3 more reads (+15 min, +2 h, +24 h) within the 90-day keep while `SENDING_ENABLED` is on; an erased writer's re-read, a mention linked to an erased contact and a gone account's give up | feat-instagram-engage ([pending-and-deferred § 3](../feat-instagram-engage-2026-11-26-suzw/plans/pending-and-deferred.md)); changed here | [U-D12](plans/decisions.md), [U-D22](plans/decisions.md), [U-D23](plans/decisions.md), [U-D26](plans/decisions.md) |
| A missed insights day | IN2: a day still missing is a gap, never back-filled | **changed**: the account's missed days within 7 ended days are filled by its next daily task (once a day, stopping at 80 % usage); a post's missed day stays "no data" | feat-instagram-insights ([IN2](../feat-instagram-insights-2026-11-26-cwae/plans/routes-final.md), [AS-BUILT R8](../feat-instagram-insights-2026-11-26-cwae/AS-BUILT.md)); changed here | [U-D8](plans/decisions.md) — the past-day read unverified (NO1) |

Resolved by this iteration (no longer a deviation): **Meta refusing the insights permission** — the refusal is now
recorded on the account's own permission list, route 153 says reconnect, the sweep skips the account and a reconnect
clears it (feat-instagram-insights [pending-and-deferred § 2](../feat-instagram-insights-2026-11-26-cwae/plans/pending-and-deferred.md)
→ [U-D7](plans/decisions.md)).
