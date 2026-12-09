import { RECORD_SHORT_TEXT_MAX_LENGTH } from '@/shared/constants/record-fields.constants.js';

// The segment's own values. The condition language's vocabulary and caps — fields, states, the
// 20-condition and 4,000-character caps, the look-back windows — live in
// `broadcast-segment-condition.constants.ts` (feat-audience BS2, BSC1).

/** The longest segment name, after trim (BC12, `chk_segments_name`). */
export const SEGMENT_NAME_MAX_LENGTH = RECORD_SHORT_TEXT_MAX_LENGTH;

/** The inline audience count's statement timeout (BC14): past it, the count goes to the background. */
export const SEGMENT_AUDIENCE_COUNT_STATEMENT_TIMEOUT_MS = 2000;

/**
 * The background count's statement timeout (WC-39 — the `segment-count` task, scale review S19's
 * fix): 30 s, so one organization's million-contact count cannot hold a database place for the
 * worker's 300 s default.
 */
export const SEGMENT_BACKGROUND_COUNT_STATEMENT_TIMEOUT_MS = 30_000;

/** The list's sort fields (route 77, 7.B.8): by name (default) or newest first. */
export const SEGMENT_SORT_FIELDS = ['name', 'created_at'] as const;

/** One of {@link SEGMENT_SORT_FIELDS}. */
export type SegmentSortField = (typeof SEGMENT_SORT_FIELDS)[number];

/** The audit resource of every segment route (BC6). */
export const SEGMENT_AUDIT_RESOURCE_TYPE = 'segment';
