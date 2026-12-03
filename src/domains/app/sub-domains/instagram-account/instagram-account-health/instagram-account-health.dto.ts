import { z } from 'zod';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/diagnostics` (feat-never-silent
 * route 4, § 4.8): an optional `instagram_comment_id` (`igco_…`, a comment of this account — N-D18).
 * Strict.
 */
export const instagramAccountDiagnosticsQueryDto = z
  .object({
    instagram_comment_id: z
      .string()
      .regex(publicIdPatternFor('instagramComment'), 'errors:validation.invalidPublicId')
      .optional(),
  })
  .strict();
