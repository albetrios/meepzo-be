/**
 * Instagram automation policy constants (launch-2026-11-20-ujai): webhook event processing and the
 * webhook's subscription check (routes-final § 4.A), and how long runs, comment logs and deleted
 * automations are kept (§ 3).
 */

import { DAYS_PER_YEAR } from './ttl.constants.js';

/**
 * Processing attempts after which an Instagram webhook event is `failed` (WH12, WH14): the 5th
 * failed attempt marks it `failed` with its error and the account's next event runs. Counts only
 * attempts in which our handling ran — an Instagram outage (open circuit) spends none.
 *
 * @remarks
 * Smaller than `STRIPE_WEBHOOK_MAX_PROCESSING_ATTEMPTS` because one account's later events wait
 * behind a failing one (WQ3, D28): five attempts with growing waits from 5 seconds hold the
 * account back about one to two minutes. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_EVENT_MAX_PROCESSING_ATTEMPTS = 5;

/**
 * How long one intake claim holds an Instagram webhook event — the lease (WH12, D15).
 *
 * @remarks
 * A claim older than this no longer holds, so a run that crashed mid-event frees it; the
 * every-minute pick-up re-adds the intake job of an event that waited a minute
 * (`INSTAGRAM_WEBHOOK_EVENT_PICK_UP_AFTER_MINUTES`, WH17 — R39) and is not leased this long.
 * Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_EVENT_STUCK_AFTER_MINUTES = 5;

/**
 * Events one processing job handles before its account yields the worker slot (WH12): it then adds
 * one follow-up job, so a busy account never keeps the other accounts waiting.
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_EVENTS_PER_JOB = 25;

/**
 * The longest `hub.challenge` the Instagram webhook's subscription check echoes (route 16, 4.A.8).
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_CHALLENGE_MAX_LENGTH = 256;

/**
 * Days a deleted automation is kept before the daily purge removes it for good, once no run or
 * comment log points at it (AQ7, AU25, WC-15). A product rule, not a setting — unlike the other
 * tombstones' `TOMBSTONE_RETENTION_DAYS`.
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const AUTOMATION_TOMBSTONE_RETENTION_DAYS = 180;

/**
 * Months a message month count (`app.message_month_counts`) is kept, counted from the month's first
 * day, before the hourly clean-up deletes it (feat-instagram-dm-sending WC-54): the current month and
 * the twelve before it stay readable.
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const MESSAGE_MONTH_COUNT_KEEP_MONTHS = 13;

/**
 * Minutes a channel connection's login state stays usable (routes-final § 1 MC3, MC4, P26): the
 * one-use Redis value routes 1 and 40 mint and the callback (route 2) reads and deletes.
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const CONNECT_STATE_MINUTES = 10;

/**
 * How long one Instagram profile read may take during a pick before the pick goes on without it
 * (routes-final § 1 MC3, MC7 — fails open, the username is enough).
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const PROFILE_READ_TIMEOUT_MILLISECONDS = 3000;

/**
 * Meta usage percentage from which every channel's calls on that connection slow down
 * (routes-final § 1 MC19, P51, plan:L2353–L2360).
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const META_USAGE_SLOW_PERCENT = 80;

/**
 * Meta usage percentage from which every channel's calls on that connection wait until the time
 * Meta gave, else {@link META_USAGE_DEFAULT_WAIT_MINUTES} (routes-final § 1 MC19, P51).
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const META_USAGE_WAIT_PERCENT = 95;

/**
 * Minutes a connection waits at {@link META_USAGE_WAIT_PERCENT} when Meta's answer names no
 * `estimated_time_to_regain_access` (routes-final § 1 MC19).
 *
 * @remarks
 * Rationale: `src/POLICIES.md`.
 */
export const META_USAGE_DEFAULT_WAIT_MINUTES = 15;

