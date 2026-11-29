import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import type { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import {
  type InstagramRetryFailedTaskInput,
  instagramRetryFailedTaskInputSchema,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-retry-failed.job.schema.js';
import { addMissingInstagramSendFastMessages } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';

/**
 * The `retry-failed` task (WC-42, SN18 — ROUTE row R46): the owner's allowed failed messages back
 * to `waiting`, 500 a piece, each at most once, their `failed` runs reopened; after each piece the
 * retried fast messages get their tickets and the touched accounts' lanes their turns, at once
 * (fix-instagram-automation-test-run SN3).
 *
 * @remarks
 * - **Algorithm:** the owner resolved by public id in the job's organization scope (gone → nothing);
 *   `InstagramOutgoingMessageService.retryAllowedFailedMessages` with each piece in a database slot
 *   and, after each commit, the piece's fast tickets through `addFastMessages`
 *   ({@link addMissingInstagramSendFastMessages} — each id is new: the retry added 1 to `asks`) and
 *   `InstagramSendLaneService.wakeLaneTurns` per touched account (marked due, its lane tickets added).
 * - **Failure modes:** a database error propagates (one attempt, then the dead letter — committed
 *   pieces stay, `owner_retry_at` keeps a replay from retrying twice); a failed ticket add or wake
 *   is logged — the repair (WC-13, R47) adds it under the same id.
 * - **Side effects:** messages, runs, open keys, lanes, fast and lane tickets.
 * - **Notes:** database-heavy (`callsMeta: false`) — on `instagram-database-tasks` (S19).
 */
export function createInstagramRetryFailedTaskHandler({
  messageService,
  laneService,
  addFastMessages = addMissingInstagramSendFastMessages,
}: {
  messageService: Pick<
    InstagramOutgoingMessageService,
    'resolveFailedMessagesTarget' | 'retryAllowedFailedMessages'
  >;
  laneService: Pick<InstagramSendLaneService, 'wakeLaneTurns'>;
  /** The fast queue's "add missing" producer (a test passes a recorder). */
  addFastMessages?: typeof addMissingInstagramSendFastMessages;
}): InstagramTaskHandler {
  return {
    callsMeta: false,
    inputSchema: instagramRetryFailedTaskInputSchema,
    run: async ({ organizationPublicId, taskInput, context }) => {
      const { by, ownerPublicId } = taskInput as InstagramRetryFailedTaskInput;
      const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
      const target = await context.runInDatabaseSlot(() =>
        messageService.resolveFailedMessagesTarget({ scope, by, ownerPublicId }),
      );
      if (target === null) return;
      const retriedCount = await messageService.retryAllowedFailedMessages({
        target,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
        afterPiece: async ({ channelAccounts, fastMessages }) => {
          if (fastMessages.length > 0) {
            try {
              await addFastMessages(
                fastMessages.map((message) => ({ organizationPublicId, ...message })),
              );
            } catch (error) {
              logger.warn(
                { error_name: (error as Error | null)?.name, organizationPublicId },
                'app.instagram_message.retry_enqueue_failed',
              );
            }
          }
          for (const { channelAccountId, channelAccountPublicId } of channelAccounts) {
            try {
              await context.runInDatabaseSlot(() =>
                laneService.wakeLaneTurns({
                  scope,
                  organizationId: target.organizationId,
                  channelAccountId,
                  channelAccountPublicId,
                }),
              );
            } catch (error) {
              logger.warn(
                { error_name: (error as Error | null)?.name, organizationPublicId },
                'app.instagram_message.retry_wake_failed',
              );
            }
          }
        },
      });
      logger.info(
        { organizationPublicId, by, ownerPublicId, retriedCount },
        'app.instagram_message.retried',
      );
    },
  };
}
