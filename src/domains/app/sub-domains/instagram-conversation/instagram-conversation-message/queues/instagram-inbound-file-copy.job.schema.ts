import { z } from 'zod';

/**
 * Job name of one DM message's file copy (feat-instagram-inbox WC-6, I-D7 — ROUTE row R11) on the
 * Meta-calling task queue `instagram-tasks` (it downloads from Meta's file CDN).
 *
 * @remarks
 * Notes: the key of `instagramSendWork.taskHandlers` the app container registers the handler under.
 */
export const INSTAGRAM_INBOUND_FILE_COPY_JOB_NAME = 'inbound-file-copy';

/** The `taskInput` of one copy: the message by public id and its `sent_at` (the month key). */
export const instagramInboundFileCopyTaskInputSchema = z
  .object({
    messagePublicId: z.string().regex(/^igcm_[a-z0-9]{21}$/),
    sentAt: z.iso.datetime({ offset: true }),
  })
  .strict();

/** Type inferred from {@link instagramInboundFileCopyTaskInputSchema}. */
export type InstagramInboundFileCopyTaskInput = z.infer<
  typeof instagramInboundFileCopyTaskInputSchema
>;

/**
 * The job id of one copy: `inbound-file-copy-<igcm_…>` — one per message, so the intake's add and
 * the upkeep's re-add of a late one are the same job.
 */
export function instagramInboundFileCopyJobId({
  messagePublicId,
  readdedAt,
}: Pick<InstagramInboundFileCopyTaskInput, 'messagePublicId'> & {
  /** A re-add by the inbox upkeep: its own id per minute, so a long-finished copy never swallows it. */
  readdedAt?: Date | undefined;
}): string {
  if (readdedAt === undefined) return `inbound-file-copy-${messagePublicId}`;
  const minute = Math.floor(readdedAt.getTime() / 60_000);
  return `inbound-file-copy-${messagePublicId}-readd-${minute}`;
}
