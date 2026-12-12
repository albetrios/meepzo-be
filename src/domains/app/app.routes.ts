import type { FastifyPluginAsync } from 'fastify';
import { channelConnectionRoutes } from './sub-domains/channel-connection/channel-connection.routes.js';
import { channelAccountRoutes } from './sub-domains/channel-account/channel-account.routes.js';
import { instagramAccountSettingsRoutes } from './sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.routes.js';
import { instagramMediaRoutes } from './sub-domains/instagram-account/instagram-media/instagram-media.routes.js';
import { instagramCommentRoutes } from './sub-domains/instagram-account/instagram-comment/instagram-comment.routes.js';
import { instagramMentionRoutes } from './sub-domains/instagram-account/instagram-mention/instagram-mention.routes.js';
import { instagramAnalyticsRoutes } from './sub-domains/instagram-analytics/instagram-analytics.routes.js';
import { healthProblemRoutes } from './sub-domains/health-problem/health-problem.routes.js';
import { instagramAccountHealthRoutes } from './sub-domains/instagram-account/instagram-account-health/instagram-account-health.routes.js';
import { instagramInsightRoutes } from './sub-domains/instagram-account/instagram-insight/instagram-insight.routes.js';
import { instagramStoryInsightRoutes } from './sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.routes.js';
import { channelConnectionMetaCallbackRoutes } from './sub-domains/channel-connection/channel-connection-meta-callback.routes.js';
import { contactPropertyRoutes } from './sub-domains/contact/contact-property/contact-property.routes.js';
import { contactExportRoutes } from './sub-domains/contact/contact-export/contact-export.routes.js';
import { contactRoutes } from './sub-domains/contact/contact.routes.js';
import { contactTagRoutes } from './sub-domains/contact/contact-tag/contact-tag.routes.js';
import { instagramWebhookRoutes } from './sub-domains/instagram-webhook/instagram-webhook.routes.js';
import { automationRoutes } from './sub-domains/automation/automation.routes.js';
import { broadcastRoutes } from './sub-domains/broadcast/broadcast.routes.js';
import { broadcastSegmentRoutes } from './sub-domains/broadcast/broadcast-segment/broadcast-segment.routes.js';
import { instagramConversationRoutes } from './sub-domains/instagram-conversation/instagram-conversation.routes.js';
import { instagramConversationMessageRoutes } from './sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.routes.js';
import { instagramConversationNoteRoutes } from './sub-domains/instagram-conversation/instagram-conversation-note/instagram-conversation-note.routes.js';
import { savedReplyRoutes } from './sub-domains/saved-reply/saved-reply.routes.js';
import { trackedLinkRoutes } from './sub-domains/tracked-link/tracked-link.routes.js';
import { automationBackfillRoutes } from './sub-domains/automation/automation-backfill/automation-backfill.routes.js';
import { instagramSendingRoutes } from './sub-domains/instagram-sending/instagram-sending.routes.js';
import { instagramAccountRoutes } from '@/domains/app/sub-domains/instagram-account/instagram-account.routes.js';

/**
 * Top-level app domain plugin, mounted by `src/routes.ts` under `/api/v1/app`. It registers the
 * sub-domain route trees, each reading its services from `app.appDomain`: the channel connection
 * (`/social/channel-connections/…` — start, callback, reconnect, pick, list, one, disconnect
 * business) and Meta's two PUBLIC callbacks with it (`/social/channel-connections/{provider}/deauthorize`,
 * `…/data-deletion` — form-encoded, in their own encapsulated plugin so their body parser reaches no
 * other route), the channel account (`/social/channel-accounts/…` — list, one, disconnect, pause,
 * resume, choose active accounts), the Instagram account's settings
 * (`/social/instagram/accounts/{channel_account_id}/settings`), its sending status
 * (`/social/instagram/accounts/{channel_account_id}/sending-status`) and the organization's DM meter
 * (`/usage`) — the sending sub-domain's two reads — its post and story pickers
 * (`/social/instagram/accounts/{channel_account_id}/media`, `…/stories`), contacts (`/contacts`),
 * their custom properties (`/contact-properties`) and CSV exports (`/contact-exports`), the
 * Instagram webhook (Meta's `/social/channel-connections/meta/webhooks/instagram` and the team's
 * `/social/instagram/webhook-events`), automations (`/automations`) and their past-comments reads
 * (`/automations/{automation_id}/backfills`), broadcasts (`/broadcasts`) and segments (`/segments`).
 *
 * @remarks
 * The read-only plan guard is not built here: the automation go-live and the broadcast send
 * declare `read_only` in their `config.planGate`, and the one route hook in `src/routes.ts` puts
 * the entitlement module's guard first on them (change-plan-gates RG3).
 */
