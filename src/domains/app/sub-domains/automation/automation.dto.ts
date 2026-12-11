import { AUTOMATION_HEALTH_STATUSES } from '@/domains/app/sub-domains/health-problem/health-problem.constants.js';
import { z } from 'zod';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { listSearchSortSchema } from '@/shared/utils/http/list-query.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import {
  expectedUpdatedAtSchema,
  recordDeleteQuerySchemaOf,
  valueListSchema,
} from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  RECORD_DELETE_REASON_VALUES,
  type RecordDeleteReason,
} from '@/shared/constants/record-fields.constants.js';
import {
  AUTOMATION_ALSO_START_FROM_VALUES,
  AUTOMATION_MENTION_SOURCES,
  AUTOMATION_DEFAULT_REPLY_MODES,
  AUTOMATION_KEYWORD_MAX_LENGTH,
  AUTOMATION_KEYWORD_TEST_SOURCES,
  AUTOMATION_KEYWORD_TEST_TEXT_MAX_LENGTH,
  AUTOMATION_KEYWORDS_MAX_COUNT,
  AUTOMATION_KEYWORD_MATCHES,
  AUTOMATION_NAME_MAX_LENGTH,
  AUTOMATION_PAUSE_MODES,
  AUTOMATION_PUBLIC_REPLY_HOUR_LIMITS,
  AUTOMATION_PUBLIC_REPLY_TEXT_MAX_LENGTH,
  AUTOMATION_PUBLIC_REPLY_TEXTS_MAX_COUNT,
  AUTOMATION_REF_CODE_PATTERN,
  AUTOMATION_SORT_FIELDS,
  AUTOMATION_STARTER_QUESTION_MAX_LENGTH,
  AUTOMATION_STARTER_QUESTIONS_MAX_COUNT,
  AUTOMATION_STATUSES,
  AUTOMATION_STEPS_MAX_BYTES,
  AUTOMATION_TAG_MAX_LENGTH,
  AUTOMATION_TARGET_SCOPES,
  AUTOMATION_TRIGGER_TYPES,
} from './automation.constants.js';
import { automationStepsSchema } from './automation-steps.dto.js';

/** An Instagram media, story or ad id: digits only, 1–64. */
const instagramIdSchema = z.string().regex(INSTAGRAM_ID_REGEX);

/** A `between` date: ISO 8601 with an offset. */
const targetInstantSchema = z.iso.datetime({ offset: true });

/** `steps` at the every-save level (AU9): the shape, and at most 64 KB of JSON. */
const stepsSchema = automationStepsSchema.refine(
  (steps) => Buffer.byteLength(JSON.stringify(steps), 'utf8') <= AUTOMATION_STEPS_MAX_BYTES,
  { message: 'errors:validation.automationStepsTooLarge' },
);

/** `public_reply_texts` — the public reply lines: 1–the max characters each, at most the max count. */
const publicReplyTextsSchema = z
  .array(trimmedStringMinMax({ min: 1, max: AUTOMATION_PUBLIC_REPLY_TEXT_MAX_LENGTH }))
  .max(AUTOMATION_PUBLIC_REPLY_TEXTS_MAX_COUNT);

/**
 * Every field a person writes on an automation (routes 28 and 30, routes-final § 4.A.8), each
 * optional here, at the every-save level (AU9): value lists, lengths, counts, ranges. Never
 * `status` (actions only, AU3), the account, the counters, the stop or the next-post state — the
 * strict objects refuse them as unknown keys.
 */
