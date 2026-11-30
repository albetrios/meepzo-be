import { z } from 'zod';
import {
  PRINCIPAL_SCOPE,
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { runDueDateQueue } from '@/infrastructure/queue/worker-runtime/due-date-queue.util.js';
import type {
  RepairDutyContext,
  RepairDutyOutcome,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
  type WorkerDatabaseHandle,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { env } from '@/shared/config/env.config.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type InstagramMentionGraphText,
  type MetaGraphUsageRecorder,
  readInstagramMentionedComment,
  readInstagramMentionedMedia,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramWebhookProcessingAccount } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import { enqueueInstagramTask } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES,
  INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT,
} from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.constants.js';
import {
  createRetentionInstagramMentionRepository,
  createWorkerInstagramMentionRepository,
  type InstagramMentionTextRereadDueRow,
  type InstagramMentionTextRereadRow,
  type InstagramMentionTextRereadTarget,
} from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import type { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import {
  INSTAGRAM_MENTION_TEXT_REREAD_JOB_NAME,
  INSTAGRAM_MENTION_TEXT_REREAD_PRIORITY,
  INSTAGRAM_MENTION_TEXT_REREAD_USAGE_STOP_PERCENT,
} from './instagram-mention-text-reread.constants.js';

/**
 * Input of one mention's text read: the account, the mention and the try it was handed — public ids
 * only (the organization rides on the task's job data).
 *
 * @remarks
 * Notes: `textRereadCount` is the reads done when the duty handed it and `heldUntil` the claim's hold
 * end (`next_text_read_at` as that claim set it) — a read and a write apply only while the row still
 * counts as many and still holds that claim (a repeat task, or an earlier claim's task once a later
 * claim took the row, writes nothing).
 */
export const instagramMentionTextRereadInputSchema = z.object({
  channelAccountPublicId: z.string().min(1).max(28),
  mentionPublicId: z.string().min(1).max(28),
  textRereadCount: z
    .number()
    .int()
    .min(0)
    .max(INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT - 1),
  heldUntil: z.iso.datetime(),
});

/**
 * Adds one mention's text read to `instagram-tasks` (change-instagram-ux-polish MN4, K4): job id
 * `mention-text-reread-<igmn_…>-<try>-<due minute>` — the row and its try, so a repeat in the minute
 * adds nothing — at {@link INSTAGRAM_MENTION_TEXT_REREAD_PRIORITY}, at once; the input carries the
 * claim's hold end, so of two tasks for one row only the latest claim's reads and writes.
 *
 * @remarks
 * - **Algorithm:** one enqueue; the due minute keeps a read held by Meta's usage (same try, later due)
 *   a job of its own.
 * - **Failure modes:** propagates BullMQ / Redis errors — the duty logs them; the claim's hold brings
 *   the mention due again.
 * - **Side effects:** at most one task.
 */
export async function enqueueInstagramMentionTextReread({
  row,
  heldUntil,
  enqueue = enqueueInstagramTask,
}: {
  row: InstagramMentionTextRereadDueRow;
  /** The claim's hold end — the task reads and writes only while the row still holds it. */
  heldUntil: Date;
  enqueue?: typeof enqueueInstagramTask | undefined;
}): Promise<void> {
  const dueMinute = Math.floor(row.dueAt.getTime() / MILLISECONDS_PER_MINUTE);
  await enqueue({
    jobName: INSTAGRAM_MENTION_TEXT_REREAD_JOB_NAME,
    jobId: `mention-text-reread-${row.mentionPublicId}-${String(row.textRereadCount)}-${String(dueMinute)}`,
    organizationPublicId: row.organizationPublicId,
    taskInput: {
      channelAccountPublicId: row.channelAccountPublicId,
      mentionPublicId: row.mentionPublicId,
      textRereadCount: row.textRereadCount,
      heldUntil: heldUntil.toISOString(),
    },
    priority: INSTAGRAM_MENTION_TEXT_REREAD_PRIORITY,
  });
}

/**
 * What the text repair's duty is handed by the repair worker.
 *
 * @remarks
 * Notes: `enqueueRead` is injectable for tests.
 */
export interface InstagramMentionTextRereadDutyOptions {
  context: RepairDutyContext;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  enqueueRead?: typeof enqueueInstagramMentionTextReread | undefined;
}

/**
 * One organization's claim of its listed due mentions, in one commit in a database slot: each still
 * due is taken `FOR UPDATE SKIP LOCKED` and moved {@link INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES}
 * minutes on. Returns the claimed mentions' holds.
 */
function claimDueTextRereads({
  runInDatabaseSlot,
  organizationId,
  organizationPublicId,
  rows,
}: {
  runInDatabaseSlot: InstagramMentionTextRereadDutyOptions['runInDatabaseSlot'];
  organizationId: number;
  organizationPublicId: string;
  rows: InstagramMentionTextRereadDueRow[];
}) {
  return runInDatabaseSlot(() =>
    runOrganizationScopedWorkerJob({
      job: { organizationPublicId },
      processor: (databaseHandle) =>
        createWorkerInstagramMentionRepository(databaseHandle).claimTextRereads({
          organizationId,
          mentionIds: rows.map((row) => row.id),
          holdMinutes: INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES,
        }),
    }),
  );
}

/**
 * The mention text repair as a due-date queue (change-instagram-ux-polish MN4, MN6, WC-4, K4): every
 * minute, every mention whose `next_text_read_at` has passed — oldest due first within the repair
 * duty's budget — claimed per organization and moved on, then handed its read on `instagram-tasks`.
 *
 * @remarks
 * - **Algorithm:** off (`{ done: 0, backlog: 0 }`) unless `env.SENDING_ENABLED` (the task worker runs
 *   only then), as the insight snapshot sweep. {@link runDueDateQueue} over the due mentions
 *   (retention read across organizations, the database's clock,
 *   `idx_instagram_mentions_text_reread_due`); per organization one commit claims the listed
 *   mentions still due `FOR UPDATE SKIP LOCKED` and moves each
 *   {@link INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES} minutes on; then, after that commit, each
 *   claimed mention gets its read task.
 * - **Failure modes:** an organization's failure is logged
 *   (`app.instagram_mention.text_reread_due_failed`) and its mentions stay due; a failed task add is
 *   logged (`app.instagram_mention.text_reread_enqueue_failed`) — the hold brings the mention due
 *   again. A listing error ends the round.
 * - **Side effects:** the mentions' due times; tasks on `instagram-tasks`.
 * - **Notes:** the missed-comment sweep's pattern (K4); ungated by `mayTakeTickets` (it works no send
 *   ticket — the task keeps K5's usage line). Its backlog feeds `repair_duty_backlog`.
 */
export async function runInstagramMentionTextRereadDuty({
  context,
  runInDatabaseSlot,
  enqueueRead = enqueueInstagramMentionTextReread,
}: InstagramMentionTextRereadDutyOptions): Promise<RepairDutyOutcome> {
  if (!env.SENDING_ENABLED) return { done: 0, backlog: 0 };
  return runDueDateQueue({
    context,
    failureLogEvent: 'app.instagram_mention.text_reread_due_failed',
    listDue: ({ after, limit }) =>
      runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          createRetentionInstagramMentionRepository(databaseHandle).listTextRereadsDue({
            after,
            limit,
          }),
        ),
      ),
    workOrganization: async ({ organizationId, organizationPublicId, rows }) => {
      const claimed = new Map(
        (
          await claimDueTextRereads({
            runInDatabaseSlot,
            organizationId,
            organizationPublicId,
            rows,
          })
        ).map((claim) => [claim.id, claim.heldUntil] as const),
      );
      for (const row of rows) {
        const heldUntil = claimed.get(row.id);
        if (heldUntil === undefined) continue;
        try {
          await enqueueRead({ row, heldUntil });
        } catch (error) {
          logger.warn(
            {
              organizationPublicId,
              mentionPublicId: row.mentionPublicId,
              errorName: error instanceof Error ? error.name : typeof error,
            },
            'app.instagram_mention.text_reread_enqueue_failed',
          );
        }
      }
      return claimed.size;
    },
  });
}