export const appRoutesPlugin: FastifyPluginAsync = async (app) => {
  const { appDomain } = app;
  await app.register(channelConnectionRoutes(appDomain.channelConnectionService));
  await app.register(
    channelConnectionMetaCallbackRoutes(appDomain.channelConnectionMetaCallbackService),
  );
  await app.register(channelAccountRoutes(appDomain.channelAccountService));
  await app.register(instagramAccountSettingsRoutes(appDomain.instagramAccountSettingsService));
  await app.register(instagramAccountRoutes(appDomain.instagramAccountMessageAccessService));
  await app.register(instagramMediaRoutes(appDomain.instagramMediaService));
  await app.register(instagramCommentRoutes(appDomain.instagramCommentService));
  await app.register(instagramMentionRoutes(appDomain.instagramMentionService));
  await app.register(instagramAnalyticsRoutes(appDomain.instagramAnalyticsService));
  await app.register(healthProblemRoutes(appDomain.healthProblemService));
  await app.register(
    instagramAccountHealthRoutes({
      service: appDomain.instagramAccountHealthService,
      diagnosticsService: appDomain.instagramAccountDiagnosticsService,
    }),
  );
  await app.register(instagramInsightRoutes(appDomain.instagramInsightService));
  await app.register(instagramStoryInsightRoutes(appDomain.instagramStoryInsightService));
  await app.register(instagramSendingRoutes(appDomain.instagramSendingService));
  await app.register(contactRoutes(appDomain.contactService));
  await app.register(contactTagRoutes(appDomain.contactTagService));
  await app.register(contactPropertyRoutes(appDomain.contactPropertyService));
  await app.register(contactExportRoutes(appDomain.contactExportService));
  await app.register(
    automationRoutes({
      automationService: appDomain.automationService,
      automationTestService: appDomain.automationTestService,
    }),
  );
  await app.register(broadcastRoutes({ broadcastService: appDomain.broadcastService }));
  await app.register(broadcastSegmentRoutes(appDomain.broadcastSegmentService));
  await app.register(instagramConversationRoutes(appDomain.instagramConversationService));
  await app.register(
    instagramConversationMessageRoutes(appDomain.instagramConversationMessageService),
  );
  await app.register(instagramConversationNoteRoutes(appDomain.instagramConversationNoteService));
  await app.register(savedReplyRoutes(appDomain.savedReplyService));
  await app.register(automationBackfillRoutes(appDomain.automationBackfillService));
  await app.register(
    instagramWebhookRoutes({
      instagramWebhookService: appDomain.instagramWebhookService,
      instagramWebhookEventService: appDomain.instagramWebhookEventService,
    }),
  );
};

/**
 * Registers the app domain's one route outside `/api/v1`: the public tracked-link redirect
 * `GET /l/{tracked_link_code}` (feat-notifications-links-tags-and-inbox TL3), mounted at the server
 * root by `src/routes.ts` so a sent link stays short.
 *
 * @remarks
 * Public — the code is the capability; see {@link trackedLinkRoutes}.
 */
export const appRootRoutesPlugin: FastifyPluginAsync = async (app) => {
  await app.register(trackedLinkRoutes(app.appDomain.trackedLinkService));
};
