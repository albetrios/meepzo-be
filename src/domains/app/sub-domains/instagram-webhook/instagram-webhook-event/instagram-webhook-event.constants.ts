/**
 * Every value of `app.instagram_webhook_events.event_kind` (feat-instagram-dm-sending routes-final
 * § 5.B.3, WH18): what one `changes[]` or `messaging[]` item of a Meta delivery is — 14 values,
 * `read` gone (read receipts are never saved); `unsend` (her message taken back, `is_deleted`) since
 * fix-dm-engine-hardening WH5, with `SCALED_SWEEPS_ENABLED`. Mirrors
 * `chk_instagram_webhook_events_kind` and route 62's `event_kind` filter.
 */
export const INSTAGRAM_WEBHOOK_EVENT_KINDS = [
  'comment',
  'live_comment',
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
]);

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
