/**
 * The saved reply's limits (feat-instagram-inbox routes-final § 3.3, SR1–SR6): the organization's reusable
 * reply texts, shared across channels (I-D2).
 */

/** A title: 1 to this many characters; unique among the organization's live rows, any case (SR3). */
export const SAVED_REPLY_TITLE_MAX_CHARACTERS = 100;

/** A text: 1 to this many UTF-8 bytes (3.3) — Meta's DM limit is in bytes. */
export const SAVED_REPLY_TEXT_MAX_BYTES = 1000;

/**
 * The most live saved replies one organization holds (routes-final § 3.3, the row cap) — past it,
 * route 171 answers `409 resource_limit_reached`.
 *
 * @remarks
 * Rationale: the reply box lists every title; 500 keeps that list and its title index small, far
 * above what a team writes by hand. Consequences of change: decreasing → a team at the old cap can
 * add none until it deletes some (existing rows stay); increasing → a longer picker. Last reviewed:
 * 2026-11-27.
 */
export const SAVED_REPLIES_MAX_PER_ORGANIZATION = 500;

/** The list's sorts (route 170, 3.8): `title` (the default, A→Z) or `use_count` (most used first). */
export const SAVED_REPLY_SORT_FIELDS = ['title', 'use_count'] as const;

/** One of {@link SAVED_REPLY_SORT_FIELDS}. */
export type SavedReplySortField = (typeof SAVED_REPLY_SORT_FIELDS)[number];

/** The audit resource of every saved-reply write (3.10). */
export const SAVED_REPLY_AUDIT_RESOURCE_TYPE = 'saved_reply';

/**
 * The advisory-lock namespace (`classid`) that serializes one organization's saved-reply adds, so
 * two concurrent adds cannot both pass the row cap — combined with the organization's internal id
 * as the `objid`. ASCII `SVRP`; only its stability and distinctness matter.
 */
export const SAVED_REPLY_CAP_ADVISORY_LOCK_NAMESPACE = 0x53_56_52_50;

/** The placeholders a saved reply may hold (SR6), filled from the contact when route 165 sends it. */
export const SAVED_REPLY_PLACEHOLDERS = ['{first_name}', '{username}'] as const;
