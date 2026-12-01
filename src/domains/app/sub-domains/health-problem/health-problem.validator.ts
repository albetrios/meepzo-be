import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  HEALTH_PROBLEM_LIST_LIMIT_DEFAULT,
  type HealthProblemKind,
  type HealthProblemSubject,
} from './health-problem.constants.js';
import { listHealthProblemsQueryDto } from './health-problem.dto.js';
import type { HealthProblemListQuery } from './health-problem.types.js';

/**
 * Route 3's query (feat-automation-health § 2.8): `state` defaults to `open`, `limit` to 25; the
 * lists split on commas. A bad value is `400` with its field.
 */
export function validateListHealthProblemsQuery(data: unknown): HealthProblemListQuery {
  const parsed = parseWithSchema({ schema: listHealthProblemsQueryDto, data });
  return {
    state: parsed.state ?? 'open',
    subjects: (parsed.subject?.split(',') ?? []) as HealthProblemSubject[],
    kinds: (parsed.kind?.split(',') ?? []) as HealthProblemKind[],
    automationPublicId: parsed.automation_id,
    channelAccountPublicId: parsed.channel_account_id,
    limit: parsed.limit ?? HEALTH_PROBLEM_LIST_LIMIT_DEFAULT,
    after: parsed.after,
  };
}
