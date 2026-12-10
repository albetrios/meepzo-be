`src/domains/app/sub-domains/automation/`

# Automation

Parent: [App](../../app.overview.md)

## Purpose

What an organization builds to answer people on its channel accounts, shared by every channel
(feat-instagram-dm-sending routes-final § 4, ROUTE row R13, P48): one automation of one channel
account — how it starts (one of 16 ways — `mention` with its `mention_sources` since feat-instagram-engage, "also start from", where it listens, keywords, the link code,
starter questions, the ad, the trigger tag), its public reply and "Reply like a person" pacing, and
one `steps` object for what it sends (hello, follow, email, phone, 1–10 messages of 7 kinds, tags)
(`app.automations`). `draft` → `live` ⇄ `paused`, by actions only. The team lists one account's
automations, saves drafts, reads, saves content, deletes, goes live, pauses, duplicates and tests an
automation — would it start for this text or stored comment, step by step (routes 27–35, `/api/v1/app/automations`; its failed messages' summary and retry, routes
36–37 `…/{automation_id}/failed-messages/summary` · `/retry`, over the channel's sending port — R19). All-time counts live in 16 slot rows
(`app.automation_counts`) and the reply pacing in `app.automation_reply_states`. Event processing
(sub-domain 5) links waiting "next post" automations to a new post through this service, and every
15 minutes the linking sweep (WC-43, R41) reads each such account's posts since go-live and links
the first (no end date — P12); a worker removes for good the automations deleted long ago that nothing points at. The
runs, their history, the per-comment logs and the run engine are the nested
[`automation-run/`](automation-run/automation-run.overview.md) (§ 4.B — rebuilt at ROUTE row R14). Its
past-comments reads (routes 38–39, `app.automation_backfills`) are the nested
[`automation-backfill/`](automation-backfill/automation-backfill.overview.md) (§ 4.C — ROUTE row R15;
the read job at R41); the automation object shows the open one as `open_backfill`. Every outcome by reason per day
(`app.automation_outcome_day_counts`) and the contact / comment lookups are the sibling
[`automation-outcome/`](../automation-outcome/automation-outcome.overview.md) (feat-automation-health § 1 — ROUTE row R1).

## Layout

- `automation.schema.ts` — the table: the composite key to the channel account, the every-save and
  the go-live (`status = 'draft' OR (…)`) checks, the indexes of 4.A.3, the RLS policy
- `automation-steps.dto.ts` — the one zod schema of `steps` (types and kinds at every save)
- `automation.repository.ts` — one account's list (status and kind filters, name search, three keyset
  sorts), the reads and the locked read, insert, update, the action write, soft delete, the go-live's
  account-wide reads (catch-all, starter questions, ref code, shared keywords), the keyword test's
  candidates, the linking `UPDATE`, the contacts filter's lookup and the purge
- `automation-count.{schema,repository,service}.ts` — the 16 count slots: the `+1` (the run engine
  writes it in the event's commit) and the sums the list and the read show
- `automation-reply-state.{schema,repository,service}.ts` — the "Reply like a person" pacing the
  channel's reply lane reads and writes
- `automation.service.ts` — routes 27–34, the go-live list (every check at once), the warnings,
  `linkNextPostAutomations` and `findAutomationIdForFilter` (CT5)
- `automation-test.{service,util}.ts` — route 35, "would this automation start?" (AU17; extended by
  feat-never-silent AT1–AT5, N-D19): the keyword answer through the engine's own matcher, then the
  steps `live` → `matched` → `allowed` → `started` (the post, the comment gate, her once rule read
  without a lock), each `passed`, `stopped` or `not_checked`; the stored comment and her limits
  come through the container's ports (AUC13); nothing written
- `automation.validator.ts` — the parsers, the merges, `listAutomationContentProblems` (go-live
  checks 1 and 6–17, pure, each with its step path), the feature-check parts, the uploads, ref codes
- `automation.types.ts` — the objects, the later rows' ports (`AutomationStarterQuestionSyncQueue`,
  `AutomationMonthLimitPort`, `AutomationMessageFilePort`) and `AutomationOpenRunCancelStep`
