import { INSTAGRAM_TEXT_MAX_CHARACTERS } from '@/shared/constants/instagram.constants.js';
import { AUTOMATION_RUN_KEEP_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';

/**
 * The comment inbox's fixed lists and limits (feat-instagram-engage routes-final § 1, IC1–IC6): who
 * answered a comment, the team reply's length, the list's page and the retention.
 */

/**
 * Who answered a comment as the row stores it (IC2): nobody yet, or the team (route 176). An
 * automation's answer is read from the comment log, never copied here (K1).
 */
export const INSTAGRAM_COMMENT_REPLY_STATES = ['none', 'team'] as const;

/** One value of {@link INSTAGRAM_COMMENT_REPLY_STATES}. */
export type InstagramCommentReplyState = (typeof INSTAGRAM_COMMENT_REPLY_STATES)[number];

/**
 * Who answered a comment as route 175 shows and filters it (IC2): the team wins over an automation
 * that also answered; `unconfirmed` (change-instagram-ux-polish CM2, CM5) — a team reply Meta may
 * hold, sent without an answer — wins over both while it settles. Never stored in `reply_state`.
 */
export const INSTAGRAM_COMMENT_ANSWERED_BY = ['none', 'automation', 'team', 'unconfirmed'] as const;

/** One value of {@link INSTAGRAM_COMMENT_ANSWERED_BY}. */
export type InstagramCommentAnsweredBy = (typeof INSTAGRAM_COMMENT_ANSWERED_BY)[number];

/** Route 175's `answered` filter: one of {@link INSTAGRAM_COMMENT_ANSWERED_BY}, or `any`. */
export const INSTAGRAM_COMMENT_ANSWERED_FILTERS = [
  ...INSTAGRAM_COMMENT_ANSWERED_BY,
  'any',
] as const;

/** One value of {@link INSTAGRAM_COMMENT_ANSWERED_FILTERS}. */
export type InstagramCommentAnsweredFilter = (typeof INSTAGRAM_COMMENT_ANSWERED_FILTERS)[number];

/**
 * A comment's and a team reply's longest text (route 176, routes-final § 1.8) — Instagram's
 * comment limit.
 *
 * @remarks
 * Rationale: Meta's comment length ⚠️ unverified (owner test EO1); a stored comment is bounded by
 * the same number. Consequences of change: decreasing → a long comment is cut at intake and a long
 * reply refused `400`; increasing → a reply Meta may refuse. Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_COMMENT_TEXT_MAX_CHARACTERS = INSTAGRAM_TEXT_MAX_CHARACTERS;

/** Route 175's largest page (routes-final § 1.8). */
export const INSTAGRAM_COMMENT_LIST_MAX_LIMIT = 50;

/**
 * How long a stored comment is kept (IC5, E-D3): its month part is dropped by the shared partition
 * upkeep this many days after it ends — the comment log's rule.
 *
 * @remarks
 * Rationale: the run / comment-log retention (`AUTOMATION_RUN_KEEP_DAYS`, E-D3). Consequences of
 * change: decreasing → older comments leave the inbox sooner; increasing → more personal data kept.
 * Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_COMMENT_KEEP_DAYS = AUTOMATION_RUN_KEEP_DAYS;

/** The audit resource of the comment writes (routes 176–179). */
export const INSTAGRAM_COMMENT_AUDIT_RESOURCE_TYPE = 'instagram_comment';

/**
 * The reply settle's most counted reads of one unconfirmed reply (change-instagram-ux-polish CM3,
 * U-D10, WC-5): after the third "not found" the reply settles as not posted and the comment shows its
 * stored state again.
 *
 * @remarks
 * Rationale: three reads over about 15 minutes catch Meta's late publish without reading forever.
 * Consequences of change: the `chk_instagram_comments_reply_check_count` CHECK holds it (a forward
 * migration); increasing → more Meta reads per silent reply. Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT = 3;

/**
 * When each settle read is due, in minutes after the reply was sent (CM1, CM3): +2, +6 and +15 — one
 * entry per read, so its length is {@link INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT}.
 *
 * @remarks
 * Rationale: U-D10's "about 15 minutes" (WC-5). Consequences of change: how long a comment shows
 * `unconfirmed` and a second reply is refused. Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_CHECK_AFTER_MINUTES = [2, 6, 15] as const;

/**
 * Minutes a settle read waits again without counting (CM3): Meta down, busy, or the pace at `wait` —
 * also the duty's claim hold, so a lost task brings the comment due again after it.
 *
 * @remarks
 * Rationale: CM3's 5 minutes. Consequences of change: shorter → more reads while Meta is down.
 * Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES = 5;

/**
 * The latest a settle read may run, in minutes after the reply (CM3's 1-hour cap): a read that would
 * be due later — or a reply still unconfirmed by then — settles as not found.
 *
 * @remarks
 * Rationale: an outage never keeps a comment `unconfirmed` (and its second reply refused) for long.
 * Consequences of change: longer → a longer refusal of a second reply during an outage. Last
 * reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_CHECK_CAP_MINUTES = 60;

/**
 * How much earlier than the stored send time Meta's own time of the found reply may be (CM3): a reply
 * timestamped at or after `unconfirmed_reply_at` less this many minutes is the sent one.
 *
 * @remarks
 * Rationale: Meta's clock and ours differ a little. Consequences of change: wider → an older reply
 * with the same text could be taken for the sent one. Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_MATCH_EARLY_MINUTES = 5;

/**
 * The most pages of a comment's replies one settle read looks through (CM3) — Meta's page size each
 * (`INSTAGRAM_COMMENT_PAGE_SIZE`, 50).
 *
 * @remarks
 * Rationale: a comment rarely has more than a few replies; the cap bounds one read's Meta calls.
 * Consequences of change: decreasing → a reply under a very busy comment may read as not found.
 * Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_COMMENT_REPLY_CHECK_MAX_PAGES = 4;

/**
 * Seconds the per-comment reply lock lives at most (fix-instagram-pipeline-tuning T4, P-D8, P-D13):
 * held over route 176's whole write — from before the comment is read and its unconfirmed check
 * until the row is saved — so two team members replying to one comment at the same moment with
 * different idempotency keys post once — the second answers `409 instagram_comment_reply_in_progress`,
 * or, arriving after a maybe-sent first reply, `409 instagram_comment_reply_unconfirmed`.
 *
 * @remarks
 * Rationale: the locked section is the Meta Graph call (its own timeout 10 s, `outbound-defaults.ts`,
 * `meta-graph`, no retry) plus a handful of database statements around it (the comment read, the
 * unconfirmed check, the pace read, the save — up to two tries), each capped by the HTTP statement
 * timeout (5 s); 60 s covers that worst case and a slow Redis release, so the lock never lapses
 * mid-write (30 s did not once the save moved inside, P-D13). It is released in a `finally` as soon
 * as the row is saved — the TTL only matters for a process that died holding it. Consequences of
 * change: shorter than the locked section → a second reply could pass while the first is still with
 * Meta or being saved; longer → after a crash the comment refuses replies until it expires. Last
 * reviewed: 2026-12-01.
 */
export const INSTAGRAM_COMMENT_REPLY_LOCK_TTL_SECONDS = 60;