const automationWritableShape = {
  name: trimmedStringMinMax({ min: 1, max: AUTOMATION_NAME_MAX_LENGTH }),
  trigger_type: z.enum(AUTOMATION_TRIGGER_TYPES),
  also_start_from: z.array(z.enum(AUTOMATION_ALSO_START_FROM_VALUES)).max(2),
  target_scope: z.enum(AUTOMATION_TARGET_SCOPES),
  target_instagram_media_id: instagramIdSchema.nullable(),
  target_instagram_story_id: instagramIdSchema.nullable(),
  target_starts_at: targetInstantSchema.nullable(),
  target_ends_at: targetInstantSchema.nullable(),
  keywords: z
    .array(trimmedStringMinMax({ min: 1, max: AUTOMATION_KEYWORD_MAX_LENGTH }))
    .max(AUTOMATION_KEYWORDS_MAX_COUNT),
  // How the keywords match and the active window (feat-automation-triggers AT4, AT5).
  keyword_match: z.enum(AUTOMATION_KEYWORD_MATCHES),
  active_starts_at: targetInstantSchema.nullable(),
  active_ends_at: targetInstantSchema.nullable(),
  ref_code: z
    .string()
    .regex(new RegExp(AUTOMATION_REF_CODE_PATTERN), 'errors:validation.automationRefCodeInvalid')
    .nullable(),
  starter_questions: z
    .array(trimmedStringMinMax({ min: 1, max: AUTOMATION_STARTER_QUESTION_MAX_LENGTH }))
    .max(AUTOMATION_STARTER_QUESTIONS_MAX_COUNT),
  ad_id: instagramIdSchema.nullable(),
  trigger_tag: trimmedStringMinMax({ min: 1, max: AUTOMATION_TAG_MAX_LENGTH }).nullable(),
  // A `mention` automation's sources (feat-instagram-engage IM3): 1–2, no repeat.
  mention_sources: z
    .array(z.enum(AUTOMATION_MENTION_SOURCES))
    .min(1)
    .max(AUTOMATION_MENTION_SOURCES.length)
    .refine((sources) => new Set(sources).size === sources.length, {
      message: 'errors:validation.automationMentionSourcesRepeated',
    }),
  default_reply_mode: z.enum(AUTOMATION_DEFAULT_REPLY_MODES).nullable(),
  is_public_reply_enabled: z.boolean(),
  public_reply_texts: publicReplyTextsSchema,
  is_public_reply_mention_enabled: z.boolean(),
  is_reply_like_person_enabled: z.boolean(),
  public_reply_hour_limit: z
    .union(AUTOMATION_PUBLIC_REPLY_HOUR_LIMITS.map((limit) => z.literal(limit)))
    .nullable(),
  is_hide_comment_after_direct_message_enabled: z.boolean(),
  steps: stepsSchema,
};

/** The writable fields, every one optional. */
const optionalWritableShape = Object.fromEntries(
  Object.entries(automationWritableShape).map(([key, schema]) => [key, schema.optional()]),
) as {
  [K in keyof typeof automationWritableShape]: z.ZodOptional<(typeof automationWritableShape)[K]>;
};

/**
 * Body of `POST /app/automations` (route 28, AU11): `name`, `channel_account_id` and `trigger_type`
 * required (AUQ3, P70); every other writable field optional, checked for shape only. The draft is
 * saved `draft`; nothing is sent.
 */
export const createAutomationDto = z
  .object({
    ...optionalWritableShape,
    name: automationWritableShape.name,
    trigger_type: automationWritableShape.trigger_type,
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId'),
  })
  .strict();

/**
 * Body of `PATCH /app/automations/{automation_id}` (route 30, AU12): any writable field (never
 * `status` or `channel_account_id`), at least one besides `expected_updated_at`; `null` clears a
 * nullable field.
 */
export const updateAutomationDto = z
  .object({ ...optionalWritableShape, expected_updated_at: expectedUpdatedAtSchema })
  .strict()
  .refine((value) => Object.keys(value).some((key) => key !== 'expected_updated_at'), {
    message: 'errors:validation.sendAtLeastOneField',
  });

/**
 * Query of `GET /app/automations` (route 27, AU10): `channel_account_id` required (a well-formed
 * `cha_…`; unknown → an empty page), `status`, `trigger_type` and `health_status` comma-separated lists, `q` over the
 * name, `sort` (`created_at` default, `name`, `last_triggered_at`), `order`, cursor paging.
 */
export const listAutomationsQueryDto = listSearchSortSchema(AUTOMATION_SORT_FIELDS)
  .extend({
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId'),
    status: valueListSchema(AUTOMATION_STATUSES).optional(),
    trigger_type: valueListSchema(AUTOMATION_TRIGGER_TYPES).optional(),
    // feat-automation-health route 5: live automations by health (comma-separated).
    health_status: valueListSchema(AUTOMATION_HEALTH_STATUSES).optional(),
  })
  .strict();