/**
 * The services one text read uses (each its owner's): the account as the webhook intake reads it,
 * its send access, Meta usage and recorder, the guarded break, her contact by id or username, and
 * the mention's own reads and writes.
 *
 * @remarks
 * Notes: structural `Pick`s, wired by `createAppContainer` into the `instagram-tasks` handlers.
 */
export interface InstagramMentionTextRereadServices {
  instagramAccountService: Pick<InstagramAccountService, 'findWebhookProcessingAccount'>;
  instagramSendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readUsagePercent' | 'buildUsageRecorder'
  >;
  channelAccountService: Pick<ChannelAccountService, 'markAccountBroken'>;
  contactService: Pick<ContactService, 'lockInboundContact' | 'findLiveContactByUsername'>;
  instagramMentionService: Pick<
    InstagramMentionService,
    'findDueTextReread' | 'recordTextReread' | 'moveTextReread' | 'giveUpTextRereadOfGoneAccount'
  >;
  /** Her erase marker (change-instagram-ux-polish U-D22) — the comment path's `erased` read (WH6). */
  instagramWebhookEventService: Pick<InstagramWebhookEventService, 'findContactErasedAt'>;
}

/**
 * The Meta reads a text read makes — the intake's two, the real client's by default; tests pass fakes.
 *
 * @remarks
 * Notes: each takes the account's token, its Instagram user id, the request id and the usage recorder.
 */
