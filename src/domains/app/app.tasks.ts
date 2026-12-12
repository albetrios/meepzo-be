import { randomBytes } from 'node:crypto';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type {
  ContactBulkActionJobInput,
  ContactBulkActionQueue,
} from './sub-domains/contact/contact.types.js';
import type { ContactService } from './sub-domains/contact/contact.service.js';
import {
  CONTACT_BULK_ACTION_JOB_NAME,
  type ContactBulkActionTaskInput,
  contactBulkActionCursorJobId,
  contactBulkActionJobId,
  contactBulkActionResumeJobKeys,
  contactBulkActionTaskInputSchema,
} from './sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import { runContactBulkActionPiece } from './sub-domains/contact/workers/contact-bulk-action.processor.js';
import type { ContactExportService } from './sub-domains/contact/contact-export/contact-export.service.js';
import type { ContactExportQueuePort } from './sub-domains/contact/contact-export/contact-export.types.js';
import {
  CONTACT_EXPORT_JOB_NAME,
  type ContactExportTaskInput,
  contactExportJobId,
  contactExportTaskInputSchema,
} from './sub-domains/contact/contact-export/queues/contact-export.job.schema.js';
import { runContactExportBuild } from './sub-domains/contact/contact-export/workers/contact-export.processor.js';
import type {
  BroadcastAudienceResumeQueuePort,
  BroadcastSendQueuePort,
} from './sub-domains/broadcast/broadcast.types.js';
import type { BroadcastService } from './sub-domains/broadcast/broadcast.service.js';
import type { SegmentBackgroundCountPort } from './sub-domains/broadcast/broadcast-segment/broadcast-segment.types.js';
import type { BroadcastSegmentService } from './sub-domains/broadcast/broadcast-segment/broadcast-segment.service.js';
import {
  countSegmentOnce,
  getCachedSegmentCount,
} from './sub-domains/broadcast/broadcast-segment/broadcast-segment-count.cache.js';
import {
  SEGMENT_COUNT_JOB_NAME,
  type SegmentCountTaskInput,
  segmentCountJobId,
  segmentCountTaskInputSchema,
} from './sub-domains/broadcast/broadcast-segment/queues/broadcast-segment-count.job.schema.js';
import { runSegmentCountTask } from './sub-domains/broadcast/broadcast-segment/workers/broadcast-segment-count.processor.js';
import type { BroadcastRecipientService } from './sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import {
  BROADCAST_AUDIENCE_JOB_NAME,
  type BroadcastAudienceTaskInput,
  broadcastAudienceCursorJobId,
  broadcastAudienceJobId,
  broadcastAudienceResumeJobKeys,
  broadcastAudienceTaskInputSchema,
} from './sub-domains/broadcast/broadcast-recipient/queues/broadcast-audience.job.schema.js';
import { runBroadcastAudiencePiece } from './sub-domains/broadcast/broadcast-recipient/workers/broadcast-audience.processor.js';
import type { InstagramOutgoingMessageRetryQueue } from './sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.types.js';
import type { InstagramOutgoingMessageService } from './sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import type { InstagramAttachmentUploadQueue } from './sub-domains/instagram-sending/instagram-attachment/instagram-attachment.types.js';
import type { InstagramAttachmentService } from './sub-domains/instagram-sending/instagram-attachment/instagram-attachment.service.js';
import type { InstagramSendLaneService } from './sub-domains/instagram-sending/instagram-send-lane.service.js';
import type { InstagramTaskHandler } from './sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramAnalyticsService } from './sub-domains/instagram-analytics/instagram-analytics.service.js';
import { INSTAGRAM_ANALYTICS_FILL_JOB_NAME } from './sub-domains/instagram-analytics/queues/instagram-analytics-fill.job.schema.js';
import type { HealthProblemService } from './sub-domains/health-problem/health-problem.service.js';
import { HEALTH_EVALUATION_JOB_NAME } from './sub-domains/health-problem/queues/health-evaluation.job.schema.js';
import { createHealthEvaluationTaskHandler } from './sub-domains/health-problem/workers/health-evaluation.processor.js';
import { createInstagramAnalyticsFillTaskHandler } from './sub-domains/instagram-analytics/workers/instagram-analytics-fill.processor.js';
import { enqueueInstagramDatabaseTask } from './sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { enqueueInstagramTask } from './sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import {
  INSTAGRAM_RETRY_FAILED_JOB_NAME,
  instagramRetryFailedJobId,
} from './sub-domains/instagram-sending/queues/instagram-retry-failed.job.schema.js';
import {
  INSTAGRAM_INBOUND_FILE_COPY_JOB_NAME,
  instagramInboundFileCopyJobId,
} from './sub-domains/instagram-conversation/instagram-conversation-message/queues/instagram-inbound-file-copy.job.schema.js';
import { createInstagramInboundFileCopyTaskHandler } from './sub-domains/instagram-conversation/instagram-conversation-message/workers/instagram-inbound-file-copy.processor.js';
import type { InstagramConversationMessageService } from './sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import {
  INSTAGRAM_ATTACHMENT_UPLOAD_JOB_NAME,
  instagramAttachmentUploadJobId,
} from './sub-domains/instagram-sending/queues/instagram-attachment-upload.job.schema.js';
import { createInstagramRetryFailedTaskHandler } from './sub-domains/instagram-sending/workers/instagram-retry-failed.processor.js';
import { createInstagramAttachmentUploadTaskHandler } from './sub-domains/instagram-sending/workers/instagram-attachment-upload.processor.js';
import type { AutomationBackfillService } from './sub-domains/automation/automation-backfill/automation-backfill.service.js';
import type { AutomationService } from '@/domains/app/sub-domains/automation/automation.service.js';
import type { ChannelAccountService } from './sub-domains/channel-account/channel-account.service.js';
import {
  INSTAGRAM_MONTH_WAKE_JOB_NAME,
  INSTAGRAM_PLAN_CHANGE_JOB_NAME,
  type InstagramPlanChangeTaskInput,
  instagramPlanChangeTaskInputSchema,
} from './sub-domains/instagram-sending/queues/instagram-plan-change.job.schema.js';
import { runInstagramPlanChangeTask } from './sub-domains/instagram-sending/workers/instagram-plan-change.processor.js';

