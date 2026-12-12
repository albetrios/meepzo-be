import { instagramInboundBacklogPort } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { env } from '@/shared/config/env.config.js';
import type { FastifyInstance } from 'fastify';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  InstagramSendingWatchService,
  probeInstagramAccountReadOnly,
} from './sub-domains/instagram-sending/instagram-sending-watch.service.js';
import { measurePostgresClockSkewMilliseconds } from '@/infrastructure/queue/worker-runtime/worker-clock-watch.js';
import { readWorkerQueueHeartbeats } from '@/infrastructure/queue/worker-runtime/worker-queue-heartbeat.js';
import { INSTAGRAM_SENDING_REPAIR_QUEUE_NAME } from './sub-domains/instagram-sending/workers/instagram-sending-repair.constants.js';
import { readInstagramLateLaneGauge } from './sub-domains/instagram-sending/workers/instagram-sending-watch.processor.js';
import { registerHealthSendingProbe } from '@/shared/utils/infrastructure/health-operational-metrics.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ChannelAccountRepository } from './sub-domains/channel-account/channel-account.repository.js';
import { ChannelAccountService } from './sub-domains/channel-account/channel-account.service.js';
import type { ChannelAccountEntitlementService } from './sub-domains/channel-account/channel-account-entitlement.util.js';
import { ChannelAccountPlanStopService } from './sub-domains/channel-account/channel-account-plan-stop.service.js';
import type {
  ChannelConnectionLanePort,
  ChannelConnectionTrialPort,
} from './sub-domains/channel-connection/channel-connection.types.js';
import { ChannelConnectionRepository } from './sub-domains/channel-connection/channel-connection.repository.js';
import { ChannelConnectionService } from './sub-domains/channel-connection/channel-connection.service.js';
import { ChannelConnectionTokenRepository } from './sub-domains/channel-connection/channel-connection-token.repository.js';
import { ChannelConnectionTokenService } from './sub-domains/channel-connection/channel-connection-token.service.js';
import { ChannelConnectionUsageRepository } from './sub-domains/channel-connection/channel-connection-usage.repository.js';
import {
  type ChannelConnectionUsageService,
  createChannelConnectionUsagePostgresStore,
  createChannelConnectionUsageService,
} from './sub-domains/channel-connection/channel-connection-usage.service.js';
import { InstagramAccountRepository } from './sub-domains/instagram-account/instagram-account.repository.js';
import { InstagramAccountService } from './sub-domains/instagram-account/instagram-account.service.js';
import { InstagramAccountExtensionService } from './sub-domains/instagram-account/instagram-account-extension.service.js';
import { InstagramAccountSettingsRepository } from './sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.repository.js';
import { InstagramAccountSettingsService } from './sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import type {
  InstagramAccountSettingsChannelAccountPort,
  InstagramAccountSettingsLanePort,
} from './sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.types.js';
import { InstagramAccountErasureService } from './sub-domains/instagram-account/instagram-account-erasure.service.js';
import { InstagramMediaRepository } from './sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { InstagramMediaService } from './sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import { InstagramCommentService } from './sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import { InstagramCommentRepository } from './sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import { InstagramMentionRepository } from './sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import { InstagramMentionService } from './sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import { AutomationOutcomeService } from './sub-domains/automation-outcome/automation-outcome.service.js';
import { AutomationTraceService } from '@/domains/app/sub-domains/automation-outcome/automation-trace.service.js';
import { HealthProblemService } from './sub-domains/health-problem/health-problem.service.js';
import { InstagramAccountHealthService } from './sub-domains/instagram-account/instagram-account-health/instagram-account-health.service.js';
import { InstagramAccountDiagnosticsService } from './sub-domains/instagram-account/instagram-account-health/instagram-account-diagnostics.service.js';
import { InstagramAnalyticsRepository } from './sub-domains/instagram-analytics/instagram-analytics.repository.js';
import {
  InstagramAnalyticsService,
  addAnalyticsDayCounts,
} from './sub-domains/instagram-analytics/instagram-analytics.service.js';
import { InstagramInsightRepository } from './sub-domains/instagram-account/instagram-insight/instagram-insight.repository.js';
import type { InstagramInsightDmsStartedReader } from './sub-domains/instagram-account/instagram-insight/instagram-insight.types.js';
import { InstagramInsightService } from './sub-domains/instagram-account/instagram-insight/instagram-insight.service.js';
import { InstagramStoryInsightRepository } from './sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.repository.js';
import { InstagramStoryInsightService } from './sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.service.js';
import {
  ChannelConnectionMetaCallbackService,
  channelConnectionMetaCallbackTeamAlert,
} from './sub-domains/channel-connection/channel-connection-meta-callback.service.js';
import { InstagramWebhookEventRepository } from './sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { InstagramWebhookEventService } from './sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import { InstagramWebhookService } from './sub-domains/instagram-webhook/instagram-webhook.service.js';
import {
  enqueueInstagramTagEventIntake,
  enqueueInstagramWebhookIntake,
} from './sub-domains/instagram-webhook/queues/instagram-webhook.queue.js';
import {
  INSTAGRAM_CONTACT_PROFILE_READ_JOB_NAME,
  createInstagramContactProfileReadTaskHandler,
} from './sub-domains/instagram-webhook/workers/instagram-contact-profile-read.processor.js';
import { INSTAGRAM_MISSED_COMMENT_CHECK_JOB_NAME } from './sub-domains/instagram-webhook/workers/instagram-missed-comment-check.constants.js';
import { INSTAGRAM_INSIGHT_SNAPSHOT_JOB_NAME } from './sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.constants.js';
import { createInstagramInsightSnapshotTaskHandler } from './sub-domains/instagram-account/instagram-insight/workers/instagram-insight-snapshot.processor.js';
import { INSTAGRAM_MENTION_TEXT_REREAD_JOB_NAME } from './sub-domains/instagram-account/instagram-mention/workers/instagram-mention-text-reread.constants.js';
import { createInstagramMentionTextRereadTaskHandler } from './sub-domains/instagram-account/instagram-mention/workers/instagram-mention-text-reread.processor.js';
import { INSTAGRAM_COMMENT_REPLY_SETTLE_JOB_NAME } from './sub-domains/instagram-account/instagram-comment/workers/instagram-comment-reply-settle.constants.js';
import { createInstagramCommentReplySettleTaskHandler } from './sub-domains/instagram-account/instagram-comment/workers/instagram-comment-reply-settle.processor.js';
import {
  createInstagramMissedCommentCheckTaskHandler,
  lookForMissedComments,
} from './sub-domains/instagram-webhook/workers/instagram-missed-comment-check.processor.js';
import {
  createInstagramNextPostLinkingTaskHandler,
  INSTAGRAM_NEXT_POST_LINKING_JOB_NAME,
} from './sub-domains/instagram-webhook/workers/instagram-next-post-linking.processor.js';
import {
  createInstagramPastCommentReadTaskHandler,
  INSTAGRAM_PAST_COMMENT_READ_JOB_NAME,
  INSTAGRAM_PAST_COMMENT_READ_QUEUE,
} from './sub-domains/instagram-webhook/workers/instagram-past-comment-read.processor.js';
import { ContactTagEventRepository } from './sub-domains/contact/contact-tag-event/contact-tag-event.repository.js';
import { ContactTagRepository } from './sub-domains/contact/contact-tag/contact-tag.repository.js';
import { ContactTagService } from './sub-domains/contact/contact-tag/contact-tag.service.js';
import { ContactTagEventService } from './sub-domains/contact/contact-tag-event/contact-tag-event.service.js';
import { ContactPropertyRepository } from './sub-domains/contact/contact-property/contact-property.repository.js';
import { ContactPropertyService } from './sub-domains/contact/contact-property/contact-property.service.js';
import { ContactExportRepository } from './sub-domains/contact/contact-export/contact-export.repository.js';
import { ContactExportService } from './sub-domains/contact/contact-export/contact-export.service.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { getDefaultS3ObjectStorageAdapter } from '@/infrastructure/storage/s3-adapter.js';
import { ContactRepository } from './sub-domains/contact/contact.repository.js';
import { ContactService } from './sub-domains/contact/contact.service.js';
import type {
  ContactErasureStep,
  ContactLinkClickCounter,
  ContactPauseStep,
  ContactRunEventReader,
} from './sub-domains/contact/contact.types.js';
import { AutomationRepository } from './sub-domains/automation/automation.repository.js';
import { AutomationCountRepository } from './sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from './sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from './sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from './sub-domains/automation/automation-reply-state.service.js';
import type {
  AutomationAttachmentUploadPort,
  AutomationMessageFilePort,
  AutomationStoredPostPort,
  AutomationOpenRunCancelStep,
} from './sub-domains/automation/automation.types.js';
import { AutomationService } from './sub-domains/automation/automation.service.js';
import { AutomationTestService } from './sub-domains/automation/automation-test.service.js';
import { AutomationBackfillRepository } from './sub-domains/automation/automation-backfill/automation-backfill.repository.js';
import { AutomationBackfillService } from './sub-domains/automation/automation-backfill/automation-backfill.service.js';
import { AutomationRunService } from './sub-domains/automation/automation-run/automation-run.service.js';
import { BroadcastSegmentRepository } from './sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { BroadcastSegmentService } from './sub-domains/broadcast/broadcast-segment/broadcast-segment.service.js';
import { BroadcastSegmentConditionService } from './sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { InstagramConversationRepository } from './sub-domains/instagram-conversation/instagram-conversation.repository.js';
import { InstagramConversationService } from './sub-domains/instagram-conversation/instagram-conversation.service.js';
import { SavedReplyRepository } from './sub-domains/saved-reply/saved-reply.repository.js';
import { SavedReplyService } from './sub-domains/saved-reply/saved-reply.service.js';
import { TrackedLinkRepository } from './sub-domains/tracked-link/tracked-link.repository.js';
import { TrackedLinkService } from './sub-domains/tracked-link/tracked-link.service.js';
import { createRedisTrackedLinkClickRecordLimiter } from './sub-domains/tracked-link/tracked-link-click/tracked-link-click-record-limiter.js';
import {
  type InstagramConversationFilePort,
  InstagramConversationErasureService,
} from './sub-domains/instagram-conversation/instagram-conversation-erasure.service.js';
import { InstagramConversationMessageService } from './sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.service.js';
import { InstagramConversationNoteService } from './sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.service.js';
import { BroadcastRepository } from './sub-domains/broadcast/broadcast.repository.js';
import { BroadcastService } from './sub-domains/broadcast/broadcast.service.js';
import { BroadcastRecipientService } from './sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import type { BroadcastFeatureCheck } from './sub-domains/broadcast/broadcast.types.js';
import type { ChannelCommentHidePorts, ChannelSendingPorts } from './app.channel-ports.js';
import {
  appContactInboxConditions,
  countContactMessagesSent,
} from './app-contact-inbox.repository.js';
import { InstagramSendLaneRepository } from './sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from './sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from './sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { InstagramSendDayCountRepository } from './sub-domains/instagram-sending/instagram-send-day-count.repository.js';
import { MessageMonthCountRepository } from './sub-domains/instagram-sending/message-month-count.repository.js';
import {
  MessageMonthCountService,
  type MessageQuotaPeriodReader,
} from './sub-domains/instagram-sending/message-month-count.service.js';
import { SendingStateService } from './sub-domains/instagram-sending/sending-state.service.js';
import { InstagramSendingService } from './sub-domains/instagram-sending/instagram-sending.service.js';
import { InstagramOutgoingMessageService } from './sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendAccessService } from './sub-domains/instagram-sending/instagram-send-access.service.js';
import { InstagramAttachmentService } from './sub-domains/instagram-sending/instagram-attachment/instagram-attachment.service.js';
import type { InstagramInboundFilePort } from './sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';
import type { InstagramAttachmentFilePort } from './sub-domains/instagram-sending/instagram-attachment/instagram-attachment.types.js';
import type { InstagramSendWork } from './sub-domains/instagram-sending/instagram-sending.types.js';
import { InstagramSendComposeService } from './sub-domains/instagram-sending/instagram-send-compose.service.js';
import { InstagramReplyLaneRules } from './sub-domains/instagram-sending/instagram-reply-lane.service.js';
import { InstagramSlowLaneRules } from './sub-domains/instagram-sending/instagram-slow-lane.service.js';
import { InstagramFastLaneRules } from './sub-domains/instagram-sending/instagram-fast-lane.service.js';
import { InstagramBroadcastLaneRules } from './sub-domains/instagram-sending/instagram-broadcast-lane.service.js';
import { enqueueInstagramSendFastMessage } from './sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import { InstagramSendCoreService } from './sub-domains/instagram-sending/instagram-send-core.service.js';
import { InstagramSendGateService } from './sub-domains/instagram-sending/instagram-send-gate.service.js';
import {
  broadcastSendQueue,
  contactBulkActionQueue,
  contactExportQueue,
  createAppTaskHandlers,
  instagramAttachmentUploadQueue,
  instagramOutgoingMessageRetryQueue,
  segmentBackgroundCountPort,
} from './app.tasks.js';
import { registerInstagramPlanChangeEventHandlers } from './sub-domains/instagram-sending/events/instagram-plan-change.event-handlers.js';
import {
  INSTAGRAM_STARTER_QUESTION_SYNC_JOB_NAME,
  startInstagramAccountChainBestEffort,
} from './sub-domains/instagram-account/queues/instagram-account-tasks.queue.js';
import {
  type InstagramMissedCommentPort,
  buildInstagramAccountTaskHandlers,
} from './sub-domains/instagram-account/workers/instagram-account-tasks.processor.js';
import type { InstagramReconnectNoticeServices } from './sub-domains/instagram-account/workers/instagram-reconnect-notice.processor.js';
import { InstagramAccountMessageAccessService } from '@/domains/app/sub-domains/instagram-account/instagram-account-message-access.service.js';

