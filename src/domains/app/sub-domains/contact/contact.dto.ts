import { z } from 'zod';
import { listSearchSortSchema } from '@/shared/utils/http/list-query.util.js';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import {
  expectedUpdatedAtSchema,
  instantSchema,
} from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  CONTACT_ACTIVITY_LIMIT_MAX,
  CONTACT_ROUTE_BULK_ACTIONS,
  CONTACT_ASSIGNEE_VALUES,
  CONTACT_BULK_ACTION_IDS_MAX_COUNT,
  CONTACT_CAME_IN_VIA_VALUES,
  CONTACT_FOLLOWERS_COUNT_MAX,
  CONTACT_LIST_TAGS_FILTER_MAX_COUNT,
  CONTACT_NOTE_MAX_CHARACTERS,
  CONTACT_SEARCH_MIN_LENGTH,
  CONTACT_SORT_FIELDS,
  CONTACT_TAG_CHANGE_MAX_COUNT,
  CONTACT_TAG_LIST_MAX_COUNT,
  CONTACT_TAG_MAX_LENGTH,
} from './contact.constants.js';
import {
  CONDITIONS_MAX_CHARACTERS,
  SEGMENT_TAG_MATCHES,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.constants.js';
import { CONTACT_PROPERTY_VALUES_MAX_PER_UPDATE } from './contact-property/contact-property.constants.js';

/** A yes/no query flag, as every list reads one (`true` / `false`). */
const queryFlagSchema = z.enum(['true', 'false']);

/** A well-formed `cha_…` id (the channel account, CT2; the contact export's too — feat-audience CE1). */
export const channelAccountIdSchema = z
  .string()
  .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId');

/** A well-formed `aut_…` id. */
const automationIdSchema = z
  .string()
  .regex(publicIdPatternFor('automation'), 'errors:validation.invalidPublicId');

/**
 * The `tags` filter: up to ten tags, comma-separated, each 1–50 characters once trimmed — matched
 * as `tags_match` says, every one held by default (route 18, feat-audience CT5).
 */
const contactTagsFilterSchema = z
  .string()
  .max(CONTACT_LIST_TAGS_FILTER_MAX_COUNT * (CONTACT_TAG_MAX_LENGTH + 1))
  .refine(
    (value) => {
      const tags = value.split(',').map((tag) => tag.trim());
      return (
        tags.length <= CONTACT_LIST_TAGS_FILTER_MAX_COUNT &&
        tags.every((tag) => tag.length >= 1 && tag.length <= CONTACT_TAG_MAX_LENGTH)
      );
    },
    { message: 'errors:validation.contactTagsFilter' },
  )
  .meta({
    description: `Up to ${CONTACT_LIST_TAGS_FILTER_MAX_COUNT} tags, comma-separated, each 1–${CONTACT_TAG_MAX_LENGTH} characters; matched as tags_match says — by default a contact must hold every one.`,
    example: 'vip,giveaway',
  });

/**
 * The `tags_match` mode (feat-audience CT5): `all` (the default — today's rule) holds every tag,
 * `any` at least one, `none` none of them; only with `tags`.
 */
const tagsMatchFilterSchema = z.enum(SEGMENT_TAG_MATCHES).meta({
  description:
    'How tags match: all (the default) — a contact holds every tag; any — at least one; none — none of them. Only with tags (alone it answers 400).',
});

/** Digits only — a whole number as query text (no sign, no point, never empty). */
const WHOLE_NUMBER_TEXT = /^\d+$/;

/**
 * One end of the follower range (feat-audience CT6): a whole number 0–2,147,483,647, inclusive —
 * digits as query text or, in a bulk `filter`, a number (so the parsed number re-reads too); empty
 * text is refused, never read as 0. A contact whose follower count is unknown never matches.
 */
function followersBoundFilterSchema(end: 'min' | 'max') {
  return z
    .union([z.number(), z.string().regex(WHOLE_NUMBER_TEXT)])
    .pipe(z.coerce.number<string | number>().int().min(0).max(CONTACT_FOLLOWERS_COUNT_MAX))
    .meta({
      description: `Follower count at ${end === 'min' ? 'least' : 'most'} this, inclusive (0–${CONTACT_FOLLOWERS_COUNT_MAX.toLocaleString('en-US')}); a contact whose follower count is unknown never matches. followers_min above followers_max answers 400.`,
    });
}

/** The `came_in_via` filter: one or more ways to start, comma-separated (CT12). */
const cameInViaFilterSchema = z
  .string()
  .max(CONTACT_CAME_IN_VIA_VALUES.length * 21)
  .refine(
    (value) =>
      value
        .split(',')
        .every((entry) => (CONTACT_CAME_IN_VIA_VALUES as readonly string[]).includes(entry.trim())),
    { message: 'errors:validation.contactCameInVia' },
  )
  .meta({
    description: `One or more ways to start, comma-separated: ${CONTACT_CAME_IN_VIA_VALUES.join(', ')}.`,
    example: 'comment,dm_keyword',
  });

/** The `q` search: 3–200 characters (S6, P97). */
const contactSearchSchema = z
  .string()
  .trim()
  .min(CONTACT_SEARCH_MIN_LENGTH, 'errors:validation.contactSearchTooShort')
  .max(200)
  .meta({
    description: `Username, full name, email or phone — at least ${CONTACT_SEARCH_MIN_LENGTH} characters, any case, every word anywhere.`,
  });

/**
 * The `conditions` tree as raw text (feat-audience CT1): URL-encoded JSON of 2–4,000 characters,
 * parsed in the service through the audience filter port — raw, so the route's parse and the
 * controller's see the same string.
 */
const contactConditionsSchema = z
  .string()
  .min(2)
  .max(CONDITIONS_MAX_CHARACTERS, 'errors:validation.conditionsTooLong')
  .meta({
    description: `The condition tree of segments as URL-encoded JSON, 2–${CONDITIONS_MAX_CHARACTERS} characters, AND-ed with the other filters; no audience exclusions apply (the route describes the tree).`,
  });

/**
 * The `is_in_automation` flag (feat-audience CT7): `true` = she holds an open run of any automation
 * (running or waiting), `false` = none.
 */
const isInAutomationFilterSchema = queryFlagSchema.meta({
  description:
    'true: contacts in an automation run still open (running or waiting); false: contacts in none.',
});

/**
 * The `is_unread` flag (feat-audience CT4, CT9): `true` = her conversation has unread messages,
 * `false` = none unread or no conversation.
 */
const isUnreadFilterSchema = queryFlagSchema.meta({
  description:
    'true: contacts whose conversation has unread messages; false: none unread, or no conversation.',
});

/**
 * The `assignee` filter (feat-audience CT4): `me` = her conversation is taken by the caller's
 * active membership (an API key or a caller without one gets nobody), `none` = nobody took it, or
 * she has no conversation.
 */
const assigneeFilterSchema = z.enum(CONTACT_ASSIGNEE_VALUES).meta({
  description:
    "me: contacts whose conversation the caller took (an API key or a caller without a membership gets none); none: nobody took it, or no conversation. In a bulk action's filter, `me` is the user who started it.",
});

/**
 * The `is_window_open` flag (feat-audience CT9): `true` = her chat window is open, `false` = closed
 * or she never wrote.
 */
const isWindowOpenFilterSchema = queryFlagSchema.meta({
  description:
    'true: contacts whose chat window is open (they wrote in the last 24 hours, or started from an ad in the last 7 days); false: closed, or they never wrote.',
});

/**
 * The `is_followed_by_account` flag (feat-audience CT11): `true` = the account follows her, `false`
 * = it does not; a contact whose profile was never read matches neither.
 */
const isFollowedByAccountFilterSchema = queryFlagSchema.meta({
  description:
    'true: contacts the account follows; false: contacts it does not follow. A contact whose profile was never read matches neither.',
});

/**
 * The filters route 18 and route 21's `filter` share (CT7, CT12, feat-audience CT1, CT4–CT7,
 * CT9, CT11).
 */
const contactFilterShape = {
  q: contactSearchSchema.optional(),
  tags: contactTagsFilterSchema.optional(),
  tags_match: tagsMatchFilterSchema.optional(),
  followers_min: followersBoundFilterSchema('min').optional(),
  followers_max: followersBoundFilterSchema('max').optional(),
  has_email: queryFlagSchema.optional(),
  has_phone: queryFlagSchema.optional(),
  is_following_account: queryFlagSchema.optional(),
  is_opted_out: queryFlagSchema.optional(),
  is_automations_paused: queryFlagSchema.optional(),
  came_in_via: cameInViaFilterSchema.optional(),
  first_automation_id: automationIdSchema.optional(),
  first_seen_from: instantSchema.optional(),
  first_seen_to: instantSchema.optional(),
  automation_id: automationIdSchema.optional(),
  is_in_automation: isInAutomationFilterSchema.optional(),
  is_unread: isUnreadFilterSchema.optional(),
  assignee: assigneeFilterSchema.optional(),
  is_window_open: isWindowOpenFilterSchema.optional(),
  is_followed_by_account: isFollowedByAccountFilterSchema.optional(),
  conditions: contactConditionsSchema.optional(),
};

/** `first_seen_from` must come before `first_seen_to` (`to` is exclusive). */
function firstSeenRangeIsOrdered(value: {
  first_seen_from?: string | undefined;
  first_seen_to?: string | undefined;
}): boolean {
  return (
    value.first_seen_from === undefined ||
    value.first_seen_to === undefined ||
    new Date(value.first_seen_from).getTime() < new Date(value.first_seen_to).getTime()
  );
}

/** `followers_min` must not be above `followers_max` (both inclusive, feat-audience CT6). */
function followersRangeIsOrdered(value: {
  followers_min?: number | undefined;
  followers_max?: number | undefined;
}): boolean {
  return (
    value.followers_min === undefined ||
    value.followers_max === undefined ||
    value.followers_min <= value.followers_max
  );
}

/** `tags_match` goes with `tags` only (feat-audience CT5). */
function tagsMatchHasTags(value: {
  tags?: string | undefined;
  tags_match?: string | undefined;
}): boolean {
  return value.tags_match === undefined || value.tags !== undefined;
}

/**
 * Query of `GET /app/contacts` (route 18, routes-final § 3.A.8): `channel_account_id` (required,
 * CT2), cursor paging (`limit` 1–100, default 25; `after`), `q` (3–200, S6), `sort`
 * (`last_message_received_at` — the default — `first_seen_at`, `username`), `order`, and the filters
 * `tags` with `tags_match` (`all` — the default — `any`, `none`; feat-audience CT5),
 * `followers_min` / `followers_max` (feat-audience CT6), `has_email`, `has_phone`,
 * `is_following_account`, `is_opted_out`, `is_automations_paused`, `came_in_via`,
 * `first_automation_id`, `first_seen_from` / `first_seen_to`, `automation_id`, `is_in_automation`
 * (feat-audience CT7), `is_unread`, `assignee` (`me` | `none`), `is_window_open` (feat-audience
 * CT4, CT9), `is_followed_by_account` (feat-audience CT11) and `conditions` (feat-audience CT1 — the
 * condition tree as JSON text, AND-ed with the flat filters).
 *
 * @remarks
 * - `sort` and `order` stay optional (a defaulted param serializes as `required` in OpenAPI); the
 *   service picks the default order — newest first for the two times, A→Z for `username`.
 * - An unknown `channel_account_id`, `automation_id` or `first_automation_id` gives an empty page.
 * - `tags_match` without `tags`, and `followers_min` above `followers_max`, are a `400`.
 * - Strict: an unknown parameter is a `400`.
 */
export const listContactsQueryDto = listSearchSortSchema(CONTACT_SORT_FIELDS)
  .extend({
    channel_account_id: channelAccountIdSchema,
    ...contactFilterShape,
  })
  .strict()
  .refine(firstSeenRangeIsOrdered, {
    path: ['first_seen_from'],
    message: 'errors:validation.rangeStartBeforeEnd',
  })
  .refine(followersRangeIsOrdered, {
    path: ['followers_min'],
    message: 'errors:validation.rangeStartBeforeEnd',
  })
  .refine(tagsMatchHasTags, {
    path: ['tags_match'],
    message: 'errors:validation.contactTagsMatchWithoutTags',
  });

/** Path of the routes on one contact (19, 20, 23). */
export const contactIdParamsDto = z
  .object({
    contact_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/** One tag the owner adds or removes: 1–50 characters once trimmed, a comma read as a space (CT5). */
const contactTagSchema = z
  .string()
  .transform((value) => value.replaceAll(',', ' ').trim())
  .pipe(z.string().min(1).max(CONTACT_TAG_MAX_LENGTH))
  .meta({ description: `1–${CONTACT_TAG_MAX_LENGTH} characters; a comma becomes a space.` });

/** 1–20 tags of one change (CT5). */
const contactTagListSchema = z.array(contactTagSchema).min(1).max(CONTACT_TAG_CHANGE_MAX_COUNT);

/**
 * The PATCH `properties` (feat-audience CT16): 1–20 entries `{ <key>: value | null }`. Only the
 * count is a shape rule here — each key is looked up in her account's properties (unknown → `422
 * contact_property_not_found`) and each value checked against its definition (CP6 → `422
 * contact_property_value_invalid`) by the property service; `null` deletes the value.
 */
const contactPropertyValuesSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (values) => {
      const count = Object.keys(values).length;
      return count >= 1 && count <= CONTACT_PROPERTY_VALUES_MAX_PER_UPDATE;
    },
    { message: 'errors:validation.contactPropertiesCount' },
  )
  .meta({
    description: `1–${CONTACT_PROPERTY_VALUES_MAX_PER_UPDATE} entries { <key>: value | null } — a text, number, yes/no (boolean), date (YYYY-MM-DD) or option value as the property's type takes it; null deletes the value.`,
  });

/**
 * Body of `PATCH /app/contacts/{contact_id}` (route 20, CT5, feat-audience CT16): at least one of
 * `note` (1–2,000 characters, `null` clears), `add_tags` / `remove_tags` (1–20 each, no tag in
 * both), `is_automations_paused` and `properties` (1–20 values by property key, `null` deletes);
 * optional `expected_updated_at` (→ `409 record_changed`). Strict.
 */
export const updateContactBodyDto = z
  .object({
    note: z.string().trim().min(1).max(CONTACT_NOTE_MAX_CHARACTERS).nullable().optional(),
    add_tags: contactTagListSchema.optional(),
    remove_tags: contactTagListSchema.optional(),
    is_automations_paused: z.boolean().optional(),
    properties: contactPropertyValuesSchema.optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.note !== undefined ||
      value.add_tags !== undefined ||
      value.remove_tags !== undefined ||
      value.is_automations_paused !== undefined ||
      value.properties !== undefined,
    { message: 'errors:validation.sendAtLeastOneField' },
  )
  .refine(
    (value) =>
      value.add_tags === undefined ||
      value.remove_tags === undefined ||
      !value.add_tags.some((tag) => value.remove_tags?.includes(tag)),
    { path: ['remove_tags'], message: 'errors:validation.contactTagInBothLists' },
  );

/** The parsed body of {@link updateContactBodyDto}. */
export type UpdateContactBodyInput = z.infer<typeof updateContactBodyDto>;

/**
 * Route 21's `filter`: route 18's filters without the account, sort and paging (CT7) — `conditions`
 * included (feat-audience CB1). Strict: the bulk pieces re-read the stored filter with it, so a key
 * a rollback no longer knows fails the action instead of widening it.
 */
export const contactBulkFilterSchema = z
  .object(contactFilterShape)
  .strict()
  .refine(firstSeenRangeIsOrdered, {
    path: ['first_seen_from'],
    message: 'errors:validation.rangeStartBeforeEnd',
  })
  .refine(followersRangeIsOrdered, {
    path: ['followers_min'],
    message: 'errors:validation.rangeStartBeforeEnd',
  })
  .refine(tagsMatchHasTags, {
    path: ['tags_match'],
    message: 'errors:validation.contactTagsMatchWithoutTags',
  });

/** Route 21's `filter` as sent and stored — the wire shape, snake_case (feat-audience CTC2). */
export type ContactFilterBody = z.infer<typeof contactBulkFilterSchema>;

/**
 * A bulk selection's `contact_ids` (CT7, feat-audience CB4): 1–500 distinct `con_…` — the contact
 * export's too (feat-audience CEQ1: the selection type is shared).
 */
export const contactBulkIdsSchema = z
  .array(z.string().regex(publicIdPatternFor('contact'), 'errors:validation.invalidPublicId'))
  .min(1)
  .max(CONTACT_BULK_ACTION_IDS_MAX_COUNT)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: 'errors:validation.contactIdsRepeated',
  });

/** Exactly one of `contact_ids` or `filter` — the error at `contact_ids` (CT7, feat-audience CB4). */
function hasOneBulkSelection(value: { contact_ids?: unknown; filter?: unknown }): boolean {
  return (value.contact_ids === undefined) !== (value.filter === undefined);
}

/**
 * Body of `POST /app/contacts/bulk-actions` (route 21, CT7, P66): `channel_account_id`, `action`,
 * `tag` (required for the tag actions, absent for the pause ones) and exactly one of `contact_ids`
 * (1–500 distinct `con_…`) or `filter`. Strict — `delete` is not an action here (feat-audience CB3:
 * the bulk erase has its own route, {@link contactBulkDeletionBodyDto}).
 */
export const contactBulkActionBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    action: z.enum(CONTACT_ROUTE_BULK_ACTIONS),
    tag: contactTagSchema.optional(),
    contact_ids: contactBulkIdsSchema.optional(),
    filter: contactBulkFilterSchema.optional(),
  })
  .strict()
  .refine(hasOneBulkSelection, {
    path: ['contact_ids'],
    message: 'errors:validation.contactBulkSelection',
  })
  .refine(
    (value) =>
      (value.action === 'add_tag' || value.action === 'remove_tag') === (value.tag !== undefined),
    { path: ['tag'], message: 'errors:validation.contactBulkTag' },
  );

