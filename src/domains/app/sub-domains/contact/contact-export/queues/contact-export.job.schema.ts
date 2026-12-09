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
 * The `taskInput` of one export build (WC-5): the export's public id only — the task envelope
 * carries `organizationPublicId`, and the row holds the account, the selection and the requester
 * (K8, be-workers-events).
 */
export const contactExportTaskInputSchema = z
  .object({
    contactExportPublicId: z.string().regex(publicIdPatternFor('contactExport')),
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