/**
 * Services exposed by the app domain container (mounted on `app.appDomain`): the channel connection
 * sub-domain — the connection service (routes 1–5, 40, 42 of feat-instagram-dm-sending § 1), the
 * token service (the one token path, MC9) and the usage service (Meta's usage per connection, MC19)
 * — the channel account sub-domain (routes 6–10, the one feature check, ROUTE row R5) — the
 * Instagram account sub-domain — the account service (the guarded status change, the webhook
 * subscription steps), the settings
 * service (route 3), the media service (the post and story pickers, routes 5–6, and the stored
 * posts sub-domains 3–4 write through it, IA17), the erasure service (the one erase of an account's
 * data, which tenancy's organization delete calls through its offboarding port, D54) and the Meta
 * callback service (Meta's deauthorize and data deletion, routes 7–8, IA19, IA20) — the contact service (routes 9–10 and the
 * operations event processing writes contacts through), the Instagram webhook events service
 * (route 18; the one write path for the events table the receiver and processing use), the
 * Instagram webhook receiver (Meta's routes 16–17), the automation service (routes 11–15 and
 * "next post" linking for event processing), the run engine (sub-domain 3.B — the entry points
 * event processing calls per comment, DM, story reply and button click), and the segment service
 * (routes 77–82 of feat-instagram-dm-sending § 7.B, ROUTE row R21), and the sending
 * sub-domain's root (feat-instagram-dm-sending § 6.A, ROUTE row R18) — the lane service (the lane
 * port of the connection, the channel account and route 12), the month count (route 64's count and
 * the claim's quota period — no limit, change-flowdm-no-limits IS3), the global sending state (`SENDING_ENABLED` and the environment id, the app-level
 * Meta usage) and the read service of routes 63–64.
 *
 * @remarks
 * The connection's token service is exposed for the Instagram workers that call Meta with an
 * account's connection token; the connection's token check and the account jobs read it through
 * the worker token repository (MC9). The connection reaches accounts through its account port — the channel
 * account service (`ChannelAccountService`, ROUTE row R5), which also serves routes 6–10 and the one
 * feature check the go-live, settings, broadcasts and the engine call (CA11). The worker process builds
 * this container too (`createDomainContainers` → `appDomain`), for the account jobs' guarded status
 * change (IA9) and for Instagram webhook event processing (WH12–WH14), which drives the
 * account, events, contact, media, automation and run-engine services from it.
 */
export type AppContainer = {
  channelConnectionService: ChannelConnectionService;
  channelConnectionTokenService: ChannelConnectionTokenService;
  channelConnectionUsageService: ChannelConnectionUsageService;
  channelAccountService: ChannelAccountService;
  instagramAccountService: InstagramAccountService;
  instagramAccountSettingsService: InstagramAccountSettingsService;
  instagramMediaService: InstagramMediaService;
  /** Routes 180–181 — the mention list and the tagged media (feat-instagram-engage § 2). */
  instagramMentionService: InstagramMentionService;
  /** Routes 182–184 — our own analytics, and the one-time fill (feat-instagram-insights § 1). */
  instagramAnalyticsService: InstagramAnalyticsService;
  /** The health problems (feat-automation-health § 2, ROUTE row R2): the evaluation and routes 3–4. */
  healthProblemService: HealthProblemService;
  /** One Instagram account's health (feat-automation-health § 3, ROUTE row R3): route 7. */
  instagramAccountHealthService: InstagramAccountHealthService;
  /** One account's support diagnostics (feat-never-silent route 4). */
  instagramAccountDiagnosticsService: InstagramAccountDiagnosticsService;
  /** Routes 185–187 and the daily snapshot's write — Meta's numbers (feat-instagram-insights § 2). */
  instagramInsightService: InstagramInsightService;
  /** Route 188 and the `story_insights` write — the ended stories' numbers (feat-instagram-insights § 2.B). */
  instagramStoryInsightService: InstagramStoryInsightService;
  /** Route 154 — the owner's message-access re-check (feat-meta-connect-flow IG2). */
  instagramAccountMessageAccessService: InstagramAccountMessageAccessService;
  instagramAccountErasureService: InstagramAccountErasureService;
  channelConnectionMetaCallbackService: ChannelConnectionMetaCallbackService;
  contactService: ContactService;
  /** The contact tag events (3.B): the tag-event recorder and the erase step; intake reads at R38. */
  contactTagEventService: ContactTagEventService;
  /** Routes 3–5 of feat-notifications-links-tags-and-inbox § 2 and the tag list's rows — the tag screen. */
  contactTagService: ContactTagService;
  /**
   * The contacts' custom properties (feat-audience § 1.B, ROUTE row R7): routes RC-1 … RC-5 and the
   * contact's `properties` (list, detail, PATCH).
   */
  contactPropertyService: ContactPropertyService;
  /**
   * The contact CSV export (feat-audience § 1.D, ROUTE row R11): routes RC-7 and RC-8 and the
   * `contact-export` build.
   */
  contactExportService: ContactExportService;
  instagramWebhookEventService: InstagramWebhookEventService;
  instagramWebhookService: InstagramWebhookService;
  automationService: AutomationService;
  /** Route 35's test — would an automation start (feat-never-silent N-D19). */
  automationTestService: AutomationTestService;
  /** The past-comments reads (4.C, routes 38–39 — R15); the read job joins at R41. */
  automationBackfillService: AutomationBackfillService;
  /** The automations' all-time counts (AU19) — the run engine writes through it from R14. */
  automationCountService: AutomationCountService;
  /** The "Reply like a person" pacing (AU19) — sub-domain 6's reply lane reads and writes it. */
  automationReplyStateService: AutomationReplyStateService;
  automationRunService: AutomationRunService;
  broadcastSegmentService: BroadcastSegmentService;
  /** The team inbox's conversations (feat-instagram-inbox § 2.A, ROUTE row R7): routes 155–162. */
  instagramConversationService: InstagramConversationService;
  instagramConversationMessageService: InstagramConversationMessageService;
  /** The team's notes on a conversation (feat-instagram-inbox § 2.C, ROUTE row R9): routes 167–169. */
  instagramConversationNoteService: InstagramConversationNoteService;
  /** The comment inbox (feat-instagram-engage § 1, ROUTE row R3): routes 175–179. */
  instagramCommentService: InstagramCommentService;
  /** The organization's saved replies (feat-instagram-inbox § 3, ROUTE row R10): routes 170–174. */
  savedReplyService: SavedReplyService;
  /**
   * The tracked links (feat-notifications-links-tags-and-inbox § 1, R2–R3): the public redirect and the
   * compose step's link upsert.
   */
  trackedLinkService: TrackedLinkService;
  /** Broadcasts (§ 7.A, ROUTE row R22): routes 70–76, the send, the segment delete's draft step. */
  broadcastService: BroadcastService;
  /**
   * Broadcast recipients (§ 7.C, ROUTE row R23): the audience piece (R46's task), the "when her chat
   * opens" row (R47), each broadcast message's result (6's result save), the skips and her reply.
   */
  broadcastRecipientService: BroadcastRecipientService;
  /**
   * The channels' sending ports (AU35), one record shared by the automations and the run engine —
   * Instagram's is its message service (ROUTE row R19); tests may put a recording one.
   */
  channelSendingPorts: ChannelSendingPorts;
  instagramSendLaneService: InstagramSendLaneService;
  messageMonthCountService: MessageMonthCountService;
  sendingStateService: SendingStateService;
  instagramSendingService: InstagramSendingService;
  /**
   * Instagram's messages (§ 6.B, ROUTE row R19): Instagram's `ChannelSendingPort` (the value of
   * `channelSendingPorts.instagram`), the claim and the one result save the lanes call (R42), the
   * webhook's own-echo lookup and route 63's waiting counts.
   */
  instagramOutgoingMessageService: InstagramOutgoingMessageService;
  /**
   * The one read before every Instagram Meta call (§ 6, SN22, SN23; ROUTE row R20): the account's
   * send access, the pace from the connection's Meta usage and the usage recorder — the attachment
   * upload now, every lane and the fast lane from R42.
   */
  instagramSendAccessService: InstagramSendAccessService;
  /**
   * Instagram's message files (§ 6.C, ROUTE row R20): one Meta upload per account and file
   * (AC-15.4); the `attachment-upload` task's body for R46.
   */
  instagramAttachmentService: InstagramAttachmentService;
  /**
   * The work the Instagram send and task workers hand their tickets to (SN2, SN24, ROUTE row R37):
   * the account jobs' task handlers (set-up, subscription check, starter-question sync — R40); the
   * lane turn is ROUTE rows R42–R45's, the fast send R42 / R44's, the other task handlers R41 / R46's;
   * until then such a ticket is logged and finished without touching a row.
   */
  instagramSendWork: InstagramSendWork;
  /** Gate 1 and the claim's commit (SN3, ROUTE row R42) — shared by the send core and the Redis rebuild (R48). */
  instagramSendGateService: InstagramSendGateService;
  /**
   * The watches' work (§ 6 SN6, SNC5; WC-16, WC-22, WC-24 — ROUTE row R48): the all-accounts outage
   * stop, the Live check and the waiting estimate, run by the repair worker's watch duties.
   */
  instagramSendingWatchService: InstagramSendingWatchService;
  /**
   * The account jobs' late-wired parts (R40): the set-up failure email's services (tenancy's and
   * notify's — the worker composition root sets them) and the missed-comment look (WC-26, ROUTE row
   * R39). `null` until set; the jobs log what they skipped.
   */
  instagramAccountTaskSlots: InstagramAccountTaskSlots;
};