/**
 * Days an Instagram webhook event, its key and their day parts are kept — and the replay guard: an
 * event whose Meta time is older than this is never saved (feat-instagram-dm-sending § 5.B, WH9
 * step 5, WH19, WH20, WH24; P33, D15).
 *
 * @remarks
 * One number for the three (WHC6, WHC15): a key part older than this may already be dropped, so an
 * older event could no longer be recognised as a repeat. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_EVENT_KEEP_DAYS = 8;

/**
 * How many UTC days either side of its own day the store function looks for an event's key before
 * saving it (WH9 step 6, WH20): a repeat whose day moved is still a repeat.
 *
 * @remarks
 * A `changes[]` item (a comment) has no time of its own, so its day is the entry's `time` — when
 * Meta *sent* it, which moves with every retry (Meta retries for up to 36 hours, so at most two UTC
 * days later), and the missed-comment check files the same comment under the comment's own time.
 * Keys are ids (`comment:<id>`, `message:<mid>`) or carry their own time, so a key found on a nearby
 * day is always the same event.
 */
export const INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS = 2;

/**
 * The webhook store unit's `statement_timeout`, in milliseconds (feat-instagram-dm-sending § 5,
 * WH2, WHC2; plan `WEBHOOK_SAVE_TIMEOUT_MS`): a statement of the unit that runs longer is
 * cancelled, nothing is stored and Meta is answered `503` — inside its 5-second budget — so it
 * delivers again (P32: no Redis buffer).
 *
 * @remarks
 * Below the HTTP connection's own statement timeout (`DATABASE_HTTP_STATEMENT_TIMEOUT_MS`, 5 s).
 * Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS = 3_000;

/**
 * The wait, in milliseconds, before the webhook receiver tries a store batch once more after
 * Postgres killed it as a deadlock victim (`40P01`) or for a serialization failure (`40001`) —
 * plus up to as much again at random, so 100–199 ms (fix-webhook-deadlock-answer P-D2, P-D6).
 *
 * @remarks
 * Fake test TB-27: the hourly partition upkeep and the webhook store locked
 * `app.instagram_webhook_events` and `tenancy.organizations` in opposite orders; the deliveries
 * Postgres killed answered `409` with nothing stored. One retry absorbs it; a retry that fails again
 * is a `503` with `Retry-After`. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_STORE_LOCK_RETRY_DELAY_MS = 100;

/**
 * How many accounts' entries of one Meta delivery the receiver stores at once (WH9, WH2): Meta
 * batches up to 1,000 updates across accounts, and one after another each slow unit (up to
 * {@link INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS}) would add up past Meta's answer budget, so the whole
 * batch would be delivered again.
 *
 * @remarks
 * One account's entries still go one after another, in delivery order (its events' `created_at`
 * and id order is intake's claim order), in batches of {@link INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS}. Each running unit holds one connection of the HTTP pool
 * (`DATABASE_POOL_MAX`, 80 by default). The cap is process-wide, not per delivery
 * ({@link INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME}, P262): however many deliveries arrive at
 * once, the webhook store holds at most 8 connections, leaving the rest to other requests; a unit
 * that finds no slot within the limiter's wait fails its entry, so Meta's retry brings it back.
 */
export const INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY = 8;

/**
 * Most events one store unit of the webhook receiver takes (fix-webhook-intake-load P-D1, P-D5):
 * one account's consecutive entries of a delivery are stored together, up to this many items
 * (`changes` + `messaging`), in one organization lookup and one unit — its keys and events each in
 * one multi-row insert — so a 1,000-entry delivery of one account is 4 units, not 1,000.
 *
 * @remarks
 * An entry with more items is a batch alone. 250 rows stay far below Postgres' bind-parameter
 * limit and well inside {@link INSTAGRAM_WEBHOOK_STORE_TIMEOUT_MS}. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_STORE_BATCH_EVENTS = 250;

/**
 * The name of the process-wide database slot limiter the webhook store's units share
 * (feat-instagram-dm-sending P262), sized {@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY}.
 *
 * @remarks
 * One limiter per API process (`getWorkerDatabaseSlotLimiter`); every delivery in flight takes its
 * slots, so a burst of Meta deliveries cannot take the whole HTTP pool. With `FAIR_SENDING_ENABLED`
 * (fix-dm-engine-hardening WH3) it is capped at a quarter of that pool
 * ({@link INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR}) and gives one organization at most
 * {@link INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS} slots at once.
 */
