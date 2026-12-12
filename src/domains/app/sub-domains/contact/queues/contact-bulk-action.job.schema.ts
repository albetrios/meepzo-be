import { z } from 'zod';
import {
  CONTACT_BULK_ACTION_IDS_MAX_COUNT,
  CONTACT_BULK_ACTION_KINDS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { ContactBulkActionPieceInput } from '@/domains/app/sub-domains/contact/contact.types.js';
import { type PublicIdEntity, publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { instantSchema } from '@/shared/utils/validation/record-fields.util.js';

/**
 * Job name of one piece of a bulk contact change (WC-36, CT7 — ROUTE row R46) on the
 * database-heavy task queue (S19).
 *
 * @remarks
 * Notes: the key of `instagramSendWork.taskHandlers` the app container registers the handler under.
 */
export const CONTACT_BULK_ACTION_JOB_NAME = 'contact-bulk-action';

/** A public id of the given entity: its prefix, `_` and 21 lower-case letters or digits (P22). */
function publicIdSchema(entity: PublicIdEntity) {
  return z.string().regex(publicIdPatternFor(entity));
}

/**
 * The list filter as the job carries it (feat-audience CB1): route 21's `filter` verbatim — the wire
 * shape, snake_case — unchecked here, so a filter that no longer reads reaches the piece, which
 * re-reads it strictly (`readStoredContactFilter`) and fails the action (CBC3). Checked here, a
 * stored filter a rollback no longer knows would be dead-lettered before the piece ran and resumed
 * forever from its row.
 */
const contactBulkActionFilterJobSchema = z.record(z.string(), z.unknown());

/**
 * The `taskInput` of one bulk piece (WC-36): route 21's action and selection — or the bulk-deletions
 * route's, kind `delete` with no tag and its click time `selectedAt` (feat-audience CB5, CBC5; a
 * delete's piece erases its row's snapshot, AU-D34) — the acting user, the bulk action's random token
 * (its job ids, and a delete's row), the piece number and the cursor — public ids only (K8,
 * be-workers-events).
 */
export const contactBulkActionTaskInputSchema = z
  .object({
    bulkActionToken: z.string().regex(/^[a-z0-9]{8,32}$/),
    pieceNumber: z.number().int().min(1),
    channelAccountPublicId: publicIdSchema('channelAccount'),
    action: z.enum(CONTACT_BULK_ACTION_KINDS),
    tag: z.string().min(1).max(50).nullable(),
    /** `rename_tag`'s new name (CG6) — optional, so a job added before it still parses. */
    targetTag: z.string().min(1).max(50).nullable().optional(),
    contactPublicIds: z
      .array(publicIdSchema('contact'))
      .min(1)
      .max(CONTACT_BULK_ACTION_IDS_MAX_COUNT)
      .nullable(),
    filter: contactBulkActionFilterJobSchema.nullable(),
    /** A delete's click time: when its snapshot was taken (AU-A21, AU-D34). */
    selectedAt: instantSchema.optional(),
    actorUserPublicId: z.string().max(28),
    afterContactPublicId: publicIdSchema('contact').nullable(),
  })
  .strict()
  .refine(
    (input) => input.action !== 'delete' || (input.tag === null && input.selectedAt !== undefined),
    { path: ['action'], message: 'a delete carries no tag and needs selectedAt' },
  );

/** Type inferred from {@link contactBulkActionTaskInputSchema}. */
export type ContactBulkActionTaskInput = z.infer<typeof contactBulkActionTaskInputSchema>;

/**
 * The job id of one bulk piece: `contact-bulk-<token>-<piece>` — one job per piece, so a re-added
 * piece is not added twice.
 */
export function contactBulkActionJobId({
  bulkActionToken,
  pieceNumber,
}: {
  bulkActionToken: string;
  pieceNumber: number;
}): string {
  return `contact-bulk-${bulkActionToken}-${String(pieceNumber)}`;
}

/**
 * The job id of one bulk piece with `RESUME_SWEEPS_ENABLED` (fix-dm-engine-hardening R11, CT1):
 * `contact-bulk-<token>-<cursor>` (`start` for the first piece) — keyed by where the piece starts,
 * so a stalled chain and its resume that reach the same cursor add one job, and a resumed chain
 * never meets a finished job's id.
 */
export function contactBulkActionCursorJobId({
  bulkActionToken,
  afterContactPublicId,
}: {
  bulkActionToken: string;
  afterContactPublicId: string | null;
}): string {
  return `contact-bulk-${bulkActionToken}-${afterContactPublicId ?? 'start'}`;
}

/**
 * The resume duty's job of one stalled action (fix-dm-engine-hardening R11, CT2): a job id unique
 * to the round (`contact-bulk-<token>-resume-<minute>`) and one deduplication id per action, so one
 * resume is live at a time and a failed one never blocks the next round's.
 */
export function contactBulkActionResumeJobKeys({
  bulkActionToken,
  resumedAt,
}: {
  bulkActionToken: string;
  resumedAt: Date;
}): { jobId: string; deduplicationId: string } {
  const minute = Math.floor(resumedAt.getTime() / 60_000);
  return {
    jobId: `contact-bulk-${bulkActionToken}-resume-${String(minute)}`,
    deduplicationId: `contact-bulk-resume-${bulkActionToken}`,
  };
}

/**
 * The contact service's piece input from the job's input (the filter passed on verbatim — CB1). A
 * delete's click time stays on the job: its piece erases its row's snapshot (AU-D34).
 */
export function toContactBulkActionPieceInput(
  taskInput: ContactBulkActionTaskInput,
): ContactBulkActionPieceInput {
  return {
    channelAccountPublicId: taskInput.channelAccountPublicId,
    action: taskInput.action,
    tag: taskInput.tag,
    targetTag: taskInput.targetTag ?? null,
    contactPublicIds: taskInput.contactPublicIds,
    filter: taskInput.filter,
    actorUserPublicId: taskInput.actorUserPublicId,
    afterContactPublicId: taskInput.afterContactPublicId,
    bulkActionToken: taskInput.bulkActionToken,
  };
}
