import { z } from 'zod';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { instantSchema } from '@/shared/utils/validation/record-fields.util.js';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import {
  CONTACT_FOLLOWERS_COUNT_MAX,
  CONTACT_TAG_MAX_LENGTH,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import {
  CONDITIONS_MAX_CHARACTERS,
  SEGMENT_AUTOMATION_STATES,
  SEGMENT_CAME_IN_REF_MAX_LENGTH,
  SEGMENT_CAME_IN_VIAS,
  SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS,
  SEGMENT_CAME_IN_VIA_VALUES,
  SEGMENT_CLICKED_LINK_STATES,
  SEGMENT_COMMENT_AT_LEAST_MAX,
  SEGMENT_COMMENT_KEYWORD_MAX_LENGTH,
  SEGMENT_CONDITIONS_MAX_COUNT,
  SEGMENT_DETAILS_HAS,
  SEGMENT_GROUP_OPERATORS,
  SEGMENT_LOOKBACK_MAX_DAYS,
  SEGMENT_LOOKBACK_MAX_HOURS,
  SEGMENT_MESSAGE_NUMBER_MAX,
  SEGMENT_PROPERTY_OPERATORS,
  SEGMENT_PROPERTY_VALUES_MAX_COUNT,
  SEGMENT_PROPERTY_WITHIN_LAST_DAYS_MAX,
  SEGMENT_TAG_MATCHES,
  SEGMENT_TAG_VALUES_MAX_COUNT,
} from './broadcast-segment-condition.constants.js';

/** A well-formed `aut_…` id — checked to be the account's in the condition service (BC12). */
const automationIdSchema = z
  .string()
  .regex(publicIdPatternFor('automation'), 'errors:validation.invalidPublicId');

/** A whole number of days a condition looks back: 1–365. */
const daysSchema = z.number().int().min(1).max(SEGMENT_LOOKBACK_MAX_DAYS);

/** `tags`: she holds any, all or none of the values (BC12). */
const tagsConditionSchema = z
  .object({
    field: z.literal('tags'),
    match: z.enum(SEGMENT_TAG_MATCHES),
    values: z
      .array(z.string().trim().min(1).max(CONTACT_TAG_MAX_LENGTH))
      .min(1)
      .max(SEGMENT_TAG_VALUES_MAX_COUNT),
  })
  .strict();

/**
 * `automation`: what she did with one of the account's automations — over its runs of the last 90
 * days for the six states, over every stored run for `ran` (BC12, feat-audience R1);
 * `message_number` goes with `got_message` only, and is required there.
 */
const automationConditionSchema = z
  .object({
    field: z.literal('automation'),
    automation_id: automationIdSchema,
    state: z.enum(SEGMENT_AUTOMATION_STATES),
    message_number: z.number().int().min(1).max(SEGMENT_MESSAGE_NUMBER_MAX).optional(),
  })
  .strict()
  .refine((value) => (value.state === 'got_message') === (value.message_number !== undefined), {
    path: ['message_number'],
    message: 'errors:validation.segmentMessageNumber',
  });

/**
 * `came_in`: how she came in (BC12); `value` is the automation (`aut_…`, required) for
 * `first_automation`, the ref (optional) for `ref`, and absent otherwise.
 */
const cameInConditionSchema = z
  .object({
    field: z.literal('came_in'),
    via: z.enum(SEGMENT_CAME_IN_VIAS),
    value: z.string().trim().min(1).max(SEGMENT_CAME_IN_REF_MAX_LENGTH).optional(),
  })
  .strict()
  .refine(
    (value) => {
      if (value.via === 'first_automation') {
        return value.value !== undefined && publicIdPatternFor('automation').test(value.value);
      }
      return value.via === 'ref' || value.value === undefined;
    },
    { path: ['value'], message: 'errors:validation.segmentCameInValue' },
  );

/**
 * `commented`: she commented on one post (an Instagram media id) or any, within `days` (all time
 * when absent), with `keyword` in it, at least `at_least` times (default 1) (BC12).
 */
const commentedConditionSchema = z
  .object({
    field: z.literal('commented'),
    post: z.union([z.literal('any'), z.string().regex(INSTAGRAM_ID_REGEX)]),
    days: daysSchema.optional(),
    keyword: z.string().trim().min(1).max(SEGMENT_COMMENT_KEYWORD_MAX_LENGTH).optional(),
    at_least: z.number().int().min(1).max(SEGMENT_COMMENT_AT_LEAST_MAX).optional(),
  })
  .strict();

/** `active`: exactly one of her last message within hours or days, or first seen within days. */
const activeConditionSchema = z
  .object({
    field: z.literal('active'),
    last_message_within_hours: z.number().int().min(1).max(SEGMENT_LOOKBACK_MAX_HOURS).optional(),
    last_message_within_days: daysSchema.optional(),
    first_seen_within_days: daysSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      [
        value.last_message_within_hours,
        value.last_message_within_days,
        value.first_seen_within_days,
      ].filter((entry) => entry !== undefined).length === 1,
    { message: 'errors:validation.segmentActiveOneWindow' },
  );

/** `details`: she shared her email, her phone, neither, or follows the account (BC12). */
const detailsConditionSchema = z
  .object({ field: z.literal('details'), has: z.enum(SEGMENT_DETAILS_HAS) })
  .strict();

/** `story_activity`: she replied to or mentioned a story within `days` (BC12). */
const storyActivityConditionSchema = z
  .object({ field: z.literal('story_activity'), days: daysSchema })
  .strict();

/** `no_broadcast`: she got no broadcast within `days` (BC12). */
const noBroadcastConditionSchema = z
  .object({ field: z.literal('no_broadcast'), days: daysSchema })
  .strict();

/**
 * A yes/no condition, the twin of a list flag (feat-audience § 2.B.3, rows 9–13, 16–18 and 20):
 * `{ field, value }`.
 */
function flagConditionSchema<Field extends string>(field: Field) {
  return z.object({ field: z.literal(field), value: z.boolean() }).strict();
}

/**
 * `first_seen`: an absolute range on her first-seen time — at least one of `from` and `to`, `from`
 * before `to`, `to` exclusive (the twin of `first_seen_from` / `first_seen_to`, feat-audience R1).
 */
const firstSeenConditionSchema = z
  .object({
    field: z.literal('first_seen'),
    from: instantSchema.optional(),
    to: instantSchema.optional(),
  })
  .strict()
  .refine((value) => value.from !== undefined || value.to !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  })
  .refine(
    (value) =>
      value.from === undefined ||
      value.to === undefined ||
      new Date(value.from).getTime() < new Date(value.to).getTime(),
    { path: ['from'], message: 'errors:validation.rangeStartBeforeEnd' },
  );

/**
 * `came_in_via`: she came in by any of `values` — the raw ways to start (the twin of the list's
 * `came_in_via`, feat-audience R1).
 */
const cameInViaConditionSchema = z
  .object({
    field: z.literal('came_in_via'),
    values: z
      .array(
        z.string().refine((value) => SEGMENT_CAME_IN_VIA_VALUES.includes(value), {
          message: 'errors:validation.contactCameInVia',
        }),
      )
      .min(1)
      .max(SEGMENT_CAME_IN_VIA_VALUES.length),
  })
  .strict();

/** A follower count a `followers` condition names: a whole number 0–2,147,483,647 (CT6). */
const followersCountSchema = z.number().int().min(0).max(CONTACT_FOLLOWERS_COUNT_MAX);

/**
 * `followers`: her follower count within `min` and / or `max`, both inclusive — at least one,
 * `min` not above `max`; an unknown count never matches (the twin of `followers_min` /
 * `followers_max`, feat-audience § 2.B.3 row 19, R5).
 */
const followersConditionSchema = z
  .object({
    field: z.literal('followers'),
    min: followersCountSchema.optional(),
    max: followersCountSchema.optional(),
  })
  .strict()
  .refine((value) => value.min !== undefined || value.max !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  })
  .refine((value) => value.min === undefined || value.max === undefined || value.min <= value.max, {
    path: ['min'],
    message: 'errors:validation.rangeStartBeforeEnd',
  });