/**
 * Adds one piece of a bulk contact change (WC-36) on the database-heavy task queue — keyed by the
 * piece number, or with `RESUME_SWEEPS_ENABLED` by the piece's cursor (fix-dm-engine-hardening R11).
 */
async function enqueueContactBulkActionPiece({
  organizationPublicId,
  taskInput,
}: {
  organizationPublicId: string;
  taskInput: ContactBulkActionTaskInput;
}): Promise<void> {
  await enqueueInstagramDatabaseTask({
    jobName: CONTACT_BULK_ACTION_JOB_NAME,
    jobId: env.RESUME_SWEEPS_ENABLED
      ? contactBulkActionCursorJobId(taskInput)
      : contactBulkActionJobId(taskInput),
    organizationPublicId,
    taskInput,
  });
}

/**
 * A bulk piece's task input from route 21's or the bulk-deletions route's job input: the selection
 * copied (the filter as sent, a delete's click time — feat-audience CB5), the given cursor.
 */
function contactBulkActionTaskInputOf({
  input,
  bulkActionToken,
  afterContactPublicId,
}: {
  input: ContactBulkActionJobInput;
  bulkActionToken: string;
  afterContactPublicId: string | null;
}): ContactBulkActionTaskInput {
  return {
    bulkActionToken,
    pieceNumber: 1,
    channelAccountPublicId: input.channelAccountPublicId,
    action: input.action,
    tag: input.tag,
    targetTag: input.targetTag ?? null,
    contactPublicIds: input.contactPublicIds === null ? null : [...input.contactPublicIds],
    filter: input.filter === null ? null : { ...input.filter },
    ...(input.selectedAt === undefined ? {} : { selectedAt: input.selectedAt }),
    actorUserPublicId: input.actorUserPublicId,
    afterContactPublicId,
  };
}

/** Adds one background segment count (WC-39) on the database-heavy task queue. */
async function enqueueSegmentCount({
  organizationPublicId,
  taskInput,
}: {
  organizationPublicId: string;
  taskInput: SegmentCountTaskInput;
}): Promise<void> {
  await enqueueInstagramDatabaseTask({
    jobName: SEGMENT_COUNT_JOB_NAME,
    jobId: segmentCountJobId({ input: taskInput }),
    organizationPublicId,
    taskInput,
  });
}

/**
 * Adds one piece of a broadcast's audience build (WC-40) on the database-heavy task queue — keyed by
 * the piece number, or with `RESUME_SWEEPS_ENABLED` by the piece's cursor (fix-dm-engine-hardening
 * R12).
 */
