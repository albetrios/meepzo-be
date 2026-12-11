import { z } from 'zod';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  channelAccountIdSchema,
  contactBulkFilterSchema,
  contactBulkIdsSchema,
} from '@/domains/app/sub-domains/contact/contact.dto.js';

/**
 * At most one of `contact_ids` or `filter` (CE1, AU-A22) — neither selects every live contact of
 * the account; the error at `contact_ids`.
 */
function hasAtMostOneSelection(value: { contact_ids?: unknown; filter?: unknown }): boolean {
  return value.contact_ids === undefined || value.filter === undefined;
}

/**
 * Body of `POST /app/contact-exports` (RC-7, CE1): `channel_account_id` and at most one of
 * `contact_ids` (1–500 distinct `con_…`, CEQ1) or `filter` (the contact list's filters,
 * `conditions` included, as the bulk routes take them); neither = the whole account. Strict.
 */
export const createContactExportBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    contact_ids: contactBulkIdsSchema.optional(),
    filter: contactBulkFilterSchema.optional(),
  })
  .strict()
  .refine(hasAtMostOneSelection, {
    path: ['contact_ids'],
    message: 'errors:validation.contactBulkSelection',
  });

/** The parsed body of {@link createContactExportBodyDto}. */
export type CreateContactExportBodyInput = z.infer<typeof createContactExportBodyDto>;

/** Path of the status read (RC-8). */
export const contactExportIdParamsDto = z
  .object({ contact_export_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();