/**
 * `property`: one of the account's custom properties (`cprop_…`) by an operator and its value keys
 * (feat-audience § 1.B.10, § 2.B.3 row 21, R7): `value` (a text, number, boolean or `YYYY-MM-DD`
 * date), `values` (1–50 option values), `min` / `max` (a number `between`), `from` / `to` (a date
 * `between`) or `days` (`within_last_days`, 1–3,650). Only the shape is checked here — the
 * property's type is known only after the reference lookup, so the condition service checks that
 * the operator and the keys fit it (a `400`).
 */
/** A well-formed `brc_…` id — checked to be the account's in the condition service (BT2). */
const broadcastIdSchema = z
  .string()
  .regex(publicIdPatternFor('broadcast'), 'errors:validation.invalidPublicId');

/**
 * `clicked_link` (feat-notifications-links-tags-and-inbox BT1, L-D10): she opened (`clicked`) — or
 * was sent and opened none of (`not_clicked`) — our tracked links of one automation, one broadcast,
 * or any (neither id), within `within_days` (1–90; 90 when absent — the `automation` lookback). At
 * most one of `automation_id` and `broadcast_id`.
 */
const clickedLinkConditionSchema = z
  .object({
    field: z.literal('clicked_link'),
    state: z.enum(SEGMENT_CLICKED_LINK_STATES),
    automation_id: automationIdSchema.optional(),
    broadcast_id: broadcastIdSchema.optional(),
    within_days: z.number().int().min(1).max(SEGMENT_AUTOMATION_RUN_LOOKBACK_DAYS).optional(),
  })
  .strict()
  .refine((value) => value.automation_id === undefined || value.broadcast_id === undefined, {
    path: ['broadcast_id'],
    message: 'errors:validation.segmentClickedLinkOneSource',
  });

