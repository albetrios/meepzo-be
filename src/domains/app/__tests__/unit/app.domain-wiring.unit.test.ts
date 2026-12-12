import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { describe, expect, it, vi } from 'vitest';
import { createAppContainer, registerAppContainer } from '@/domains/app/app.container.js';
import { appRoutesPlugin } from '@/domains/app/app.routes.js';
import { appSeedModule } from '@/domains/app/seed/index.js';
import { AutomationService } from '@/domains/app/sub-domains/automation/automation.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { ContactExportService } from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import { InstagramAccountErasureService } from '@/domains/app/sub-domains/instagram-account/instagram-account-erasure.service.js';
import { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import { InstagramAccountSettingsService } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import { InstagramInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.service.js';
import { InstagramStoryInsightService } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-story-insight/instagram-story-insight.service.js';
import { ChannelConnectionMetaCallbackService } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta-callback.service.js';
import { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import { InstagramWebhookService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.service.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { SeedContext } from '@/scripts/seed/seed-contract.js';
import { createSeedRegistry } from '@/scripts/seed/seed-registry.js';
import {
  buildPublicApiPrefix,
  PUBLIC_API_VERSION_SEGMENT_V1,
} from '@/shared/utils/http/api-versioning.util.js';

const APP_PREFIX = `${buildPublicApiPrefix(PUBLIC_API_VERSION_SEGMENT_V1)}/app`;

/**
 * The `app` domain wiring (launch-2026-11-20-ujai, ROUTE R1 IAC1, R3, R4, R5, R6, R8, R9, R12,
 * R13): the container holds the Instagram account sub-domain's services, the contact service, the
 * automation service, the Instagram webhook events service and the webhook receiver, the routes
 * plugin registers routes 1–18 under `/api/v1/app`, and the seed module is wired; the run engine
 * joins later.
 */
describe('app domain wiring', () => {
  const organizationService = {} as OrganizationService;
  const entitlementService = { resolve: vi.fn() };
  const trialPort = { assertAccountsMayTrial: vi.fn(), recordTrialAccounts: vi.fn() };

  it('registerAppContainer decorates appDomain with the Instagram account, contact, automation, run engine and webhook services', async () => {
    const application = Fastify();
    application.decorate('tenancyDomain', { organizationService } as never);
    application.decorate('billingDomain', {
      entitlementService,
      subscriptionTrialService: trialPort,
    } as never);
    // The automation go-live's file check reads the upload domain's usable-file read (R13, R12).
    application.decorate('uploadDomain', {
      uploadService: { findUsableMessageFile: vi.fn() },
    } as never);
    registerAppContainer(application);

    expect(Object.keys(application.appDomain).sort()).toEqual([
      'automationBackfillService',
      'automationCountService',
      'automationReplyStateService',
      'automationRunService',
      'automationService',
      'automationTestService',
      'broadcastRecipientService',
      'broadcastSegmentService',
      'broadcastService',
      'channelAccountService',
      'channelConnectionMetaCallbackService',
      'channelConnectionService',
      'channelConnectionTokenService',
      'channelConnectionUsageService',
      'channelSendingPorts',
      'contactExportService',
      'contactPropertyService',
      'contactService',
      'contactTagEventService',
      'contactTagService',
      'healthProblemService',
      'instagramAccountDiagnosticsService',
      'instagramAccountErasureService',
      'instagramAccountHealthService',
      'instagramAccountMessageAccessService',
      'instagramAccountService',
      'instagramAccountSettingsService',
      'instagramAccountTaskSlots',
      'instagramAnalyticsService',
      'instagramAttachmentService',
      'instagramCommentService',
      'instagramConversationMessageService',
      'instagramConversationNoteService',
      'instagramConversationService',
      'instagramInsightService',
      'instagramMediaService',
      'instagramMentionService',
      'instagramOutgoingMessageService',
      'instagramSendAccessService',
      'instagramSendGateService',
      'instagramSendLaneService',
      'instagramSendWork',
      'instagramSendingService',
      'instagramSendingWatchService',
      'instagramStoryInsightService',
      'instagramWebhookEventService',
      'instagramWebhookService',
      'messageMonthCountService',
      'savedReplyService',
      'sendingStateService',
      'trackedLinkService',
    ]);
    expect(application.appDomain.instagramAccountService).toBeInstanceOf(InstagramAccountService);
    expect(application.appDomain.contactService).toBeInstanceOf(ContactService);
    expect(application.appDomain.automationService).toBeInstanceOf(AutomationService);
    expect(application.appDomain.automationRunService).toBeInstanceOf(AutomationRunService);
    // Intake's new-contact profile read is a task (S11, ROUTE row R38).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toContain(
      'contact-profile',
    );
    // The past-comments read and the "next post" linking are tasks too (WC-41, WC-43, ROUTE row R41).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toEqual(
      expect.arrayContaining(['automation-backfill-read', 'next-post-linking']),
    );
    // The past-comments read and the "next post" linking are tasks too (WC-41, WC-43, ROUTE row R41).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toEqual(
      expect.arrayContaining(['automation-backfill-read', 'next-post-linking']),
    );
    // A mention's text read again is a task (change-instagram-ux-polish WC-4, R3).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toContain(
      'mention-text-reread',
    );
    // An unconfirmed public reply's settle read is a task (change-instagram-ux-polish WC-5, R4).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toContain(
      'comment-reply-settle',
    );
    // The one-time analytics fill is a database task (feat-instagram-insights WC-5).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toContain(
      'instagram-analytics-fill',
    );
    // The contact CSV export's build is a database task (feat-audience WC-5, ROUTE row R11).
    expect(Object.keys(application.appDomain.instagramSendWork.taskHandlers)).toContain(
      'contact-export',
    );
    expect(application.appDomain.contactExportService).toBeInstanceOf(ContactExportService);
    // Instagram's sending port is its message service (AU35, ROUTE row R19).
    expect(application.appDomain.channelSendingPorts.instagram).toBe(
      application.appDomain.instagramOutgoingMessageService,
    );
    expect(application.appDomain.instagramWebhookEventService).toBeInstanceOf(
      InstagramWebhookEventService,
    );
    expect(application.appDomain.instagramWebhookService).toBeInstanceOf(InstagramWebhookService);
    expect(
      createAppContainer({ organizationService, entitlementService, trialPort })
        .instagramAccountSettingsService,
    ).toBeInstanceOf(InstagramAccountSettingsService);
    expect(application.appDomain.instagramMediaService).toBeInstanceOf(InstagramMediaService);
    expect(application.appDomain.instagramMentionService).toBeInstanceOf(InstagramMentionService);
    expect(application.appDomain.instagramInsightService).toBeInstanceOf(InstagramInsightService);
    expect(application.appDomain.instagramStoryInsightService).toBeInstanceOf(
      InstagramStoryInsightService,
    );
    // Tenancy's organization delete calls it through its offboarding port (D54).
    expect(application.appDomain.instagramAccountErasureService).toBeInstanceOf(
      InstagramAccountErasureService,
    );
    expect(application.appDomain.channelConnectionMetaCallbackService).toBeInstanceOf(
      ChannelConnectionMetaCallbackService,
    );
    await application.close();
  });

  it('the routes plugin mounts the Instagram account, contact, automation and webhook routes under /api/v1/app', async () => {
    const application = Fastify();
    application.setValidatorCompiler(validatorCompiler);
    application.setSerializerCompiler(serializerCompiler);
    application.decorate('authenticate', async () => undefined);
    application.decorate(
      'appDomain',
      createAppContainer({ organizationService, entitlementService, trialPort }),
    );
    const registeredRoutes: string[] = [];
    application.addHook('onRoute', (route) => {
      if (route.method !== 'HEAD') registeredRoutes.push(`${String(route.method)} ${route.url}`);
    });

    await application.register(appRoutesPlugin, { prefix: APP_PREFIX });
    await application.ready();

    expect(registeredRoutes.sort()).toEqual([
      `DELETE ${APP_PREFIX}/automations/:automation_id`,
      `DELETE ${APP_PREFIX}/broadcasts/:broadcast_id`,
      `DELETE ${APP_PREFIX}/contact-properties/:contact_property_id`,
      `DELETE ${APP_PREFIX}/contact-tags/:contact_tag_id`,
      `DELETE ${APP_PREFIX}/contacts/:contact_id`,
      `DELETE ${APP_PREFIX}/saved-replies/:saved_reply_id`,
      `DELETE ${APP_PREFIX}/segments/:segment_id`,
      `DELETE ${APP_PREFIX}/social/channel-accounts/:channel_account_id`,
      `DELETE ${APP_PREFIX}/social/channel-connections/:channel_connection_id`,
      `DELETE ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id`,
      `DELETE ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id`,
      `GET ${APP_PREFIX}/analytics/automations/:automation_id`,
      `GET ${APP_PREFIX}/analytics/broadcasts/:broadcast_id`,
      `GET ${APP_PREFIX}/analytics/channel-accounts/:channel_account_id`,
      `GET ${APP_PREFIX}/automations`,
      `GET ${APP_PREFIX}/automations/:automation_id`,
      `GET ${APP_PREFIX}/automations/:automation_id/backfills/:automation_backfill_id`,
      `GET ${APP_PREFIX}/automations/:automation_id/failed-messages/summary`,
      `GET ${APP_PREFIX}/automations/:automation_id/health`,
      `GET ${APP_PREFIX}/broadcasts`,
      `GET ${APP_PREFIX}/broadcasts/:broadcast_id`,
      `GET ${APP_PREFIX}/contact-exports/:contact_export_id`,
      `GET ${APP_PREFIX}/contact-properties`,
      `GET ${APP_PREFIX}/contact-properties/:contact_property_id`,
      `GET ${APP_PREFIX}/contact-tags`,
      `GET ${APP_PREFIX}/contacts`,
      `GET ${APP_PREFIX}/contacts/:contact_id`,
      `GET ${APP_PREFIX}/contacts/:contact_id/activity`,
      `GET ${APP_PREFIX}/contacts/:contact_id/automation-outcomes`,
      `GET ${APP_PREFIX}/contacts/:contact_id/failed-messages/summary`,
      `GET ${APP_PREFIX}/contacts/:contact_id/trace`,
      `GET ${APP_PREFIX}/health/problems`,
      `GET ${APP_PREFIX}/saved-replies`,
      `GET ${APP_PREFIX}/saved-replies/:saved_reply_id`,
      `GET ${APP_PREFIX}/segments`,
      `GET ${APP_PREFIX}/segments/:segment_id`,
      `GET ${APP_PREFIX}/social/channel-accounts`,
      `GET ${APP_PREFIX}/social/channel-accounts/:channel_account_id`,
      `GET ${APP_PREFIX}/social/channel-accounts/:channel_account_id/capabilities`,
      `GET ${APP_PREFIX}/social/channel-connections`,
      `GET ${APP_PREFIX}/social/channel-connections/:channel_connection_id`,
      `GET ${APP_PREFIX}/social/channel-connections/:channel_connection_id/ad-accounts`,
      `GET ${APP_PREFIX}/social/channel-connections/:channel_connection_id/ads`,
      `GET ${APP_PREFIX}/social/channel-connections/:channel_connection_id/shared-assets`,
      `GET ${APP_PREFIX}/social/channel-connections/:provider/connect-options`,
      `GET ${APP_PREFIX}/social/channel-connections/meta/webhooks/instagram`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/collaborative-media`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/automation-outcomes`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/trace`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/diagnostics`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/health`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/insights`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/insights/media`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/insights/stories`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/media`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/mentions`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/sending-status`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/stories`,
      `GET ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/tagged-media`,
      `GET ${APP_PREFIX}/social/instagram/conversations`,
      `GET ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id`,
      `GET ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/messages`,
      `GET ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/notes`,
      `GET ${APP_PREFIX}/social/instagram/conversations/changes`,
      `GET ${APP_PREFIX}/social/instagram/conversations/counts`,
      `GET ${APP_PREFIX}/social/instagram/webhook-events`,
      `GET ${APP_PREFIX}/usage`,
      `PATCH ${APP_PREFIX}/automations/:automation_id`,
      `PATCH ${APP_PREFIX}/broadcasts/:broadcast_id`,
      `PATCH ${APP_PREFIX}/contact-properties/:contact_property_id`,
      `PATCH ${APP_PREFIX}/contact-tags/:contact_tag_id`,
      `PATCH ${APP_PREFIX}/contacts/:contact_id`,
      `PATCH ${APP_PREFIX}/saved-replies/:saved_reply_id`,
      `PATCH ${APP_PREFIX}/segments/:segment_id`,
      `PATCH ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/settings`,
      `PATCH ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id`,
      `POST ${APP_PREFIX}/automations`,
      `POST ${APP_PREFIX}/automations/:automation_id/backfills`,
      `POST ${APP_PREFIX}/automations/:automation_id/duplicate`,
      `POST ${APP_PREFIX}/automations/:automation_id/failed-messages/retry`,
      `POST ${APP_PREFIX}/automations/:automation_id/go-live`,
      `POST ${APP_PREFIX}/automations/:automation_id/keyword-test`,
      `POST ${APP_PREFIX}/automations/:automation_id/pause`,
      `POST ${APP_PREFIX}/automations/:automation_id/restore`,
      `POST ${APP_PREFIX}/automations/keyword-test`,
      `POST ${APP_PREFIX}/broadcasts`,
      `POST ${APP_PREFIX}/broadcasts/:broadcast_id/cancel`,
      `POST ${APP_PREFIX}/broadcasts/:broadcast_id/send`,
      `POST ${APP_PREFIX}/contact-exports`,
      `POST ${APP_PREFIX}/contact-properties`,
      `POST ${APP_PREFIX}/contact-tags/merge`,
      `POST ${APP_PREFIX}/contacts/:contact_id/failed-messages/retry`,
      `POST ${APP_PREFIX}/contacts/bulk-actions`,
      `POST ${APP_PREFIX}/contacts/bulk-deletions`,
      `POST ${APP_PREFIX}/saved-replies`,
      `POST ${APP_PREFIX}/segments`,
      `POST ${APP_PREFIX}/segments/audience-count`,
      `POST ${APP_PREFIX}/social/channel-accounts/:channel_account_id/pause`,
      `POST ${APP_PREFIX}/social/channel-accounts/:channel_account_id/resume`,
      `POST ${APP_PREFIX}/social/channel-connections/:channel_connection_id/accounts`,
      `POST ${APP_PREFIX}/social/channel-connections/:channel_connection_id/reconnect`,
      `POST ${APP_PREFIX}/social/channel-connections/:provider/callback`,
      `POST ${APP_PREFIX}/social/channel-connections/:provider/data-deletion`,
      `POST ${APP_PREFIX}/social/channel-connections/:provider/deauthorize`,
      `POST ${APP_PREFIX}/social/channel-connections/:provider/start`,
      `POST ${APP_PREFIX}/social/channel-connections/meta/webhooks/instagram`,
      `POST ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide`,
      `POST ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies`,
      `POST ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide`,
      `POST ${APP_PREFIX}/social/instagram/accounts/:channel_account_id/message-access-checks`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/messages`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/notes`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/read`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/release`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/take`,
      `POST ${APP_PREFIX}/social/instagram/conversations/:instagram_conversation_id/typing`,
    ]);
    // Runs have no route (D13).
    const response = await application.inject({
      method: 'GET',
      url: `${APP_PREFIX}/automation-runs`,
    });
    expect(response.statusCode).toBe(404);
    await application.close();
  });

  it('the seed module depends on tenancy, has no reference data, and needs organizations', async () => {
    expect(appSeedModule.name).toBe('app');
    expect(appSeedModule.dependsOn).toEqual(['tenancy']);
    expect(appSeedModule.seedReference).toBeUndefined();
    // Without organizations the channel connection, channel account, Instagram account, settings, stored-posts,
    // sending, contact, contact tag event, contact property, automation, automation-run, automation-backfill, segment,
    // broadcast and webhook event seeders warn and write nothing.
    const warn = vi.fn();
    const context = {
      registry: createSeedRegistry(),
      logger: { warn, info: vi.fn() },
    } as unknown as SeedContext;
    await expect(appSeedModule.seedBulk(context)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(16);
  });
});