- `automation.dto.ts`, `automation.serializer.ts`, `automation.controller.ts`,
  `automation.routes.ts`, `automation.constants.ts`
- `workers/` — the deleted-automation purge (`automation-tombstone-retention`, hourly at :47 within
  the clean-up time budget — WC-47, P92; the unused file links go a day earlier with the app-table
  clean-up); the "next post" linking sweep (`automation-next-post-linking.*`, job
  `sweep-next-post-linking` on the intake queue every 15 minutes, R41 — scan across organizations,
  then one channel task per account through the channel's enqueue: Instagram's `next-post-linking`)
- `automation-run/` — the nested run sub-domain: runs, run events and comment logs split by month,
  the open-run keys and the run engine over `steps` (R14), which saves its steps through
  `ChannelSendingPort` and reads automations through this folder's repository
- `automation-backfill/` — the nested past-comments sub-domain: routes 38–39 and the open read the
  automation object shows (`openBackfills` port)
- `seed/` — bulk: one automation of each of the 16 ways per seeded account, drafts, a paused one,
  counts; then the runs and the past-comments reads

## Key invariants

- **Shared by every channel (P48, AU34):** keyed by `channel_account_id` with `channel` copied from
  the account; the folder root imports no `instagram-*` folder (`automation-channel-neutral` policy
  test) — accounts and the one feature check come through the channel account (1B), a channel's
  sending through `app.channel-ports.ts`.
- **Two levels (AU9):** a draft saves anything of the right shape; a live or paused row must pass the
  go-live CHECKs; a save of one also passes the content checks (`400`, one item per problem with its
  `body.steps…` path) and may not turn a PRO part on (`403 plan_lacks_feature`). A save of a `live`
  one also passes go-live's account checks for what it changes (fix B-01) — one live catch-all when
  the way to start moves into one, the starter total and repeats when the questions change, the one
  feature check on the parts it adds — as `409 automation_not_ready` with `errors[]`; a paused one's
  resume is go-live, which runs them all.
