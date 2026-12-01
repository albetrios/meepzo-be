import { z } from 'zod';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { valueListSchema } from '@/shared/utils/validation/record-fields.util.js';
import {
  HEALTH_PROBLEM_KINDS,
  HEALTH_PROBLEM_LIST_LIMIT_MAX,
  HEALTH_PROBLEM_STATES,
  HEALTH_PROBLEM_SUBJECTS,
} from './health-problem.constants.js';

/**
 * Query of `GET /app/health/problems` (feat-automation-health route 3, routes-final § 2.8): `state`
 * (`open` default, `resolved`, `all`), `subject` and `kind` comma-separated lists, `automation_id`
 * and `channel_account_id` (well-formed public ids; one of none matches nothing), `limit` (1–100,
 * default 25 in the validator) and the opaque `after`.
 */
export const listHealthProblemsQueryDto = z
  .object({
    state: z.enum(HEALTH_PROBLEM_STATES).optional(),
    subject: valueListSchema(HEALTH_PROBLEM_SUBJECTS).optional(),
    kind: valueListSchema(HEALTH_PROBLEM_KINDS).optional(),
    automation_id: z
      .string()
      .regex(publicIdPatternFor('automation'), 'errors:validation.invalidPublicId')
      .optional(),
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId')
      .optional(),
    limit: z.coerce.number().int().min(1).max(HEALTH_PROBLEM_LIST_LIMIT_MAX).optional(),
    after: z.string().max(512).optional(),
  })
  .strict();

/** The parsed query of {@link listHealthProblemsQueryDto}. */
export type ListHealthProblemsQueryInput = z.infer<typeof listHealthProblemsQueryDto>;
