/**
 * Why a token check was asked for (fix-dm-engine-hardening CC1, CC2): Meta's deauthorize callback,
 * its data-deletion callback, or — when a callback's signed id matched nothing — the paced check of
 * every live Meta connection. Mirrors `chk_channel_connection_checks_reason`.
 */
export const CHANNEL_CONNECTION_CHECK_REASONS = [
  'deauthorize',
  'data_deletion',
  'scheduled',
] as const;

/** One value of {@link CHANNEL_CONNECTION_CHECK_REASONS}. */
export type ChannelConnectionCheckReason = (typeof CHANNEL_CONNECTION_CHECK_REASONS)[number];

/**
 * A token check's result (CC1): `pending` until the paced duty asks Meta; `valid` — the token
 * works, nothing changes; `invalid` — Meta says it is invalid, the connection is revoked; `failed` —
 * it could not be checked (the connection gone, no token, Meta refused the question). Mirrors
 * `chk_channel_connection_checks_result`.
 */
export const CHANNEL_CONNECTION_CHECK_RESULTS = ['pending', 'valid', 'invalid', 'failed'] as const;

/** One value of {@link CHANNEL_CONNECTION_CHECK_RESULTS}. */
export type ChannelConnectionCheckResult = (typeof CHANNEL_CONNECTION_CHECK_RESULTS)[number];

/**
 * Days a decided token check (`app.channel_connection_checks`) is kept after it was asked for
 * (fix-dm-engine-hardening D23, WC-23) — the hourly clean-up removes older ones; a `pending` one stays.
 */
export const CHANNEL_CONNECTION_CHECK_KEEP_DAYS = 90;

/** Job name of the paced callback-check duty on the token-check queue (CC4, WC-21), every minute. */
export const CHANNEL_CONNECTION_CALLBACK_CHECK_JOB_NAME = 'work-channel-connection-checks';

/**
 * Most callback checks one minute works while Meta's app-wide usage is under
 * {@link CHANNEL_CONNECTION_CALLBACK_CHECK_SLOW_FROM_PERCENT} % (CC4: "at most N per minute").
 */
export const CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE = 60;

/** Most callback checks one minute works while the app-wide usage is high (K5's usage share). */
export const CHANNEL_CONNECTION_CALLBACK_CHECKS_PER_MINUTE_SLOW = 10;

/** From this app-wide Meta usage percent the paced duty slows to the slow rate. */
export const CHANNEL_CONNECTION_CALLBACK_CHECK_SLOW_FROM_PERCENT = 80;

/** From this app-wide Meta usage percent the paced duty pauses for the minute. */
export const CHANNEL_CONNECTION_CALLBACK_CHECK_STOP_FROM_PERCENT = 95;
