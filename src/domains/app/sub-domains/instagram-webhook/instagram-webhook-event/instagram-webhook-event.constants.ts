/**
 * Every value of `app.instagram_webhook_events.event_kind` (feat-instagram-dm-sending routes-final
 * § 5.B.3, WH18): what one `changes[]` or `messaging[]` item of a Meta delivery is — 18 values,
 * `read` gone (a read receipt is saved as `seen` since feat-instagram-inbox R11). Her unsend
 * (`is_deleted`) is `unsend` with `SCALED_SWEEPS_ENABLED` on (fix-dm-engine-hardening WH5 — it ends
 * what the message started, and the inbox erases the message) and `unsent` with it off (the inbox
 * erase alone, feat-instagram-inbox R11). Mirrors `chk_instagram_webhook_events_kind` and route 62's
 * `event_kind` filter.
 */
export const INSTAGRAM_WEBHOOK_EVENT_KINDS = [
  'comment',
  'live_comment',
  /** An @mention of the account in another account's caption or comment (feat-instagram-engage IM1, R6). */
  'mention',
  /** An ended story's final numbers (`story_insights`) — the insights' story list (feat-instagram-insights IN4, R9). */
  'story_insight',
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
  'postback',
  'ice_breaker',
  'referral',
  'reaction',
  'echo',
  'edit',
  /** Her unsend (`is_deleted`) with `SCALED_SWEEPS_ENABLED` on — ends its runs, the inbox erases it (WH5). */
  'unsend',
  /** Her unsend of a message (`is_deleted`) with the flag off — the inbox erases its text (feat-instagram-inbox R11). */
  'unsent',
  /** Her read receipt (`messaging_seen`) — the inbox marks our messages seen (CV9, R11). */
  'seen',
  'unknown',
] as const;

/** One value of {@link INSTAGRAM_WEBHOOK_EVENT_KINDS}. */
export type InstagramWebhookEventKind = (typeof INSTAGRAM_WEBHOOK_EVENT_KINDS)[number];

/**
 * The event kinds that only arrive with `instagram_manage_messages` (Meta's `messages`,
 * `messaging_postbacks`, `messaging_referral` and `message_reactions` fields) — what Meta's
 * Unified Login limit withholds from an account shared without its Facebook Page (P358). Comments,
 * Live comments and `unknown` items do not count.
 */
export const INSTAGRAM_MESSAGING_EVENT_KINDS: ReadonlySet<InstagramWebhookEventKind> = new Set([
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
  'postback',
  'ice_breaker',
  'referral',
  'reaction',
  'echo',
  'edit',
  'unsend',
  'unsent',
  'seen',
]);

/**
 * The kinds the team inbox reads (feat-instagram-inbox I-D22): with an account's automation switch
 * off they are still taken in — her contact and the inbox get them — while no automation runs. The
 * messaging kinds; comments, Live comments and mentions are taken in too
 * ({@link INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS}); `unknown` items keep the switch's skip.
 *
 * @remarks
 * Rationale: the switch stops automations, not the team's inbox (the user's decision, I-D22).
 * Consequences of change: a kind added here reaches the inbox with automations off; one removed is
 * skipped `automation_disabled` again. Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_INBOX_EVENT_KINDS: ReadonlySet<InstagramWebhookEventKind> =
  INSTAGRAM_MESSAGING_EVENT_KINDS;

/**
 * The kinds taken in with an account's automation switch off: the inbox's
 * ({@link INSTAGRAM_INBOX_EVENT_KINDS}), a `comment` and a `live_comment` — every comment is stored
 * for the comment inbox (feat-instagram-engage IC1) — and a `mention` — every mention is stored for
 * the team's list (IM1) — and a `story_insight` — an ended story's numbers are the team's
 * (feat-instagram-insights IN4); with the switch off no automation runs.
 *
 * @remarks
 * Rationale: the switch stops automations, not what the team reads (I-D22, IC1, IM1). Consequences
 * of change: a kind added here is stored with automations off; one removed is skipped
 * `automation_disabled`. The missed-comment look stays automation-only (it spends Meta reads to
 * recover comments for a run). Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS: ReadonlySet<InstagramWebhookEventKind> =
  new Set([...INSTAGRAM_INBOX_EVENT_KINDS, 'comment', 'live_comment', 'mention', 'story_insight']);

/**
 * Every value of the generated `app.instagram_webhook_events.intake_group` (WH11): `comments` for a
 * `comment`, `live` for a `live_comment`, `messages` for every other kind — each intake job claims
 * only its own group.
 */