/** The account jobs' late-wired parts (see {@link AppContainer.instagramAccountTaskSlots}). */
export interface InstagramAccountTaskSlots {
  noticeServices: InstagramReconnectNoticeServices | null;
  missedCommentPort: InstagramMissedCommentPort | null;
}

/**
 * The channel connection service (routes 1–5, 40, 42): its accounts through the channel account
 * (P111 → R5), its lanes through sub-domain 6's lane service (R18) and a trial pick through billing's
 * trial port (R24).
 */
function createChannelConnectionService(options: {
  channelConnectionRepository: ChannelConnectionRepository;
  channelConnectionTokenService: ChannelConnectionTokenService;
  channelConnectionUsageService: ChannelConnectionUsageService;
  channelAccountService: ChannelAccountService;
  organizationService: OrganizationService;
  entitlementService: ChannelAccountEntitlementService;
  lanePort: ChannelConnectionLanePort;
  trialPort: ChannelConnectionTrialPort;
}): ChannelConnectionService {
  return new ChannelConnectionService(
    options.channelConnectionRepository,
    options.channelConnectionTokenService,
    options.channelConnectionUsageService,
    options.channelAccountService,
    options.organizationService,
    options.entitlementService,
    redisConnection,
    options.lanePort,
    options.trialPort,
  );
}

/**
 * The Instagram account sub-domain's services (routes-final § 2): the extension's one writer
 * (2.A.10, ROUTE row R6), the settings and the account service, over the channel account repository
 * that moves the account's status (CA4, CA8).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only, no side effects.
 */
function createInstagramAccountServices({
  organizationService,
  channelConnectionTokenService,
  settingsChannelAccountPort,
  settingsLanePort,
}: {
  organizationService: OrganizationService;
  channelConnectionTokenService: ChannelConnectionTokenService;
  /** Route 12's channel account steps (P42, CA11) — the channel account service, built after. */
  settingsChannelAccountPort: InstagramAccountSettingsChannelAccountPort;
  /** Route 12's lane wake after a limit change (IA14) — sub-domain 6's lane service (R18). */
  settingsLanePort: InstagramAccountSettingsLanePort;
}) {
  const instagramAccountRepository = new InstagramAccountRepository();
  const channelAccountRepository = new ChannelAccountRepository();
  const instagramAccountExtensionService = new InstagramAccountExtensionService(
    instagramAccountRepository,
  );
  // The lane wake after a limit change (IA14) is sub-domain 6's lane service (ROUTE row R18).
  const instagramAccountSettingsService = new InstagramAccountSettingsService(
    new InstagramAccountSettingsRepository(),
    settingsChannelAccountPort,
    organizationService,
    settingsLanePort,
  );
  const instagramAccountService = new InstagramAccountService(
    instagramAccountRepository,
    instagramAccountExtensionService,
    channelAccountRepository,
    channelConnectionTokenService,
    organizationService,
  );
  return {
    channelAccountRepository,
    instagramAccountExtensionService,
    instagramAccountSettingsService,
    instagramAccountService,
  };
}

/**
 * The one condition language's service (feat-audience BS2, BSC4) — no state but its `inbox` port
 * (the app-level inbox reader's `has_unread` and `assignee` fragments, AU-A9), so one instance is
 * shared: the segment, broadcast and recipient services take it, and the contact service as its
 * audience filter port (`ContactServicePorts.audienceFilter`, AU-A1).
 */
const segmentConditionService = new BroadcastSegmentConditionService({
  inbox: appContactInboxConditions,
});

/** No ticket work is built yet (ROUTE row R37): every ticket is logged and finished. */
const NO_INSTAGRAM_SEND_WORK: InstagramSendWork = {
  laneTurn: null,
  fastMessage: null,
  taskHandlers: {},
};

/**
 * The broadcast sub-domain's services (feat-instagram-dm-sending routes-final § 7): segments
 * (7.B, ROUTE row R21 — the `segments` switch through the channel account's one feature check, BC19)
 * and broadcasts (7.A, ROUTE row R22 — the `broadcasts` switch, the account read and the
 * usable-file read). The segment delete runs the broadcasts' draft step (BC17).
 *
 * @remarks
 * Notes: the segments' background count and the broadcasts' send queue are ROUTE row R46's
 * (`app.tasks.ts`); wiring only, no side effects.
 */
function createBroadcastServices({
  organizationService,
  channelAccountService,
  messageFilePort,
}: {
  organizationService: OrganizationService;
  channelAccountService: ChannelAccountService;
  messageFilePort: AutomationMessageFilePort | undefined;
}): { broadcastSegmentService: BroadcastSegmentService; broadcastService: BroadcastService } {
  const segmentRepository = new BroadcastSegmentRepository();
  const featureCheck: BroadcastFeatureCheck = (input) =>
    channelAccountService.canChannelAccountUseFeature(input);
  const broadcastService = new BroadcastService(
    new BroadcastRepository(),
    segmentRepository,
    segmentConditionService,
    organizationService,
    (input) => channelAccountService.readAutomationAccount(input),
    featureCheck,
    // Route 75's background work — the audience build and the matched count (R46).
    { messageFilePort, sendQueue: broadcastSendQueue },
  );
  const broadcastSegmentService = new BroadcastSegmentService(
    segmentRepository,
    segmentConditionService,
    organizationService,
    featureCheck,
    {
      deleteSteps: [(input) => broadcastService.clearDraftSegment(input)],
      // Route 82's background count and its 60 s copy (BC14, WC-39 — R46).
      backgroundCount: segmentBackgroundCountPort,
    },
  );
  return { broadcastSegmentService, broadcastService };
}

/**
 * The sending sub-domain's root services (routes-final § 6.A, ROUTE row R18): the lanes and their
 * stops, the global sending row (registered as the readiness body's sending check, SNC9), the
 * month count (route 64's count, the claim's quota period) — and the connection's usage
 * service, whose app-level usage that row holds (S13, P107).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only, plus the health
 * probe's registration.
 */
function createInstagramSendingServices({
  quotaPeriodReader,
}: {
  quotaPeriodReader?: MessageQuotaPeriodReader | undefined;
}) {
  const instagramSendLaneService = new InstagramSendLaneService(
    new InstagramSendLaneRepository(),
    new InstagramSendStopRepository(),
  );
  const sendingStateService = new SendingStateService();
  // The readiness body's sending part (SNC9): may this deployment send, and why not.
  // R48 adds the clock skew, the repair age and the late lanes (SNC9, plan §40.1).
  registerHealthSendingProbe(async () => {
    const [check, clockSkewMilliseconds, heartbeats, lateLanes] = await Promise.all([
      sendingStateService.checkSending(),
      measurePostgresClockSkewMilliseconds().catch(() => null),
      readWorkerQueueHeartbeats([INSTAGRAM_SENDING_REPAIR_QUEUE_NAME]).catch(() => []),
      readInstagramLateLaneGauge(),
    ]);
    return {
      may_send: check.maySend,
      reason: check.reason,
      settings_version: check.settingsVersion,
      minimum_compatible_settings_version: check.minimumCompatibleSettingsVersion,
      server_settings_version: check.serverSettingsVersion,
      clock_skew_milliseconds: clockSkewMilliseconds,
      repair_last_round_at: heartbeats[0]?.last_job_at ?? null,
      late_lane_count: lateLanes?.count ?? null,
    };
  });
  // The month's count only — no limit, no notice (change-flowdm-no-limits IS3, IS4).
  const messageMonthCountService = new MessageMonthCountService(
    new MessageMonthCountRepository(),
    quotaPeriodReader,
  );
  // Meta's usage per connection (MC19, S13): the Postgres store; the app-level usage once, on the
  // global sending row (P107).
  const channelConnectionUsageService = createChannelConnectionUsageService({
    usageStore: createChannelConnectionUsagePostgresStore(new ChannelConnectionUsageRepository()),
    appUsageStore: sendingStateService,
  });
  return {
    instagramSendLaneService,
    sendingStateService,
    // The tracked links (feat-notifications-links-tags-and-inbox R2): the redirect, and the compose
    // step's link upsert (R3).
    trackedLinkService: new TrackedLinkService(
      new TrackedLinkRepository(),
      createRedisTrackedLinkClickRecordLimiter(),
    ),
    messageMonthCountService,
    channelConnectionUsageService,
    // The tickets' work (SN2, SN24, R37): the account jobs' task handlers (R40) are added and the
    // send core (R42) replaces the lane turn and the fast send in `createAppContainer`; R41 / R46
    // add their task handlers.
    instagramSendWork: NO_INSTAGRAM_SEND_WORK,
  };
}

/**
 * Routes 63–64's read service (routes-final § 6.A): the sending root's services, the day counts and
 * route 63's sources from the messages (6.B — the waiting counts per lane and the last retry, R19).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only.
 */
function createInstagramSendingStatusService({
  organizationService,
  channelAccountService,
  entitlementService,
  sending,
  instagramOutgoingMessageService,
}: {
  organizationService: OrganizationService;
  channelAccountService: ChannelAccountService;
  entitlementService: ChannelAccountEntitlementService;
  sending: ReturnType<typeof createInstagramSendingServices>;
  instagramOutgoingMessageService: InstagramOutgoingMessageService;
}): InstagramSendingService {
  return new InstagramSendingService({
    organizationService,
    channelAccountService,
    entitlementService,
    ...sending,
    dayCountRepository: new InstagramSendDayCountRepository(),
    sources: {
      countWaitingByLane: (target) => instagramOutgoingMessageService.countWaitingByLane(target),
      listWindowClosedByAutomation: (target) =>
        instagramOutgoingMessageService.listWindowClosedByAutomation(target),
      findLastRetry: (target) => instagramOutgoingMessageService.findLastRetry(target),
    },
  });
}

