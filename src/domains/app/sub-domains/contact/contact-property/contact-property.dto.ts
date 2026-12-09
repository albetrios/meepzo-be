import { z } from 'zod';
import {
  IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES,
  isSecretResponseFieldName,
} from '@/shared/utils/idempotency/idempotency-fingerprint.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { SECRET_KEY_FRAGMENTS } from '@/shared/utils/security/sensitive-redaction.util.js';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT,
  CONTACT_PROPERTY_KEY_PATTERN,
  CONTACT_PROPERTY_LABEL_MAX_LENGTH,
  CONTACT_PROPERTY_OPTION_LABEL_MAX_LENGTH,
  CONTACT_PROPERTY_OPTION_VALUE_PATTERN,
  CONTACT_PROPERTY_OPTIONS_MAX_COUNT,
  CONTACT_PROPERTY_RESERVED_KEYS,
  CONTACT_PROPERTY_TYPES,
} from './contact-property.constants.js';

/** A well-formed `cha_…` id (the channel account the property belongs to, CP1). */
const channelAccountIdSchema = z
  .string()
  .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId');

/**
 * A key (CP2): a lowercase letter, then up to 39 lowercase letters, digits or underscores — never one
 * of the export's fixed columns ({@link CONTACT_PROPERTY_RESERVED_KEYS}), and never a name that reads
 * as a secret ({@link isSecretResponseFieldName}): an exact name the cache refuses (`file_url`,
 * `download_url`, `recovery_codes`, …) or one holding a secret fragment (`api_key`, `session_id`,
 * `coupon_secret`, `discount_token`). The key is a JSON key of the contact `PATCH` answer, which the
 * idempotency cache refuses to keep when a key reads as a secret — the same predicate, so the two
 * never drift (feat-audience AU-D36).
 */
const contactPropertyKeySchema = z
  .string()
  .regex(CONTACT_PROPERTY_KEY_PATTERN, 'errors:validation.contactPropertyKey')
  .refine(
    (key) => !(CONTACT_PROPERTY_RESERVED_KEYS as readonly string[]).includes(key),
    'errors:validation.contactPropertyKeyReserved',
  )
  .refine((key) => !isSecretResponseFieldName(key), 'errors:validation.contactPropertyKeySecret')
  .meta({
    description: `A lowercase letter, then up to 39 lowercase letters, digits or underscores; fixed once created; not one of the export's fixed columns (${CONTACT_PROPERTY_RESERVED_KEYS.join(', ')}); no name that reads as a secret: none of ${[...IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES].join(', ')}, and none holding any of ${SECRET_KEY_FRAGMENTS.join(', ')}.`,
  });

/** A label (CP3): 1–50 characters after trim — unique in the account in any case (the service). */
const contactPropertyLabelSchema = trimmedStringMinMax({
  min: 1,
  max: CONTACT_PROPERTY_LABEL_MAX_LENGTH,
});

/** One option of a `one_of` property (CP5): `value` (1–40 of `a-z0-9_`) and `label` (1–50). */
const contactPropertyOptionSchema = z
  .object({
    value: z
      .string()
      .regex(CONTACT_PROPERTY_OPTION_VALUE_PATTERN, 'errors:validation.contactPropertyOptionValue'),
    label: trimmedStringMinMax({ min: 1, max: CONTACT_PROPERTY_OPTION_LABEL_MAX_LENGTH }),
  })
  .strict();

/**
 * A `one_of` property's options (CP5): 1–50, each `value` once, each `label` once in any case.
 */
const contactPropertyOptionsSchema = z
  .array(contactPropertyOptionSchema)
  .min(1)
  .max(CONTACT_PROPERTY_OPTIONS_MAX_COUNT)
  .refine(
    (options) => new Set(options.map((option) => option.value)).size === options.length,
    'errors:validation.eachValueOnce',
  )
  .refine(
    (options) =>
      new Set(options.map((option) => option.label.toLowerCase())).size === options.length,
    'errors:validation.contactPropertyOptionLabelOnce',
  )
  .meta({
    description: `1–${CONTACT_PROPERTY_OPTIONS_MAX_COUNT} options { value, label }: value 1–40 lowercase letters, digits or underscores, each once; label 1–${CONTACT_PROPERTY_OPTION_LABEL_MAX_LENGTH} characters, each once in any case.`,
  });

/**
 * Query of `GET /app/contact-properties` (RC-1): `channel_account_id` (required). Strict — the list
 * is one page of at most {@link CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT}, no paging (CP10).
 */
export const listContactPropertiesQueryDto = z
  .object({ channel_account_id: channelAccountIdSchema })
  .strict();

/** The parsed query of {@link listContactPropertiesQueryDto}. */
export type ListContactPropertiesQueryInput = z.infer<typeof listContactPropertiesQueryDto>;

/** Path of the routes on one property (RC-3 … RC-5). */
export const contactPropertyIdParamsDto = z
  .object({ contact_property_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/**
 * Body of `POST /app/contact-properties` (RC-2): `channel_account_id`, `key`, `label`, `type`, and
 * `options` — required for `one_of` and refused for every other type (CP5). Strict.
 */
export const createContactPropertyBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    key: contactPropertyKeySchema,
    label: contactPropertyLabelSchema,
    type: z.enum(CONTACT_PROPERTY_TYPES),
    options: contactPropertyOptionsSchema.optional(),
  })
  .strict()
  .refine((value) => (value.options !== undefined) === (value.type === 'one_of'), {
    path: ['options'],
    message: 'errors:validation.contactPropertyOptions',
  });

/** The parsed body of {@link createContactPropertyBodyDto}. */
export type CreateContactPropertyBodyInput = z.infer<typeof createContactPropertyBodyDto>;

/**
 * Body of `PATCH /app/contact-properties/{contact_property_id}` (RC-4): at least one of `label` and
 * `options` — the full new list (an option left out is removed, CP9); optional
 * `expected_updated_at` (→ `409 record_changed`, CP11). Strict: `key` and `type` are fixed (a `400`).
 */
export const updateContactPropertyBodyDto = z
  .object({
    label: contactPropertyLabelSchema.optional(),
    options: contactPropertyOptionsSchema.optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine((value) => value.label !== undefined || value.options !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  });

/** The parsed body of {@link updateContactPropertyBodyDto}. */
export type UpdateContactPropertyBodyInput = z.infer<typeof updateContactPropertyBodyDto>;