export interface InstagramMentionTextRereadReaders {
  readMentionedMedia: typeof readInstagramMentionedMedia;
  readMentionedComment: typeof readInstagramMentionedComment;
}

/** The real client's reads. */
const META_READERS: InstagramMentionTextRereadReaders = {
  readMentionedMedia: readInstagramMentionedMedia,
  readMentionedComment: readInstagramMentionedComment,
};

/**
 * What one text read did (logged as `app.instagram_mention.text_reread_completed`).
 *
 * @remarks
 * Algorithm: `stale` — the mention gone, read, given up, erased or moved on, nothing written; `filled`
 * — Meta answered, the text stored; `missed` — Meta did not answer, counted (`isGivenUp` after the
 * last); `usage_wait` — moved on without counting; `given_up` — the account not connected, its
 * token refused, the writer erased after the mention (U-D22), the linked contact erased (U-D26) or
 * the account or its organization no longer live (U-D23). Failure modes: none — a value. Side
 * effects: none.
 */
export type InstagramMentionTextRereadResult =
  | { outcome: 'stale' }
  | { outcome: 'filled'; isContactLinked: boolean }
  | { outcome: 'missed'; isGivenUp: boolean }
  | { outcome: 'usage_wait' }
  | {
      outcome: 'given_up';
      reason: 'not_connected' | 'token_refused' | 'writer_erased' | 'contact_erased' | 'not_live';
    };

/** Everything one text read carries between its steps. */
interface TextRereadRun {
  scope: OrganizationPrincipalDatabaseScope;
  account: InstagramWebhookProcessingAccount;
  mention: InstagramMentionTextRereadRow;
  target: InstagramMentionTextRereadTarget;
  requestId: string;
  services: InstagramMentionTextRereadServices;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}

/**
 * The account and the mention still due at its try — `null` when there is nothing to read, or
 * `'not_live'` when the account or its organization is no longer live (U-D23).
 */
async function findTextRereadWork({
  scope,
  channelAccountPublicId,
  mentionPublicId,
  textRereadCount,
  heldUntil,
  services,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
  mentionPublicId: string;
  textRereadCount: number;
  heldUntil: string;
  services: InstagramMentionTextRereadServices;
}): Promise<
  | {
      account: InstagramWebhookProcessingAccount;
      mention: InstagramMentionTextRereadRow;
    }
  | 'not_live'
  | null
> {
  const account = await services.instagramAccountService.findWebhookProcessingAccount({
    scope,
    instagramAccountPublicId: channelAccountPublicId,
  });
  if (account === null) return 'not_live';
  const mention = await withAppDatabaseContext({
    scope,
    callback: (databaseHandle: WorkerDatabaseHandle) =>
      services.instagramMentionService.findDueTextReread({
        databaseHandle,
        organizationId: account.instagramAccount.organizationId,
        mentionPublicId,
        textRereadCount,
        heldUntil: new Date(heldUntil),
      }),
  });
  return mention === null ? null : { account, mention };
}