/**
 * The Instagram account's media and erasure services and Meta's callbacks (routes-final § 2, § 1):
 * the post and story pickers (routes 13–14, R8), the one erase of an account's data (which the
 * organization's delete and Meta's callbacks call, IAC5) and the connection's deauthorize /
 * data-deletion callbacks (routes 16–17, R9).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only. Meta's 190 on a media
 * read breaks the account's connection through the connection (MC11, R4's `markConnectionBroken`);
 * each media read records the connection's Meta usage and waits on its pace through the usage
 * service (change-instagram-ux-polish MD4). The callback service's lane port is 6's lane service (R18), so Meta's callbacks stop the reached
 * accounts' lanes as route 8 does; the sixth is the callbacks' team-alert path (R53).
 */
function createInstagramMediaAndErasureServices(options: {
  instagramAccountService: InstagramAccountService;
  channelConnectionService: ChannelConnectionService;
  channelConnectionRepository: ChannelConnectionRepository;
  channelConnectionTokenService: ChannelConnectionTokenService;
  channelAccountService: ChannelAccountService;
  lanePort: ChannelConnectionLanePort;
  /** The team inbox's erase (feat-instagram-inbox CV11, I-D6, R13): an account's conversations. */
  conversationErasureService: InstagramConversationErasureService;
  /** Our day counts by post (feat-instagram-insights IN5): routes 186–187's "DMs started". */
  dmsStartedReader: InstagramInsightDmsStartedReader;
  /** The connection's Meta usage (change-instagram-ux-polish MD4): the live reads' pace and recorder. */
  usageService: ChannelConnectionUsageService;
}) {
  const instagramMediaService = new InstagramMediaService(
    new InstagramMediaRepository(),
    options.instagramAccountService,
    options.channelConnectionService,
    options.usageService,
  );
  // Routes 180–181 (feat-instagram-engage § 2): the stored mentions and the live tagged media.
  const instagramMentionService = new InstagramMentionService(
    new InstagramMentionRepository(),
    options.instagramAccountService,
    instagramMediaService,
  );
  // Routes 185–188 (feat-instagram-insights § 2): Meta's numbers from the stored snapshots and
  // stories. "DMs started from this post" reads sub-domain 1's day counts (IN5) through the port.
  const instagramInsightService = new InstagramInsightService(
    new InstagramInsightRepository(),
    options.instagramAccountService,
    options.channelAccountService,
    options.dmsStartedReader,
  );
  const instagramStoryInsightService = new InstagramStoryInsightService(
    new InstagramStoryInsightRepository(),
    instagramInsightService,
  );
  const instagramAccountErasureService = new InstagramAccountErasureService(
    options.instagramAccountService,
    instagramMediaService,
    // An organization delete stops the revoked accounts' lanes (CA8, R61).
    options.lanePort,
    // Meta's data deletion and the organization delete erase the account's conversations (I-D6).
    (channelAccount) =>
      options.conversationErasureService.eraseChannelAccountConversations(channelAccount),
  );
  const channelConnectionMetaCallbackService = new ChannelConnectionMetaCallbackService(
    options.channelConnectionRepository,
    options.channelConnectionTokenService,
    options.channelAccountService,
    instagramAccountErasureService,
    options.lanePort,
    // The unmatched id's team email (MC16, R53).
    channelConnectionMetaCallbackTeamAlert,
  );
  return {
    instagramMediaService,
    instagramMentionService,
    instagramInsightService,
    instagramStoryInsightService,
    instagramAccountErasureService,
    channelConnectionMetaCallbackService,
  };
}

/**
 * The Instagram webhook's services (routes-final § 5): the events service (route 62, the one write
 * path of the events table) and the receiver (Meta's routes 60–61).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only.
 */
function createInstagramWebhookServices({
  instagramAccountService,
  organizationService,
  instagramOutgoingMessageService,
  contactErasureSteps,
}: {
  instagramAccountService: InstagramAccountService;
  organizationService: OrganizationService;
  /** The own-echo lookup (WHQ1, P62) — sub-domain 6's message service (R19). */
  instagramOutgoingMessageService: InstagramOutgoingMessageService;
  /** The contact erase's steps — this sub-domain adds her erasure marker (WH6). */
  contactErasureSteps: Array<
    (input: Parameters<InstagramWebhookEventService['recordContactErasure']>[0]) => Promise<unknown>
  >;
}) {
  const instagramWebhookEventService = new InstagramWebhookEventService(
    new InstagramWebhookEventRepository(),
    organizationService,
  );
  // The receiver stores through the events service (WH1), then adds one intake job per kind group
  // that got events after each entry's commit — the rows stay `received` (WH5, S25). Our own
  // echoes are dropped by the message table's lookup (WHQ1, R19).
  const instagramWebhookService = new InstagramWebhookService(
    instagramAccountService,
    instagramWebhookEventService,
    enqueueInstagramWebhookIntake,
    instagramOutgoingMessageService.findOwnSentMessageIds,
  );
  // fix-dm-engine-hardening WH6: her erasure marker in the erase's commit — intake then skips her
  // events from before it (`erased`) instead of starting her afresh.
  contactErasureSteps.push((input) => instagramWebhookEventService.recordContactErasure(input));
  return { instagramWebhookEventService, instagramWebhookService };
}

/**
 * The contact sub-domain's services (routes-final § 3): the contact service and its tag events
 * (3.B, ROUTE row R11), with the erase and pause steps of § 3.10 — 3.B's tag-event delete first,
 * the run engine's erase pushed by the caller, 6's at its row; the bulk queue (R46) and intake's
 * queue (R38) join later. The automation filters resolve through the automation service, so
 * contacts never import it.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only, no side effects.
 * `cancelContactOpenRuns` is a closure because the run engine is built after the contact service.
 */
function createContactServices({
  organizationService,
  automationService,
  cancelContactOpenRuns,
  channelSendingPorts,
  runEventReader,
  broadcastRecipientService,
  conversationErasureService,
  linkClickCounter,
}: {
  organizationService: OrganizationService;
  automationService: AutomationService;
  /** The tracked links' batched count — routes 18–20's `counts.link_clicks` (BT3). */
  linkClickCounter: ContactLinkClickCounter;
  /** The team inbox's erase (feat-instagram-inbox CV11, R13): her conversation, notes and files. */
  conversationErasureService: InstagramConversationErasureService;
  cancelContactOpenRuns: ContactPauseStep;
  /** Broadcast recipients (7.C, R23): her waiting ones skipped at her erase and pause. */
  broadcastRecipientService: BroadcastRecipientService;
  /** The channels' sending ports (AU35): her messages' erase / pause steps and routes 24–26. */
  channelSendingPorts: ChannelSendingPorts;
  /** Her runs' history for route 24 (4.B) — a closure, the engine is built after. */
  runEventReader: ContactRunEventReader;
}): {
  contactService: ContactService;
  contactTagEventService: ContactTagEventService;
  contactTagService: ContactTagService;
  contactPropertyService: ContactPropertyService;
  contactErasureSteps: ContactErasureStep[];
} {
  // Tag events hand over to Instagram intake's `intake-tag-events` jobs after the tag commit (WC-4,
  // ROUTE row R38): `queued_at` is stamped in that commit.
  const contactTagEventService = new ContactTagEventService(new ContactTagEventRepository(), {
    intakeQueue: { enqueueContactTagEventIntake: enqueueInstagramTagEventIntake },
  });
  // The custom properties (feat-audience § 1.B, R7): their delete and option removal ask the one
  // condition language which saved segments and live broadcasts name them (CP8, CP9, AU-A16).
  const contactPropertyService = new ContactPropertyService(
    new ContactPropertyRepository(),
    organizationService,
    { usageReader: segmentConditionService },
  );
  const contactErasureSteps: ContactErasureStep[] = [
    (input) => contactTagEventService.deleteContactTagEvents(input),
    // Her team-inbox conversation, its messages, notes and copied files (feat-instagram-inbox CV11).
    (input) => conversationErasureService.eraseContactConversation(input),
    // Her comments keep their place but lose her text and name (feat-instagram-engage IC5).
    async ({ organizationId, contactId }) => {
      await new InstagramCommentRepository().eraseContactComments({ organizationId, contactId });
    },
    // Her mentions keep their place but lose her text and name (feat-instagram-engage IM5).
    async ({ organizationId, contactId }) => {
      await new InstagramMentionRepository().eraseContactMentions({ organizationId, contactId });
    },
    // Her waiting messages cancelled in the erase's commit (CT11, AC-5.12) — every channel's.
    async ({ organizationId, contactId }) => {
      for (const port of Object.values(channelSendingPorts)) {
        await port.cancelWaitingMessages({
          organizationId,
          by: 'contact',
          id: contactId,
          reason: 'contact_deleted',
        });
      }
    },
    // Her waiting broadcast recipients `skipped` · `contact_deleted` (7.C BCC9, plan §20.10).
    ({ organizationId, contactId }) =>
      broadcastRecipientService
        .skipContactWaitingRecipients({ organizationId, contactId, reason: 'contact_deleted' })
        .then(() => undefined),
  ];
  // Her waiting messages skipped with the pause's reason (`contact_excluded`, `opted_out`) in its
  // commit (CTC4, AC-5.8).
  const skipContactWaitingMessages: ContactPauseStep = async ({
    organizationId,
    contactId,
    reason,
    databaseHandle,
  }) => {
    for (const port of Object.values(channelSendingPorts)) {
      await port.skipWaitingMessages({
        databaseHandle,
        organizationId,
        by: 'contact',
        id: contactId,
        reason,
      });
    }
  };
  // The tag screen (feat-notifications-links-tags-and-inbox § 2): its jobs go through the contact
  // service (the port is read at call time, once both exist); the list reads its rows back.
  const contactTagService = new ContactTagService({
    repository: new ContactTagRepository(),
    organizationService,
    jobPort: () => contactService,
  });
  const contactService = new ContactService(
    new ContactRepository(),
    organizationService,
    contactErasureSteps,
    (input) => automationService.findAutomationIdForFilter(input),
    {
      pauseSteps: [
        cancelContactOpenRuns,
        skipContactWaitingMessages,
        // Her waiting broadcast recipients `skipped` with the pause's reason (plan §20.10).
        (input) =>
          broadcastRecipientService.skipContactWaitingRecipients(input).then(() => undefined),
      ],
      tagEventRecorder: contactTagEventService,
      tagCatalog: contactTagService,
      // Route 21's job (WC-36, S19 — R46).
      bulkActionQueue: contactBulkActionQueue,
      sendingPorts: channelSendingPorts,
      runEventReader,
      // The list's, the bulk count's and the bulk pieces' filter SQL (feat-audience CTC4, AU-A1).
      audienceFilter: segmentConditionService,
      // `assignee=me`: the caller's active membership — the inbox's lookup (feat-audience CT4, CB2).
      callerMembershipResolver: (input) =>
        new InstagramConversationRepository().findActiveMembershipIdOfUser(input),
      // The detail's `counts.messages_sent`: the inbox reader's count of the stored messages sent
      // to her (feat-audience CT10, AU-A9).
      messagesSentCounter: countContactMessagesSent,
      // Route 19's conversation summary (feat-instagram-inbox R7) — the inbox's reader (CTC12).
      conversationSummaryReader: (input) =>
        new InstagramConversationService(
          new InstagramConversationRepository(),
          organizationService,
        ).findContactSummary(input),
      // A new contact's day count (feat-instagram-insights AN1, WC-4).
      dayCounts: addAnalyticsDayCounts,
      // Route 1's "why did — or didn't — she get it" (feat-automation-health AO6).
      automationOutcomeReader: ({ organizationId, ...contact }) =>
        new AutomationOutcomeService().lookup({
          organizationId,
          target: { kind: 'contact', ...contact },
        }),
      // Route 2 of feat-never-silent: her recent traces (TR5).
      automationTraceReader: (input) => new AutomationTraceService().traceContact(input),
      // Her custom property values on the list, the detail and the PATCH (feat-audience CTC15).
      propertyValues: contactPropertyService,
      // `counts.link_clicks` (feat-notifications-links-tags-and-inbox BT3): one read per page.
      linkClickCounter,
    },
  );
  return {
    contactService,
    contactTagEventService,
    contactTagService,
    contactPropertyService,
    contactErasureSteps,
  };
}