async function enqueueBroadcastAudiencePiece({
  organizationPublicId,
  taskInput,
}: {
  organizationPublicId: string;
  taskInput: BroadcastAudienceTaskInput;
}): Promise<void> {
  await enqueueInstagramDatabaseTask({
    jobName: BROADCAST_AUDIENCE_JOB_NAME,
    jobId: env.RESUME_SWEEPS_ENABLED
      ? broadcastAudienceCursorJobId(taskInput)
      : broadcastAudienceJobId(taskInput),
    organizationPublicId,
    taskInput,
  });
}

/**
 * Route 21's queue port (CT7, WC-36 — ROUTE row R46): the first piece of the bulk change, under the
 * action row's token (fix-dm-engine-hardening R11) or a fresh random one (no row), with no cursor;
 * and the resume duty's re-add of a stalled action's next piece (CT2).
 *
 * @remarks
 * Notes: an add error propagates to the caller — route 21 (flag off: nothing changed yet, the owner
 * presses again; flag on: logged, the row is the outbox) or the resume duty (logged, the next
 * round tries again). A resumed chain counts its pieces from 1 again (logs only).
 */
export const contactBulkActionQueue: ContactBulkActionQueue = {
  enqueueContactBulkAction: (input) =>
    enqueueContactBulkActionPiece({
      organizationPublicId: input.organizationPublicId,
      taskInput: contactBulkActionTaskInputOf({
        input,
        bulkActionToken: input.bulkActionToken ?? randomBytes(8).toString('hex'),
        afterContactPublicId: null,
      }),
    }),
  resumeContactBulkAction: async (input) => {
    const { jobId, deduplicationId } = contactBulkActionResumeJobKeys(input);
    await enqueueInstagramDatabaseTask({
      jobName: CONTACT_BULK_ACTION_JOB_NAME,
      jobId,
      deduplicationId,
      organizationPublicId: input.organizationPublicId,
      taskInput: contactBulkActionTaskInputOf({
        input,
        bulkActionToken: input.bulkActionToken,
        afterContactPublicId: input.afterContactPublicId,
      }),
    });
  },
};

/**
 * The contact export's queue port (feat-audience WC-5, CE9 — ROUTE row R11): one `contact-export`
 * build per queued attempt on the database-heavy task queue (AU-A20), job id
 * `contact-export-<cexp_…>-<attempt>`.
 *
 * @remarks
 * Notes: an add error propagates to the export service, which logs it after its commit (the row
 * stays `pending`; the requester's status read re-queues it after 2 minutes, CE9). The task names
 * the requester, so the build's scope carries her (`assignee=me` under RLS).
 */
export const contactExportQueue: ContactExportQueuePort = {
  enqueueContactExport: ({
    organizationPublicId,
    contactExportPublicId,
    requesterUserPublicId,
    attemptNumber,
  }) =>
    enqueueInstagramDatabaseTask({
      jobName: CONTACT_EXPORT_JOB_NAME,
      jobId: contactExportJobId({ contactExportPublicId, attemptNumber }),
      organizationPublicId,
      taskInput: {
        contactExportPublicId,
        requesterUserPublicId,
      } satisfies ContactExportTaskInput,
    }),
};

/**
 * Route 82's background count (BC14, WC-39 — ROUTE row R46): the 60 s Redis copy, and the
 * `segment-count` task that writes it.
 *
 * @remarks
 * Notes: the read fails open (a miss); the request's add error propagates into route 82.
 */
export const segmentBackgroundCountPort: SegmentBackgroundCountPort = {
  readCount: (key) =>
    getCachedSegmentCount({
      organizationPublicId: key.organizationPublicId,
      channelAccountPublicId: key.channelAccountPublicId,
      conditionsHash: key.conditionsHash,
    }),
  countOnce: ({ key, count }) =>
    countSegmentOnce({
      key: {
        organizationPublicId: key.organizationPublicId,
        channelAccountPublicId: key.channelAccountPublicId,
        conditionsHash: key.conditionsHash,
      },
      count,
    }),
  requestCount: (key) =>
    enqueueSegmentCount({
      organizationPublicId: key.organizationPublicId,
      taskInput: {
        kind: 'preview',
        channelAccountPublicId: key.channelAccountPublicId,
        conditionsHash: key.conditionsHash,
        conditions: key.conditions,
      },
    }),
};

/** Runs an add after a commit that already happened: a failure is logged, never thrown. */
async function enqueueQuietly({
  enqueue,
  logFields,
}: {
  enqueue: () => Promise<void>;
  logFields: Record<string, unknown>;
}): Promise<void> {
  try {
    await enqueue();
  } catch (error) {
    logger.warn(
      { ...logFields, error_name: (error as Error | null)?.name },
      'app.task.enqueue_failed',
    );
  }
}

