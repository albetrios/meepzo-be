/**
 * The header Meta signs each Instagram webhook delivery in (route 61, WH4): `sha256=` and the hex
 * HMAC-SHA256 of the raw body with the app secret. Lower case, as Node delivers header names — the
 * raw-body registry keeps the body only when a request carries it (WH2).
 */
export const INSTAGRAM_WEBHOOK_SIGNATURE_HEADER = 'x-hub-signature-256';

/** The only `object` an Instagram delivery carries; any other is answered OK and stored nowhere (WH10). */
export const INSTAGRAM_WEBHOOK_OBJECT = 'instagram';

/** The only `hub.mode` Meta's subscription check may carry (route 60, WH4). */
export const INSTAGRAM_WEBHOOK_SUBSCRIBE_MODE = 'subscribe';

/**
 * The longest event key (4.A.10, `app.instagram_webhook_events.event_key` is `varchar(512)`): a
 * longer one is stored as `<prefix>:sha256:<64 hex>` of its parts.
 */
export const INSTAGRAM_WEBHOOK_EVENT_KEY_MAX_LENGTH = 512;

/**
 * The BullMQ priority of each intake job (feat-instagram-dm-sending § 5 WH5, WH11; BullMQ runs a
 * lower number first): chat events and Live comments `1`, comments `5`, and
 * {@link INSTAGRAM_INTAKE_LOW_PRIORITY} for a flooded account's comments and past comments — so
 * taps and typed answers never wait behind comments.
 */
export const INSTAGRAM_INTAKE_PRIORITY = {
  messages: 1,
  live: 1,
  comments: 5,
} as const;

/**
 * Minutes a comment intake job may wait in the queue before the every-minute pick-up raises it to
 * the messages' priority ({@link INSTAGRAM_INTAKE_PRIORITY} `messages`, 1) — fix-instagram-pipeline-tuning
 * T3, P-D7, WC-2: a steady stream of DM and Live intake jobs (priority 1) can no longer leave a
 * comment job at the comments' normal priority (5) waiting for minutes. A flooded account's comment
 * jobs ({@link INSTAGRAM_INTAKE_LOW_PRIORITY}, 10) wait {@link INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES}.
 * A one-contact tag-intake job ({@link INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY}, 5) waits the same, then
 * goes to the tail of priority 1 (fix-tag-intake-ageing).
 */
export const INSTAGRAM_COMMENT_INTAKE_AGE_MINUTES = 2;

/**
 * Minutes a comment intake job at {@link INSTAGRAM_INTAKE_LOW_PRIORITY} (10 — a flooded account's,
 * or a past-comments read's) or a bulk change's tag-intake job (10) may wait before the every-minute
 * pick-up raises it to priority 1, at the tail of that priority — behind the DM jobs already waiting
 * (fix-webhook-intake-load P-D7–P-D9; fix-tag-intake-ageing P-D2).
 *
 * @remarks
 * Narrows fix-instagram-pipeline-tuning P-D12 ("never raised"): BullMQ always takes the lowest
 * priority number first, so under a steady DM stream a priority-10 job was never taken and its
 * comments could miss Meta's 7-day private-reply window — and a bulk tag change's `tag_added`
 * automations never ran (TB-18). For its first 10 minutes a flood still yields to DMs and normal
 * comments. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_FLOODED_COMMENT_INTAKE_AGE_MINUTES = 10;

/**
 * The lowest intake priority (plan `INTAKE_LOW_PRIORITY`): an account's comments while more than
 * {@link INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT} of them wait, the comments a past-comments read added
 * (ROUTE row R41) and the tag events of a bulk change (WH15).
 */
export const INSTAGRAM_INTAKE_LOW_PRIORITY = 10;

/**
 * The priority of a tag-intake job naming one contact (WH15); several contacts take the lowest. Both
 * are raised to the tail of priority 1 once aged (fix-tag-intake-ageing).
 */
export const INSTAGRAM_TAG_EVENT_INTAKE_PRIORITY = 5;

/**
 * Waiting comment events of one account over which its comment intake runs at
 * {@link INSTAGRAM_INTAKE_LOW_PRIORITY} (plan `INTAKE_ACCOUNT_SOFT_LIMIT`, WH11) — a viral post
 * never slows other accounts.
 */