/**
 * The automation, contact and run-engine services (feat-instagram-dm-sending routes-final § 3, § 4):
 * automations (routes 27–35, shared by every channel — R13) with their counts and reply pacing,
 * contacts (routes 18–23) and the run engine (4.B), with the two hooks that join them — the
 * automation delete's open-run cancel (AU16) and the contact erase's run copies (CT8).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only. The automations read
 * accounts and the one feature check through the channel account (AU34), files through the upload
 * domain's usable-file read (R12); the starter-question sync (R40) enqueues the account's
 * starter-question task; the channels' sending ports (R19–R20).
 */
function createAutomationServices({
  organizationService,
  channelAccountService,
  entitlementService,
  messageFilePort,
  channelSendingPorts,
  broadcastRecipientService,
  attachmentUploads,
  conversationErasureService,
  commentHidePorts,
  storedPosts,
  linkClickCounter,
}: {
  organizationService: OrganizationService;
  channelAccountService: ChannelAccountService;
  /** The tracked links' batched count for the contacts' `counts.link_clicks` (BT3). */
  linkClickCounter: ContactLinkClickCounter;
  /** The team inbox's erase (feat-instagram-inbox CV11, R13) — the contact erase's step. */
  conversationErasureService: InstagramConversationErasureService;
  entitlementService: ChannelAccountEntitlementService;
  messageFilePort: AutomationMessageFilePort | undefined;
  /** The message files' upload ahead of their sends (WC-32, R46). */
  attachmentUploads: AutomationAttachmentUploadPort;
  /** The channels' sending ports (AU35) — one record shared by the automations and the run engine. */
  channelSendingPorts: ChannelSendingPorts;
  /** Broadcast recipients (7.C, R23) — the contact erase and pause steps. */
  broadcastRecipientService: BroadcastRecipientService;
  /** The channels' comment inboxes (fix-instagram-automation-test-run AR6) — the run engine's hide. */
  commentHidePorts: ChannelCommentHidePorts;
  /** `from_post`'s picked-post time (feat-automation-triggers AT7) — the channel's stored posts. */
  storedPosts: AutomationStoredPostPort;
}) {
  // The automation delete's hook (AU16): every step registered here runs inside route 31's
  // transaction, after the soft delete, and answers how many open runs it cancelled. Sub-domain 4.B
  // registers `cancelAutomationOpenRuns` below, once the run engine is built.
  const automationOpenRunCancelSteps: AutomationOpenRunCancelStep[] = [];
  const automationCountService = new AutomationCountService(new AutomationCountRepository());
  const automationReplyStateService = new AutomationReplyStateService(
    new AutomationReplyStateRepository(),
  );
  const automationRepository = new AutomationRepository();
  // Past comments (4.C, R15): routes 38–39 and the automation object's open read; route 38 wakes
  // the account's read job (WC-41, R41 — Instagram's `automation-backfill-read` task) after commit.
  const automationBackfillService = new AutomationBackfillService(
    new AutomationBackfillRepository(),
    automationRepository,
    channelAccountService,
    organizationService,
    INSTAGRAM_PAST_COMMENT_READ_QUEUE,
  );
  const automationService = new AutomationService(
    automationRepository,
    automationCountService,
    automationReplyStateService,
    channelAccountService,
    entitlementService,
    organizationService,
    automationOpenRunCancelSteps,
    {
      messageFiles: messageFilePort,
      openBackfills: automationBackfillService,
      storedPosts,
      sendingPorts: channelSendingPorts,
      // WC-32's upload ahead of the sends (R46) — the channel's attachment service.
      attachmentUploads,
      // IA6, WC-31 (R40): the account's ice breakers rewritten after a starter automation's change.
      starterQuestionSync: {
        enqueueStarterQuestionSync: ({ organizationPublicId, channelAccountPublicId }) =>
          startInstagramAccountChainBestEffort({
            jobName: INSTAGRAM_STARTER_QUESTION_SYNC_JOB_NAME,
            organizationPublicId,
            channelAccountPublicId,
          }),
      },
    },
  );
  const {
    contactService,
    contactTagEventService,
    contactTagService,
    contactPropertyService,
    contactErasureSteps,
  } = createContactServices({
    organizationService,
    automationService,
    cancelContactOpenRuns: (input) => automationRunService.cancelContactOpenRuns(input),
    channelSendingPorts,
    runEventReader: (input) => automationRunService.listContactRunEvents(input),
    broadcastRecipientService,
    conversationErasureService,
    linkClickCounter,
  });
  // The run engine (sub-domain 4.B, R14): the intake calls its entry points; it saves every step
  // as a waiting message through the channel's sending port (AU35 — the shared record, filled per
  // channel by its sending sub-domain, Instagram's at R19–R20) and writes contacts through 3.
  const automationRunService = new AutomationRunService({
    channelAccountService,
    contactService,
    entitlementService,
    countService: automationCountService,
    replyStateService: automationReplyStateService,
    sendingPorts: channelSendingPorts,
    // Plan §27.15 rule 1 (R56): her run's end makes her "when her chat opens" recipient row.
    runEndedHook: (input) =>
      broadcastRecipientService.handleChatOpened({ ...input, isOwnerChatting: false }),
    // Taps, emails and phones on the account's day (feat-instagram-insights AN1, WC-4).
    dayCounts: addAnalyticsDayCounts,
    // fix-dm-engine-hardening AU3: her answer still waiting in Instagram's intake holds the 7-day expiry.
    inboundBacklogPorts: { instagram: instagramInboundBacklogPort },
    // fix-instagram-automation-test-run AR6: an automation's hide marks the comment hidden.
    commentHidePorts,
  });
  automationOpenRunCancelSteps.push((input) =>
    automationRunService.cancelAutomationOpenRuns(input),
  );
  contactErasureSteps.push((input) => automationRunService.eraseContactRunCopies(input));
  // Route 35's test (feat-never-silent N-D19): reads only; the stored comment through Instagram's
  // comment table, her limits through the contact service (AUC13 — the automation folder imports neither).
  const instagramCommentRepository = new InstagramCommentRepository();
  const automationTestService = new AutomationTestService({
    organizationService,
    channelAccountService,
    readComment: (input) => instagramCommentRepository.findAutomationTestFactsByPublicId(input),
    readContact: (input) => contactService.readAutomationTestContact(input),
  });
  return {
    contactErasureSteps,
    automationService,
    automationTestService,
    automationBackfillService,
    automationCountService,
    automationReplyStateService,
    contactService,
    contactTagEventService,
    contactTagService,
    contactPropertyService,
    automationRunService,
  };
}

/**
 * The sender's one read before a Meta call (§ 6, SN22, SN23) and Instagram's message files (§ 6.C,
 * SN20) — ROUTE row R20. Without the upload domain's file read (a unit test) every file reads as not
 * usable, so nothing is uploaded.
 */
function createSendAccessServices({
  instagramAccountService,
  sending,
  messageFilePort,
}: {
  instagramAccountService: InstagramAccountService;
  sending: ReturnType<typeof createInstagramSendingServices>;
  messageFilePort: InstagramAttachmentFilePort | undefined;
}) {
  const instagramSendAccessService = new InstagramSendAccessService({
    accountService: instagramAccountService,
    usageService: sending.channelConnectionUsageService,
  });
  const instagramAttachmentService = new InstagramAttachmentService({
    sendAccessService: instagramSendAccessService,
    filePort: messageFilePort ?? { findUsableMessageFile: async () => null },
    // WC-32's `attachment-upload` task (R46): go-live and a live file change upload ahead.
    uploadQueue: instagramAttachmentUploadQueue,
  });
  return {
    instagramSendAccessService,
    instagramAttachmentService,
    // Gate 1 and the claim (R42), shared by the send core and the Redis rebuild (R48).
    instagramSendGateService: new InstagramSendGateService({}),
  };
}

/**
 * One port per channel (AU35): Instagram's message service (R19) with its fast tickets after commit
 * (R44) and its slow / reply lanes' idle wake after commit (SN1), her `last_broadcast_at` in the result's commit (R45) and the failed-message retry (R46), and the broadcast recipients behind
 * the ports (§ 7.C, R23). The engine is built after, so
 * its calls are late-bound.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only, no side effects.
 */
