import { z } from 'zod';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';

/**
 * Job name of one contact export build (WC-5, CE4 — feat-audience ROUTE row R11) on the
 * database-heavy task queue `instagram-database-tasks` (AU-A20).
 *
 * @remarks
 * Notes: the key of `instagramSendWork.taskHandlers` the app container registers the handler under;
 * its plan gate (`open: CONTACT`) is in `worker-registration.registry.ts`.
 */
export const CONTACT_EXPORT_JOB_NAME = 'contact-export';

/**
 * The `taskInput` of one export build (WC-5): the export's public id and its requester's `usr_…` —
 * the task envelope carries `organizationPublicId`, and the row holds the account and the selection
 * (K8, be-workers-events).
 *
 * @remarks
 * Notes: the requester rides the payload because the build's database scope must name her — a
 * saved `assignee=me` filter reads her membership through `auth.users`, whose row-level security
 * shows a user only her own row, so a scope without her selects nobody. Both enqueue paths (RC-7's
 * create and RC-8's stale re-queue) are hers: only the requester reads an export (CE2).
 */
export const contactExportTaskInputSchema = z
  .object({
    contactExportPublicId: z.string().regex(publicIdPatternFor('contactExport')),
    requesterUserPublicId: z.string().regex(publicIdPatternFor('user')),
  })
  .strict();

/** The parsed {@link contactExportTaskInputSchema}. */
export type ContactExportTaskInput = z.infer<typeof contactExportTaskInputSchema>;

/**
 * The BullMQ job id of one build (WC-5): `contact-export-<cexp_…>-<attempt>` — one job per queued
 * attempt, so a repeat add of the same attempt is a no-op and a re-queue (CE9) adds a new job.
 */
export function contactExportJobId({
  contactExportPublicId,
  attemptNumber,
}: {
  contactExportPublicId: string;
  attemptNumber: number;
}): string {
  return `${CONTACT_EXPORT_JOB_NAME}-${contactExportPublicId}-${attemptNumber}`;
}
