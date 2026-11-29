# feat-instagram-engage-2026-11-26-suzw — as built

Baseline: none · KICKOFF.md approved 2026-11-27 (E-D8) · kicked off 2026-11-28 under the user's /goal, after
`feat-instagram-inbox-2026-11-26-bcar` froze

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `app.instagram_comments` (§ 1.3): monthly parts by `commented_at`, 90 days, FORCE RLS + retention arm, `igco_`, the upkeep entry | `instagram-comment.schema.ts` + migration `20261128100000_app_instagram_comments.sql` (table, ±3 month parts, DEFAULT part, grants, FORCE RLS, the organization policy with `app.global_retention_cleanup` in USING only); `APP_PARTITION_UPKEEP_SPECS` entry (90 days); `igco` prefix, `PARAM_NAME_TO_ENTITY.instagram_comment_id`, the OpenAPI label; the FORCE-RLS list, scope map, RLS matrix pair, retention security list, the organization-delete history writer | `instagram_media_id` is Meta's id, NOT NULL, no key to `app.instagram_media` (planned: our media row, nullable); `reply_state` stores `none` · `team` only — `automation` is derived at read from `app.automation_comment_logs` (K1) | `app.instagram_media` has no public id and a comment can arrive before its post is stored; storing the automation state would copy the log's state onto the row (K1) | AMBER (logged under /goal) · [E-D13](plans/decisions.md) | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R2 | `app.instagram_mentions` (§ 2.3): monthly, 90 days, upkeep entry, FORCE RLS, `igmn` | Migration `20261128110000_app_instagram_mentions.sql`: split by month on `mentioned_at`, PK `(id, mentioned_at)`; unique `idx_instagram_mentions_public_id`, the once index `idx_instagram_mentions_once`, keyset `idx_instagram_mentions_list`, a partial contact index; CHECKs source, comment ↔ source, the Instagram id pattern ×3, `text_read`; account key RESTRICT, contact key `ON DELETE SET NULL (contact_id)`; FORCE RLS + the retention arm in USING only; ±3 month parts, DEFAULT part. `fn_manage_time_partitions` re-created with **both** `instagram_comments` and `instagram_mentions` `month` entries (the two lanes' bodies merged); the upkeep spec; the registries; "eight" → "ten" time-split tables in docs and comments | `INSTAGRAM_TEXT_MAX_CHARACTERS = 2200` moved to `shared/constants/instagram.constants.ts` (the conversation message cap uses it too); `mentioned_by_username` length is `CONTACT_USERNAME_MAX_LENGTH` (64) | The constants check flags a 2200 written twice; one username limit | agent-os (reuse) | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R3 | Routes 175–179 (list, reply, hide, unhide, delete), `instagram-comment:manage` (Owner, Admin, Editor), Meta unhide / delete, every § 1.9 error | `instagram-comment/` service, controller, routes (literal paths, tag `Instagram comment`), dto, validator, serializer, types, overview; migration `20261128100100_tenancy_permission_instagram_comment.sql` (catalog row + grant to every live role holding `contact:update`), seed catalog row, default grant `EDITOR`; Meta client calls + contract tests; the route catalogs, OpenAPI maps, permission matrix, wiring lists; audit `app.instagram_comment.reply/hide/unhide/delete`; i18n `validation.instagramCommentText` (en, es). The body-less writes (177–179) take an empty body or none (`.nullish()` — Fastify hands a body-less POST in as `null`). A write's answer (176–178) leaves out `media.thumbnail_url` (`withoutMediaThumbnail`): the key is a secret field to the idempotency cache by name, so an answer carrying it was never cached and a replayed key called Meta again; the list (175) keeps it | (1) 175 pages by `after` and filters by Meta's media id; (2) a reply Meta may have taken (`no_answer`) answers `200` with the comment unchanged, the key replays it; (3) Meta's gone comment → `404` on 176–178 (row marked deleted), `204` on 179 (DELETE is always 204); (4) Meta refusing the reply text → `400 text`, every other refusal → `503`; (5) plan gate `CONTACT`; (6) an API key may write — `replied_by_user_id` is then `null`; (7) write answers carry no thumbnail | (1) [E-D13](plans/decisions.md); (2) the inbox's maybe-sent rule plus K4; (3) the method-status policy; (4)–(6) not stated in routes-final, as the inbox's team writes; (7) the idempotency contract (never send twice) | [E-D13](plans/decisions.md) · AMBER (logged under /goal) | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R4 | Routes 180–181, Meta tagged media, trigger `mention` on routes 28 / 30 | Nested `instagram-account/instagram-mention/` (constants, schema, types, dto, validator, repository, serializer, service, controller, routes, overview). **180** the stored list, newest first, `source` caption · comment · any, keyset `limit` 1–50 / `after`, each row with its run (`once_key = 'mention:<igmn_…>'`). **181** `/{ig-user-id}/tags` live through `InstagramMediaService.listTaggedMedia` → `readLivePage`. Both `instagram-account:read`, tag `Instagram account`. Trigger **`mention`**: the 16th trigger type (family `story`) in `CHANNEL_CAPABILITIES`; column `app.automations.mention_sources TEXT[] NOT NULL DEFAULT {caption,comment}` + `chk_automations_mention_sources`; trigger-type CHECKs widened; DTO `mention_sources` (1–2, known, no repeat, key `automationMentionSourcesRepeated` en + es); the bulk seed's live "Comment mentions" automation. `AUTOMATION_MENTION_SOURCES` lives in the automation constants and the mention sub-domain reads it (the channel-neutral policy: automation imports no `instagram-*` folder) | (a) the sources are the flat body field `mention_sources`, not `trigger.config.sources`; (b) 181's broken connection is `404 instagram_reconnect_required`, not `409`; (c) 180's cursor is `after`; (d) cross-organization access is covered in the integration test (404, Meta never called) | (a) the automation API has no `trigger` object; (b) one rule for every live Meta read; (c) every list route; (d) the shared security file covers seeded resources only | [E-D9](plans/decisions.md), [E-D10](plans/decisions.md), [E-D13](plans/decisions.md) | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R5 | The webhook comment processing stores one `app.instagram_comments` row per Meta comment id, matched or not, replies with their parent, in the event's transaction (WC-1) | `InstagramCommentService.recordWebhookComment` (insert-once, text cut to 2,200) behind the narrow `InstagramCommentRecorder` port; the intake's `recordCommentRow` in `runEventTransaction` after the engine (lock order contact → automation → runs → comment); wired in `worker-registration.registry.ts`; the contact erase step `eraseContactComments` (text, username, Instagram user id emptied) registered in `createContactServices` | The account's own comments never reach intake (skipped `own_comment` at receipt), so the team's own reply is not a row | as the receiver works today | AMBER (logged under /goal) | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R6 | `mentions` subscribed (WC-2), event kind `mention`, store + text read, a run per mention (WC-3) | `mentions` is the 8th subscribed field; the subscription check's repair adds it to stamped accounts (unstamped, set up again once). Event kind `mention` (16 kinds), the kind CHECK widened. Classifier: `mentions` → `mention:<media_id>[:<comment_id>]` `received`, no contact; no media id → `unknown`. `INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS` (the inbox kinds + `mention`): stored with the automation switch off. Intake `takeInMention`: the text read once outside any unit (`mentioned_media` / `mentioned_comment`, ⚠️ EO1; fails open except Meta's 190); a mention by the account itself skipped `own_comment`; one unit marks the event, finds her contact by username, inserts once and, for a new row, a contact and the switch on, `AutomationRunService.startMentionRun` (the oldest live `mention` automation whose `mention_sources` hold the source, once key `mention:<igmn_…>`; a comment mention's first DM answers the comment privately). `mention` is in `APP_UNTESTED_META_TRIGGER_TYPES` (cannot go live until EO1). The webhook-event seed gains a `mention` event (22). Logs carry ids and flags, never text or username | (f) a caption mention without an open window starts no run, logged `app.automation_run.mention_start_skipped` `no_message_path` (planned: the run ends `no_message_path`); (g) a run only for an existing contact, matched by username; (h) a mention event is in the `messages` intake group; (i) the own-mention skip reuses `own_comment`; (j) the trigger is gated on EO1 | (f) a new run end needs the partitioned runs' status CHECKs changed; (g) Meta's payload names no Instagram-scoped id; (h) changing a generated column on the partitioned events table is a rewrite; (i) no skip-reason CHECK change; (j) as the other untested ways to start | [E-D11](plans/decisions.md), [E-D12](plans/decisions.md); (h), (i) agent-os | `cfbf917` | 2026-11-29 · user · c4d59cc |
| R7 | Privacy — the contact erase empties both tables' text and names; the organization delete; no text in logs (IC5, IM5, K2, AC-3.5) | `InstagramMentionRepository.eraseContactMentions` (text, `mentioned_by_username`, `mentioned_by_instagram_user_id` emptied) registered beside `eraseContactComments` in `createContactServices`, so both run in route 10's erase unit; database tests for both steps (only her rows, the row kept); the contact delete e2e (AC-12.8) now seeds a comment and a mention for both people and proves hers lose text and name while the other person's keep theirs; the organization delete e2e already seeds both tables and proves the purge empties them; the inbox's log-redaction policy test now also scans `instagram-comment/` and `instagram-mention/` and refuses a username field (`username`, `commenter_username`, `mentioned_by_username`); a database test seeds an automation comment log and proves route 175's `automation` reply state and filter are read from the log, the team winning, and nothing copied onto the row (K1); `data-lifecycle-deletion.md` gains the `instagram_comments` row, the mentions row and the contact-erase paragraph are updated, FLOWS notes the erase | An account's revoke does not erase its comments and mentions at once: they stay hidden behind the revoked account (routes 175–181 answer `404 channel_account_not_found`) until the organization's purge or their month part's drop after 90 days | As the comment logs (`automation_comment_logs`), the same comments' other copy; the inbox's at-once erase on revoke (I-D6) is for her private messages, a comment is public on Meta | [E-D15](plans/decisions.md) (AMBER under /goal, accepted at Close) | `b1905c4` | 2026-11-29 · user · c4d59cc |
| R8 | Flow and close — every route's errors end to end; `docs/routes.txt`, OpenAPI, i18n, `plans/frontend-route-map.md` (BRIEF-1–BRIEF-5) | Every § 1.9 / § 2.9 status checked against the HTTP suites; the gaps closed: a revoked account answers `404 channel_account_not_found` on 175–179 and on 180–181 with no Meta call; routes 28 / 30 over HTTP — `mention_sources` defaulting to both, one source, `400` on an empty, unknown or repeated list on create and edit (nothing saved), and the go-live refused `trigger_type: feature_not_offered` (EO1). `docs/routes.txt`, the OpenAPI document (en, es) and locale parity already in step (`routes:catalog:check`, `docs:check` green); the 404 noun `Instagram comment` added to `errors:resources` in en and es — with the inbox's four nouns (`Instagram conversation`, `… message`, `… note`, `Saved reply`) its routes had left untranslated in Spanish; `plans/frontend-route-map.md` written (sections 1, 2, 4 by hand, section 3 generated, 238 routes) | (k) routes 28 / 30's `403 plan_feature_required` when the plan's `story` family is off is not built: no trigger type has a plan gate — `story_mention` included — so `mention` is built **as `story_mention`** (routes-final's own reference), its only gate the go-live feature check (EO1); (l) the inbox's nouns translated here | (k) the codebase has no per-trigger plan gate to reuse; the plans' features gate steps and message kinds, not triggers; (l) a code fix — the frozen inbox iteration folder is untouched | (k) [E-D14](plans/decisions.md) (accepted at Close; routes-final § 2.9 amended) | `d5c6c1d` | 2026-11-29 · user · c4d59cc |

Verification (R1–R6): built in two lanes (comments R1 / R3 / R5, mentions R2 / R4 / R6) and merged into lane A, where
the 18 database and integration failures of the merge were fixed (the body-less writes, the replay's thumbnail key,
object-params, the channel-neutral sources, the `mention` kind in the webhook and seed tests, the comments' old
upkeep part, `instagram-comment:manage` in the role tests and the replayed migrations, the part-named once index);
then the wide Vitest set (`src/domains`, `src/tests/{global,security,unit,integration,contract}`,
`src/infrastructure`): 1,369 files, 12,514 passed, 2 skipped, 0 failed; `pnpm validate`, `tsdoc:check` (0/0),
`validate:domain`, `validate:domain:unit-matrix`, `db:migrate:lint`, `routes:catalog:check`, `docs:check`, the
constants and route-schema-docs validators green; the structure tree and DBML regenerated.

Verification (R7–R8): the wide Vitest set (`src/domains`, `src/tests/{global,security,unit,integration,contract}`,
`src/infrastructure`): 1,369 files, 12,519 passed, 2 skipped, 0 failed; `pnpm validate`, `tsdoc:check`,
`validate:domain`, `validate:domain:unit-matrix`, `routes:catalog:check`, `docs:check` and
`iteration:frontend-map --check` green.

## Revisions to upcoming rows

- Kicked off after the inbox froze (E-D8): R5 / R6 build their event handling beside the inbox's intake, and R1 / R2
  add their partition upkeep entries after the inbox's (eight tables then, ten now).
- R7 (privacy): built — the mentions' contact erase beside the comments' (R5), both proved end to end; the
  organization delete of both tables was already proved by the purge e2e; the revoke keeps comments and mentions
  until the purge or the 90-day parts (AMBER, as the comment logs); the comment's `automation_reply` now has its
  database test.
- R8 (flow and close): built — every routes-final error over HTTP; the Close then added round two (the application
  role) and the verifier's fixes (below), no row changed in scope.

## Close

Built under the `/goal`: R1–R6 in two lanes (comments, mentions) merged into lane A, R7–R8 in lane A. The
pre-merge review (`/be-pre-merge-review`: SQL design, RLS, idempotency, production hardening, then the verifier)
found **5 major** findings, all fixed before done; the application-role gate and the verifier found 2 more
(rounds two and three), fixed too:

- Round one (`426a73a`) — privacy, SQL design, idempotency and production hardening:
  - **The contact erase missed her mentions from before she was a contact** (the intake links a mention only to a
    contact that already exists): the erase also empties the account's unlinked mentions with her username, and the
    permalink (her post) with the text and name; the contact delete e2e seeds one.
  - **Route 180's run look-up had no index**: it now bounds the runs by her contact and `started_at`
    (`idx_automation_runs_contact`, the runs' month parts pruned).
  - **Route 176 could post a reply twice**: once Meta took the reply, a failed save, read-back or serialize answered
    `5xx`, which frees the idempotency key. The save is tried twice, then logged (ids only) and answered `200` from
    the comment as it was with the reply's state — as route 165's team reply; a maybe-sent answer that cannot be read
    back answers too. HTTP test: a maybe-sent reply answers `200`, the same key replays it, Meta called once.
  - **A permission refusal of the unverified mention text read broke the whole account**: only Meta's 190 breaks
    it now; Meta down, busy or the circuit open is tried again while the event has tries left (failing open on the
    last); the read records the account's usage and is skipped when Meta's usage says wait.
  - **A mention of an old post landed in the never-dropped DEFAULT part** (Meta's post time was the split key):
    `mentioned_at` is the event's time; the once rule is a look-up on account, media and comment before the insert,
    whatever the time (a repeat with another time stores nothing and starts no second run).

  Plus the minors: the comment webhook writer through `createWorkerInstagramCommentRepository` (organization
  context asserted); the mention contact key RESTRICT (CT7, as the comments and runs; planned `SET NULL`) and the
  four comment / mention links in the composite-key gate; route 175's post index in its keyset order
  (`(organization_id, channel_account_id, instagram_media_id, commented_at DESC, id DESC) WHERE deleted_at IS
  NULL`); the mention text `TEXT` + `chk_instagram_mentions_text` (as the comments); the two partitioned CHECK
  swaps in migrations of their own (`20261128110100`, `20261128110200`), so neither lock is held across the other's
  scan; mention ids that are not Meta's digits are `unknown` (never put into the Graph `fields`); every Meta call of
  176–179 carries the HTTP request id; every write answer leaves out the thumbnail; the frontend map says how to
  treat 176's maybe-sent answer and 179's repeat (`404` unless the same key, which replays `204`).

- Round two (`6b66567`) — found by `pnpm test:rls-role`: on routes 176–179 the team check
  (`requireOrganizationByPublicId`) ran outside any database context, so under the RLS-subject application role —
  production's — every comment write answered `404` (the normal suites connect as a role that bypasses RLS). The
  organization read now runs in its own `withAppDatabaseContext` unit, as the inbox's team check. Plus the two
  SonarQube issues (a nested ternary in the serializer, the cognitive complexity of `callMeta`).
- The verifier (`6df0cf1`, `be-verifier`) — **1 major**, fixed: with an account's automation switch off, webhook
  comments were skipped `automation_disabled` at receipt and never reached the comment inbox (IC1 stores every
  comment). Comments and Live comments are now taken in with the switch off, as the team inbox's messages
  ([I-D22](../feat-instagram-inbox-2026-11-26-bcar/plans/decisions.md) — its "comments keep the switch's skip"
  predates the comment inbox); no automation runs; the missed-comment look stays automation-only. Its new tests
  found one more bug, fixed in the same commit: a contact's first run started by a mention saved
  `came_in_via = 'mention'`, which `chk_contacts_came_in_via` refused (`20261128110300` widens it). Plus the
  minors: `startMentionRun` on the real engine; the real intake storing a matched comment, a switch-off comment and
  a comment mention with its run (so `pnpm test:rls-role` runs those writes as the application role); route 175's
  keyset paging and `answered=team` over HTTP; another organization's comment id under the caller's own account
  (`404 instagram_comment_not_found`, Meta never called); AC-3.3 amended to E-D10; the upkeep counts say ten.

Close gates: `pnpm ci:local` all steps passed on `c4d59cc` (its first run on `3e69a2c` failed only the snake_case
response-key policy on the comment serializer's helper, fixed in `c4d59cc`); `pnpm sonar:scan` 0 issues / 0 hotspots
on `c4d59cc`; `pnpm test:rls-role` 230 files / 1,999 tests passed on `3e69a2c` (the one later commit is the
serializer helper, same behaviour); the acceptance: [`plans/acceptance.md`](plans/acceptance.md) (15 pass, 3 partial on owner
test EO1, 0 open).

Decided at Close: routes 28 / 30 have no plan gate for `mention` ([E-D14](plans/decisions.md), routes-final § 2.9
amended); an account's revoke keeps its comments and mentions hidden until the purge or the 90-day parts
([E-D15](plans/decisions.md)).

Minor findings reported and left: [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 2.

Note for every machine that ran `pnpm db:migrate` on this branch before round one: `20261128100000` and
`20261128110000` were edited in place (unreleased), so such a local database needs `pnpm db:migrate --reset`
(the test database was reset here).

## Summary

- Planned, not built (deferred — user OK): — (the `mention` trigger is built and gated: it cannot go live until owner
  test EO1 passes, [E-D11](plans/decisions.md))
- Built, not planned: comments and mentions stored with the automation switch off (Close, the verifier — IC1, IM1);
  the contacts' `came_in_via` CHECK gains `mention` (`20261128110300`); the review fixes above (the worker comment
  repository, the mention once look-up, the event-time split key, the reply settle on route 176, the mention read's
  usage and retries, the partitioned CHECK swaps in migrations of their own)
- Follow-ups for the next iteration: owner test EO1; the minor review findings in
  [`plans/pending-and-deferred.md`](plans/pending-and-deferred.md) § 2

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Route 175's paging and post filter | `cursor`, our media id | `after`, Meta's media id | feat-instagram-engage | [E-D13](plans/decisions.md) |
| Route 179's success | `200` | `204` (the method-status policy) | feat-instagram-engage | [E-D13](plans/decisions.md) |
| A comment's `reply_state` `automation` | stored | derived at read from `app.automation_comment_logs` | feat-instagram-engage | AS-BUILT R1 (K1) |
| A comment write's answer (176–178) | the comment | the comment without `media.thumbnail_url` (the list keeps it) | feat-instagram-engage | AS-BUILT R3 (idempotency) |
| The mention trigger's sources | `trigger.config.sources` | flat `mention_sources` | feat-instagram-engage | [E-D9](plans/decisions.md) |
| Route 181's broken connection | `409 instagram_not_connected` | `404 instagram_reconnect_required` | feat-instagram-engage | [E-D10](plans/decisions.md) |
| A caption mention without an open window | the run ends `no_message_path` | no run; logged `no_message_path`; the trigger gated on owner test EO1 | feat-instagram-engage | [E-D11](plans/decisions.md) |
| Who a mention starts a run for | the person | an existing contact only, matched by username | feat-instagram-engage | [E-D12](plans/decisions.md) |
| Routes 28 / 30's plan gate on a `mention` automation | `403 plan_feature_required` when the plan's `story` family is off | no plan gate (as `story_mention`); go-live waits for owner test EO1 | feat-instagram-engage | [E-D14](plans/decisions.md) |
| The automation switch off | not stated | comments and mentions are still stored for the team's lists; no automation runs; the missed-comment look stays automation-only | feat-instagram-engage | AS-BUILT Close (the verifier — IC1, IM1, as I-D22) |
| Comments and mentions at an account's revoke | not stated | kept, hidden behind the revoked account, until the organization's purge or the 90-day part drop | feat-instagram-engage | [E-D15](plans/decisions.md) |
