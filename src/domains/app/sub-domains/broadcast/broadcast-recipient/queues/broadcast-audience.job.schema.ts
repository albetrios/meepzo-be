import { z } from 'zod';

/**
 * Job name of one piece of a broadcast's audience build (WC-40, BCC9 — ROUTE row R46) on the
 * database-heavy task queue (S19).
 *
 * @remarks
 * Notes: the key of `instagramSendWork.taskHandlers` the app container registers the handler under.
 */
export const BROADCAST_AUDIENCE_JOB_NAME = 'broadcast-audience';

/**
 * The `taskInput` of one audience piece (WC-40): the broadcast, its account (the lane to wake), the
 * piece number and the cursor — the contact the previous piece ended on (public ids only, K8).
 */
export const broadcastAudienceTaskInputSchema = z
  .object({
    broadcastPublicId: z.string().regex(/^brc_[a-z0-9]{21}$/),
    channelAccountPublicId: z.string().regex(/^cha_[a-z0-9]{21}$/),
    pieceNumber: z.number().int().min(1),
    afterContactPublicId: z
      .string()
      .regex(/^con_[a-z0-9]{21}$/)
      .nullable(),
  })
  .strict();

/** Type inferred from {@link broadcastAudienceTaskInputSchema}. */
export type BroadcastAudienceTaskInput = z.infer<typeof broadcastAudienceTaskInputSchema>;

/** The job id of one audience piece: `bcaud-<brc_…>-<piece>` (P214) — one job per piece. */
export function broadcastAudienceJobId({
  broadcastPublicId,
  pieceNumber,
}: {
  broadcastPublicId: string;
  pieceNumber: number;
}): string {
  return `bcaud-${broadcastPublicId}-${String(pieceNumber)}`;
}

/**
 * The job id of one audience piece with `RESUME_SWEEPS_ENABLED` (fix-dm-engine-hardening R12, BC1):
 * `bcaud-<brc_…>-<cursor>` (`start` for the first piece) — keyed by where the piece starts, so a
 * stalled chain and its resume that reach the same cursor add one job.
 */
export function broadcastAudienceCursorJobId({
  broadcastPublicId,
  afterContactPublicId,
}: {
  broadcastPublicId: string;
  afterContactPublicId: string | null;
}): string {
  return `bcaud-${broadcastPublicId}-${afterContactPublicId ?? 'start'}`;
}

/**
 * The resume duty's job of one stalled audience build (fix-dm-engine-hardening R12, BC1, WC-11): a
 * job id unique to the round (`bcaud-<brc_…>-resume-<minute>`) and one deduplication id per
 * broadcast, so one resume is live at a time and a failed one never blocks the next round's.
 */
export function broadcastAudienceResumeJobKeys({
  broadcastPublicId,
  resumedAt,
}: {
  broadcastPublicId: string;
  resumedAt: Date;
}): { jobId: string; deduplicationId: string } {
  const minute = Math.floor(resumedAt.getTime() / 60_000);
  return {
    jobId: `bcaud-${broadcastPublicId}-resume-${String(minute)}`,
    deduplicationId: `bcaud-resume-${broadcastPublicId}`,
  };
}
