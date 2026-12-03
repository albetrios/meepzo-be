import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { instagramAccountDiagnosticsQueryDto } from './instagram-account-health.dto.js';

/**
 * Route 4's query (feat-never-silent § 4.8): the optional comment's public id. A malformed id or an
 * unknown field is `400` with its field.
 */
export function validateInstagramAccountDiagnosticsQuery(data: unknown): {
  commentPublicId: string | undefined;
} {
  const parsed = parseWithSchema({ schema: instagramAccountDiagnosticsQueryDto, data });
  return { commentPublicId: parsed.instagram_comment_id };
}