export const INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME = 'instagram-webhook-store';

/**
 * The name of the process-wide database slot limiter the webhook store's organization lookups
 * share with `FAIR_SENDING_ENABLED` (fix-dm-engine-hardening WH3): the lookup that names an
 * entry's organization runs before the entry takes its store slot, so it takes a slot of this one.
 *
 * @remarks
 * Sized as {@link INSTAGRAM_WEBHOOK_STORE_SLOT_LIMITER_NAME} is, with no per-organization cap (the
 * organization is what the lookup finds out); a lookup that finds no slot within the limiter's
 * wait fails its entry with the store's `503`, so Meta delivers it again. Flag off, the whole
 * entry — lookup included — already runs inside one store slot, and this limiter is not used.
 */
export const INSTAGRAM_WEBHOOK_ORGANIZATION_LOOKUP_SLOT_LIMITER_NAME =
  'instagram-webhook-organization-lookup';

/**
 * The most webhook-store slots one organization holds at once with `FAIR_SENDING_ENABLED`
 * (fix-dm-engine-hardening WH3, D20): one viral tenant's deliveries never take the whole store.
 *
 * @remarks
 * Its further entries wait for one of its own slots (the limiter's 2 s), then answer `503` so Meta
 * delivers them again; every other organization's entries go past them. Rationale:
 * `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_STORE_ORGANIZATION_SLOTS = 2;

/**
 * With `FAIR_SENDING_ENABLED` the webhook store holds at most this fraction's denominator of the
 * HTTP pool (fix-dm-engine-hardening WH3, D20): `min(8, floor(DATABASE_POOL_MAX / 4))` slots, at
 * least 1 — a quarter of the pool.
 *
 * @remarks
 * With the default pool of 80 the cap stays 8 ({@link INSTAGRAM_WEBHOOK_ENTRY_STORE_CONCURRENCY});
 * a smaller pool lowers it, so the store never takes more than a quarter of the connections the UI
 * shares; the organization lookups before the store units are capped at the same number in their
 * own limiter ({@link INSTAGRAM_WEBHOOK_ORGANIZATION_LOOKUP_SLOT_LIMITER_NAME}). Read once, when the
 * process first stores an entry. Rationale: `src/POLICIES.md`.
 */
export const INSTAGRAM_WEBHOOK_STORE_POOL_SHARE_DIVISOR = 4;

/**
 * The longest opaque Meta id the database stores: a message id (`mid`) and a message file's
 * `attachment_id` (feat-instagram-dm-sending 6.B.3).
 *
 * @remarks
 * Meta documents both only as "string", with no format and no maximum. Real message ids run to 167
 * characters, past the 128 first assumed, which failed every result save of a sent message
 * (`20261126140000_app_instagram_messages_message_id_length.sql`); `attachment_id` had the same
 * 128 (`20261126150000_app_instagram_attachments_attachment_id_length.sql`). 1024 leaves room for
 * Meta to grow them and keeps an index entry far below Postgres's ~2.7 KB limit. Never add a format
 * CHECK to these columns: an encoding change at Meta would then fail the save again.
 */
export const INSTAGRAM_OPAQUE_ID_MAX_LENGTH = 1024;

/**
 * The longest text Instagram carries in a caption, a comment or a DM — 2,200 characters (Meta's limit):
 * the bound of every stored Instagram text (a conversation message, a comment and its reply, a mention).
 */
export const INSTAGRAM_TEXT_MAX_CHARACTERS = 2200;

