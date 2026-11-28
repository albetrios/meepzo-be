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
 * that also answered.
 */
export const INSTAGRAM_COMMENT_ANSWERED_BY = ['none', 'automation', 'team'] as const;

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