/** Moves the read on (`holdMinutes`) or gives it up (`null`), in its own unit. */
async function moveRead({
  run,
  holdMinutes,
}: {
  run: TextRereadRun;
  holdMinutes: number | null;
}): Promise<void> {
  await run.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope: run.scope,
      callback: (databaseHandle: WorkerDatabaseHandle) =>
        run.services.instagramMentionService.moveTextReread({
          databaseHandle,
          target: run.target,
          holdMinutes,
        }),
    }),
  );
}

/**
 * The account's usage recorder, or `'wait'` when Meta's usage is at the background line (K5), or
 * `'gone'` when the account can no longer send (revoked, broken, no token).
 */
async function readTextRereadUsage(
  run: TextRereadRun,
): Promise<MetaGraphUsageRecorder | undefined | 'wait' | 'gone'> {
  const { services, scope } = run;
  const access = await run
    .runInDatabaseSlot(() =>
      services.instagramSendAccessService.readSendAccess({
        scope,
        channelAccountPublicId: run.account.instagramAccountPublicId,
      }),
    )
    .catch((error: unknown) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
  if (access?.isSendable !== true) return 'gone';
  const usagePercent = await run.runInDatabaseSlot(() =>
    services.instagramSendAccessService.readUsagePercent({ scope, access }),
  );
  if (usagePercent >= INSTAGRAM_MENTION_TEXT_REREAD_USAGE_STOP_PERCENT) return 'wait';
  return services.instagramSendAccessService.buildUsageRecorder({ scope, access });
}

/**
 * The intake's one read (MN1's fields): the comment's when a comment mention, else the caption's;
 * `null` when Meta's answer has no mentioned field (fix-instagram-automation-test-run IA5).
 */
async function readMentionGraphText({
  run,
  encryptedAccessToken,
  recordUsage,
  readers,
}: {
  run: TextRereadRun;
  encryptedAccessToken: string;
  recordUsage: MetaGraphUsageRecorder | undefined;
  readers: InstagramMentionTextRereadReaders;
}): Promise<InstagramMentionGraphText | null> {
  const base = {
    encryptedAccessToken,
    instagramUserId: run.account.instagramUserId,
    requestId: run.requestId,
    recordUsage,
  };
  if (run.mention.instagram_comment_id !== null) {
    return readers.readMentionedComment({
      ...base,
      instagramCommentId: run.mention.instagram_comment_id,
    });
  }
  return readers.readMentionedMedia({
    ...base,
    instagramMediaId: run.mention.instagram_media_id,
  });
}

/** Her live contact by then — by her id, else her username — or `null`; never created (MN5). */
async function findLinkedContactId({
  run,
  databaseHandle,
  read,
}: {
  run: TextRereadRun;
  databaseHandle: WorkerDatabaseHandle;
  read: InstagramMentionGraphText;
}): Promise<number | null> {
  const target = {
    databaseHandle,
    organizationId: run.account.instagramAccount.organizationId,
    channelAccountId: run.account.channelAccountId,
  };
  if (read.authorInstagramUserId !== null) {
    // Lock order (WH26): her contact first, then her mention.
    const contactId = await run.services.contactService.lockInboundContact({
      ...target,
      providerUserId: read.authorInstagramUserId,
    });
    if (contactId !== null) return contactId;
  }
  if (read.username === null) return null;
  const contact = await run.services.contactService.findLiveContactByUsername({
    ...target,
    username: read.username,
  });
  return contact?.id ?? null;
}

/**
 * Whether the re-read names a writer erased after the mention (change-instagram-ux-polish U-D22): the
 * intake's rule (U-D21, the comment path's `erased`, WH6) — with `SCALED_SWEEPS_ENABLED`, her erase
 * marker on the account is later than the mention. `false` without her id or the flag.
 */
async function isWriterErased({
  run,
  read,
}: {
  run: TextRereadRun;
  read: InstagramMentionGraphText;
}): Promise<boolean> {
  if (!env.SCALED_SWEEPS_ENABLED || read.authorInstagramUserId === null) return false;
  const authorInstagramUserId = read.authorInstagramUserId;
  const erasedAt = await run.runInDatabaseSlot(() =>
    run.services.instagramWebhookEventService.findContactErasedAt({
      scope: run.scope,
      channelAccount: {
        organizationId: run.account.instagramAccount.organizationId,
        channelAccountId: run.account.channelAccountId,
      },
      contactInstagramUserId: authorInstagramUserId,
    }),
  );
  return erasedAt !== null && run.mention.mentioned_at.getTime() < erasedAt.getTime();
}

/** Stores the answer or counts the miss, in one unit. */
async function recordRead({
  run,
  read,
}: {
  run: TextRereadRun;
  read: InstagramMentionGraphText | null;
}): Promise<InstagramMentionTextRereadResult> {
  return run.runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope: run.scope,
      callback: async (databaseHandle: WorkerDatabaseHandle) => {
        const contactId =
          read === null ? null : await findLinkedContactId({ run, databaseHandle, read });
        const isWritten = await run.services.instagramMentionService.recordTextReread({
          databaseHandle,
          target: run.target,
          read: read === null ? null : { ...read, contactId },
        });
        if (!isWritten) return { outcome: 'stale' } as const;
        if (read === null) {
          return {
            outcome: 'missed',
            isGivenUp: run.target.textRereadCount + 1 >= INSTAGRAM_MENTION_TEXT_REREAD_MAX_COUNT,
          } as const;
        }
        return { outcome: 'filled', isContactLinked: contactId !== null } as const;
      },
    }),
  );
}

