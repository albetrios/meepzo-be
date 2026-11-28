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