export const INSTAGRAM_INTAKE_ACCOUNT_SOFT_LIMIT = 500;

/**
 * How many comment-intake jobs one account may run side by side (scale review S11, P97): each claims
 * with `FOR UPDATE SKIP LOCKED`; her contact's lock keeps one person's comments in order.
 */
export const INSTAGRAM_COMMENT_INTAKE_JOBS_PER_ACCOUNT = 4;

/**
 * More than this many of her message events in the last minute are skipped `flood` (plan
 * `INBOUND_FLOOD_PER_MINUTE`, WH16, P63) — counted in Postgres from her saved events.
 */
export const INSTAGRAM_INBOUND_FLOOD_PER_MINUTE = 20;

/**
 * The owner's quiet time for one contact after she typed to her by hand (plan
 * `OWNER_CHAT_QUIET_HOURS`, WH10): "no other automation answered" waits this long.
 */
export const INSTAGRAM_OWNER_CHAT_QUIET_HOURS = 6;

/**
 * How far back an echo may match one of our own messages whose send was not saved with Meta's id
 * yet (WH10, WHQ1 / P62): exactly one such message of hers in this window → it is `sent`. Counted
 * back from the echo's own time (its `occurred_at`), not from when the intake takes it
 * (fix-late-send-proof B3).
 */
export const INSTAGRAM_ECHO_MATCH_MINUTES = 10;

/**
 * A comment whose webhook came more than this many minutes after it was written has its own time
 * read from Meta (WH12 step 2, 3 s, failing open to the received time).
 */
export const INSTAGRAM_LATE_COMMENT_MINUTES = 60;

/** A deadlock or a lock timeout retries the event's transaction this many times (WH12). */
export const INSTAGRAM_INTAKE_LOCK_RETRIES = 3;

/**
 * A `failed` event is tried again this many minutes later (`next_attempt_at`, WH12) by the pick-up
 * (WH17, ROUTE row R39), while its comment or message is under 7 days old.
 */
export const INSTAGRAM_WEBHOOK_EVENT_RETRY_AFTER_MINUTES = 60;

/**
 * The pick-up hands a waiting event back to intake once it waited this many minutes (WH17, WC-12)
 * and no intake run holds its lease ({@link INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES}).
 */
export const INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES = 1;

/**
 * A `failed` event is tried again while its trigger (the comment or message, by Meta's own time) is
 * younger than this many days (WH17, WH21) — a private reply's window (D9).
 */
export const INSTAGRAM_WEBHOOK_EVENT_RETRY_MAX_AGE_DAYS = 7;

/** Most due `failed` events one pick-up sends back (WH21) — more wait for the next minute. */
export const INSTAGRAM_WEBHOOK_EVENT_RETRY_BATCH_SIZE = 500;

/**
 * The missed-comment look's round (WC-26, plan §34 rule 19 `MISSED_CHECK_MINUTES`): every this many
 * minutes, one job per watched account, spread over the round.
 */
export const INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES = 30;

/**
 * How long a watched post Meta says no longer exists waits before the missed-comment look reads it
 * again (feat-instagram-collabs-and-media WK2): 6 hours.
 *
 * @remarks
 * Rationale: a deleted post would otherwise keep its old next-check time and take a place in every
 * 25-post round; at 6 hours it costs at most 4 Meta calls a day until its automation stops targeting
 * it (the watch then ends), and a post that was only hidden by a Meta hiccup comes back within 6
 * hours (a good read returns it to the 30-minute round and clears its "gone" time). Consequences of
 * change: shorter → more wasted calls and crowded rounds; longer → a wrongly-marked post's alert stays
 * open longer. Last reviewed: 2026-12-11.
 */
export const INSTAGRAM_GONE_POST_RECHECK_HOURS = 6;

/**
 * The full pass after an outage is spread over this many minutes across accounts (plan §34 rule 20
 * `MISSED_FULL_PASS_SPREAD_MINUTES`).
 */
export const INSTAGRAM_MISSED_COMMENT_FULL_PASS_SPREAD_MINUTES = 10;

