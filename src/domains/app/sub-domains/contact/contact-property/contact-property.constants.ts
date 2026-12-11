/**
 * The contact property's vocabulary and limits (feat-audience routes-final § 1.B, CP1–CP6, CPC2): a
 * leaf file of values, so the condition language reads the types and the operators' limits without
 * importing the property's schemas, SQL or service.
 */

/**
 * The property types (CP4, AU-D19): fixed once created, because every value is stored in the column
 * its type names (`app.contact_property_values`).
 */
export const CONTACT_PROPERTY_TYPES = ['text', 'number', 'yes_no', 'date', 'one_of'] as const;

/** One of {@link CONTACT_PROPERTY_TYPES}. */
export type ContactPropertyType = (typeof CONTACT_PROPERTY_TYPES)[number];

/** The longest key (CP2) — the column `contact_properties.property_key` (`varchar(40)`). */
export const CONTACT_PROPERTY_KEY_MAX_LENGTH = 40;

/** A key (CP2): a lowercase letter, then up to 39 lowercase letters, digits or underscores. */
export const CONTACT_PROPERTY_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

/** A key as the database CHECK spells it (`chk_contact_properties_property_key`). */
export const CONTACT_PROPERTY_KEY_SQL_PATTERN = '^[a-z][a-z0-9_]{0,39}$';

/** The longest label, after trim (CP3) — the column `contact_properties.label` (`varchar(50)`). */
export const CONTACT_PROPERTY_LABEL_MAX_LENGTH = 50;

/** The most options of a `one_of` property (CP5, AU-D19). */
export const CONTACT_PROPERTY_OPTIONS_MAX_COUNT = 50;

/** The longest option value (CP5) — the column `contact_property_values.value_option` (`varchar(40)`). */
export const CONTACT_PROPERTY_OPTION_VALUE_MAX_LENGTH = 40;

/** An option value (CP5): 1–40 lowercase letters, digits or underscores. */
export const CONTACT_PROPERTY_OPTION_VALUE_PATTERN = /^[a-z0-9_]{1,40}$/;

/** The longest option label, after trim (CP5). */
export const CONTACT_PROPERTY_OPTION_LABEL_MAX_LENGTH = 50;

/** The longest `text` value, after trim (CP6) — the column `value_text` (`varchar(500)`). */
export const CONTACT_PROPERTY_TEXT_MAX_LENGTH = 500;

/** The most decimals a `number` value keeps (CP6) — the column `value_number` (`numeric(18,4)`). */
export const CONTACT_PROPERTY_NUMBER_MAX_DECIMALS = 4;

/**
 * A `number` value's absolute value stays below this (CP6): `numeric(18,4)` holds 14 digits before
 * the point.
 */
export const CONTACT_PROPERTY_NUMBER_ABSOLUTE_LIMIT = 1e14;

/**
 * The most properties one channel account defines (CP1, AU-D19) — past it, `POST
 * /contact-properties` answers `409 resource_limit_reached`.
 *
 * @remarks
 * Rationale: the contact list, the condition builder and the export carry one column per property;
 * 20 keeps the list's extra read, the condition picker and the CSV narrow, far above the handful of
 * fields a team tracks by hand (tags and segments are per account too). Consequences of change:
 * decreasing → an account at the old cap can add none until it deletes some (existing rows and
 * their values stay); increasing → wider exports and a longer picker, and the per-page value read
 * grows with it. Last reviewed: 2026-12-09.
 */
export const CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT = 20;

/**
 * The keys a property may not take (CP2): the contact export's fixed CSV columns (feat-audience
 * § 1.D CE5), so a property's column never collides with one of them — the export (ROUTE row R11)
 * reads its header list from here.
 */
export const CONTACT_PROPERTY_RESERVED_KEYS = [
  'username',
  'full_name',
  'email',
  'phone',
  'followers_count',
  'is_following_account',
  'is_followed_by_account',
  'tags',
  'came_in_via',
  'first_seen_at',
  'last_message_received_at',
  'messages_sent',
  'comments',
  'automations_triggered',
] as const;

/** The most property values one contact `PATCH` sets or clears (CT16). */
export const CONTACT_PROPERTY_VALUES_MAX_PER_UPDATE = 20;
