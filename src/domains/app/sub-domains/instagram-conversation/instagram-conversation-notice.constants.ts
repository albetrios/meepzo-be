/**
 * The team inbox's notices (feat-instagram-inbox CV10, ROUTE row R12): when the window-closing
 * notice goes, how many one organization's check tells per run, and where a notice links.
 */

/**
 * The window-closing notice goes once a conversation waiting on the team has at most this long left
 * of its messaging window — the 24-hour one or the 7-day ad one, whichever ends later (CV10, AC-5.2,
 * fix-automation-leftovers L-D5); route 155's `is_window_closing` reads the same lead (L-D8).
 *
 * @remarks
 * Rationale: two hours leaves a member time to answer before Meta closes the window. Consequences of
 * change: decreasing → a later warning a busy member may miss; increasing → an earlier one, more
 * often for conversations someone would have answered anyway. Last reviewed: 2026-11-27.
 */
export const INSTAGRAM_CONVERSATION_WINDOW_CLOSING_LEAD_MILLISECONDS = 2 * 60 * 60 * 1000;

/** The window-closing check tells at most this many conversations of one organization per run. */
export const INSTAGRAM_CONVERSATION_WINDOW_CLOSING_BATCH_SIZE = 200;

/** The team inbox in the frontend; a notice links to `/inbox/<igcv_…>`. */
export const INSTAGRAM_INBOX_FRONTEND_PATH = '/inbox';