- **Go-live answers every problem at once (AUQ1):** `409 automation_not_ready` with `errors[]`
  (`field`, `reason`, `message`) — the account, the month limit, the content, the one feature check
  (`channel_lacks_feature`, `permission_not_granted`, `plan_lacks_feature`, `feature_not_offered`),
  the starter-question total (≤ 4 per account, counted under the account row's `FOR UPDATE`), the free
  ref code, one live catch-all, usable files. Warnings never refuse. The plan-ended `403` is route
  32's preHandler only (P10).
- **A live save re-syncs the starter questions (B-04):** a `live` save whose stored or new way to
  start is `starter_question` and whose way to start or questions changed
  (`isStarterQuestionSyncNeeded`) enqueues the sync after commit — a move away drops the questions
  from Instagram, a move back shows them again. One that lands on `starter_question` first passes
  go-live's starter-question total and no-repeat checks with its other account checks
  (`409 automation_not_ready`, fix B-01 — one code for every live-save account check, decision D-1),
  under the organization's `AUTOMATION_NEXT_POST` lock, which go-live takes too, so the two take
  turns and the account never passes four.
- **Lock order (4.A.10):** go-live and a save take the organization's `AUTOMATION_NEXT_POST` advisory
  lock, then lock the account, then the automation (fix B-01, B-04 — a save, a go-live and a link
  take turns); actions and the delete lock the automation `FOR UPDATE` after that advisory lock; the
  run engine holds it `FOR KEY SHARE` (D47).
- **Counts survive the runs (AU19):** 16 slot rows per automation, `+1` with an upsert; no run key.
- **Newest wins (change-automation-lifecycle AL5):** every go-live, a resume included, sets
  `published_at = now()`; when two live automations match one event, the run engine, the keyword
  test and the clash warning pick the latest `published_at`, then the newest id. The Automation
  object shows `published_at` read-only (`null` = never live).
- **The clash warning (AL6):** a live save or go-live warns `keyword_shared` about other live
  automations of the same way to start only — a shared keyword, or, for a comment kind, story reply or
  shared post, an empty keyword list on either side ("any"); each warning names the one that answers
  (the newest go-live), at most 10.
- **Match modes (feat-automation-triggers AT4, T-D28, T-D31):** `keyword_match` is `contains`
  (substring), `exact` (the whole text, case, outer spacing and punctuation ignored), `similar` (contains
  plus one wrong letter on words of 5+ letters — the pre-A2 rule; existing rows with keywords were
  backfilled to it) or `any`. No keywords on a comment, story-reply or shared-post way reads as `any`
  everywhere (save, read, matcher, go-live), whatever is stored. Keyword-matched beats `any` after the
  target and own-way ranks (T-D9); the clash warning also names `keywordSharedWithAny`.
- **The active window (AT5, T-D16, T-D30):** `active_starts_at` / `active_ends_at`, half-open
  (start inclusive, end exclusive), compared with the event's time in `listRunCandidates`; it never
  changes the status — the read shows `window_state` (`upcoming` · `active` · `ended`). Go-live and every
  live save check `window_order`, `window_too_short` (< 1 hour) and `window_ended`, for `between` too.
- **"From this post on" (AT7, T-D18, T-D19):** a save stores the picked stored post's `published_at` in
  `target_starts_at`; a post not stored cannot go live (`target_post_not_found`).
- **Any ad, boosted posts, story reposts (AT8, AT10, T-D10, T-D20):** `ad_id: null` = any ad (a specific
  ad ranks first); an ad comment carrying `original_media_id` also matches the automations of that post;
  a DM sharing a story (`story` / `ig_story`) stays a `message` event but goes to the newest live `any`
  story-repost automation first.
- **The draft test (AT11):** `POST /automations/keyword-test` runs a draft's trigger fields through
  the same matcher — `live`, `allowed`, `started` are `not_checked` (`draft_not_saved`); the saved test
  stops a live automation outside its window at `live` (`outside_window`).
- **A "next post" never expires (P12):** it waits from its first go-live (`target_starts_at`) and links
  the first post published after it; a save may not change a linked one's target.
- **The delete (AU16, P11):** an optional reason; the open runs are cancelled in the same commit; the
  contacts it collected stay; the purge sets the two contact keys null.
- **The restore (change-automation-lifecycle AL3):** a deleted automation comes back until the purge — a
  draft stays a draft, anything else comes back `paused` (never `live`; go-live reruns every check); a
  link name taken meanwhile gets a free one and the warning `ref_code_changed`; the runs the delete
  cancelled stay cancelled; it clears the 10-second lock so "undo, then go live" works at once.
- **The 10-second lock (AL4):** a real status change stamps `state_changed_at` on the database clock;
  go-live and live → paused inside 10 s answer `409 automation_recently_changed` with
  `retry_after_seconds` and `Retry-After` — two tabs or a double tap never flip it twice.
- **Reply like a person (AL7, AL10):** with at least 3 public reply lines at go-live, it skips 20 % of
  public replies at random (`AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT` = 80) and paces the rest — one box
  of 3600 ÷ `public_reply_hour_limit` (10, 20, 30, 60, 100; empty = 60) per automation, `0` = "no cap"
  (no box, only the account's 20-second gap).
- **Tags (AL8):** every save cleans `steps.tags.list` — trimmed, inner spaces collapsed, a case-only
  repeat dropped (the first spelling kept) — and writes `steps.tags.when` (`sent`, the only value); an
  automation saved before is answered `sent` (`automation-tags.util.ts`).
- **The duplicate (AU15, AL9):** an optional `public_reply_texts` replaces the copied lines.
- **Message versions (feat-automation-messages AM4, M-D6, M-D18):** a list message holds either its
  own body or `versions` (1–3 bodies of its kind, never both — `versions_and_body`, `count`); every
  version passes the message checks at `steps.messages.<n>.versions.<v>`, and its files are listed per
  version. `automation-message-version.util.ts` is the one reader of a body. A second version needs
  the plan's `message_versions` (PRO); the run draws one per message at its start.
- **"No reply" (AM5, M-D9):** `condition` is `always` (absent) or `no_reply`; the first message may not
  be `no_reply` (`no_reply_first`). A `no_reply` message she answered first is skipped `replied` and
  the run moves on.
- **Hello wait (AM6, M-D10):** `steps.hello.wait` is `now` (absent), `human` (a random 30–90 s) or
  `slow` (5 min), added to the hello's `not_before`.
- **Live scopes (AM9, M-D13, M-D24):** a `live_comment` automation's `target_scope` is `any_live`
  (the default — a stored `any` reads as `any_live`, `effectiveAutomationTargetScope`) or `next_live`
  (waits for the account's next Live and locks to it, the `next` post lock). Its first DM may not
  wait (`live_wait_not_allowed`, M-D12); `live_comment` is off `APP_UNTESTED_META_TRIGGER_TYPES`.
- **Card pictures (M-D11):** a card with a picture adds the feature part `card_images`, which answers
  `feature_not_offered` until Meta's test passes.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: route 28 (or 34 — a duplicate)
  draft --> live: route 32, every check passes
  live --> paused: route 33 (keep or cancel)
  paused --> live: route 32, every check again
  draft --> [*]: route 31
  live --> [*]: route 31
  paused --> [*]: route 31
```

## Events

None on the event bus. The audit entries are the controller's, after commit: `app.automation.create`,
`.update`, `.delete`, `.go_live`, `.pause` (`mode`), `.duplicate`. A starter-question automation's
go-live, pause, delete, question change or live move to or from `starter_question` enqueues the
account's starter-question sync after commit
once ROUTE row R40 wires it.

## Failure modes

- The `400`s of a draft's shape and a live save's content; `400 trigger_type` for a change across
  groups; `403 plan_lacks_feature`, `403 organization_read_only` (route 32); `404
  automation_not_found`, `404 team_organization_required`; `409 automation_not_ready` (go-live, and a
  live save that breaks an account check),
  `automation_ref_code_exists`, `instagram_not_connected`, `next_post_already_linked`,
  `record_changed`, `transition_not_allowed`, `automation_recently_changed` (go-live and pause within
  10 s of the last status change — `retry_after_seconds` + `Retry-After`, AL4); `422` on a personal organization's writes and a missing
  `X-Idempotency-Key` (routes 28, 34).
- Two saves of one `ref_code` at the same moment both pass the lookup; the loser's write meets the
  account's link-name unique index and answers `409 automation_ref_code_exists` with
  `errors:automationRefCodeTaken` (no holder name — its transaction is aborted), never a 500 —
  create, edit and duplicate (fix-automation-ref-code-race).
- A cancel step that throws rolls the delete back.

## Policy constants

`automation.constants.ts` — the 16 ways with their groups, the scopes and "also start from" each
allows, statuses, the limits of 4.A.3 (`AUTOMATION_*_MAX_*`, full names — P6), `AUTOMATION_COUNT_SLOTS`
(16), `AUTOMATION_LAST_TRIGGERED_UPDATE_SECONDS` (60), the sorts; the shared matcher's
`AUTOMATION_KEYWORD_CLOSE_MATCH_MIN_LETTERS` (5) in `automation-run/automation-run-matching.util.ts`;
`RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST`; change-automation-lifecycle's
`AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS` (10), `AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT` (10),
`AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP` (0) and `AUTOMATION_TAGS_WHEN_VALUES` / `_DEFAULT` (`sent`).
