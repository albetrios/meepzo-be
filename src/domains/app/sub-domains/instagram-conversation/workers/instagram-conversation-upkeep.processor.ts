import {
  REPAIR_DUTY_PIECE_SIZE,
  type RepairDutyContext,
  type RepairDutyOutcome,
  runRepairDutyPieces,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  runGlobalRetentionWorkerJob,
  type WorkerDatabaseHandle,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramConversationHeldMessageWaker } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.service.js';
import { INSTAGRAM_TEAM_REPLY_STUCK_MINUTES } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import {
  createRetentionInstagramConversationUpkeepRepository,
  createWorkerInstagramConversationUpkeepRepository,
  type InstagramConversationMessageUpkeepRow,
  type InstagramConversationReleasedKeys,
  type InstagramConversationUpkeepRow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-upkeep.repository.js';
import { InstagramConversationMessageRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.repository.js';
import {
  INSTAGRAM_INBOUND_FILE_COPY_GIVE_UP_HOURS,
  INSTAGRAM_INBOUND_FILE_COPY_LATE_MINUTES,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';

/**
 * The job name of the team inbox's upkeep (feat-instagram-inbox WC-6, WC-10, WC-11, WC-12 — ROUTE
 * row R11), one repeat job of its own on the sending repair queue `instagram-sending-repair`.
 *
 * @remarks
 * Notes: scheduled every minute (`scheduler.ts`, `instagram-<job name>`) with the send repair duties.
 */
export const INSTAGRAM_CONVERSATION_UPKEEP_JOB_NAME = 'repair-inbox-upkeep';

/**
 * The inbox's file copy port the upkeep re-adds a late copy through (WC-6).
 *
 * @remarks
 * Notes: wired to `instagramInboundFileCopyQueue` (`app.tasks.ts`) — the job id is the message's,
 * so a copy still waiting takes the re-add in.
 */
export interface InstagramConversationUpkeepCopyQueue {
  enqueueInboundFileCopy(input: {
    organizationPublicId: string;
    messagePublicId: string;
    sentAt: Date;
    /** The re-add's time — its own job id (see `instagramInboundFileCopyJobId`). */
    readdedAt?: Date | undefined;
  }): Promise<void>;
}

/**
 * Runs `change` for each row in its organization's job scope; answers how many changed. A row that
 * changed then runs `afterCommit` with that unit's own scope (its unit committed), outside the
 * database slot — it is the queue's I/O, not a database unit of its own; its failure is logged like
 * the change's.
 */
async function changeEachInItsOrganization<Row extends InstagramConversationUpkeepRow>({
  rows,
  change,
  afterCommit,
  runInDatabaseSlot,
  failureEvent,
}: {
  rows: readonly Row[];
  change: (input: { row: Row; databaseHandle: WorkerDatabaseHandle }) => Promise<boolean>;
  afterCommit?:
    | ((input: { row: Row; scope: OrganizationPrincipalDatabaseScope }) => Promise<void>)
    | undefined;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  failureEvent: string;
}): Promise<number> {
  let changed = 0;
  for (const row of rows) {
    try {
      const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: row.organization_public_id });
      const isChanged = await runInDatabaseSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: (databaseHandle: WorkerDatabaseHandle) => change({ row, databaseHandle }),
        }),
      );
      if (isChanged) {
        changed += 1;
        if (afterCommit !== undefined) await afterCommit({ row, scope });
      }
    } catch (error) {
      logger.warn({ error, organizationPublicId: row.organization_public_id }, failureEvent);
    }
  }
  return changed;
}

/** A piece's answer from its rows (the keyset cursor is the last id). */
function pieceOf<Row extends { id: string }>({
  rows,
  done,
}: {
  rows: readonly Row[];
  done: number;
}): { done: number; size: number; nextCursor: number | null } {
  const last = rows.at(-1);
  return {
    done,
    size: rows.length,
    nextCursor: last === undefined || rows.length < REPAIR_DUTY_PIECE_SIZE ? null : Number(last.id),
  };
}

/**
 * The team inbox's upkeep, every minute (feat-instagram-inbox — ROUTE row R11): the 24-hour idle
 * release (WC-11, CV4 — the held automation DMs go on as their lanes wake), the snooze wake-up
 * (WC-10), the stuck team reply settled `failed` (WC-12) and the late file copy re-added (WC-6).
 *
 * @remarks
 * - **Algorithm:** four steps on the round's one budget, each keyset pieces of
 *   {@link REPAIR_DUTY_PIECE_SIZE} read across organizations under the retention arm, then each
 *   row's guarded change in its organization's job scope (one `PRINCIPAL_SCOPE.JOB` unit); a late
 *   copy is re-added on the task queue with its own job id (one job per message).
 * - **Failure modes:** an organization's failure is logged and its row stays due; a read error
 *   propagates to the duty's job.
 * - **Side effects:** conversation rows (hold, snooze, state), team reply rows (`failed`
 *   `worker_lost`), copy jobs.
 * - **Notes:** safe to run twice — every write is guarded on the state it changes. A released
 *   contact's held messages are woken right after the release's commit through
 *   `heldMessageWaker` (fix-instagram-automation-test-run IA2: her `conversation_taken` fast
 *   tickets promoted, the account's lanes woken — it never throws) in the release unit's own
 *   scope; without it, or should the wake be lost, the hold's delay and the send repair's
 *   idle-lane wake (WC-13) still send them. Every database unit runs through
 *   `runInDatabaseSlot` — the wake's own reads too (it takes the slot per unit), while its Redis
 *   calls run outside the slot (fix-instagram-automation-test-run Close review).
 */