function createChannelSendingServices(late: {
  automation: () => Pick<
    ReturnType<typeof createAutomationServices>,
    'automationRunService' | 'contactService'
  >;
  /** The team inbox's message writer (feat-instagram-inbox R8) — built after the senders. */
  conversationMessages: () => Pick<InstagramConversationMessageService, 'recordSentMessage'>;
  /** The lanes' idle-lane wake (fix-instagram-automation-test-run SN1) — built after the senders. */
  lanes: () => Pick<InstagramSendLaneService, 'markIdleLaneDue'>;
  /** The plan read of a broadcast recipient's version draw (feat-automation-messages M-D21). */
  entitlementService: ChannelAccountEntitlementService;
}): {
  instagramOutgoingMessageService: InstagramOutgoingMessageService;
  channelSendingPorts: ChannelSendingPorts;
  broadcastRecipientService: BroadcastRecipientService;
} {
  const instagramOutgoingMessageService = new InstagramOutgoingMessageService({
    recordRunMessageResult: (input) =>
      late.automation().automationRunService.recordMessageResult(input),
    recordBroadcastMessageResult: (input) => broadcastRecipientService.recordMessageResult(input),
    recordContactOpeningMessage: (input) =>
      late.automation().contactService.recordContactOpeningMessage(input),
    recordContactBroadcastSent: (input) =>
      late.automation().contactService.recordContactBroadcastSent(input),
    enqueueFastMessage: enqueueInstagramSendFastMessage,
    // A slow / reply save's idle lane marked due with its turn ticket, after the commit (SN1).
    markIdleLaneDue: (input) => late.lanes().markIdleLaneDue(input),
    // WC-42's `retry-failed` task (R46) and the retried runs reopened in its commit.
    retryQueue: instagramOutgoingMessageRetryQueue,
    reopenRetriedRuns: (input) => late.automation().automationRunService.reopenRetriedRuns(input),
    // A sent automation or broadcast DM into her conversation, in the result's commit (CVC2, K1).
    recordConversationMessage: (input) => late.conversationMessages().recordSentMessage(input),
    // An automation message's outcome on the account's day (feat-automation-health AO3).
    dayCounts: addAnalyticsDayCounts,
  });
  const channelSendingPorts: ChannelSendingPorts = { instagram: instagramOutgoingMessageService };
  const broadcastRecipientService = new BroadcastRecipientService({
    sendingPorts: channelSendingPorts,
    entitlementService: late.entitlementService,
    conditionService: segmentConditionService,
  });
  return { instagramOutgoingMessageService, channelSendingPorts, broadcastRecipientService };
}

/**
 * The send work of the Instagram tickets (§ 6 SNC3, SNC4, SNC7 — ROUTE row R42): the send core over
 * the gates, the message's result save, the send access, the attachments and the breaks, with the
 * slow, reply (R43), fast (R44) and broadcast (R45) lanes' rules and the down-stop probe (R48); the
 * task handlers already registered (the account jobs', R40) are kept and R46 / R52's
 * (`createAppTaskHandlers`) and intake's (R38's profile read, R39's missed-comment look, R41's
 * past-comments read and "next post" linking — {@link createInstagramIntakeTaskHandlers}) join them.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only.
 */
function createInstagramSendWork({
  container,
  messageFilePort,
}: {
  container: Omit<AppContainer, 'instagramSendWork' | 'instagramSendingWatchService'> & {
    instagramSendWork: InstagramSendWork;
  };
  /** The upload domain's usable-file read — the card pictures' links (feat-automation-messages AS5). */
  messageFilePort: InstagramAttachmentFilePort | undefined;
}): InstagramSendWork {
  const lanes = container.instagramSendLaneService;
  const messageService = container.instagramOutgoingMessageService;
  // One composer for every lane: the last-moment read, the card pictures by their links (AS5).
  // A4 TL4, TL5: owner URLs go through tracked links only while `LINK_REDIRECT_BASE_URL` is set.
  const linkRedirectBaseUrl = env.LINK_REDIRECT_BASE_URL;
  const composeService = new InstagramSendComposeService({
    filePort: messageFilePort,
    trackedLinks:
      linkRedirectBaseUrl === undefined
        ? undefined
        : { port: container.trackedLinkService, baseUrl: linkRedirectBaseUrl },
  });
  const sendCore = new InstagramSendCoreService({
    laneService: lanes,
    messageService: container.instagramOutgoingMessageService,
    gateService: container.instagramSendGateService,
    accessService: container.instagramSendAccessService,
    attachmentService: container.instagramAttachmentService,
    sendingStateService: container.sendingStateService,
    readMonthPeriod: (scope) => container.messageMonthCountService.readMonthPeriod(scope),
    breakPort: {
      markConnectionBroken: (input) =>
        container.channelConnectionService.markConnectionBroken(input),
      markAccountBroken: (input) => container.channelAccountService.markAccountBroken(input),
    },
    // A send's own access_off answer also stores `off` (feat-meta-connect-flow 3.10).
    messageAccessPort: new InstagramAccountExtensionService(new InstagramAccountRepository()),
    // feat-never-silent RG3: a 2534037 refusal records the account's routing fact.
    routingPort: new InstagramAccountExtensionService(new InstagramAccountRepository()),
    // The slow and reply lanes' own rules (R43), the fast lane's (R44) and the broadcast lane's (R45).
    laneRules: {
      broadcast: new InstagramBroadcastLaneRules({
        messageService,
        composeService,
      }),
      slow: new InstagramSlowLaneRules({
        messageService,
        composeService,
      }),
      fast: new InstagramFastLaneRules({
        messageService,
        composeService,
      }),
      reply: new InstagramReplyLaneRules({
        messageService,
        replyStateService: container.automationReplyStateService,
        canUseReplyLikePerson: async (target) =>
          (
            await container.channelAccountService.canChannelAccountUseFeature({
              ...target,
              feature: 'reply_like_person',
            })
          ).isAllowed,
        // change-flowdm-no-limits IS10: the line pick's own switch (Free rotates its lines too).
        canUseMultiplePublicReplyLines: async (target) =>
          (
            await container.channelAccountService.canChannelAccountUseFeature({
              ...target,
              feature: 'multiple_public_reply_lines',
            })
          ).isAllowed,
      }),
    },
    // R54 (plan §33.1): 5 refused texts in a row on one automation stop it and tell its owners.
    automationStopPort: {
      stopForRefusedText: (input) => container.automationService.stopForRefusedText(input),
    },
    // R48 (plan §33.5 rule 2): a down stop is tested by reading the account's own profile first.
    probeAccount: (input) =>
      probeInstagramAccountReadOnly({
        ...input,
        accessService: container.instagramSendAccessService,
      }),
  });
  const baseWork = container.instagramSendWork;
  return {
    ...baseWork,
    laneTurn: sendCore,
    fastMessage: sendCore,
    // The account jobs (R40) already in `baseWork`; ROUTE row R46's tasks (S19): the upload on
    // `instagram-tasks`, the database-heavy four on `instagram-database-tasks`; R52's plan change.
    taskHandlers: {
      ...baseWork.taskHandlers,
      ...createAppTaskHandlers(container),
      ...createInstagramIntakeTaskHandlers(container),
    },
  };
}

/**
 * Intake's tasks on the Meta-calling `instagram-tasks` (§ 5, S11, P93; WC-26, WC-41, WC-43): the
 * new contact's profile read (R38), one account's missed-comment look (R39), its daily insight
 * snapshot, a mention's text read again (change-instagram-ux-polish WC-4), an unconfirmed public
 * reply's settle read (WC-5), its past-comments read and its "my next post" linking (R41) — by job
 * name.
 *
 * @remarks
 * Notes: split out of {@link createInstagramSendWork} to keep it short; wiring only.
 */
function createInstagramIntakeTaskHandlers(
  container: Omit<AppContainer, 'instagramSendWork' | 'instagramSendingWatchService'>,
): InstagramSendWork['taskHandlers'] {
  return {
    [INSTAGRAM_CONTACT_PROFILE_READ_JOB_NAME]: createInstagramContactProfileReadTaskHandler({
      services: {
        instagramAccountService: container.instagramAccountService,
        contactService: container.contactService,
      },
    }),
    // One account's missed-comment look, the round or the full pass after an outage (WC-26, R39).
    [INSTAGRAM_MISSED_COMMENT_CHECK_JOB_NAME]: createInstagramMissedCommentCheckTaskHandler({
      services: {
        instagramAccountService: container.instagramAccountService,
        instagramSendAccessService: container.instagramSendAccessService,
        instagramAccountSettingsService: container.instagramAccountSettingsService,
        automationService: container.automationService,
        instagramMediaService: container.instagramMediaService,
        instagramWebhookEventService: container.instagramWebhookEventService,
      },
    }),
    // One account's daily insight snapshot (feat-instagram-insights WC-1, R8) — Meta's numbers of the
    // ended day, stored once.
    [INSTAGRAM_INSIGHT_SNAPSHOT_JOB_NAME]: createInstagramInsightSnapshotTaskHandler({
      services: {
        instagramSendAccessService: container.instagramSendAccessService,
        channelAccountService: container.channelAccountService,
        instagramInsightService: container.instagramInsightService,
        instagramMediaService: container.instagramMediaService,
        automationService: container.automationService,
      },
    }),
    // One mention's text read again (change-instagram-ux-polish WC-4, R3) — at most 3 tries.
    [INSTAGRAM_MENTION_TEXT_REREAD_JOB_NAME]: createInstagramMentionTextRereadTaskHandler({
      services: {
        instagramAccountService: container.instagramAccountService,
        instagramSendAccessService: container.instagramSendAccessService,
        channelAccountService: container.channelAccountService,
        contactService: container.contactService,
        instagramMentionService: container.instagramMentionService,
        instagramWebhookEventService: container.instagramWebhookEventService,
      },
    }),
    // One unconfirmed public reply read back (change-instagram-ux-polish WC-5, R4) — up to 3 reads.
    [INSTAGRAM_COMMENT_REPLY_SETTLE_JOB_NAME]: createInstagramCommentReplySettleTaskHandler({
      services: {
        instagramAccountService: container.instagramAccountService,
        instagramSendAccessService: container.instagramSendAccessService,
        breakPort: {
          markConnectionBroken: (input) =>
            container.channelConnectionService.markConnectionBroken(input),
        },
        instagramCommentService: container.instagramCommentService,
      },
    }),
    // One account's past-comments read (WC-41, R41) — the automation's read row, Instagram's reads.
    [INSTAGRAM_PAST_COMMENT_READ_JOB_NAME]: createInstagramPastCommentReadTaskHandler({
      services: {
        instagramSendAccessService: container.instagramSendAccessService,
        instagramAccountSettingsService: container.instagramAccountSettingsService,
        automationBackfillService: container.automationBackfillService,
        instagramWebhookEventService: container.instagramWebhookEventService,
      },
    }),
    // One account's "my next post" linking (WC-43, R41).
    [INSTAGRAM_NEXT_POST_LINKING_JOB_NAME]: createInstagramNextPostLinkingTaskHandler({
      services: {
        instagramSendAccessService: container.instagramSendAccessService,
        instagramMediaService: container.instagramMediaService,
        automationService: container.automationService,
      },
    }),
  };
}

/**
 * The container with its send work (R42) and the watches' service (§ 6 SN6, SNC5; WC-16, WC-22,
 * WC-24 — ROUTE row R48: the outage stop, the Live check and the waiting estimate).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only.
 */
function withSendWorkAndWatches({
  container,
  messageFilePort,
}: {
  container: Omit<AppContainer, 'instagramSendWork' | 'instagramSendingWatchService'> & {
    instagramSendWork: InstagramSendWork;
  };
  messageFilePort: InstagramAttachmentFilePort | undefined;
}): AppContainer {
  return {
    ...container,
    instagramSendWork: createInstagramSendWork({ container, messageFilePort }),
    instagramSendingWatchService: new InstagramSendingWatchService({
      sendingStateService: container.sendingStateService,
      accessService: container.instagramSendAccessService,
      messageService: container.instagramOutgoingMessageService,
      mediaService: container.instagramMediaService,
    }),
  };
}