/** The parsed body of {@link contactBulkActionBodyDto}. */
export type ContactBulkActionBodyInput = z.infer<typeof contactBulkActionBodyDto>;

/**
 * Body of `POST /app/contacts/bulk-deletions` (feat-audience RC-6, CB4): `channel_account_id` and
 * exactly one of `contact_ids` (1–500 distinct `con_…`) or `filter` (the contact list's filters,
 * `conditions` included, as route 21 takes them). Strict — no `action`, no `tag`.
 */
export const contactBulkDeletionBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    contact_ids: contactBulkIdsSchema.optional(),
    filter: contactBulkFilterSchema.optional(),
  })
  .strict()
  .refine(hasOneBulkSelection, {
    path: ['contact_ids'],
    message: 'errors:validation.contactBulkSelection',
  });

/** Query of `GET /app/contact-tags` (route 22, CT8): `channel_account_id` and `limit` (1–1,000). */
export const listContactTagsQueryDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    limit: z.coerce.number().int().min(1).max(CONTACT_TAG_LIST_MAX_COUNT).optional(),
  })
  .strict();

/**
 * Query of `GET /app/contacts/{contact_id}/activity` (route 24, CT14): `limit` (1–100, default 50 in
 * the validator — a defaulted param serializes as `required` in OpenAPI) and the opaque `after`.
 */
export const contactActivityQueryDto = cursorPaginationSchema
  .extend({
    limit: z.coerce.number().int().min(1).max(CONTACT_ACTIVITY_LIMIT_MAX).optional(),
  })
  .strict();

/**
 * Query of `GET /app/contacts/{contact_id}/automation-outcomes` (feat-automation-health route 1,
 * routes-final § 1.8): the optional `automation_id` — one automation's outcomes only.
 */
export const contactAutomationOutcomesQueryDto = z
  .object({ automation_id: automationIdSchema.optional() })
  .strict();

/** Route 26's body (CT15): strictly empty — absent or `{}`. */
export const emptyContactActionBodyDto = z.object({}).strict().nullish();

/** The parsed query of {@link listContactsQueryDto}. */
export type ListContactsQueryInput = z.infer<typeof listContactsQueryDto>;