/**
 * Route 75's background work (BC10, WC-39, WC-40 — ROUTE row R46): the first audience piece of a
 * "send now", or the matched count of a "when her chat opens".
 *
 * @remarks
 * Notes: route 75 already committed the send — an add error is logged, never thrown; the
 * audience resume duty (`repair-broadcast-audience-resume`, fix-dm-engine-hardening R12) puts a
 * lost first audience job back within about 2 minutes, whatever `RESUME_SWEEPS_ENABLED` says
 * (fix-instagram-automation-test-run SN5).
 */
export const broadcastSendQueue: BroadcastSendQueuePort = {
  enqueueBroadcastAudience: ({ organizationPublicId, broadcastPublicId, channelAccountPublicId }) =>
    enqueueQuietly({
      logFields: { organizationPublicId, broadcastPublicId, jobName: BROADCAST_AUDIENCE_JOB_NAME },
      enqueue: () =>
        enqueueBroadcastAudiencePiece({
          organizationPublicId,
          taskInput: {
            broadcastPublicId,
            channelAccountPublicId,
            pieceNumber: 1,
            afterContactPublicId: null,
          },
        }),
    }),
  enqueueBroadcastMatchedCount: ({ organizationPublicId, broadcastPublicId }) =>
    enqueueQuietly({
      logFields: { organizationPublicId, broadcastPublicId, jobName: SEGMENT_COUNT_JOB_NAME },
      enqueue: () =>
        enqueueSegmentCount({
          organizationPublicId,
          taskInput: { kind: 'broadcast', broadcastPublicId },
        }),
    }),
};

/**
 * The audience resume duty's port (fix-dm-engine-hardening R12, BC1, WC-11): the stalled build's
 * next piece from the broadcast's committed cursor, under a job id unique to the round and one
 * deduplication id per broadcast.
 *
 * @remarks
 * Notes: an add error propagates to the duty, which logs it (the next round tries again). A resumed
 * chain counts its pieces from 1 again (logs only).
 */
export const broadcastAudienceResumeQueue: BroadcastAudienceResumeQueuePort = {
  resumeBroadcastAudience: async ({
    organizationPublicId,
    broadcastPublicId,
    channelAccountPublicId,
    afterContactPublicId,
    resumedAt,
  }) => {
    const { jobId, deduplicationId } = broadcastAudienceResumeJobKeys({
      broadcastPublicId,
      resumedAt,
    });
    await enqueueInstagramDatabaseTask({
      jobName: BROADCAST_AUDIENCE_JOB_NAME,
      jobId,
      deduplicationId,
      organizationPublicId,
      taskInput: {
        broadcastPublicId,
        channelAccountPublicId,
        pieceNumber: 1,
        afterContactPublicId,
      },
    });
  },
};

/**
 * Routes 26 / 37's queue port (WC-42 — ROUTE row R46): one `retry-failed` job per owner and minute.
 *
 * @remarks
 * Notes: an add error propagates into the route (nothing retried yet — the owner presses again).
 */
export const instagramOutgoingMessageRetryQueue: InstagramOutgoingMessageRetryQueue = {
  enqueueRetryFailed: ({ organizationPublicId, by, ownerPublicId }) =>
    enqueueInstagramDatabaseTask({
      jobName: INSTAGRAM_RETRY_FAILED_JOB_NAME,
      jobId: instagramRetryFailedJobId({ ownerPublicId }),
      organizationPublicId,
      taskInput: { by, ownerPublicId },
    }),
};

/**
 * The attachment upload port (WC-32 — ROUTE row R46): one `attachment-upload` job per account and
 * file on the Meta-calling `instagram-tasks`.
 *
 * @remarks
 * Notes: an add error propagates to `requestAttachmentUploads`' caller, which logs it (the send
 * still uploads the file before its first send).
 */
export const instagramAttachmentUploadQueue: InstagramAttachmentUploadQueue = {
  enqueueAttachmentUpload: async ({
    organizationPublicId,
    channelAccountPublicId,
    uploadPublicIds,
  }) => {
    for (const uploadPublicId of new Set(uploadPublicIds)) {
      await enqueueInstagramTask({
        jobName: INSTAGRAM_ATTACHMENT_UPLOAD_JOB_NAME,
        jobId: instagramAttachmentUploadJobId({ channelAccountPublicId, uploadPublicId }),
        organizationPublicId,
        taskInput: { channelAccountPublicId, uploadPublicId },
      });
    }
  },
};