/**
 * Route 12's channel account port (P42, CA11). The channel account service depends on the settings
 * service, so route 12 reaches it through this port; each call reads the service at request time,
 * after both are built. The save's one plan read goes through it too (P41, K2).
 */
function createSettingsChannelAccountPort(
  readChannelAccountService: () => ChannelAccountService,
): InstagramAccountSettingsChannelAccountPort {
  return {
    requireLiveInstagramAccount: (input) =>
      readChannelAccountService().requireLiveInstagramAccount(input),
    setAutomationEnabled: (input) => readChannelAccountService().setAutomationEnabled(input),
    readEntitlementSnapshot: (input) => readChannelAccountService().readEntitlementSnapshot(input),
    canChannelAccountUseFeature: (input) =>
      readChannelAccountService().canChannelAccountUseFeature(input),
  };
}

/**
 * The automation's stored-post port (feat-automation-triggers AT7, T-D18): a `from_post` save stores
 * the picked post's publish time from the account's stored posts — `null` when it is not stored.
 */
function createStoredPostPort(
  instagramMediaService: InstagramMediaService,
): AutomationStoredPostPort {
  return {
    readStoredPostPublishedAt: async ({ scope, organizationId, channelAccountId, mediaId }) =>
      (
        await instagramMediaService.findStoredMedia({
          scope,
          channelAccount: { organizationId, channelAccountId },
          instagramMediaId: mediaId,
        })
      )?.published_at ?? null,
  };
}

/** The connection's repository and its one token path (MC9) — shared by the account and connection services. */
function createConnectionToken() {
  const channelConnectionRepository = new ChannelConnectionRepository();
  const channelConnectionTokenService = new ChannelConnectionTokenService(
    new ChannelConnectionTokenRepository(),
    channelConnectionRepository,
  );
  return { channelConnectionRepository, channelConnectionTokenService };
}

/**
 * The account jobs on `instagram-tasks` (IA6, IAC3, ROUTE row R40): their late-wired parts, then their
 * handlers registered by job name beside the base work's (R37's `taskHandlers[jobName]`).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short; wiring only, no side effects.
 */
function createInstagramAccountTaskWork({
  sending,
  channelAccountService,
  automationService,
}: {
  sending: {
    instagramSendWork: InstagramSendWork;
    instagramSendLaneService: InstagramSendLaneService;
  };
  channelAccountService: ChannelAccountService;
  automationService: AutomationService;
}): { instagramSendWork: InstagramSendWork; instagramAccountTaskSlots: InstagramAccountTaskSlots } {
  const baseWork = sending.instagramSendWork;
  const instagramAccountTaskSlots: InstagramAccountTaskSlots = {
    noticeServices: null,
    // The full pass after a lost subscription field (WC-25 → WC-26): R39's look, on `instagram-tasks`.
    missedCommentPort: { lookForMissedComments },
  };
  const instagramSendWork: InstagramSendWork = {
    ...baseWork,
    taskHandlers: {
      ...baseWork.taskHandlers,
      ...buildInstagramAccountTaskHandlers({
        // The guarded break that also stops the account's lanes (CA4, SN5 — intake's path, P142).
        channelAccountService,
        // The extension's one writer (2.A.10) — stateless, so the jobs hold their own instance.
        extensionService: new InstagramAccountExtensionService(new InstagramAccountRepository()),
        starterQuestionSource: automationService,
        // The set-up probe's `access_off` stop (SN5, P354).
        sendLaneService: sending.instagramSendLaneService,
        readMissedCommentPort: () => instagramAccountTaskSlots.missedCommentPort,
        readNoticeServices: () => instagramAccountTaskSlots.noticeServices,
      }),
    },
  };
  return { instagramSendWork, instagramAccountTaskSlots };
}

/** The cross-domain services {@link createAppContainer} is given (its parameters). */
export interface AppContainerDependencies {
  organizationService: OrganizationService;
  /**
   * Billing's entitlement module — every app plan read: the switches, the limits and the plan state
   * (change-plan-gates AP1, K3).
   */
  entitlementService: ChannelAccountEntitlementService;
  /** Billing's trial port — a pick during a trial (MC7, BL7, ROUTE row R24). */
  trialPort: ChannelConnectionTrialPort;
  /**
   * Billing's quota-period read — the month count's period (fix-dm-engine-hardening R4). Absent:
   * the calendar month, as before.
   */
  quotaPeriodReader?: MessageQuotaPeriodReader | undefined;
  /**
   * The upload domain's usable-file read (`UploadService.findUsableMessageFile`, R12) — go-live's
   * file check (AU13 check 15) and the Instagram attachment (6.C, R20); absent in a unit test.
   */
  messageFilePort?:
    | (AutomationMessageFilePort & InstagramAttachmentFilePort & InstagramConversationFilePort)
    | undefined;
  /**
   * The upload domain's store of DM files the team inbox copies from Meta
   * (`UploadService.storeInboundMessageFile`, feat-instagram-inbox WC-6 — ROUTE row R11); absent in
   * a unit test (files stay on Meta's link).
   */
  inboundFilePort?: InstagramInboundFilePort | undefined;
  /**
   * The file store of the contact exports (feat-audience CE7 — ROUTE row R11); absent: the default
   * S3 adapter.
   */
  objectStorage?: ObjectStoragePort | undefined;
}

/**
 * The contact CSV export (feat-audience § 1.D, ROUTE row R11): its rows, the contacts' pages and
 * property values, the file store and the `contact-export` build on the shared database-task queue
 * (AU-A20).
 *
 * @remarks
 * Notes: wiring only, no side effects.
 */
function createContactExportServices({
  organizationService,
  automation,
  objectStorage,
}: {
  organizationService: OrganizationService;
  automation: Pick<AppContainer, 'contactService' | 'contactPropertyService'>;
  objectStorage: ObjectStoragePort | undefined;
}): Pick<AppContainer, 'contactExportService'> {
  return {
    contactExportService: new ContactExportService({
      contactExportRepository: new ContactExportRepository(),
      organizationService,
      contactService: automation.contactService,
      contactPropertyService: automation.contactPropertyService,
      objectStorage: objectStorage ?? getDefaultS3ObjectStorageAdapter(),
      exportQueue: contactExportQueue,
    }),
  };
}

/**
 * The team inbox's services (feat-instagram-inbox § 2): the conversations behind routes 155–162
 * (ROUTE row R7).
 */
function createInstagramConversationServices({
  organizationService,
  sending,
  sendAccess,
  channelConnectionService,
  channelAccountService,
  instagramAccountSettingsService,
  messageFilePort,
  inboundFilePort,
}: {
  organizationService: OrganizationService;
  sending: ReturnType<typeof createInstagramSendingServices>;
  sendAccess: ReturnType<typeof createSendAccessServices>;
  channelConnectionService: ChannelConnectionService;
  channelAccountService: ChannelAccountService;
  instagramAccountSettingsService: InstagramAccountSettingsService;
  messageFilePort: InstagramAttachmentFilePort | undefined;
  inboundFilePort: InstagramInboundFilePort | undefined;
}): Pick<
  AppContainer,
  | 'instagramConversationService'
  | 'instagramConversationMessageService'
  | 'instagramConversationNoteService'
  | 'savedReplyService'
  | 'instagramCommentService'
> {
  // The messages (R8): the thread, the direct team reply, reactions, typing and mark seen — the
  // send core's guards and breaks, no lane.
  const breakPort = {
    markConnectionBroken: (
      input: Parameters<ChannelConnectionService['markConnectionBroken']>[0],
    ) => channelConnectionService.markConnectionBroken(input),
    markAccountBroken: (input: Parameters<ChannelAccountService['markAccountBroken']>[0]) =>
      channelAccountService.markAccountBroken(input),
  };
  const instagramConversationMessageService = new InstagramConversationMessageService({
    organizationService,
    sendAccessService: sendAccess.instagramSendAccessService,
    laneService: sending.instagramSendLaneService,
    breakPort,
    attachmentService: sendAccess.instagramAttachmentService,
    filePort: messageFilePort ?? { findUsableMessageFile: async () => null },
    settingsService: instagramAccountSettingsService,
    inboundFilePort,
    // Replies, our sent DMs and team responses on the account's day (feat-instagram-insights AN1).
    dayCounts: addAnalyticsDayCounts,
    // A team reply refused with 2534037 records the routing fact (fix-loose-ends R2).
    routingPort: new InstagramAccountExtensionService(new InstagramAccountRepository()),
  });
  return {
    instagramConversationService: new InstagramConversationService(
      new InstagramConversationRepository(),
      organizationService,
      instagramConversationMessageService,
      // A release wakes her held DMs (fix-instagram-automation-test-run IA2, SN7).
      sending.instagramSendLaneService,
    ),
    instagramConversationMessageService,
    // The notes (R9): routes 167–169.
    instagramConversationNoteService: new InstagramConversationNoteService(organizationService),
    // The saved replies (§ 3, ROUTE row R10): routes 170–174.
    savedReplyService: new SavedReplyService(new SavedReplyRepository(), organizationService),
    // The comment inbox (feat-instagram-engage § 1, R3): routes 175–179 — the send core's guards
    // and breaks, no lane (IC3).
    instagramCommentService: new InstagramCommentService({
      organizationService,
      sendAccessService: sendAccess.instagramSendAccessService,
      breakPort,
    }),
  };
}

/**
 * The Instagram account services, the channel account and the connection (1B, R5; the connection's
 * accounts via 1B, its lanes via 6 — R18, a trial pick via billing — R24), wired in their order.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} to keep it short (fix-selection-and-debt R4); wiring
 * only, no side effects. The settings service reaches the channel account through a port called at
 * request time, after both are built.
 */
