import { RECORD_SHORT_TEXT_MAX_LENGTH } from '@/shared/constants/record-fields.constants.js';

/** The longest broadcast name, after trim (BC8, `chk_broadcasts_name`). */
export const BROADCAST_NAME_MAX_LENGTH = RECORD_SHORT_TEXT_MAX_LENGTH;

/** The most messages one broadcast sends (BC8: 1–3; a draft may hold 0). */
export const BROADCAST_MESSAGES_MAX_COUNT = 3;

/** The most bytes of the messages' JSON (BC8: at most 64 KB, `chk_broadcasts_messages`). */
export const BROADCAST_MESSAGES_MAX_BYTES = 65_536;

/** The furthest ahead a scheduled send may be (BC10: at most 30 days). */
export const BROADCAST_SCHEDULE_MAX_DAYS_AHEAD = 30;

/** The fewest days a "when her chat opens" broadcast waits (BC10: 1–7). */
export const BROADCAST_OPEN_WAIT_MIN_DAYS = 1;

/** The most days a "when her chat opens" broadcast waits (BC10). */
export const BROADCAST_OPEN_WAIT_MAX_DAYS = 7;

/**
 * The broadcast's statuses (BC9), moved by actions only: `draft` → `sending` · `scheduled` ·
 * `waiting_for_chats` (route 75); `scheduled` → `sending` (the start duty, R47); `sending` ·
 * `waiting_for_chats` → `done` (the end duty, R47); any but `done` → `cancelled`.
 */
export const BROADCAST_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'waiting_for_chats',
  'done',
  'cancelled',
] as const;

/** One of {@link BROADCAST_STATUSES}. */
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

/** The statuses a broadcast is "active" in — deleting one is `409 broadcast_active` (BC11). */
export const BROADCAST_ACTIVE_STATUSES = [
  'scheduled',
  'sending',
  'waiting_for_chats',
] as const satisfies readonly BroadcastStatus[];

/** The statuses route 76 may cancel from (BC9) — every one but `done` and `cancelled`. */
export const BROADCAST_CANCELLABLE_STATUSES = [
  'draft',
  ...BROADCAST_ACTIVE_STATUSES,
] as const satisfies readonly BroadcastStatus[];

/** The send modes, chosen at send (BC10). */
export const BROADCAST_MODES = ['now', 'scheduled', 'when_chat_opens'] as const;

/** One of {@link BROADCAST_MODES}. */
export type BroadcastMode = (typeof BROADCAST_MODES)[number];

/** The status each send mode moves a draft to (BC9, BC10). */
export const BROADCAST_STATUS_BY_MODE: Readonly<Record<BroadcastMode, BroadcastStatus>> = {
  now: 'sending',
  scheduled: 'scheduled',
  when_chat_opens: 'waiting_for_chats',
};

/**
 * Why a broadcast was cancelled (BC9, BC11): the owner, a move down (6's plan-change task), its
 * organization no longer active — suspended, archived or being erased (fix-dm-engine-hardening R12,
 * K12, BC5: the resume and end duties) — or an automation its conditions name no longer there
 * (purged after its deletion: the audience build, the "when her chat opens" match and the matched
 * count — fix-broadcast-missing-automation B-08), or its stored conditions that no longer read
 * or name a custom property since deleted (`audience_invalid` — the audience build's strict
 * re-read, feat-audience BC5, AU-D30; never a wider audience).
 */
export const BROADCAST_CANCEL_REASONS = [
  'owner',
  'plan_feature_off',
  'organization_off',
  'automation_gone',
  'audience_invalid',
] as const;

/**
 * How long a `sending` broadcast's last audience piece (or its start) may be old before the resume
 * duty re-enqueues its audience build (fix-dm-engine-hardening R12, BC1): 2 minutes.
 */
export const BROADCAST_AUDIENCE_RESUME_AFTER_SECONDS = 120;

/** One of {@link BROADCAST_CANCEL_REASONS}. */
export type BroadcastCancelReason = (typeof BROADCAST_CANCEL_REASONS)[number];

/** The list's sort fields (route 70, 7.A.8): newest first (default) or by name. */
export const BROADCAST_SORT_FIELDS = ['created_at', 'name'] as const;

/** One of {@link BROADCAST_SORT_FIELDS}. */
export type BroadcastSortField = (typeof BROADCAST_SORT_FIELDS)[number];

/** The audit resource of every broadcast route (BC6). */
export const BROADCAST_AUDIT_RESOURCE_TYPE = 'broadcast';

/**
 * Days a deleted broadcast or segment is kept before the hourly purge removes it for good (WC-62,
 * BC4, BCC3, P75, P9): a broadcast with its recipients and messages; a segment once no live
 * broadcast points at it.
 */
export const BROADCAST_TOMBSTONE_RETENTION_DAYS = 90;