/** One text read, from the account check to the write. */
async function rereadMentionText({
  organizationPublicId,
  input,
  requestId,
  services,
  readers,
  runInDatabaseSlot,
}: {
  organizationPublicId: string;
  input: z.infer<typeof instagramMentionTextRereadInputSchema>;
  requestId: string;
  services: InstagramMentionTextRereadServices;
  readers: InstagramMentionTextRereadReaders;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramMentionTextRereadResult> {
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
  const work = await runInDatabaseSlot(() => findTextRereadWork({ scope, ...input, services }));
  if (work === 'not_live') {
    // U-D23: no live account names the mention any more — its next read cleared, never listed again.
    const isGivenUp = await runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: (databaseHandle: WorkerDatabaseHandle) =>
          services.instagramMentionService.giveUpTextRereadOfGoneAccount({
            databaseHandle,
            organizationPublicId,
            mentionPublicId: input.mentionPublicId,
            textRereadCount: input.textRereadCount,
            heldUntil: new Date(input.heldUntil),
          }),
      }),
    );
    return isGivenUp ? { outcome: 'given_up', reason: 'not_live' } : { outcome: 'stale' };
  }
  if (work === null) return { outcome: 'stale' };
  const run: TextRereadRun = {
    scope,
    ...work,
    target: {
      organizationId: work.account.instagramAccount.organizationId,
      mentionId: work.mention.id,
      mentionedAt: work.mention.mentioned_at,
      textRereadCount: work.mention.text_reread_count,
      heldUntil: new Date(input.heldUntil),
    },
    requestId,
    services,
    runInDatabaseSlot,
  };
  if (work.mention.is_contact_erased) {
    // U-D26: the mention's contact was erased — her text is never filled again; the read is given up.
    await moveRead({ run, holdMinutes: null });
    return { outcome: 'given_up', reason: 'contact_erased' };
  }
  const encryptedAccessToken = work.account.encryptedAccessToken;
  const usage = encryptedAccessToken === null ? 'gone' : await readTextRereadUsage(run);
  if (usage === 'gone' || encryptedAccessToken === null) {
    await moveRead({ run, holdMinutes: null });
    return { outcome: 'given_up', reason: 'not_connected' };
  }
  if (usage === 'wait') {
    await moveRead({ run, holdMinutes: INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES });
    return { outcome: 'usage_wait' };
  }
  let read: InstagramMentionGraphText | null;
  try {
    read = await readMentionGraphText({ run, encryptedAccessToken, recordUsage: usage, readers });
  } catch (error) {
    if (isMetaTokenRefused(error)) {
      await runInDatabaseSlot(() =>
        services.channelAccountService.markAccountBroken({
          scope,
          organizationId: run.target.organizationId,
          channelAccountId: work.account.channelAccountId,
          requestId,
          stopReason: 'login_expired',
        }),
      );
      await moveRead({ run, holdMinutes: null });
      return { outcome: 'given_up', reason: 'token_refused' };
    }
    // The code only — never the text (K6).
    logger.warn(
      {
        organizationPublicId,
        mentionPublicId: input.mentionPublicId,
        failure: describeMetaGraphError(error),
      },
      'app.instagram_mention.text_reread_failed',
    );
    read = null;
  }
  if (read !== null && (await isWriterErased({ run, read }))) {
    // U-D22: her text is never stored once she was erased — the read is given up.
    await moveRead({ run, holdMinutes: null });
    return { outcome: 'given_up', reason: 'writer_erased' };
  }
  return recordRead({ run, read });
}