const propertyConditionSchema = z
  .object({
    field: z.literal('property'),
    property_id: z
      .string()
      .regex(publicIdPatternFor('contactProperty'), 'errors:validation.invalidPublicId'),
    operator: z.enum(SEGMENT_PROPERTY_OPERATORS),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    values: z.array(z.string()).min(1).max(SEGMENT_PROPERTY_VALUES_MAX_COUNT).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
    days: z.number().int().min(1).max(SEGMENT_PROPERTY_WITHIN_LAST_DAYS_MAX).optional(),
  })
  .strict();

/**
 * One condition of the tree — one of the fields of {@link SEGMENT_CONDITION_FIELDS} (BC12,
 * feat-audience § 2.B.3). Every member is strict: an unknown key is a `400`, and an unknown field
 * matches no member (BS4).
 */
export const segmentConditionSchema = z.discriminatedUnion('field', [
  tagsConditionSchema,
  automationConditionSchema,
  cameInConditionSchema,
  commentedConditionSchema,
  activeConditionSchema,
  detailsConditionSchema,
  storyActivityConditionSchema,
  noBroadcastConditionSchema,
  flagConditionSchema('has_email'),
  flagConditionSchema('has_phone'),
  flagConditionSchema('follows_account'),
  flagConditionSchema('opted_out'),
  flagConditionSchema('automations_paused'),
  firstSeenConditionSchema,
  cameInViaConditionSchema,
  // `in_automation`: she holds an open run of any automation (`true`) or none (`false`) — the twin of
  // the list's `is_in_automation` (feat-audience § 2.B.3 row 16, R2).
  flagConditionSchema('in_automation'),
  // `has_unread`: her conversation has unread messages (`true`) or not (`false` — none unread, or no
  // conversation) — the twin of the list's `is_unread` (feat-audience § 2.B.3 row 17, R3).
  flagConditionSchema('has_unread'),
  // `window_open`: her chat window is open now (`true`) or not (`false` — closed, or she never
  // wrote) — the twin of the list's `is_window_open` (feat-audience § 2.B.3 row 18, R3).
  flagConditionSchema('window_open'),
  followersConditionSchema,
  // `followed_by_account`: the account follows her (`true`) or not (`false`); a contact whose
  // profile was never read matches neither — the twin of the list's `is_followed_by_account`
  // (feat-audience § 2.B.3 row 20, R8).
  flagConditionSchema('followed_by_account'),
  propertyConditionSchema,
  clickedLinkConditionSchema,
]);

