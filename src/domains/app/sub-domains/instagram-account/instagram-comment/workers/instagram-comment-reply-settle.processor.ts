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
  type InstagramCommentGraphItem,
  listInstagramCommentReplies,
  readAnswerId,
  readAnswerText,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import { enqueueInstagramTask } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { InstagramSendBreakPort } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { classifyInstagramSendError } from '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js';
import type {
  InstagramSendAccess,
  InstagramTaskHandler,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import {
  INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT,
  INSTAGRAM_COMMENT_REPLY_CHECK_MAX_PAGES,
  INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES,
  INSTAGRAM_COMMENT_REPLY_MATCH_EARLY_MINUTES,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.js';
import {
  createRetentionInstagramCommentRepository,
  createWorkerInstagramCommentRepository,
  type InstagramCommentReplyCheckDueRow,
  type InstagramCommentReplyCheckRow,
  type InstagramCommentReplyCheckTarget,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import {
  INSTAGRAM_COMMENT_META_UNAVAILABLE_GROUPS,
  type InstagramCommentService,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import type {
  InstagramCommentReplyCheckAnswer,
  InstagramCommentReplyCheckRecord,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.types.js';
import {
  INSTAGRAM_COMMENT_REPLY_SETTLE_JOB_NAME,
  INSTAGRAM_COMMENT_REPLY_SETTLE_PRIORITY,
} from './instagram-comment-reply-settle.constants.js';

/**
 * Input of one comment's settle read: the account, the comment and the try it was handed — public
 * ids only (the organization rides on the task's job data).
 *
 * @remarks
 * Notes: `replyCheckCount` is the answered reads when the duty handed it and `heldUntil` the claim's
 * hold end (`reply_check_at` as that claim set it) — a read and a write apply only while the row
 * still counts as many and still holds that claim (a repeat task, or an earlier claim's task once a
 * later claim took the row, writes nothing).
 */
export const instagramCommentReplySettleInputSchema = z.object({
  channelAccountPublicId: z.string().min(1).max(28),
  commentPublicId: z.string().min(1).max(28),
  replyCheckCount: z
    .number()
    .int()
    .min(0)
    .max(INSTAGRAM_COMMENT_REPLY_CHECK_MAX_COUNT - 1),
  heldUntil: z.iso.datetime(),
});

/**
 * Adds one comment's settle read to `instagram-tasks` (change-instagram-ux-polish CM3, K4): job id
 * `comment-reply-settle-<igco_…>-<try>-<due minute>` — the row and its try, so a repeat in the
 * minute adds nothing — at {@link INSTAGRAM_COMMENT_REPLY_SETTLE_PRIORITY}, at once; the input carries
 * the claim's hold end, so of two tasks for one row only the latest claim's reads and writes.
 *
 * @remarks
 * - **Algorithm:** one enqueue; the due minute keeps a read put off by Meta's outage (same try,
 *   later due) a job of its own.
 * - **Failure modes:** propagates BullMQ / Redis errors — the duty logs them; the claim's hold
 *   brings the comment due again.
 * - **Side effects:** at most one task.
 */
export async function enqueueInstagramCommentReplySettle({
  row,
  heldUntil,
  enqueue = enqueueInstagramTask,
}: {
  row: InstagramCommentReplyCheckDueRow;
  /** The claim's hold end — the task reads and writes only while the row still holds it. */
  heldUntil: Date;
  enqueue?: typeof enqueueInstagramTask | undefined;
}): Promise<void> {
  const dueMinute = Math.floor(row.dueAt.getTime() / MILLISECONDS_PER_MINUTE);
  await enqueue({
    jobName: INSTAGRAM_COMMENT_REPLY_SETTLE_JOB_NAME,
    jobId: `comment-reply-settle-${row.commentPublicId}-${String(row.replyCheckCount)}-${String(dueMinute)}`,
    organizationPublicId: row.organizationPublicId,
    taskInput: {
      channelAccountPublicId: row.channelAccountPublicId,
      commentPublicId: row.commentPublicId,
      replyCheckCount: row.replyCheckCount,
      heldUntil: heldUntil.toISOString(),
    },
    priority: INSTAGRAM_COMMENT_REPLY_SETTLE_PRIORITY,
  });
}

/**
 * What the reply settle's duty is handed by the repair worker.
 *
 * @remarks
 * Notes: `enqueueSettle` is injectable for tests.
 */
export interface InstagramCommentReplySettleDutyOptions {
  context: RepairDutyContext;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  enqueueSettle?: typeof enqueueInstagramCommentReplySettle | undefined;
}

/**
 * One organization's claim of its listed due comments, in one commit in a database slot: each still
 * due is taken `FOR UPDATE SKIP LOCKED` and moved {@link INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES}
 * minutes on (a reply sent an hour or more ago is cleared). Returns the claimed comments' holds.
 */
function claimDueReplyChecks({
  runInDatabaseSlot,
  organizationId,
  organizationPublicId,
  rows,
}: {
  runInDatabaseSlot: InstagramCommentReplySettleDutyOptions['runInDatabaseSlot'];
  organizationId: number;
  organizationPublicId: string;
  rows: InstagramCommentReplyCheckDueRow[];
}) {
  return runInDatabaseSlot(() =>
    runOrganizationScopedWorkerJob({
      job: { organizationPublicId },
      processor: (databaseHandle) =>
        createWorkerInstagramCommentRepository(databaseHandle).claimReplyChecks({
          organizationId,
          commentIds: rows.map((row) => row.id),
          holdMinutes: INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES,
        }),
    }),
  );
}

/**
 * The reply settle as a due-date queue (change-instagram-ux-polish CM3, WC-5, K4): every minute,
 * every comment whose `reply_check_at` has passed — oldest due first within the repair duty's
 * budget — claimed per organization and moved on, then handed its read on `instagram-tasks`.
 *
 * @remarks
 * - **Algorithm:** off (`{ done: 0, backlog: 0 }`) unless `env.SENDING_ENABLED` (the task worker
 *   runs only then). {@link runDueDateQueue} over the due comments (retention read across
 *   organizations, the database's clock, `idx_instagram_comments_reply_check_due`); per organization
 *   one commit claims the listed comments still due `FOR UPDATE SKIP LOCKED` — a reply sent an hour
 *   or more ago is cleared there (settled as not found, CM3's cap), every other one moved
 *   {@link INSTAGRAM_COMMENT_REPLY_CHECK_RETRY_MINUTES} minutes on; then, after that commit, each
 *   claimed comment gets its read task.
 * - **Failure modes:** an organization's failure is logged
 *   (`app.instagram_comment.reply_check_due_failed`) and its comments stay due; a failed task add is
 *   logged (`app.instagram_comment.reply_check_enqueue_failed`) — the hold brings the comment due
 *   again. A listing error ends the round.
 * - **Side effects:** the comments' due times (and the cleared past-cap replies); tasks on
 *   `instagram-tasks`.
 * - **Notes:** the mention text repair's pattern (K4); ungated by `mayTakeTickets` (it works no
 *   send ticket — the task keeps K5's pace). Its backlog feeds `repair_duty_backlog`.
 */
export async function runInstagramCommentReplySettleDuty({
  context,
  runInDatabaseSlot,
  enqueueSettle = enqueueInstagramCommentReplySettle,
}: InstagramCommentReplySettleDutyOptions): Promise<RepairDutyOutcome> {
  if (!env.SENDING_ENABLED) return { done: 0, backlog: 0 };
  return runDueDateQueue({
    context,
    failureLogEvent: 'app.instagram_comment.reply_check_due_failed',
    listDue: ({ after, limit }) =>
      runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          createRetentionInstagramCommentRepository(databaseHandle).listReplyChecksDue({
            after,
            limit,
          }),
        ),
      ),
    workOrganization: async ({ organizationId, organizationPublicId, rows }) => {
      const claimed = new Map(
        (
          await claimDueReplyChecks({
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
          await enqueueSettle({ row, heldUntil });
        } catch (error) {
          logger.warn(
            {
              organizationPublicId,
              instagramCommentPublicId: row.commentPublicId,
              errorName: error instanceof Error ? error.name : typeof error,
            },
            'app.instagram_comment.reply_check_enqueue_failed',
          );
        }
      }
      return claimed.size;
    },
  });
}

/**
 * The services one settle read uses (each its owner's): the account as the webhook intake reads it
 * (its username, its organization still live), its send access, pace and usage recorder, the
 * connection break on 190, and the comment's own reads and writes.
 *
 * @remarks
 * Notes: structural `Pick`s, wired by `createAppContainer` into the `instagram-tasks` handlers.
 */
export interface InstagramCommentReplySettleServices {
  instagramAccountService: Pick<InstagramAccountService, 'findWebhookProcessingAccount'>;
  instagramSendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  breakPort: Pick<InstagramSendBreakPort, 'markConnectionBroken'>;
  instagramCommentService: Pick<InstagramCommentService, 'findDueReplyCheck' | 'recordReplyCheck'>;
}

/**
 * The Meta read a settle read makes — the real client's by default; tests pass a fake.
 *
 * @remarks
 * Notes: takes the account's token, the comment's Meta id, the page cursor, the request id and the
 * usage recorder.
 */
export interface InstagramCommentReplySettleReaders {
  listCommentReplies: typeof listInstagramCommentReplies;
}

/** The real client's read. */
const META_READERS: InstagramCommentReplySettleReaders = {
  listCommentReplies: listInstagramCommentReplies,
};

/**
 * What one settle read did (logged as `app.instagram_comment.reply_check_completed`).
 *
 * @remarks
 * Algorithm: `answer` — what the read found (`nothing_due` when the comment was no longer due at its
 * try, or its account or organization is gone — nothing read); `record` — what was written (`stale`
 * = nothing). Failure modes: none — a value. Side effects: none.
 */
export interface InstagramCommentReplySettleResult {
  answer: InstagramCommentReplyCheckAnswer['kind'] | 'nothing_due';
  record: InstagramCommentReplyCheckRecord;
}

/** The account as a settle read matches the found reply's writer against. */
interface SettleAccount {
  instagramUserId: string;
  username: string | null;
}

/**
 * Whether Meta's reply is the one route 176 sent (CM3): written by the account (`from.id` its
 * Instagram user id, else its username), the same text once trimmed, timestamped at or after the
 * send time less {@link INSTAGRAM_COMMENT_REPLY_MATCH_EARLY_MINUTES} minutes. Pure.
 */
function isSentReply({
  item,
  row,
  account,
}: {
  item: InstagramCommentGraphItem;
  row: InstagramCommentReplyCheckRow;
  account: SettleAccount;
}): boolean {
  if (row.unconfirmed_reply_at === null || row.unconfirmed_reply_text === null) return false;
  const writerId = readAnswerId(item.from?.id);
  const writerUsername = readAnswerText(item.username) ?? readAnswerText(item.from?.username);
  const isByAccount =
    writerId !== null
      ? writerId === account.instagramUserId
      : writerUsername !== null &&
        account.username !== null &&
        writerUsername.toLowerCase() === account.username.toLowerCase();
  if (!isByAccount) return false;
  if ((readAnswerText(item.text) ?? '').trim() !== row.unconfirmed_reply_text.trim()) return false;
  const postedAt = repliedAtOf(item);
  return (
    postedAt !== null &&
    postedAt.getTime() >=
      row.unconfirmed_reply_at.getTime() -
        INSTAGRAM_COMMENT_REPLY_MATCH_EARLY_MINUTES * MILLISECONDS_PER_MINUTE
  );
}

/** Meta's time of a reply as a `Date`, or `null` when absent or unreadable. */
function repliedAtOf(item: InstagramCommentGraphItem): Date | null {
  const text = readAnswerText(item.timestamp);
  if (text === null) return null;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? null : time;
}

/**
 * The comment's replies read page by page (at most {@link INSTAGRAM_COMMENT_REPLY_CHECK_MAX_PAGES})
 * until the sent reply is found: `found` with Meta's time, else `not_found`. A Meta failure maps to
 * its answer: 190 breaks the connection (`given_up`), a gone comment `gone`, Meta down or busy
 * `not_read`, any other refusal `not_found` (routes-final CMQ1).
 */
async function readReplies({
  scope,
  access,
  account,
  row,
  requestId,
  services,
  readers,
  runInDatabaseSlot,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  access: InstagramSendAccess & { encryptedAccessToken: string };
  account: SettleAccount;
  row: InstagramCommentReplyCheckRow;
  requestId: string;
  services: InstagramCommentReplySettleServices;
  readers: InstagramCommentReplySettleReaders;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramCommentReplyCheckAnswer> {
  const recordUsage = services.instagramSendAccessService.buildUsageRecorder({ scope, access });
  let after: string | undefined;
  try {
    for (let page = 0; page < INSTAGRAM_COMMENT_REPLY_CHECK_MAX_PAGES; page += 1) {
      const answer = await readers.listCommentReplies({
        encryptedAccessToken: access.encryptedAccessToken,
        instagramCommentId: row.instagram_comment_id,
        after,
        requestId,
        recordUsage,
      });
      const found = answer.items.find((item) => isSentReply({ item, row, account }));
      const repliedAt = found === undefined ? null : repliedAtOf(found);
      if (repliedAt !== null) return { kind: 'found', repliedAt };
      if (answer.nextCursor === null) break;
      after = answer.nextCursor;
    }
    return { kind: 'not_found' };
  } catch (error) {
    const reading = classifyInstagramSendError({ error, channel: 'comment_reply' });
    // The code only — never the text (K6).
    logger.warn(
      {
        organizationPublicId: scope.organizationPublicId,
        channelAccountPublicId: access.channelAccountPublicId,
        group: reading.group,
        failure: describeMetaGraphError(error),
      },
      'app.instagram_comment.reply_check_failed',
    );
    if (reading.group === 'login_expired') {
      await runInDatabaseSlot(() =>
        services.breakPort.markConnectionBroken({
          scope,
          channelConnection: access.channelConnection,
          lastCheckError: describeMetaGraphError(error),
          requestId,
        }),
      );
      return { kind: 'given_up' };
    }
    if (reading.group === 'comment_gone') return { kind: 'gone' };
    if (INSTAGRAM_COMMENT_META_UNAVAILABLE_GROUPS.has(reading.group)) return { kind: 'not_read' };
    return { kind: 'not_found' };
  }
}

/** The account's send access, or `null` when it is gone (another organization's, revoked). */
async function readAccess({
  scope,
  channelAccountPublicId,
  services,
  runInDatabaseSlot,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
  services: InstagramCommentReplySettleServices;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramSendAccess | null> {
  return runInDatabaseSlot(() =>
    services.instagramSendAccessService.readSendAccess({ scope, channelAccountPublicId }),
  ).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
}

/** What the read found, before it is recorded: the pace and access checks, then Meta's read. */
async function readSettleAnswer({
  scope,
  input,
  account,
  row,
  requestId,
  services,
  readers,
  runInDatabaseSlot,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  input: z.infer<typeof instagramCommentReplySettleInputSchema>;
  account: SettleAccount;
  row: InstagramCommentReplyCheckRow;
  requestId: string;
  services: InstagramCommentReplySettleServices;
  readers: InstagramCommentReplySettleReaders;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramCommentReplyCheckAnswer> {
  const access = await readAccess({
    scope,
    channelAccountPublicId: input.channelAccountPublicId,
    services,
    runInDatabaseSlot,
  });
  const encryptedAccessToken = access?.encryptedAccessToken ?? null;
  if (access === null || !access.isSendable || encryptedAccessToken === null) {
    // Not sendable now (an error, revoked, no token): read again in 5 minutes, uncounted — a
    // reconnect within the hour still settles it, else the 1-hour cap clears it. Only Meta's code 190
    // gives the read up (below).
    return { kind: 'not_read' };
  }
  const pace = await runInDatabaseSlot(() =>
    services.instagramSendAccessService.readSendPace({ scope, access }),
  );
  if (pace.pace === 'wait') return { kind: 'not_read' };
  return readReplies({
    scope,
    access: { ...access, encryptedAccessToken },
    account: { instagramUserId: access.instagramUserId, username: account.username },
    row,
    requestId,
    services,
    readers,
    runInDatabaseSlot,
  });
}

/** One settle read, from the account check to the write. */
async function settleCommentReply({
  organizationPublicId,
  input,
  requestId,
  services,
  readers,
  runInDatabaseSlot,
}: {
  organizationPublicId: string;
  input: z.infer<typeof instagramCommentReplySettleInputSchema>;
  requestId: string;
  services: InstagramCommentReplySettleServices;
  readers: InstagramCommentReplySettleReaders;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<InstagramCommentReplySettleResult> {
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
  const work = await runInDatabaseSlot(async () => {
    const account = await services.instagramAccountService.findWebhookProcessingAccount({
      scope,
      instagramAccountPublicId: input.channelAccountPublicId,
    });
    if (account === null) return null;
    const row = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle: WorkerDatabaseHandle) =>
        services.instagramCommentService.findDueReplyCheck({
          databaseHandle,
          organizationId: account.instagramAccount.organizationId,
          commentPublicId: input.commentPublicId,
          replyCheckCount: input.replyCheckCount,
          heldUntil: new Date(input.heldUntil),
        }),
    });
    return row === null ? null : { account, row };
  });
  // Nothing due at this try — or the account or its organization gone: the claim's 1-hour cap
  // clears a reply nobody can read any more.
  const unconfirmedReplyAt = work?.row.unconfirmed_reply_at ?? null;
  if (work === null || unconfirmedReplyAt === null) {
    return { answer: 'nothing_due', record: 'stale' };
  }
  const { account, row } = work;
  const target: InstagramCommentReplyCheckTarget = {
    organizationId: account.instagramAccount.organizationId,
    commentId: row.id,
    commentedAt: row.commented_at,
    replyCheckCount: row.reply_check_count,
    unconfirmedReplyAt,
    heldUntil: new Date(input.heldUntil),
  };
  const answer = await readSettleAnswer({
    scope,
    input,
    account: { instagramUserId: account.instagramUserId, username: account.username },
    row,
    requestId,
    services,
    readers,
    runInDatabaseSlot,
  });
  const record = await runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: (databaseHandle: WorkerDatabaseHandle) =>
        services.instagramCommentService.recordReplyCheck({ databaseHandle, target, answer }),
    }),
  );
  return { answer: answer.kind, record };
}

/**
 * One comment's settle read on `instagram-tasks` (change-instagram-ux-polish CM3, WC-5) — whether
 * a team reply Meta did not answer was posted after all.
 *
 * @remarks
 * - **Algorithm:** in a database slot: the account (the intake's read of it — none when it or its
 *   organization is no longer live) and the comment, still due at the try and the claim it was
 *   handed (else nothing). The account not sendable (an error, revoked, no token) or the senders' pace at `wait`
 *   → read again in 5 minutes, not counted (K5) — the 1-hour cap clears it if that lasts. Then, outside any unit, the comment's replies read
 *   (`GET /{comment_id}/replies`, up to 4 pages) with the connection's usage recorder. Then one
 *   unit: found → `reply_state` `team` with Meta's time and the unconfirmed reply's user; not found
 *   → counted, the next read due +6, then +15 minutes after the reply, cleared after the third (the
 *   comment shows its stored state again); every next read capped at 1 hour after the reply.
 * - **Failure modes:** Meta down, busy or its circuit open → not counted (5 minutes on); a gone
 *   comment → marked deleted; only Meta's code 190 breaks the connection and gives the read up; any
 *   other refusal counts as not found (CMQ1). A database error propagates (the task's retry; the
 *   claim's hold brings the comment due again).
 * - **Side effects:** at most 4 Meta reads; one `app.instagram_comments` update. Never re-sends the
 *   reply (B:55).
 * - **Notes:** every write is guarded by the try, the reply's send time and the claim's hold end,
 *   so a contact erase or a delete in between (the columns cleared), a later claim or a repeat task
 *   writes nothing. Logs carry ids,
 *   outcomes and Meta codes only (K6).
 */
export function createInstagramCommentReplySettleTaskHandler({
  services,
  readers = META_READERS,
}: {
  services: InstagramCommentReplySettleServices;
  readers?: InstagramCommentReplySettleReaders | undefined;
}): InstagramTaskHandler {
  return {
    callsMeta: true,
    inputSchema: instagramCommentReplySettleInputSchema,
    async run({ organizationPublicId, taskInput, context }) {
      const input = instagramCommentReplySettleInputSchema.parse(taskInput);
      const result = await settleCommentReply({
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
          instagramCommentPublicId: input.commentPublicId,
          ...result,
        },
        'app.instagram_comment.reply_check_completed',
      );
    },
  };
}
