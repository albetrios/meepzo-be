import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { ContactExportService } from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import type { ContactExportBuildOutcome } from '@/domains/app/sub-domains/contact/contact-export/contact-export.types.js';
import type { ContactExportTaskInput } from '@/domains/app/sub-domains/contact/contact-export/queues/contact-export.job.schema.js';

/**
 * Builds one contact export (WC-5, CE4–CE7 — the `contact-export` task, feat-audience ROUTE row
 * R11): the export's CSV, stored once, its row completed.
 *
 * @remarks
 * - **Algorithm:** mints the job's scope from the task envelope's `organizationPublicId` and the
 *   payload's `requesterUserPublicId` — the requester in the scope, so a saved `assignee=me` filter
 *   reads her membership through `auth.users` under row-level security (as a bulk piece names its
 *   acting user) — and runs {@link ContactExportService.buildExport} with every unit of work in the
 *   ticket's database slot; logs the outcome.
 * - **Failure modes:** a build error propagates after the row was failed `build_failed` (the task's
 *   one attempt, then the dead letter); an unreadable selection or a storage error ends the row
 *   `failed` and returns. An export no longer `pending` (another build claimed it, it ended or was
 *   purged) is skipped, so a duplicated or late job does nothing twice.
 * - **Side effects:** the row; one object in storage.
 * - **Notes:** channel-neutral — the app container wraps it as a task handler on the shared
 *   `instagram-database-tasks` queue (AU-A20), so `contact/` imports no channel (CTC12).
 */
export async function runContactExportBuild({
  contactExportService,
  organizationPublicId,
  taskInput,
  runInDatabaseSlot,
}: {
  contactExportService: Pick<ContactExportService, 'buildExport'>;
  organizationPublicId: string;
  taskInput: ContactExportTaskInput;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<ContactExportBuildOutcome> {
  const outcome = await contactExportService.buildExport({
    scope: PRINCIPAL_SCOPE.JOB({
      organizationPublicId,
      userPublicId: taskInput.requesterUserPublicId,
    }),
    contactExportPublicId: taskInput.contactExportPublicId,
    runInDatabaseSlot,
  });
  const logFields = {
    organizationPublicId,
    contactExportPublicId: taskInput.contactExportPublicId,
    outcome: outcome.kind,
  };
  if (outcome.kind === 'completed') {
    logger.info(
      {
        ...logFields,
        rowCount: outcome.rowCount,
        isTruncated: outcome.isTruncated,
        byteSize: outcome.byteSize,
      },
      'app.contact_export.build_done',
    );
  } else if (outcome.kind === 'failed') {
    logger.warn({ ...logFields, errorCode: outcome.errorCode }, 'app.contact_export.build_failed');
  } else {
    logger.info(logFields, 'app.contact_export.build_skipped');
  }
  return outcome;
}