/**
 * The team inbox's copy port (feat-instagram-inbox WC-6 — ROUTE row R11): one `inbound-file-copy`
 * job per message on the Meta-calling `instagram-tasks`, added after the intake's commit and by the
 * inbox upkeep for a late one.
 *
 * @remarks
 * Notes: an add error propagates to the caller, which logs it (the upkeep re-adds it).
 */
export const instagramInboundFileCopyQueue = {
  enqueueInboundFileCopy: ({
    organizationPublicId,
    messagePublicId,
    sentAt,
    readdedAt,
  }: {
    organizationPublicId: string;
    messagePublicId: string;
    sentAt: Date;
    readdedAt?: Date | undefined;
  }): Promise<void> =>
    enqueueInstagramTask({
      jobName: INSTAGRAM_INBOUND_FILE_COPY_JOB_NAME,
      jobId: instagramInboundFileCopyJobId({ messagePublicId, readdedAt }),
      organizationPublicId,
      taskInput: { messagePublicId, sentAt: sentAt.toISOString() },
    }),
};

/** The services the task handlers run (the app container's). */
export interface AppTaskServices {
  contactService: Pick<ContactService, 'applyBulkActionPiece'>;
  broadcastSegmentService: Pick<BroadcastSegmentService, 'countAudienceInBackground'>;
  broadcastService: Pick<
    BroadcastService,
    'countWaitingBroadcastMatched' | 'cancelBroadcastsForPlanFeatureOff'
  >;
  broadcastRecipientService: Pick<BroadcastRecipientService, 'buildAudiencePiece'>;
  instagramOutgoingMessageService: Pick<
    InstagramOutgoingMessageService,
    'resolveFailedMessagesTarget' | 'retryAllowedFailedMessages'
  >;
  instagramAttachmentService: Pick<InstagramAttachmentService, 'uploadAttachments'>;
  /** The inbox's file copy (WC-6, R11); absent → no copy handler (files stay on Meta's link). */
  instagramConversationMessageService?: Pick<
    InstagramConversationMessageService,
    'copyInboundFiles'
  >;
  instagramSendLaneService: Pick<InstagramSendLaneService, 'wakeLanes' | 'wakeLaneTurns'>;
  channelAccountService: Pick<ChannelAccountService, 'applyOrganizationPlanStops'>;
  automationBackfillService: Pick<AutomationBackfillService, 'failOpenBackfillsForPlanFeatureOff'>;
  automationService: Pick<AutomationService, 'countAutomationsWithQuestionStepsOn'>;
  /** The one-time analytics fill (feat-instagram-insights WC-5). */
  instagramAnalyticsService: Pick<InstagramAnalyticsService, 'fillOrganizationPastDays'>;
  /** One organization's health evaluation (feat-automation-health HPC3); absent → no handler. */
  healthProblemService?: Pick<HealthProblemService, 'evaluateOrganization'>;
  /** The contact export build (feat-audience WC-5); absent → no handler. */
  contactExportService?: Pick<ContactExportService, 'buildExport'>;
}

/** The contact export build (feat-audience WC-5): its processor in the ticket's database slot. */
function createContactExportTaskHandler(
  contactExportService: Pick<ContactExportService, 'buildExport'>,
): InstagramTaskHandler {
  return {
    callsMeta: false,
    inputSchema: contactExportTaskInputSchema,
    run: async ({ organizationPublicId, taskInput, context }) => {
      await runContactExportBuild({
        contactExportService,
        organizationPublicId,
        taskInput: taskInput as ContactExportTaskInput,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
      });
    },
  };
}

/** The plan change and the month wake (WC-37, WC-38 — ROUTE row R52): one handler, two job names. */
function createInstagramPlanChangeTaskHandler(services: AppTaskServices): InstagramTaskHandler {
  return {
    callsMeta: false,
    inputSchema: instagramPlanChangeTaskInputSchema,
    run: async ({ organizationPublicId, taskInput, context }) => {
      await runInstagramPlanChangeTask({
        services: {
          channelAccountService: services.channelAccountService,
          laneService: services.instagramSendLaneService,
          broadcastService: services.broadcastService,
          automationBackfillService: services.automationBackfillService,
          automationService: services.automationService,
        },
        organizationPublicId,
        taskInput: taskInput as InstagramPlanChangeTaskInput,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
      });
    },
  };
}