function createAccountAndConnectionServices({
  organizationService,
  entitlementService,
  trialPort,
  sending,
  channelConnectionRepository,
  channelConnectionTokenService,
}: {
  organizationService: OrganizationService;
  entitlementService: AppContainerDependencies['entitlementService'];
  trialPort: AppContainerDependencies['trialPort'];
  sending: ReturnType<typeof createInstagramSendingServices>;
  channelConnectionRepository: ChannelConnectionRepository;
  channelConnectionTokenService: ChannelConnectionTokenService;
}) {
  const {
    channelAccountRepository,
    instagramAccountExtensionService,
    instagramAccountSettingsService,
    instagramAccountService,
  } = createInstagramAccountServices({
    organizationService,
    channelConnectionTokenService,
    // The channel account service depends on the settings service, so route 12 reaches it through
    // this port; each call runs at request time, after both are built.
    settingsChannelAccountPort: createSettingsChannelAccountPort(() => channelAccountService),
    settingsLanePort: sending.instagramSendLaneService,
  });
  // The channel account (1B, R5): routes 6–10, the feature check, the connection's account port —
  // lanes through 6 (R18), the plan stop `plan_ended` (R24) — the month stops no account
  // (change-flowdm-no-limits CA1).
  const channelAccountService = new ChannelAccountService(
    channelAccountRepository,
    instagramAccountExtensionService,
    instagramAccountService,
    instagramAccountSettingsService,
    channelConnectionRepository,
    channelConnectionTokenService,
    organizationService,
    entitlementService,
    sending.instagramSendLaneService,
    new ChannelAccountPlanStopService(entitlementService),
  );
  // The connection: accounts via 1B (R5), lanes via 6 (R18), a trial pick via billing (R24).
  const channelConnectionService = createChannelConnectionService({
    channelConnectionRepository,
    channelConnectionTokenService,
    channelConnectionUsageService: sending.channelConnectionUsageService,
    channelAccountService,
    organizationService,
    entitlementService,
    lanePort: sending.instagramSendLaneService,
    trialPort,
  });
  return {
    instagramAccountExtensionService,
    instagramAccountSettingsService,
    instagramAccountService,
    channelAccountService,
    channelConnectionService,
    // Route 154 (feat-meta-connect-flow IG2): the probe now, its answer stored, the stop moved.
    instagramAccountMessageAccessService: new InstagramAccountMessageAccessService(
      instagramAccountService,
      instagramAccountExtensionService,
      sending.instagramSendLaneService,
      channelConnectionService,
      organizationService,
    ),
  };
}

/**
 * Routes 182–184 and the one-time fill (feat-instagram-insights § 1, WC-5); its day counts by post
 * are the insight sub-domain's "DMs started" (IN5).
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} (fix-selection-and-debt R4); wiring only.
 */
function createInstagramAnalyticsService(
  organizationService: OrganizationService,
): InstagramAnalyticsService {
  return new InstagramAnalyticsService(
    {
      analytics: new InstagramAnalyticsRepository(),
      channelAccounts: new ChannelAccountRepository(),
      automations: new AutomationRepository(),
      broadcasts: new BroadcastRepository(),
    },
    organizationService,
  );
}

/**
 * The health reads (feat-automation-health R2–R3, feat-never-silent route 4): the problem evaluation
 * (it reads the sending row's outage, § 2.10), one account's health and its support diagnostics.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} (fix-selection-and-debt R4); wiring only.
 */
function createHealthServices({
  organizationService,
  sending,
  instagramSendingService,
  channelConnectionTokenService,
  commentService,
}: {
  organizationService: OrganizationService;
  sending: ReturnType<typeof createInstagramSendingServices>;
  instagramSendingService: ConstructorParameters<
    typeof InstagramAccountHealthService
  >[0]['sendingService'];
  channelConnectionTokenService: ChannelConnectionTokenService;
  commentService: InstagramCommentService;
}) {
  const instagramAccountHealthService = new InstagramAccountHealthService({
    organizationService,
    sendingService: instagramSendingService,
    sendingStateService: sending.sendingStateService,
    tokenService: channelConnectionTokenService,
  });
  return {
    healthProblemService: new HealthProblemService({
      organizationService,
      sendingStateService: sending.sendingStateService,
    }),
    instagramAccountHealthService,
    // feat-never-silent route 4: route 5's object, the account funnel and route 1's trace, no text.
    instagramAccountDiagnosticsService: new InstagramAccountDiagnosticsService({
      organizationService,
      accountHealthService: instagramAccountHealthService,
      commentService,
    }),
  };
}

/**
 * The team inbox's erase (feat-instagram-inbox CV11, R13): the contact erase's step and an account's
 * erase share it; the copied files are tombstoned through the upload domain.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} (fix-selection-and-debt R4); without the upload
 * domain's port (a unit test) nothing is tombstoned.
 */
function createConversationErasureService(
  messageFilePort: AppContainerDependencies['messageFilePort'],
): InstagramConversationErasureService {
  return new InstagramConversationErasureService(
    (input) => messageFilePort?.tombstoneInstagramInboundFiles(input) ?? Promise.resolve(0),
  );
}

/**
 * The sender's one read before a Meta call with its files (R20), then the team inbox's services
 * (feat-instagram-inbox § 2) built on it.
 *
 * @remarks
 * Notes: split out of {@link createAppContainer} (fix-selection-and-debt R4); wiring only.
 */
function createInboxServices({
  organizationService,
  sending,
  instagramAccountService,
  channelConnection,
  instagramAccountSettingsService,
  files,
}: {
  organizationService: OrganizationService;
  sending: ReturnType<typeof createInstagramSendingServices>;
  instagramAccountService: InstagramAccountService;
  channelConnection: {
    channelConnectionService: Parameters<
      typeof createInstagramConversationServices
    >[0]['channelConnectionService'];
    channelAccountService: ChannelAccountService;
  };
  instagramAccountSettingsService: Parameters<
    typeof createInstagramConversationServices
  >[0]['instagramAccountSettingsService'];
  files: {
    messageFilePort: AppContainerDependencies['messageFilePort'];
    inboundFilePort: AppContainerDependencies['inboundFilePort'];
  };
}) {
  const sendAccess = createSendAccessServices({
    instagramAccountService,
    sending,
    messageFilePort: files.messageFilePort,
  });
  const conversations = createInstagramConversationServices({
    organizationService,
    sending,
    sendAccess,
    ...channelConnection,
    instagramAccountSettingsService,
    ...files,
  });
  return { sendAccess, conversations };
}

/**
 * Builds the app domain container — the one place its sub-domains' repositories and services
 * are wired, with cross-domain services passed in as parameters (the organization service: the
 * team check, user id resolution; billing's entitlement module: every plan switch and limit; billing's trial
 * port: a pick during a trial).
 *
 * @remarks
 * The channel account (1B, R5) is also billing's accounts port (R24); its plan-stop port answers
 * `plan_ended` (R24) or none — the month count is no plan stop (change-flowdm-no-limits CA1). The
 * connection reaches accounts through the channel account (P111 → R5), records a trial pick through
 * billing's trial port (R24), and both reach lanes through sub-domain 6's lane service (R18).
 */
export function createAppContainer({
  organizationService,
  entitlementService,
  trialPort,
  messageFilePort,
  inboundFilePort,
  quotaPeriodReader,
  objectStorage,
}: AppContainerDependencies): AppContainer {
  const conversationErasureService = createConversationErasureService(messageFilePort);
  const { instagramOutgoingMessageService, channelSendingPorts, broadcastRecipientService } =
    createChannelSendingServices({
      automation: () => automation,
      conversationMessages: () => conversations.instagramConversationMessageService,
      lanes: () => sending.instagramSendLaneService,
      entitlementService,
    });
  const { channelConnectionRepository, channelConnectionTokenService } = createConnectionToken();
  const sending = createInstagramSendingServices({ quotaPeriodReader });
  const {
    instagramAccountSettingsService,
    instagramAccountService,
    channelAccountService,
    channelConnectionService,
    instagramAccountMessageAccessService,
  } = createAccountAndConnectionServices({
    organizationService,
    entitlementService,
    trialPort,
    sending,
    channelConnectionRepository,
    channelConnectionTokenService,
  });
  const instagramSendingService = createInstagramSendingStatusService({
    organizationService,
    channelAccountService,
    entitlementService,
    sending,
    instagramOutgoingMessageService,
  });
  const instagramAnalyticsService = createInstagramAnalyticsService(organizationService);
  const mediaAndErasure = createInstagramMediaAndErasureServices({
    conversationErasureService,
    dmsStartedReader: instagramAnalyticsService,
    instagramAccountService,
    channelConnectionService,
    channelConnectionRepository,
    channelConnectionTokenService,
    channelAccountService,
    lanePort: sending.instagramSendLaneService,
    usageService: sending.channelConnectionUsageService,
  });
  // The team inbox (feat-instagram-inbox § 2): conversations, their messages and the direct calls.
  const { sendAccess, conversations } = createInboxServices({
    organizationService,
    sending,
    instagramAccountService,
    channelConnection: { channelConnectionService, channelAccountService },
    instagramAccountSettingsService,
    files: { messageFilePort, inboundFilePort },
  });
  // The automations, their runs and the contacts (§ 3, § 5).
  const { contactErasureSteps, ...automation } = createAutomationServices({
    conversationErasureService,
    attachmentUploads: sendAccess.instagramAttachmentService,
    organizationService,
    channelAccountService,
    entitlementService,
    messageFilePort,
    channelSendingPorts,
    broadcastRecipientService,
    commentHidePorts: { instagram: conversations.instagramCommentService },
    storedPosts: createStoredPostPort(mediaAndErasure.instagramMediaService),
    linkClickCounter: (input) => sending.trackedLinkService.countContactLinkClicks(input),
  });
  const { instagramWebhookEventService, instagramWebhookService } = createInstagramWebhookServices({
    instagramAccountService,
    organizationService,
    instagramOutgoingMessageService,
    contactErasureSteps,
  });
  const container = {
    ...sending,
    ...createInstagramAccountTaskWork({
      sending,
      channelAccountService,
      automationService: automation.automationService,
    }),
    channelConnectionService,
    channelConnectionTokenService,
    channelAccountService,
    instagramAccountService,
    instagramAccountSettingsService,
    ...mediaAndErasure,
    instagramAccountMessageAccessService,
    ...automation,
    ...createContactExportServices({ organizationService, automation, objectStorage }),
    instagramWebhookEventService,
    instagramWebhookService,
    channelSendingPorts,
    instagramSendingService,
    ...createBroadcastServices({
      organizationService,
      channelAccountService,
      messageFilePort,
    }),
    broadcastRecipientService,
    instagramOutgoingMessageService,
    ...sendAccess,
    ...conversations,
    instagramAnalyticsService,
    ...createHealthServices({
      organizationService,
      sending,
      instagramSendingService,
      channelConnectionTokenService,
      commentService: conversations.instagramCommentService,
    }),
  };
  // WC-38 (ROUTE row R52): billing's plan-state change → the plan-change task, in both processes.
  registerInstagramPlanChangeEventHandlers();
  return withSendWorkAndWatches({ container, messageFilePort });
}

/**
 * Fastify plugin step that decorates the application with the app domain container. Called by
 * `domainContainersPlugin` after the domains it reads (tenancy, and audit through the request).
 */
export function registerAppContainer(application: FastifyInstance): void {
  const { organizationService } = application.tenancyDomain;
  application.decorate(
    'appDomain',
    createAppContainer({
      organizationService,
      entitlementService: application.billingDomain.entitlementService,
      quotaPeriodReader: application.billingDomain.subscriptionService,
      trialPort: application.billingDomain.subscriptionTrialService,
      messageFilePort: application.uploadDomain.uploadService,
      inboundFilePort: application.uploadDomain.uploadService,
      objectStorage: getDefaultS3ObjectStorageAdapter(),
    }),
  );
}
