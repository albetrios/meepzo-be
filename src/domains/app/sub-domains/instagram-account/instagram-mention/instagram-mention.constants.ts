import { INSTAGRAM_TEXT_MAX_CHARACTERS } from '@/shared/constants/instagram.constants.js';
import { AUTOMATION_RUN_KEEP_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { AUTOMATION_MENTION_SOURCES } from '@/domains/app/sub-domains/automation/automation.constants.js';

/**
 * The Instagram mention's fixed lists and limits (feat-instagram-engage routes-final § 2, IM1–IM7): where
 * the account was @mentioned, how much of the mention is kept, and the list pages.
 */

/**
 * Where the account was @mentioned (IM2, E-D4): in another account's `caption`, or in a `comment`.
 * Both start the `mention` trigger — the automation's own list (`AUTOMATION_MENTION_SOURCES`, channel-neutral).
 */
export const INSTAGRAM_MENTION_SOURCES = AUTOMATION_MENTION_SOURCES;

/** One value of {@link INSTAGRAM_MENTION_SOURCES}. */
export type InstagramMentionSource = (typeof INSTAGRAM_MENTION_SOURCES)[number];

/** The mention's text as stored (routes-final § 2.3): at most this many characters — Meta's caption limit. */
export const INSTAGRAM_MENTION_TEXT_MAX_CHARACTERS = INSTAGRAM_TEXT_MAX_CHARACTERS;

/** A media type as Meta reports it on the mentioned media (`IMAGE`, `VIDEO`, `CAROUSEL_ALBUM`), lower case. */
export const INSTAGRAM_MENTION_MEDIA_TYPE_MAX_LENGTH = 20;

/**
 * Days a mention is kept (IM5, E-D3): the comment log's 90 days — its month part is dropped by the
 * shared partition upkeep after them.
 *
 * @remarks
 * Rationale: the brief keeps comments and mentions for the comment log's own retention (B:38).
 * Consequences of change: increasing → mentions (personal data) stay longer; decreasing → the list
 * shows less history. Last reviewed: 2026-11-28.
 */
export const INSTAGRAM_MENTION_KEEP_DAYS = AUTOMATION_RUN_KEEP_DAYS;

/** The mention list's page (route 180): at most this many rows. */
export const INSTAGRAM_MENTION_LIST_MAX_LIMIT = 50;

/**
 * The text repair's most reads of one mention (change-instagram-ux-polish MN4, U-D12, WC-4): after
 * the intake's own read failed, at most this many more — then the row keeps no text and the list
 * shows "open on Instagram".
 *
 * @remarks
 * Rationale: a mention's text is the caption or comment at intake time; Meta answers it later or not
 * at all, so a few spaced reads catch a passing outage without reading forever. Consequences of
 * change: the `chk_instagram_mentions_text_reread_count` CHECK holds it (a forward migration);
 * increasing → more background Meta calls per blank mention. Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT = 3;

/**
 * When each of the repair's reads is due, in minutes after the mention (MN4, WC-4): the first at
 * +15 minutes, the second at +2 hours, the third at +24 hours — one entry per read, so its length is
 * {@link INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT}.
 *
 * @remarks
 * Rationale: spaced past a short outage (15 min), a long one (2 h) and a day. Consequences of change:
 * the spacing of every blank mention's reads; a read that runs late keeps at least the gap between
 * two entries from now (a back-filled row, MN6). Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_AFTER_MINUTES = [15, 120, 1440] as const;

/**
 * Minutes a read is moved on without counting (MN4): Meta's usage at the background line, and the
 * claim's hold — a lost task finds its mention due again after it.
 *
 * @remarks
 * Rationale: the first read's own spacing, so a held read waits as long as a short outage. Consequences
 * of change: shorter → more listings and usage reads while Meta is busy. Last reviewed: 2026-11-30.
 */
export const INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES = 15;