/** Path of the single-automation routes (29–35): `{automation_id}`. */
export const automationIdParamsDto = z
  .object({
    automation_id: trimmedStringMinMax({ min: 1, max: 28 }),
  })
  .strict();

/**
 * Query of `DELETE /app/automations/{automation_id}` (route 31, AU16, P11): `reason` optional —
 * `mistake`, `duplicate`, `not_needed` or `other` — and `note`, required for `other`.
 */
export const deleteAutomationQueryDto = recordDeleteQuerySchemaOf({
  reasons: RECORD_DELETE_REASON_VALUES as [RecordDeleteReason, ...RecordDeleteReason[]],
  isReasonOptional: true,
});

/** Body of route 32 (go live) and the failed messages' retry: strictly empty (4.A.8). */
export const emptyAutomationActionDto = z.object({}).strict().nullish();

/**
 * Body of `POST /app/automations/{automation_id}/duplicate` (route 34; change-automation-lifecycle
 * AL9, L-D9): optional `public_reply_texts` — the save's rules — replacing the copied lines (`[]` stores
 * none); an absent field or body copies them as they are. Strict.
 */
export const duplicateAutomationBodyDto = z
  .object({ public_reply_texts: publicReplyTextsSchema.optional() })
  .strict()
  .nullish();

/** Body of `POST /app/automations/{automation_id}/pause` (route 33, AU14): `mode` keep or cancel. */
export const pauseAutomationDto = z.object({ mode: z.enum(AUTOMATION_PAUSE_MODES) }).strict();

/**
 * Body of `POST /app/automations/{automation_id}/keyword-test` (route 35, AU17; feat-never-silent
 * N-D19): exactly one of `text` (1–1,000) or `instagram_comment_id` (`igco_…`, a stored comment of
 * the automation's account), an optional `source` (`comment`, `dm`, `story_reply`), and the optional
 * context `instagram_media_id` and `contact_id` (`con_…`). Strict.
 */
export const keywordTestAutomationDto = z
  .object({
    text: trimmedStringMinMax({ min: 1, max: AUTOMATION_KEYWORD_TEST_TEXT_MAX_LENGTH }).optional(),
    source: z.enum(AUTOMATION_KEYWORD_TEST_SOURCES).optional(),
    instagram_comment_id: z
      .string()
      .regex(publicIdPatternFor('instagramComment'), 'errors:validation.invalidPublicId')
      .optional(),
    instagram_media_id: instagramIdSchema.optional(),
    contact_id: z
      .string()
      .regex(publicIdPatternFor('contact'), 'errors:validation.invalidPublicId')
      .optional(),
  })
  .strict()
  .refine((value) => (value.text === undefined) !== (value.instagram_comment_id === undefined), {
    path: ['text'],
    message: 'errors:validation.automationTestTextOrComment',
  });

/**
 * Body of `POST /app/automations/keyword-test` (feat-automation-triggers route 8, AT11): an unsaved
 * draft's trigger fields and a text — the account, the way to start, its keywords (as a save takes
 * them) and match mode (default `contains`), and where the text comes from. Strict.
 */
export const draftKeywordTestDto = z
  .object({
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId'),
    trigger_type: automationWritableShape.trigger_type,
    keywords: automationWritableShape.keywords.optional(),
    keyword_match: automationWritableShape.keyword_match.optional(),
    text: trimmedStringMinMax({ min: 1, max: AUTOMATION_KEYWORD_TEST_TEXT_MAX_LENGTH }),
    source: z.enum(AUTOMATION_KEYWORD_TEST_SOURCES).optional(),
  })
  .strict();

/** The parsed body of {@link createAutomationDto}. */
export type CreateAutomationInput = z.infer<typeof createAutomationDto>;
/** The parsed body of {@link updateAutomationDto}. */
export type UpdateAutomationInput = z.infer<typeof updateAutomationDto>;
/** The parsed query of {@link listAutomationsQueryDto}. */
export type ListAutomationsQueryInput = z.infer<typeof listAutomationsQueryDto>;
/** The parsed query of {@link deleteAutomationQueryDto}. */
export type DeleteAutomationQueryInput = z.infer<typeof deleteAutomationQueryDto>;
