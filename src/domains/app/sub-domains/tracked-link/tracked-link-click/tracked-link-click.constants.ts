import { INSTAGRAM_INSIGHTS_KEEP_DAYS } from '@/shared/constants/instagram.constants.js';

/**
 * Who opened a tracked link (routes-final § 1.B.3, TL6): a `person`, or a `crawler` — a `HEAD`
 * request or a known link-preview agent — whose open is kept but never counted.
 */
export const TRACKED_LINK_CLICK_CLIENTS = ['person', 'crawler'] as const;

/** One value of {@link TRACKED_LINK_CLICK_CLIENTS}. */
export type TrackedLinkClickClient = (typeof TRACKED_LINK_CLICK_CLIENTS)[number];

/** Longest `client` value stored. */
export const TRACKED_LINK_CLICK_CLIENT_MAX_LENGTH = 8;

/**
 * Days after its month ends that a part of `app.tracked_link_clicks` is dropped by the shared
 * partition upkeep — 13 months, the same keep time as the analytics day counts (TL9, L-D9).
 */
export const TRACKED_LINK_CLICK_KEEP_DAYS = INSTAGRAM_INSIGHTS_KEEP_DAYS;

/**
 * Link-preview agents whose open is stored as `crawler` and never counted (TL6) — matched
 * case-insensitively anywhere in the `User-Agent`. A `HEAD` request is a crawler too.
 */
export const TRACKED_LINK_CRAWLER_AGENTS = [
  'facebookexternalhit',
  'meta-externalagent',
  'Facebot',
  'Twitterbot',
  'Slackbot',
  'WhatsApp',
  'TelegramBot',
  'Discordbot',
  'LinkedInBot',
  'bingbot',
  'Googlebot',
] as const;

/**
 * Opens one client address may have recorded per minute (TL7): past it the redirect still happens
 * but nothing is stored — a broadcast opened by many people behind one carrier address keeps
 * working.
 */
export const TRACKED_LINK_CLICK_RECORD_LIMIT_PER_MINUTE = 300;

/** Redis key prefix of the per-address, per-minute record counter (fails open). */
export const TRACKED_LINK_CLICK_RECORD_COUNTER_KEY_PREFIX = 'tracked-link-click-record';