/** A second-level group: conditions only — a group inside it would be a third level (BC12). */
const innerGroupSchema = z
  .object({
    op: z.enum(SEGMENT_GROUP_OPERATORS),
    items: z.array(segmentConditionSchema).min(1).max(SEGMENT_CONDITIONS_MAX_COUNT),
  })
  .strict();

/** How many conditions a tree holds, in all its groups. */
export function countSegmentConditions(tree: {
  items: readonly (object & { items?: readonly unknown[] })[];
}): number {
  return tree.items.reduce((total, item) => total + (item.items?.length ?? 1), 0);
}

/** The tree's shape: a group of conditions and second-level groups, at most 20 conditions. */
const conditionTreeSchema = z
  .object({
    op: z.enum(SEGMENT_GROUP_OPERATORS),
    items: z
      .array(z.union([segmentConditionSchema, innerGroupSchema]))
      .min(1)
      .max(SEGMENT_CONDITIONS_MAX_COUNT),
  })
  .strict()
  .refine((tree) => countSegmentConditions(tree) <= SEGMENT_CONDITIONS_MAX_COUNT, {
    path: ['items'],
    message: 'errors:validation.segmentConditionsTooMany',
  });

/**
 * The audience conditions (BC12, feat-audience BS3) — ONE schema for segments, broadcasts' one-off
 * conditions and the contact list's `conditions`: a group `{ op: 'and' | 'or', items }` whose items
 * are conditions or groups of conditions — at most 2 levels and at most 20 conditions in all. Keys
 * are snake_case; ids inside are public ids (`aut_…`, `cprop_…`) or Instagram media ids, checked to
 * be the account's by the condition service (a `400`). Stored trees are re-read with it (BS4).
 */
export const segmentConditionsSchema = conditionTreeSchema.meta({
  description: `A group { op: and | or, items } of conditions and groups of conditions — at most 2 levels and ${SEGMENT_CONDITIONS_MAX_COUNT} conditions in all.`,
});

/**
 * {@link segmentConditionsSchema} as every write takes it (feat-audience AU-A11): also at most
 * {@link CONDITIONS_MAX_CHARACTERS} characters of JSON, so a saved tree always fits the contact
 * list's `conditions` (a segment's save, change and count; a broadcast's own conditions).
 */
export const segmentConditionsBodySchema = conditionTreeSchema
  .refine((tree) => JSON.stringify(tree).length <= CONDITIONS_MAX_CHARACTERS, {
    message: 'errors:validation.conditionsTooLong',
  })
  .meta({
    description: `A group { op: and | or, items } of conditions and groups of conditions — at most 2 levels, ${SEGMENT_CONDITIONS_MAX_COUNT} conditions in all and ${CONDITIONS_MAX_CHARACTERS} characters of JSON.`,
  });

/** The parsed condition tree. */
export type SegmentConditions = z.infer<typeof segmentConditionsSchema>;

/** One parsed condition. */
export type SegmentCondition = z.infer<typeof segmentConditionSchema>;

/** A parsed second-level group of the tree. */
export type SegmentConditionGroup = z.infer<typeof innerGroupSchema>;

/** A parsed `property` condition (feat-audience R7). */
export type SegmentPropertyCondition = Extract<SegmentCondition, { field: 'property' }>;
