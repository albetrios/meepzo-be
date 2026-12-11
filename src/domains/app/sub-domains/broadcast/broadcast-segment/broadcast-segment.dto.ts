import { z } from 'zod';
import { listSearchSortSchema } from '@/shared/utils/http/list-query.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import { SEGMENT_NAME_MAX_LENGTH, SEGMENT_SORT_FIELDS } from './broadcast-segment.constants.js';
import { segmentConditionsBodySchema } from './broadcast-segment-condition.dto.js';

/**
 * The parsed condition tree — re-exported for the other developer's
 * `instagram-sending/__tests__/integration/instagram-plan-change.integration.test.ts`, which this
 * row does not edit (feat-audience R1); every other file imports it from
 * `broadcast-segment-condition.dto.ts`.
 */
export type { SegmentConditions } from './broadcast-segment-condition.dto.js';

/** A well-formed `cha_…` id (the channel account, BC5). */
const channelAccountIdSchema = z
  .string()
  .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId');

/** A segment name: 1–255 after trim; duplicates allowed (BC12). */
const segmentNameSchema = trimmedStringMinMax({ min: 1, max: SEGMENT_NAME_MAX_LENGTH });

/**
 * Query of `GET /app/segments` (route 77, 7.B.8): `channel_account_id` (required, BC5), cursor
 * paging (`limit` 1–100, default 25; `after`), `q` (the name), `sort` (`name` — the default — or
 * `created_at`), `order`. Strict.
 */
export const listSegmentsQueryDto = listSearchSortSchema(SEGMENT_SORT_FIELDS)
  .extend({ channel_account_id: channelAccountIdSchema })
  .strict();

/** The parsed query of {@link listSegmentsQueryDto}. */
export type ListSegmentsQueryInput = z.infer<typeof listSegmentsQueryDto>;

/** Path of the routes on one segment (79–81). */
export const segmentIdParamsDto = z
  .object({ segment_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/** Body of `POST /app/segments` (route 78): `channel_account_id`, `name`, `conditions`. Strict. */
export const createSegmentBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    name: segmentNameSchema,
    conditions: segmentConditionsBodySchema,
  })
  .strict();

/** The parsed body of {@link createSegmentBodyDto}. */
export type CreateSegmentBodyInput = z.infer<typeof createSegmentBodyDto>;

/**
 * Body of `PATCH /app/segments/{segment_id}` (route 80, BC15): at least one of `name` and
 * `conditions`; optional `expected_updated_at` (→ `409 record_changed`). Strict.
 */
export const updateSegmentBodyDto = z
  .object({
    name: segmentNameSchema.optional(),
    conditions: segmentConditionsBodySchema.optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine((value) => value.name !== undefined || value.conditions !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  });

/** The parsed body of {@link updateSegmentBodyDto}. */
export type UpdateSegmentBodyInput = z.infer<typeof updateSegmentBodyDto>;

/**
 * Body of `POST /app/segments/audience-count` (route 82, BC14): `channel_account_id` and exactly
 * one of `segment_id` (a saved segment of that account) or `conditions` (unsaved). Strict.
 */
export const segmentAudienceCountBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    segment_id: z
      .string()
      .regex(publicIdPatternFor('segment'), 'errors:validation.invalidPublicId')
      .optional(),
    conditions: segmentConditionsBodySchema.optional(),
  })
  .strict()
  .refine((value) => (value.segment_id === undefined) !== (value.conditions === undefined), {
    path: ['segment_id'],
    message: 'errors:validation.segmentAudienceSelection',
  });

/** The parsed body of {@link segmentAudienceCountBodyDto}. */
export type SegmentAudienceCountBodyInput = z.infer<typeof segmentAudienceCountBodyDto>;