/**
 * The longest numeric Meta id the database stores — Instagram user, account and Instagram-scoped
 * ids, media, comment, story and ad ids, a business id (feat-instagram-dm-sending 6.B.3).
 *
 * @remarks
 * Meta types these ids only as (numeric) strings; every documented example is 17 digits. They stay
 * strings, never `bigint`: a real id such as `17841405726653026` is past JavaScript's safe integer
 * range, so any `Number` on the way would silently change it. 64 leaves ample room; one constant
 * names the width every such column and reader uses.
 */
export const INSTAGRAM_ID_MAX_LENGTH = 64;

/** A numeric Meta id, digits only (the SQL CHECK and regex source every id column and reader share). */
export const INSTAGRAM_ID_PATTERN = `^[0-9]{1,${INSTAGRAM_ID_MAX_LENGTH}}$`;

/** {@link INSTAGRAM_ID_PATTERN} compiled, for the readers and request validators. */
export const INSTAGRAM_ID_REGEX = new RegExp(INSTAGRAM_ID_PATTERN);

/**
 * What the "Allow access to messages" probe found for an account (feat-meta-connect-flow IG1):
 * `on`, `off`, or `unknown` when Meta's answer did not say. The one list the probe's type, the
 * `app.instagram_accounts.message_access` column and its CHECK read.
 */
export const INSTAGRAM_MESSAGE_ACCESS_STATES = ['on', 'off', 'unknown'] as const;

/** One value of {@link INSTAGRAM_MESSAGE_ACCESS_STATES}. */
export type InstagramMessageAccessState = (typeof INSTAGRAM_MESSAGE_ACCESS_STATES)[number];

/**
 * Meta's `handoff_reason` on a Business Agent hand-off notice, as the account keeps it
 * (feat-never-silent RG3): a value outside the first three is stored as `other`. The one list the
 * `app.instagram_accounts.last_handoff_reason` column and its CHECK read.
 */
export const INSTAGRAM_HANDOFF_REASONS = [
  'purchase_intent',
  'payment_received',
  'human_requested',
  'other',
] as const;

/** One value of {@link INSTAGRAM_HANDOFF_REASONS}. */
export type InstagramHandoffReason = (typeof INSTAGRAM_HANDOFF_REASONS)[number];

/**
 * Days the insights' stored numbers are kept after their month's part ends (feat-instagram-insights
 * K3, B:36): the day counts, the daily Meta snapshots and the ended stories' numbers — 13 months
 * ({@link MESSAGE_MONTH_COUNT_KEEP_MONTHS} months of 365 / 12 days, rounded up: 396), within the
 * shared partition upkeep's 400-day bound.
 *
 * @remarks
 * Rationale: the brief keeps 13 months of history so a year compares with the one before (B:36).
 * Consequences of change: increasing → more parts kept (at most 400 days, the upkeep function's
 * bound); decreasing → the charts show less history. Last reviewed: 2026-11-29.
 */
export const INSTAGRAM_INSIGHTS_KEEP_DAYS = Math.ceil(
  (MESSAGE_MONTH_COUNT_KEEP_MONTHS * DAYS_PER_YEAR) / 12,
);

/**
 * The range the insights' reads show when `from` / `to` are not given (feat-instagram-insights
 * routes-final § 1.5, § 2.8): the last 30 days, today included, in the organization's time zone.
 *
 * @remarks
 * Rationale: the brief's "last 30 days" default view (B:40). Consequences of change: the screens'
 * first chart covers a different span. Last reviewed: 2026-11-29.
 */
export const INSTAGRAM_INSIGHTS_DEFAULT_RANGE_DAYS = 30;

/**
 * The furthest back an insights read reaches (feat-instagram-insights § 1.5): 13 months before today
 * — the stored numbers' retention ({@link INSTAGRAM_INSIGHTS_KEEP_DAYS}); older days are gone.
 */
export const INSTAGRAM_INSIGHTS_MAX_RANGE_MONTHS = MESSAGE_MONTH_COUNT_KEEP_MONTHS;
