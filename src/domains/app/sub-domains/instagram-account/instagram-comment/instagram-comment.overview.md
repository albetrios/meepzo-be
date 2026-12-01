`src/domains/app/sub-domains/instagram-account/instagram-comment/`

# Instagram comment

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

The comment inbox (feat-instagram-engage routes-final § 1, IC1–IC6): `app.instagram_comments` — every comment on
the account's posts and reels, matched by an automation or not, with the team's reply, hide and delete state. ROUTE
row R1 built the table; R3 built routes 175 (the list), 176 (reply), 177 (hide), 178 (unhide) and 179 (delete); R5
the webhook comment processing's write (WC-1). change-instagram-ux-polish § 4 (ROUTE row R4, CM1–CM6, WC-5) keeps a
reply Meta did not answer as **unconfirmed** and settles it by up to three reads of the comment's replies.

## Layout

- `instagram-comment.schema.ts` — the table, split by month of `commented_at` (primary key `(id, commented_at)`):
  the account and contact keys (`RESTRICT`), the replying user (`SET NULL`), once per Meta comment id per account,
  the live-list keyset index, the post filter, the checks, RLS with the retention arm; the unconfirmed reply's five
  columns (`unconfirmed_reply_text` / `_at` / `_by_user_id` (`SET NULL`), `reply_check_count`, `reply_check_at`),
  their three checks and the settle's due index (migrations `20261130050000`, `20261130050001`)
- `instagram-comment.constants.ts` — reply states, the `answered` filter (with `unconfirmed`), the text cap (2,200),
  the list cap (50), the 90-day keep time, the audit resource; the settle's 3 reads at +2 / +6 / +15 minutes, the
  5-minute retry, the 1-hour cap, the 5-minute match margin and the 4-page read; the reply lock's 60-second TTL
  (`INSTAGRAM_COMMENT_REPLY_LOCK_TTL_SECONDS`, fix-instagram-pipeline-tuning T4)
- `instagram-comment.repository.ts` — the keyset page (with the post, the contact and the automation's latest public
  reply from `app.automation_comment_logs`), one live comment, the intake's insert-once, the state update, the
  automation's hide by Meta's comment id, the contact erase step; the unconfirmed save and the settle's due listing
  (retention handle), claim (`FOR UPDATE SKIP LOCKED`, the cap), read and guarded writes
- `instagram-comment.service.ts` — route 175's read; routes 176–179: the team check, the account, the comment, the
  send access (K4), one direct Meta call, the row saved once Meta answered; route 176's `409
  instagram_comment_reply_unconfirmed` and its unconfirmed save; route 176's per-comment reply lock over the whole write
  (`409 instagram_comment_reply_in_progress`, fail open); the settle's read and record; `recordAutomationHide`
  — the run engine's hide (fix-instagram-automation-test-run IA1)
- `workers/instagram-comment-reply-settle.processor.ts` (+ `.constants.ts`) — the duty `repair-comment-reply-settle`
  on `instagram-sending-repair` (every minute, `runDueDateQueue`, off unless `SENDING_ENABLED`) and the task
  `comment-reply-settle` on `instagram-tasks` (`INSTAGRAM_INTAKE_LOW_PRIORITY`): Meta's `GET /{comment_id}/replies`
  (`listInstagramCommentReplies`) with the usage recorder and the senders' pace
- `instagram-comment.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` —
  routes 175–179, the audit entries `app.instagram_comment.reply` / `hide` / `unhide` / `delete`
- `__tests__/unit/` — the table's database suite, the settle's database suite (duty and task), the validator, the
  serializer and the service
- `__tests__/integration/` — routes 175–179 over HTTP

## Key invariants

- **One writer per source (K1):** the webhook processing creates the row once per Meta comment id; the routes change
  its reply, hide and delete state; the automation's own reply stays in the comment log and is read beside it —
  `reply_state` stores `none` or `team`, and the list shows `automation` when the log holds a sent public reply, and
  `unconfirmed` — over every stored state — while `unconfirmed_reply_at` is set and less than an hour old (CM2; never
  stored; past the hour it counts as settled wherever it is read — the list, the `answered` filter and route 176's
  `409` check, U-D25).
- **The automation's hide (IA1):** a hide the automation sent marks the comment hidden (`is_hidden`, `hidden_at`)
  in the run engine's result commit (the service is Instagram's `ChannelCommentHidePort`, wired as the engine's
  `commentHidePorts`, AR6), matched by the channel account and Meta's comment id; no Meta call (the sender
  made it). A comment not in the inbox (its month part dropped after 90 days, never stored), deleted or already
  hidden (the team's `hidden_at` kept) changes nothing. Route 178 then unhides it on Meta like any hidden comment.
- **Meta first (K4):** nothing changes in the row unless Meta answered; Meta's `190` breaks the connection
  (`409 instagram_not_connected`), Meta down or busy is `503 instagram_unavailable` with `Retry-After`.
- **Never twice:** a reply Meta may have taken (`no_answer`) is kept unconfirmed and answers `200` with the comment
  `unconfirmed` — route 176's idempotency key replays it; a new key is `409 instagram_comment_reply_unconfirmed`
  before any Meta call until the settle task confirms (`team`, Meta's time, the sender) or clears it (after three "not
  found" reads, a refusal counting as one, or at the 1-hour cap — a reply past the cap is settled by route 176 itself,
  in its own unit, before the new reply). Meta down, busy, the pace at `wait` or an account that cannot send now puts
  a read 5 minutes off uncounted; a gone comment is marked deleted; only `190` breaks the connection and gives the
  read up. Each settle task carries its claim's hold end, so of two tasks for one comment only the latest claim's
  reads and writes. The settle never posts. A delete clears the unconfirmed reply with the row.
- **One reply at a time per comment (fix-instagram-pipeline-tuning T4, P-D8, P-D13):** route 176 takes
  `app:instagram_comment_reply_lock:<org_…>:<igco_…>` (`withRedisLock`, `SET NX EX` 60 s, no wait) before it reads the
  comment and checks for an unconfirmed reply, holds it through the Meta call until the row is saved, and releases it
  in a `finally` — so two team members replying to one comment at the same moment with different keys make one Meta
  call; the other answers `409 instagram_comment_reply_in_progress` before any Meta call, or, arriving right after a
  maybe-sent first reply, reads it and answers `409 instagram_comment_reply_unconfirmed`. Other comments are never
  blocked; a replay of a key is answered by the idempotency layer before the lock; a transient Redis error → the reply
  goes ahead without the lock (`failOpen`, logged `redis-lock.acquire.failed_open` with the key only; the release is
  still tried after it). Replies one after another stay allowed.
- **A repeat changes nothing:** hiding a hidden comment or unhiding a shown one answers `200` with no Meta call; a
  comment Meta no longer has is marked deleted (`404` on 176–178, `204` on 179).
- **Soft delete** (`deleted_at`) after Meta confirmed; the row stays for the 90 days and leaves the list.
- **Retention:** monthly parts dropped by the shared partition upkeep after 90 days (E-D3); the contact erase empties
  `text`, `commenter_username` and `commenter_instagram_user_id`, and the unconfirmed reply with its settle read
  (CM6); the user purge empties `unconfirmed_reply_by_user_id` (a later settle to `team` shows no replier).
- **Names** of repliers come through `OrganizationService.resolveUserPublicIdsByInternalIds` — never a join on
  `auth.users`.
- **Text never reaches a log** (K2): the audit entries carry public ids only; the reply's text neither (K6).
- **RLS:** the organization policy, plus the retention sweep arm in `USING` only (K3).
