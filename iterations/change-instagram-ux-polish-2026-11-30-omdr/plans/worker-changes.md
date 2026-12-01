# Worker changes — change-instagram-ux-polish-2026-11-30-omdr

Mode initial · Intake mode `brief` · Intake hash `eb8578b8e9f9` · 2026-11-30 · Step 5 — matched to the route review
([`routes-final.md`](routes-final.md), rev 1).

| NEW | CHANGED | REMOVED |
| --- | --- | --- |
| 2 | 4 | 0 |

| # | Change | Background work | When it runs | What it touches | On failure | Who is told | Requirement | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| WC-1 | CHANGED | the daily insights snapshot records Meta's refusal of the insights permission — on the account read or a post read | when a snapshot read is refused (not a token expiry) | the account's permission list | safe to repeat — the same mark | nobody (route 153 shows reconnect) | `data.insights-refusal` | BRIEF.md:8 | `instagram-insight-snapshot` on `instagram-tasks` (unchanged job) — both refusal paths, and the catch-up's read, call `ChannelAccountService.recordFeaturePermissionRefused` · R2 `feat(app): ux-polish R2` ([AS-BUILT R2](../AS-BUILT.md#rows)) |
| WC-2 | CHANGED | the hourly snapshot sweep lists only accounts whose permission list (the account's, else the connection's) holds the insights permission | every hour, as today | which accounts get a snapshot task | as today | nobody | `access.insights-reconnect` | BRIEF.md:8 | `sweep-instagram-insight-snapshots` on the Instagram webhook queue (unchanged job) — `listConnectedForInsightSnapshotSweep` filters on the permission · R2 `feat(app): ux-polish R2` ([AS-BUILT R2](../AS-BUILT.md#rows)) |
| WC-3 | CHANGED | the account's snapshot task also fills its missed days — after the account's first snapshot, within the 7 ended days before today, each missed day tried at most once a day | inside the account's daily snapshot task, after the day's rows are stored | account snapshots | stops when Meta usage reaches 80 %; an empty answer stores nothing ("no data"); never doubled (once per day) | nobody | `background.insights-catch-up` | BRIEF.md:12 | inside `instagram-insight-snapshot` on `instagram-tasks` (no new job) — `catchUpMissedDays` after `storeSnapshots`, window `INSTAGRAM_INSIGHT_CATCH_UP_DAYS = 7` · R2 `feat(app): ux-polish R2` ([AS-BUILT R2](../AS-BUILT.md#rows)) |
| WC-4 | NEW | re-read a mention's missing text | due-date: +15 min, +2 h, +24 h after intake (up to 3 reads, [U-D12](decisions.md)); within the 90-day keep; only while sending is on; lowest priority | the mention's text | a usage wait (≥ 80 %) postpones a read without counting it; after the third read the row keeps no text; never doubled | nobody | `background.mention-text-reread` | BRIEF.md:18 | duty `repair-mention-text-reread` on `instagram-sending-repair` (every minute, a due-date queue, off unless `SENDING_ENABLED`) handing `mention-text-reread` tasks to `instagram-tasks` at the snapshot's priority; due `next_text_read_at`, counted `text_reread_count` · R3 `feat(app): ux-polish R3` ([AS-BUILT R3](../AS-BUILT.md#rows)) |
| WC-5 | NEW | settle an unconfirmed public reply | due-date: +2, +6, +15 min after the reply ([U-D10](decisions.md)); only while sending is on; lowest priority | the comment's reply state | a Meta failure is not counted (capped at 1 hour); after the third "not found" the reply settles as not posted; never re-sends | nobody (the comment's state updates) | `background.comment-reply-settle` | BRIEF.md:21 | duty `repair-comment-reply-settle` on `instagram-sending-repair` (every minute, a due-date queue, off unless `SENDING_ENABLED`; the claim holds 5 min and clears a reply an hour old) handing `comment-reply-settle` tasks to `instagram-tasks` at `INSTAGRAM_INTAKE_LOW_PRIORITY`; due `reply_check_at`, counted `reply_check_count`; Meta's `GET /{comment_id}/replies` (`listInstagramCommentReplies`) · R4 `feat(app): ux-polish R4` ([AS-BUILT R4](../AS-BUILT.md#rows)) |
| WC-6 | CHANGED | the webhook intake reads a mention's author id and creates her contact | at mention intake, as today | contacts, the mention | as today (the event's retries); no id → stored as today with no contact | nobody | `data.mention-contact` | BRIEF.md:15 | the mention path of the intake on the Instagram webhook queue (unchanged job) — the reads ask `owner{id}` / `from{id,username}`, her contact through `recordInboundContactEvent` kind `mention` · R3 `feat(app): ux-polish R3` ([AS-BUILT R3](../AS-BUILT.md#rows)) |

## Before → after

| # | Background work | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| WC-1 | the daily snapshot | a permission refusal | logged only | recorded on the account's permission list | U2, [U-D7](decisions.md) |
| WC-2 | the hourly sweep | refused accounts | tasked every hour (one Meta call each) | skipped until a reconnect grants the permission | U2 |
| WC-3 | the daily snapshot | missed days | yesterday only — a missed day stays a gap | up to 7 ended days back, the account only | U3, [U-D8](decisions.md) |
| WC-6 | the mention intake | a mention from someone new | stored, no contact, no run | her contact created when Meta gives the author id; the run under the existing rules | U4, [U-D9](decisions.md) |
