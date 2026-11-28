import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { ExternalServiceError } from '@/infrastructure/outbound/outbound-error.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { InstagramTaskHandler } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramConversationMessageService } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import {
  type InstagramInboundFileCopyTaskInput,
  instagramInboundFileCopyTaskInputSchema,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/queues/instagram-inbound-file-copy.job.schema.js';

/**
 * The `inbound-file-copy` task (feat-instagram-inbox WC-6, I-D7 — ROUTE row R11): one DM message's
 * files copied from Meta's links into our storage, on the Meta-calling `instagram-tasks`.
 *
 * @remarks
 * - **Algorithm:** validates the input, then `copyInboundFiles` in the organization's job scope,
 *   each database unit in the task's database slot.
 * - **Failure modes:** Meta's CDN answering `4xx` (the link expired or was refused) ends the task
 *   — the file stays on Meta's link, logged; a `5xx`, a timeout or a storage error propagates and
 *   the task queue retries it.
 * - **Side effects:** the copy's downloads, object PUTs, upload rows and the message's files.
 * - **Notes:** Meta-calling (`callsMeta: true`) — behind the sending gate. Never logs a link.
 */
export function createInstagramInboundFileCopyTaskHandler({
  messageService,
}: {
  messageService: Pick<InstagramConversationMessageService, 'copyInboundFiles'>;
}): InstagramTaskHandler {
  return {
    callsMeta: true,
    inputSchema: instagramInboundFileCopyTaskInputSchema,
    run: async ({ organizationPublicId, taskInput, context }) => {
      const { messagePublicId, sentAt } = taskInput as InstagramInboundFileCopyTaskInput;
      try {
        const outcome = await messageService.copyInboundFiles({
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
          messagePublicId,
          sentAt: new Date(sentAt),
          runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
        });
        logger.info(
          { organizationPublicId, instagramConversationMessagePublicId: messagePublicId, outcome },
          'app.instagram_conversation.files_copied',
        );
      } catch (error) {
        const status = error instanceof ExternalServiceError ? error.status : undefined;
        if (status === undefined || status < 400 || status >= 500) throw error;
        logger.info(
          { organizationPublicId, instagramConversationMessagePublicId: messagePublicId, status },
          'app.instagram_conversation.copy_link_refused',
        );
      }
    },
  };
}