/**
 * One mention's text read on `instagram-tasks` (change-instagram-ux-polish MN4, MN5, MN7, WC-4) —
 * the repair after the intake's own read failed.
 *
 * @remarks
 * - **Algorithm:** in a database slot: the account (the intake's read of it) and the mention, still
 *   due at the try and the claim it was handed (else nothing — erased, read, given up, moved on or
 *   taken by a later claim). No live account (it or its organization gone) → given up, the next
 *   read cleared (U-D23). The mention's linked contact erased → given up, never filled (U-D26). The
 *   account not connected → given up. Meta's usage ≥ {@link INSTAGRAM_MENTION_TEXT_REREAD_USAGE_STOP_PERCENT}
 *   % → moved {@link INSTAGRAM_MENTION_TEXT_REREAD_HOLD_MINUTES} minutes on, not counted (K5). Then,
 *   outside any unit, the intake's one read (the comment's or the caption's, with the writer's id —
 *   MN1) with the connection's usage recorder. A writer it names who was erased after the mention
 *   (her erase marker, `SCALED_SWEEPS_ENABLED`) → given up, nothing stored (U-D22). Then one unit:
 *   answered → her live contact by then
 *   (by id — the lock order's first lock — else username) linked, the text stored, counted; not
 *   answered → counted, the next read due (+2 h, then +24 h after the mention), given up after the
 *   third.
 * - **Failure modes:** Meta down, busy, the circuit open, a refusal or an answer without the
 *   mentioned field (Meta gave nothing — fix-instagram-automation-test-run IA5) → a counted miss; only Meta's
 *   code 190 breaks the account (`login_expired`) and gives the read up. A database error propagates
 *   (the task's retry; the claim's hold brings the mention due again).
 * - **Side effects:** at most one Meta call; one `app.instagram_mentions` update. Never creates a
 *   contact or starts a run (MN5).
 * - **Notes:** every write is guarded by the try and the claim's hold end, so an erase in between
 *   (MN7, `next_text_read_at` cleared; a filling write also checks the linked contact, U-D26), a
 *   later claim or a repeat task writes nothing. Logs carry ids, outcomes and Meta codes only (K6).
 */
export function createInstagramMentionTextRereadTaskHandler({
  services,
  readers = META_READERS,
}: {
  services: InstagramMentionTextRereadServices;
  readers?: InstagramMentionTextRereadReaders | undefined;
}): InstagramTaskHandler {
  return {
    callsMeta: true,
    inputSchema: instagramMentionTextRereadInputSchema,
    async run({ organizationPublicId, taskInput, context }) {
      const input = instagramMentionTextRereadInputSchema.parse(taskInput);
      const result = await rereadMentionText({
        organizationPublicId,
        input,
        requestId: context.jobId,
        services,
        readers,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
      });
      logger.info(
        {
          jobId: context.jobId,
          organizationPublicId,
          channelAccountPublicId: input.channelAccountPublicId,
          mentionPublicId: input.mentionPublicId,
          ...result,
        },
        'app.instagram_mention.text_reread_completed',
      );
    },
  };
}