export const INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS = ['comments', 'live', 'messages'] as const;

/** One value of {@link INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS}. */
export type InstagramWebhookEventIntakeGroup =
  (typeof INSTAGRAM_WEBHOOK_EVENT_INTAKE_GROUPS)[number];

/**
 * Every value of `app.instagram_webhook_events.status`, in the order an event moves (WH12): born
 * `received` (or already `skipped`), then one of the three final statuses. `queued` is no longer
 * written (S25, P97 — ROUTE row R38) and stays for rows saved before. Mirrors
 * `chk_instagram_webhook_events_status`.
 */
export const INSTAGRAM_WEBHOOK_EVENT_STATUSES = [
  'received',
  'queued',
  'processed',
  'skipped',
  'failed',
] as const;

/** One value of {@link INSTAGRAM_WEBHOOK_EVENT_STATUSES}. */
export type InstagramWebhookEventStatus = (typeof INSTAGRAM_WEBHOOK_EVENT_STATUSES)[number];

/** The two statuses of an event still waiting for processing — the claim and the pick-up read them. */
export const INSTAGRAM_WEBHOOK_EVENT_WAITING_STATUSES = [
  'received',
  'queued',
] as const satisfies readonly InstagramWebhookEventStatus[];

/**
 * Every value of `app.instagram_webhook_events.skip_reason` (feat-instagram-dm-sending § 5.B.3,
 * WH18): the automation switch off, an account revoked before intake, the account's own comment
 * (P24), an edit, an unsupported item, the inbound flood guard (WH16), and — fix-dm-engine-hardening,
 * with `SCALED_SWEEPS_ENABLED` — `erased` (her Meta time is before her contact's erasure, WH6) and
 * `unsent` (she took the message back before it was taken in, WH5). `echo`, `read_receipt` and
 * `reaction` are gone. `unknown_account` is not one — an unknown or revoked account's events are
 * never stored (WH3). Mirrors `chk_instagram_webhook_events_skip_reason`.
 */
export const INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS = [
  'automation_disabled',
  'account_disconnected',
  'own_comment',
  'edit',
  'unsupported',
  'flood',
  'erased',
  'unsent',
] as const;

/** One value of {@link INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS}. */
export type InstagramWebhookEventSkipReason = (typeof INSTAGRAM_WEBHOOK_EVENT_SKIP_REASONS)[number];

/**
 * The skip reasons that are final (fix-dm-engine-hardening WH4, WH5, WH6): the operator replay never
 * sends an event skipped for one of them back to intake. A second pass could not decide them again —
 * the unsend marker is looked back on for 24 h only while the payload lives 72 h, and with
 * `SCALED_SWEEPS_ENABLED` off the erasure check is skipped — so a replay could start a run for a
 * message she took back or a contact that was erased.
 */
export const INSTAGRAM_WEBHOOK_EVENT_FINAL_SKIP_REASONS = [
  'erased',
  'unsent',
] as const satisfies readonly InstagramWebhookEventSkipReason[];

/**
 * The prefix of an unsend's key (`unsend:<mid>`, fix-dm-engine-hardening WH5): the key row is also
 * the marker that keeps her later-arriving message from starting anything.
 */
export const INSTAGRAM_WEBHOOK_UNSEND_KEY_PREFIX = 'unsend';

/**
 * The prefix of a contact erasure's marker key (`erased:<her Instagram id>`, fix-dm-engine-hardening
 * WH6): written in the erase's commit; its `received_at` is the erasure time intake compares an
 * event's Meta time with.
 */
export const INSTAGRAM_WEBHOOK_ERASED_KEY_PREFIX = 'erased';
