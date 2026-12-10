/**
 * Length of a tracked link's code — the capability in `/l/{tracked_link_code}` (routes-final § 1.4,
 * TL3): 12 of `[a-z0-9]`, about 4.7 × 10¹⁸ codes.
 */
export const TRACKED_LINK_CODE_LENGTH = 12;

/** The characters a tracked link's code is drawn from (lowercase letters and digits). */
export const TRACKED_LINK_CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A well-formed code — anything else is a 404 that never reaches the database (routes-final § 1.8). */
export const TRACKED_LINK_CODE_PATTERN = `^[a-z0-9]{${TRACKED_LINK_CODE_LENGTH}}$`;

/** Longest destination URL a tracked link keeps (`app.tracked_links.target_url`, § 1.A.3). */
export const TRACKED_LINK_TARGET_URL_MAX_LENGTH = 2048;

/** Only `http(s)` URLs are tracked (TL5); the CHECK on `target_url` holds the same rule. */
export const TRACKED_LINK_TARGET_URL_PATTERN = '^https?://';

/** Longest slot name (`button_<n>`, `card_<n>`, `card_<n>_button_<n>`, § 1.A.3). */
export const TRACKED_LINK_SLOT_MAX_LENGTH = 24;

/**
 * Where a URL sat in the message (TL4, TL5): a text or template button, a card's own URL, or a card's
 * button. The number is the place in the list, counted from 1.
 */
export const TRACKED_LINK_SLOT_PATTERN =
  '^(button_[0-9]{1,2}|card_[0-9]{1,2}(_button_[0-9]{1,2})?)$';

/** Most tries to insert a link with a fresh random code when a code collides (§ 1.A.10). */
export const TRACKED_LINK_CODE_INSERT_ATTEMPTS = 3;