/**
 * An account whose watched posts were last read more than this many minutes ago missed rounds — a
 * server, Redis or Postgres was down — and gets the full pass (WH17, P93): two rounds.
 */
export const INSTAGRAM_MISSED_COMMENT_OUTAGE_AFTER_MINUTES =
  2 * INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES;

/** Most posts one account's look reads, the ones read longest ago first (`MISSED_POSTS_PER_ROUND`, P93). */
export const INSTAGRAM_MISSED_COMMENT_POSTS_PER_ROUND = 25;

/** Only comments and posts of the last this many days are read (D9, P93) — the private reply's window. */
export const INSTAGRAM_MISSED_COMMENT_MAX_AGE_DAYS = 7;

/** A page reads back to the last seen comment minus this many minutes (WH17). */
export const INSTAGRAM_MISSED_COMMENT_OVERLAP_MINUTES = 10;

/** At most one Meta read a second per account (WH17). */
export const INSTAGRAM_MISSED_COMMENT_CALL_GAP_MILLISECONDS = 1000;

/**
 * Most comment pages one post's read takes in one look (50 a page — 2,000 comments, plan:L7429's
 * busy reel); the rest is read next round from the newest it reached.
 */
export const INSTAGRAM_MISSED_COMMENT_MAX_PAGES_PER_POST = 40;

/** The normal round is skipped while the connection's Meta usage is at this percentage or more (P51, MC19). */
export const INSTAGRAM_MISSED_COMMENT_ROUND_USAGE_STOP_PERCENT = 80;

/** The full pass stops while the connection's Meta usage is at this percentage or more (P93). */
export const INSTAGRAM_MISSED_COMMENT_FULL_PASS_USAGE_STOP_PERCENT = 60;

/**
 * Most accounts one sweep hands a look to (the read is capped; more come next round) — the path
 * while `SCALED_SWEEPS_ENABLED` is off; the due-date sweep has no cap (fix-dm-engine-hardening IA1).
 */
export const INSTAGRAM_MISSED_COMMENT_SWEEP_ACCOUNT_LIMIT = 5000;

/**
 * A webhook gap (fix-dm-engine-hardening R14, IA2): a normally busy account with no comment webhook
 * for this many minutes gets its missed-comment check brought forward.
 */
export const INSTAGRAM_MISSED_COMMENT_GAP_MINUTES = 10;

/**
 * "Normally busy" for the gap rule (IA2): a watched post of the account saw a comment within this
 * many minutes.
 */
export const INSTAGRAM_MISSED_COMMENT_BUSY_WINDOW_MINUTES = 60;

/** The normal round's job priority on `instagram-tasks` — the low priority of every background read. */
export const INSTAGRAM_MISSED_COMMENT_ROUND_PRIORITY = INSTAGRAM_INTAKE_LOW_PRIORITY;

/**
 * The full pass's job priority — below every other task on the queue (P93: the lowest priority), so
 * sends, profile reads and account jobs go first.
 */
export const INSTAGRAM_MISSED_COMMENT_FULL_PASS_PRIORITY = 2 * INSTAGRAM_INTAKE_LOW_PRIORITY;

/**
 * How long a processed event keeps its masked payload (fix-dm-engine-hardening WH4, D7, WC-17):
 * `payload_expires_at` = processed + this many hours; the hourly app clean-up then removes it, and
 * the operator replay (`pnpm ops:instagram-webhook:replay`) sends a **skipped** event (except
 * `erased` / `unsent`) back to intake inside the window (a failed one keeps its body and is replayable too; a processed one never is).
 */
export const INSTAGRAM_WEBHOOK_EVENT_MASKED_PAYLOAD_KEEP_HOURS = 72;

/**
 * How long an unsend's marker keeps her later-arriving message from starting anything
 * (fix-dm-engine-hardening WH5), in hours.
 */
export const INSTAGRAM_WEBHOOK_UNSEND_MARKER_HOURS = 24;

/**
 * Most events one operator replay sends back to intake (fix-dm-engine-hardening WH4) — a larger
 * window is replayed in several runs.
 */
export const INSTAGRAM_WEBHOOK_EVENT_REPLAY_MAX_EVENTS = 5000;
