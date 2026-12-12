/**
 * The colours a tag may take (feat-notifications-links-tags-and-inbox CG9, L-D31): ten named
 * colours the screen maps to its palette — never a hex value.
 */
export const CONTACT_TAG_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
] as const;

/** One of {@link CONTACT_TAG_COLORS}. */
export type ContactTagColor = (typeof CONTACT_TAG_COLORS)[number];

/** A new tag's colour, and every row the backfill or the list makes on demand (CG2, CG9). */
export const CONTACT_TAG_DEFAULT_COLOR: ContactTagColor = 'gray';

/** The longest colour name the column holds (`varchar(8)`). */
export const CONTACT_TAG_COLOR_MAX_LENGTH = 8;

/**
 * How long a `running` tag job blocks another change of the same tag (CG7, L-D41): a job whose last
 * piece is older stops blocking — with `RESUME_SWEEPS_ENABLED` off a lost piece is never resumed.
 */
export const CONTACT_TAG_CHANGE_RUNNING_WINDOW_MINUTES = 10;

/** The most source tags one merge takes (§ 2.8). */
export const CONTACT_TAG_MERGE_SOURCES_MAX_COUNT = 20;

/** The audit resource of the tag routes' entries (`app.contact_tag.*`). */
export const CONTACT_TAG_AUDIT_RESOURCE = 'contact_tag';
