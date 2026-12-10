import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { createContactExportBodyDto } from './contact-export.dto.js';
import type { ContactExportCreateInput } from './contact-export.types.js';

/**
 * Parses RC-7's body with the strict {@link createContactExportBodyDto} (CE1).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a malformed `channel_account_id`, `contact_ids` outside
 * 1–500 or repeating an id, a list-filter error at `body.filter…`, both `contact_ids` and `filter`
 * (at `contact_ids`), or an unknown field. The condition tree's references (another account's
 * automation or property) are checked by the service, in its unit.
 */
export function validateCreateContactExportBody(data: unknown): ContactExportCreateInput {
  const parsed = parseWithSchema({ schema: createContactExportBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    contactPublicIds: parsed.contact_ids ?? null,
    filter: parsed.filter ?? null,
  };
}