export async function runInstagramConversationUpkeepDuty({
  context,
  copyQueue,
  heldMessageWaker,
  runInDatabaseSlot,
}: {
  context: RepairDutyContext;
  copyQueue: InstagramConversationUpkeepCopyQueue;
  /** The send lane service's held-message wake (IA2); absent, a release wakes nothing at once. */
  heldMessageWaker?: InstagramConversationHeldMessageWaker | undefined;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<RepairDutyOutcome> {
  const { now } = context;
  const readAcross = <T>(
    read: (
      repository: ReturnType<typeof createRetentionInstagramConversationUpkeepRepository>,
    ) => Promise<T>,
  ) =>
    runInDatabaseSlot(() =>
      runGlobalRetentionWorkerJob((databaseHandle) =>
        read(createRetentionInstagramConversationUpkeepRepository(databaseHandle)),
      ),
    );
  const released = await runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const rows = await readAcross((repository) =>
        repository.listIdleTaken({ now, afterId: cursor ?? 0, limit: REPAIR_DUTY_PIECE_SIZE }),
      );
      const releasedById = new Map<string, InstagramConversationReleasedKeys>();
      const done = await changeEachInItsOrganization({
        rows,
        runInDatabaseSlot,
        failureEvent: 'app.instagram_conversation.idle_release_failed',
        change: async ({ row, databaseHandle }) => {
          const released = await createWorkerInstagramConversationUpkeepRepository(
            databaseHandle,
          ).releaseIdle({
            organizationId: Number(row.organization_id),
            conversationId: Number(row.id),
            now,
          });
          if (released !== null) releasedById.set(row.id, released);
          return released !== null;
        },
        // IA2: her held messages woken once the release committed.
        afterCommit: async ({ row, scope }) => {
          const released = releasedById.get(row.id);
          if (heldMessageWaker === undefined || released === undefined) return;
          await heldMessageWaker.wakeContactHeldMessages({
            scope,
            runInDatabaseSlot,
            organizationId: Number(row.organization_id),
            channelAccountId: released.channel_account_id,
            channelAccountPublicId: released.channel_account_public_id,
            contactId: released.contact_id,
          });
        },
      });
      return pieceOf({ rows, done });
    },
  });
  const woken = await runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const rows = await readAcross((repository) =>
        repository.listDueSnoozes({ now, afterId: cursor ?? 0, limit: REPAIR_DUTY_PIECE_SIZE }),
      );
      const done = await changeEachInItsOrganization({
        rows,
        runInDatabaseSlot,
        failureEvent: 'app.instagram_conversation.snooze_wake_failed',
        change: ({ row, databaseHandle }) =>
          createWorkerInstagramConversationUpkeepRepository(databaseHandle).wakeSnooze({
            organizationId: Number(row.organization_id),
            conversationId: Number(row.id),
            now,
          }),
      });
      return pieceOf({ rows, done });
    },
  });
  const sendingBefore = new Date(now.getTime() - INSTAGRAM_TEAM_REPLY_STUCK_MINUTES * 60_000);
  const settled = await runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const rows = await readAcross((repository) =>
        repository.listStuckTeamReplies({
          sendingBefore,
          afterId: cursor ?? 0,
          limit: REPAIR_DUTY_PIECE_SIZE,
        }),
      );
      const done = await changeEachInItsOrganization<InstagramConversationMessageUpkeepRow>({
        rows,
        runInDatabaseSlot,
        failureEvent: 'app.instagram_conversation.stuck_reply_failed',
        change: async ({ row, databaseHandle }) => {
          // Counted only when it settled a reply still `sending` (one already settled is not).
          return new InstagramConversationMessageRepository(databaseHandle).finishTeamReply({
            organizationId: Number(row.organization_id),
            messageId: Number(row.id),
            sentAt: new Date(row.sent_at),
            sendStatus: 'failed',
            metaMessageId: null,
            failureReason: 'worker_lost',
          });
        },
      });
      return pieceOf({ rows, done });
    },
  });
  const lateBefore = new Date(now.getTime() - INSTAGRAM_INBOUND_FILE_COPY_LATE_MINUTES * 60_000);
  const giveUpBefore = new Date(
    now.getTime() - INSTAGRAM_INBOUND_FILE_COPY_GIVE_UP_HOURS * 3_600_000,
  );
  const copies = await runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const rows = await readAcross((repository) =>
        repository.listLateFileCopies({
          lateBefore,
          giveUpBefore,
          afterId: cursor ?? 0,
          limit: REPAIR_DUTY_PIECE_SIZE,
        }),
      );
      let added = 0;
      for (const row of rows) {
        try {
          await copyQueue.enqueueInboundFileCopy({
            organizationPublicId: row.organization_public_id,
            messagePublicId: row.public_id,
            sentAt: new Date(row.sent_at),
            readdedAt: now,
          });
          added += 1;
        } catch (error) {
          logger.warn(
            { error, organizationPublicId: row.organization_public_id },
            'app.instagram_conversation.copy_readd_failed',
          );
        }
      }
      return pieceOf({ rows, done: added });
    },
  });
  return {
    done: released.done + woken.done + settled.done + copies.done,
    backlog: released.backlog + woken.backlog + settled.backlog + copies.backlog,
  };
}