/**
 * The task handlers of ROUTE rows R46 and R52, by job name (`instagramSendWork.taskHandlers`, S19):
 * the Meta-calling `attachment-upload` (on `instagram-tasks`) and the database-heavy
 * `contact-bulk-action`, `segment-count`, `broadcast-audience`, `retry-failed`, `plan-change` and
 * `month-wake` (on `instagram-database-tasks`) — plus, when wired, the database-heavy
 * `contact-export` (feat-audience WC-5).
 *
 * @remarks
 * - **Algorithm:** each handler validates its input with its schema and runs its owner's processor,
 *   every unit of work in the ticket's database slot; contacts and broadcasts are channel-neutral, so
 *   their processors are wrapped here (CTC12, BC18) — the broadcast audience wakes the account's
 *   Instagram lanes (the account is Instagram's while Instagram is the one channel with lanes).
 * - **Failure modes:** the processors'.
 * - **Side effects:** none here (wiring).
 * - **Notes:** registered before any producer adds these job names (an unknown name is
 *   dead-lettered, R37).
 */
export function createAppTaskHandlers(
  services: AppTaskServices,
): Record<string, InstagramTaskHandler> {
  return {
    [CONTACT_BULK_ACTION_JOB_NAME]: {
      callsMeta: false,
      inputSchema: contactBulkActionTaskInputSchema,
      run: ({ organizationPublicId, taskInput, context }) =>
        runContactBulkActionPiece({
          contactService: services.contactService,
          organizationPublicId,
          taskInput: taskInput as ContactBulkActionTaskInput,
          runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
          enqueuePiece: enqueueContactBulkActionPiece,
        }),
    },
    [SEGMENT_COUNT_JOB_NAME]: {
      callsMeta: false,
      inputSchema: segmentCountTaskInputSchema,
      run: ({ organizationPublicId, taskInput, context }) =>
        runSegmentCountTask({
          segmentService: services.broadcastSegmentService,
          broadcastService: services.broadcastService,
          organizationPublicId,
          taskInput: taskInput as SegmentCountTaskInput,
          runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
        }),
    },
    [BROADCAST_AUDIENCE_JOB_NAME]: {
      callsMeta: false,
      inputSchema: broadcastAudienceTaskInputSchema,
      run: ({ organizationPublicId, taskInput, context }) =>
        runBroadcastAudiencePiece({
          recipientService: services.broadcastRecipientService,
          organizationPublicId,
          taskInput: taskInput as BroadcastAudienceTaskInput,
          runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
          wakeSending: (input) => services.instagramSendLaneService.wakeLaneTurns(input),
          enqueuePiece: enqueueBroadcastAudiencePiece,
        }),
    },
    [INSTAGRAM_RETRY_FAILED_JOB_NAME]: createInstagramRetryFailedTaskHandler({
      messageService: services.instagramOutgoingMessageService,
      laneService: services.instagramSendLaneService,
    }),
    [INSTAGRAM_ATTACHMENT_UPLOAD_JOB_NAME]: createInstagramAttachmentUploadTaskHandler({
      attachmentService: services.instagramAttachmentService,
    }),
    [INSTAGRAM_PLAN_CHANGE_JOB_NAME]: createInstagramPlanChangeTaskHandler(services),
    // One organization's health evaluation every five minutes (feat-automation-health HPC3).
    ...(services.healthProblemService === undefined
      ? {}
      : {
          [HEALTH_EVALUATION_JOB_NAME]: createHealthEvaluationTaskHandler({
            healthProblemService: services.healthProblemService,
          }),
        }),
    // One organization's one-time analytics fill (feat-instagram-insights WC-5).
    [INSTAGRAM_ANALYTICS_FILL_JOB_NAME]: createInstagramAnalyticsFillTaskHandler({
      analyticsService: services.instagramAnalyticsService,
    }),
    [INSTAGRAM_MONTH_WAKE_JOB_NAME]: createInstagramPlanChangeTaskHandler(services),
    ...(services.instagramConversationMessageService === undefined
      ? {}
      : {
          [INSTAGRAM_INBOUND_FILE_COPY_JOB_NAME]: createInstagramInboundFileCopyTaskHandler({
            messageService: services.instagramConversationMessageService,
          }),
        }),
    // One contact export build (feat-audience WC-5).
    ...(services.contactExportService === undefined
      ? {}
      : {
          [CONTACT_EXPORT_JOB_NAME]: createContactExportTaskHandler(services.contactExportService),
        }),
  };
}
