/**
 * OpenAPI success responses — the app domain (Instagram account, routes-final § 1.A–1.D; contacts,
 * § 2; automations, § 3.A; Instagram webhook events, § 4.B).
 */
import type { ResponseDefinition } from '@tooling/openapi/response-map/building-blocks.js';
import {
  wrapPaginated,
  wrapSuccess,
  wrapUncountedPaginated,
} from '@tooling/openapi/response-map/building-blocks.js';
import * as schemas from '@tooling/openapi/response-map/resource-schemas.js';

export const appRouteResponses: Record<string, ResponseDefinition> = {
  // ── Channel connection (feat-instagram-dm-sending § 1) ──
  'POST /api/v1/app/social/channel-connections/{provider}/start': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelConnectStartSchema, schemas.channelConnectStartExample),
    example: null,
  },
  'POST /api/v1/app/social/channel-connections/{provider}/callback': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelConnectResultSchema, schemas.channelConnectResultExample),
    example: null,
  },
  'GET /api/v1/app/social/channel-connections/{provider}/connect-options': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelConnectOptionsSchema, schemas.channelConnectOptionsExample),
    example: null,
  },
  'GET /api/v1/app/social/channel-connections/{channel_connection_id}/shared-assets': {
    statusCode: 200,
    schema: wrapSuccess(
      { type: 'array', items: schemas.channelSharedAssetSchema },
      [schemas.channelSharedAssetExample],
      {
        is_complete: { type: 'boolean' },
      },
    ),
    example: null,
  },
  'POST /api/v1/app/social/channel-connections/{channel_connection_id}/reconnect': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelConnectStartSchema, schemas.channelConnectStartExample),
    example: null,
  },
  'POST /api/v1/app/social/channel-connections/{channel_connection_id}/accounts': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.channelAccountPickResultSchema,
      schemas.channelAccountPickResultExample,
    ),
    example: null,
  },
  'GET /api/v1/app/social/channel-connections': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.channelConnectionSchema }, [
      schemas.channelConnectionExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/channel-connections/{channel_connection_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelConnectionSchema, schemas.channelConnectionExample),
    example: null,
  },
  'DELETE /api/v1/app/social/channel-connections/{channel_connection_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'GET /api/v1/app/social/channel-connections/{channel_connection_id}/ad-accounts': {
    statusCode: 200,
    schema: wrapSuccess(
      { type: 'array', items: schemas.metaAdAccountSchema },
      [schemas.metaAdAccountExample],
      schemas.adAccessMetaProperty,
    ),
    example: null,
  },
  // Meta's cursor — no estimated_total (MC13).
  'GET /api/v1/app/social/channel-connections/{channel_connection_id}/ads': {
    statusCode: 200,
    schema: wrapUncountedPaginated(
      schemas.metaAdSchema,
      [schemas.metaAdExample],
      schemas.adAccessMetaProperty,
    ),
    example: null,
  },
  // ── Channel account (feat-instagram-dm-sending § 1B) ──
  'GET /api/v1/app/social/channel-accounts': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.channelAccountSummarySchema }, [
      schemas.channelAccountSummaryExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/channel-accounts/{channel_account_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelAccountSchema, schemas.channelAccountExample),
    example: null,
  },
  'POST /api/v1/app/social/instagram/accounts/{channel_account_id}/message-access-checks': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramMessageAccessCheckSchema,
      schemas.instagramMessageAccessCheckExample,
    ),
    example: null,
  },
  'GET /api/v1/app/social/channel-accounts/{channel_account_id}/capabilities': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.channelAccountCapabilitiesSchema,
      schemas.channelAccountCapabilitiesExample,
    ),
    example: null,
  },
  'DELETE /api/v1/app/social/channel-accounts/{channel_account_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'POST /api/v1/app/social/channel-accounts/{channel_account_id}/pause': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelAccountSchema, schemas.channelAccountExample),
    example: null,
  },
  'POST /api/v1/app/social/channel-accounts/{channel_account_id}/resume': {
    statusCode: 200,
    schema: wrapSuccess(schemas.channelAccountSchema, schemas.channelAccountExample),
    example: null,
  },
  // ── Instagram account settings ──
  'PATCH /api/v1/app/social/instagram/accounts/{channel_account_id}/settings': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramAccountSettingsSchema,
      schemas.instagramAccountSettingsExample,
    ),
    example: null,
  },
  // ── Instagram sending (feat-instagram-dm-sending § 6.A — routes 63–64) ──
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/sending-status': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramSendingStatusSchema,
      schemas.instagramSendingStatusExample,
    ),
    example: null,
  },
  'GET /api/v1/app/usage': {
    statusCode: 200,
    schema: wrapSuccess(schemas.appUsageSchema, schemas.appUsageExample),
    example: null,
  },
  // ── Instagram media (the pickers, Instagram's cursor — no estimated_total, IA16) ──
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/media': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramMediaItemSchema, [
      schemas.instagramMediaItemExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/stories': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramStorySchema, [schemas.instagramStoryExample]),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/collaborative-media': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramCollaborativeMediaItemSchema, [
      schemas.instagramCollaborativeMediaItemExample,
    ]),
    example: null,
  },
  // ── Our own analytics (feat-instagram-insights routes 182–184) ──
  'GET /api/v1/app/analytics/channel-accounts/{channel_account_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramAnalyticsSchema, schemas.instagramAnalyticsExample),
    example: null,
  },
  'GET /api/v1/app/analytics/automations/{automation_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramAnalyticsSchema, schemas.instagramAnalyticsExample),
    example: null,
  },
  'GET /api/v1/app/analytics/broadcasts/{broadcast_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramAnalyticsSchema, schemas.instagramAnalyticsExample),
    example: null,
  },
  // ── Mentions and tagged media (feat-instagram-engage routes 180–181) ──
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/mentions': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramMentionSchema, [
      schemas.instagramMentionExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/tagged-media': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramTaggedMediaSchema, [
      schemas.instagramTaggedMediaExample,
    ]),
    example: null,
  },
  // ── Meta's numbers (feat-instagram-insights routes 185–188), with meta.insights_status ──
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/insights': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramAccountInsightsSchema,
      schemas.instagramAccountInsightsExample,
      schemas.instagramInsightsMetaProperties,
    ),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/insights/media': {
    statusCode: 200,
    schema: wrapUncountedPaginated(
      schemas.instagramMediaInsightSchema,
      [schemas.instagramMediaInsightExample],
      schemas.instagramInsightsMetaProperties,
    ),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/insights/media/{instagram_media_id}':
    {
      statusCode: 200,
      schema: wrapSuccess(
        schemas.instagramMediaInsightDetailSchema,
        schemas.instagramMediaInsightDetailExample,
        schemas.instagramInsightsMetaProperties,
      ),
      example: null,
    },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/insights/stories': {
    statusCode: 200,
    schema: wrapUncountedPaginated(
      schemas.instagramStoryInsightSchema,
      [schemas.instagramStoryInsightExample],
      schemas.instagramInsightsMetaProperties,
    ),
    example: null,
  },
  // ── Meta callbacks (PUBLIC, signed_request; route 17 outside the envelope, MC16) ──
  'POST /api/v1/app/social/channel-connections/{provider}/deauthorize': {
    statusCode: 200,
    schema: wrapSuccess(schemas.metaDeauthorizeAcknowledgementSchema, null),
    example: null,
  },
  'POST /api/v1/app/social/channel-connections/{provider}/data-deletion': {
    statusCode: 200,
    schema: schemas.metaDataDeletionAnswerSchema,
    example: null,
  },

  // ── Contacts ──
  'GET /api/v1/app/contacts': {
    statusCode: 200,
    schema: wrapPaginated(schemas.contactSchema, [schemas.contactExample]),
    example: null,
  },
  'GET /api/v1/app/contacts/{contact_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactDetailSchema, schemas.contactDetailExample),
    example: null,
  },
  'PATCH /api/v1/app/contacts/{contact_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactDetailSchema, schemas.contactDetailExample),
    example: null,
  },
  'POST /api/v1/app/contacts/bulk-actions': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.contactBulkActionResultSchema,
      schemas.contactBulkActionResultExample,
    ),
    example: null,
  },
  'POST /api/v1/app/contacts/bulk-deletions': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.contactBulkActionResultSchema,
      schemas.contactBulkDeletionResultExample,
    ),
    example: null,
  },
  'GET /api/v1/app/contact-tags': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.contactTagCountSchema }, [
      schemas.contactTagCountExample,
    ]),
    example: null,
  },
  'DELETE /api/v1/app/contacts/{contact_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'GET /api/v1/app/contacts/{contact_id}/activity': {
    statusCode: 200,
    schema: wrapPaginated(schemas.contactActivityItemSchema, [schemas.contactActivityItemExample]),
    example: null,
  },
  'GET /api/v1/app/contacts/{contact_id}/trace': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.automationContactTraceSchema,
      schemas.automationContactTraceExample,
    ),
    example: null,
  },
  'GET /api/v1/app/contacts/{contact_id}/automation-outcomes': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationOutcomesSchema, schemas.automationOutcomesExample),
    example: null,
  },
  'GET /api/v1/app/contacts/{contact_id}/failed-messages/summary': {
    statusCode: 200,
    schema: wrapSuccess(schemas.failedMessagesSummarySchema, schemas.failedMessagesSummaryExample),
    example: null,
  },
  'POST /api/v1/app/contacts/{contact_id}/failed-messages/retry': {
    statusCode: 200,
    schema: wrapSuccess(schemas.failedMessagesRetrySchema, schemas.failedMessagesRetryExample),
    example: null,
  },

  // ── Automations (feat-instagram-dm-sending § 4.A, ROUTE R13) ──
  'GET /api/v1/app/automations': {
    statusCode: 200,
    schema: wrapPaginated(
      schemas.automationListRowSchema,
      [schemas.automationListRowExample],
      schemas.automationTotalsMetaProperty,
    ),
    example: null,
  },
  'POST /api/v1/app/automations': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationSchema, schemas.automationExample),
    example: null,
  },
  'GET /api/v1/app/automations/{automation_id}/health': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationHealthSchema, schemas.automationHealthExample),
    example: null,
  },
  'GET /api/v1/app/health/problems': {
    statusCode: 200,
    schema: wrapPaginated(
      schemas.healthProblemSchema,
      [schemas.healthProblemExample],
      schemas.healthProblemTotalsMetaProperty,
    ),
    example: null,
  },
  'GET /api/v1/app/automations/{automation_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationSchema, schemas.automationExample),
    example: null,
  },
  'PATCH /api/v1/app/automations/{automation_id}': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.automationSchema,
      schemas.automationExample,
      schemas.automationWarningsMetaProperty,
    ),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/go-live': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.automationSchema,
      schemas.automationExample,
      schemas.automationWarningsMetaProperty,
    ),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/pause': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationSchema, {
      ...schemas.automationExample,
      status: 'paused',
    }),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/duplicate': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationSchema, {
      ...schemas.automationExample,
      name: 'Comment GUIDE for the free guide (copy)',
      status: 'draft',
    }),
    example: null,
  },
  // The restore (change-automation-lifecycle AL3): the automation back, paused or a draft; a link
  // name taken meanwhile answers ref_code_changed in meta.warnings.
  'POST /api/v1/app/automations/{automation_id}/restore': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.automationSchema,
      { ...schemas.automationExample, status: 'paused' },
      schemas.automationWarningsMetaProperty,
    ),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/keyword-test': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationKeywordTestSchema, schemas.automationKeywordTestExample),
    example: null,
  },
  'POST /api/v1/app/automations/keyword-test': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationKeywordTestSchema, schemas.automationKeywordTestExample),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/backfills': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationBackfillSchema, schemas.automationBackfillExample),
    example: null,
  },
  'GET /api/v1/app/automations/{automation_id}/backfills/{automation_backfill_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.automationBackfillSchema, {
      ...schemas.automationBackfillExample,
      status: 'done',
      posts_read: 12,
      found: 340,
      matched: 87,
      queued_count: 85,
      started_at: '2026-11-21T09:00:05.000Z',
      done_at: '2026-11-21T09:40:00.000Z',
      updated_at: '2026-11-21T09:40:00.000Z',
    }),
    example: null,
  },
  'DELETE /api/v1/app/automations/{automation_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'GET /api/v1/app/automations/{automation_id}/failed-messages/summary': {
    statusCode: 200,
    schema: wrapSuccess(schemas.failedMessagesSummarySchema, schemas.failedMessagesSummaryExample),
    example: null,
  },
  'POST /api/v1/app/automations/{automation_id}/failed-messages/retry': {
    statusCode: 200,
    schema: wrapSuccess(schemas.failedMessagesRetrySchema, schemas.failedMessagesRetryExample),
    example: null,
  },

  // ── Broadcasts (feat-instagram-dm-sending routes-final § 7.A, routes 70–76) ──
  'GET /api/v1/app/broadcasts': {
    statusCode: 200,
    schema: wrapPaginated(schemas.broadcastSchema, [schemas.broadcastExample]),
    example: null,
  },
  'POST /api/v1/app/broadcasts': {
    statusCode: 200,
    schema: wrapSuccess(schemas.broadcastSchema, schemas.broadcastExample),
    example: null,
  },
  'GET /api/v1/app/broadcasts/{broadcast_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.broadcastSchema, schemas.broadcastExample),
    example: null,
  },
  'PATCH /api/v1/app/broadcasts/{broadcast_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.broadcastSchema, schemas.broadcastExample),
    example: null,
  },
  'DELETE /api/v1/app/broadcasts/{broadcast_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },
  'POST /api/v1/app/broadcasts/{broadcast_id}/send': {
    statusCode: 200,
    schema: wrapSuccess(schemas.broadcastSchema, schemas.broadcastExample),
    example: null,
  },
  'POST /api/v1/app/broadcasts/{broadcast_id}/cancel': {
    statusCode: 200,
    schema: wrapSuccess(schemas.broadcastSchema, schemas.broadcastExample),
    example: null,
  },

  // ── Segments (feat-instagram-dm-sending routes-final § 7.B, routes 77–82) ──
  'GET /api/v1/app/segments': {
    statusCode: 200,
    schema: wrapPaginated(schemas.segmentSchema, [schemas.segmentExample]),
    example: null,
  },
  'POST /api/v1/app/segments': {
    statusCode: 200,
    schema: wrapSuccess(schemas.segmentSchema, schemas.segmentExample),
    example: null,
  },
  'POST /api/v1/app/segments/audience-count': {
    statusCode: 200,
    schema: wrapSuccess(schemas.segmentAudienceCountSchema, schemas.segmentAudienceCountExample),
    example: null,
  },
  'GET /api/v1/app/segments/{segment_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.segmentSchema, schemas.segmentExample),
    example: null,
  },
  'PATCH /api/v1/app/segments/{segment_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.segmentSchema, schemas.segmentExample),
    example: null,
  },
  'DELETE /api/v1/app/segments/{segment_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── Saved replies (feat-instagram-inbox routes-final § 3, routes 170–174) ──
  'GET /api/v1/app/saved-replies': {
    statusCode: 200,
    schema: wrapPaginated(schemas.savedReplySchema, [schemas.savedReplyExample]),
    example: null,
  },
  'POST /api/v1/app/saved-replies': {
    statusCode: 200,
    schema: wrapSuccess(schemas.savedReplySchema, schemas.savedReplyExample),
    example: null,
  },
  'GET /api/v1/app/saved-replies/{saved_reply_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.savedReplySchema, schemas.savedReplyExample),
    example: null,
  },
  'PATCH /api/v1/app/saved-replies/{saved_reply_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.savedReplySchema, schemas.savedReplyExample),
    example: null,
  },
  'DELETE /api/v1/app/saved-replies/{saved_reply_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── Contact properties (feat-audience routes-final § 1.B, RC-1 … RC-5) ──
  'GET /api/v1/app/contact-properties': {
    statusCode: 200,
    schema: wrapSuccess({ type: 'array', items: schemas.contactPropertySchema }, [
      schemas.contactPropertyExample,
    ]),
    example: null,
  },
  'POST /api/v1/app/contact-properties': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactPropertySchema, schemas.contactPropertyExample),
    example: null,
  },
  'GET /api/v1/app/contact-properties/{contact_property_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactPropertySchema, schemas.contactPropertyExample),
    example: null,
  },
  'PATCH /api/v1/app/contact-properties/{contact_property_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactPropertySchema, schemas.contactPropertyExample),
    example: null,
  },
  'DELETE /api/v1/app/contact-properties/{contact_property_id}': {
    statusCode: 204,
    schema: null,
    example: null,
  },

  // ── Contact exports (feat-audience routes-final § 1.D, RC-7 and RC-8) ──
  'POST /api/v1/app/contact-exports': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactExportSchema, schemas.contactExportPendingExample),
    example: null,
  },
  'GET /api/v1/app/contact-exports/{contact_export_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.contactExportSchema, schemas.contactExportCompletedExample),
    example: null,
  },

  // ── Instagram conversations (feat-instagram-inbox routes-final § 2.A, routes 155–162) ──
  'GET /api/v1/app/social/instagram/conversations': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramConversationSchema, [
      schemas.instagramConversationExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/instagram/conversations/counts': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramConversationCountsSchema,
      schemas.instagramConversationCountsExample,
    ),
    example: null,
  },
  'GET /api/v1/app/social/instagram/conversations/changes': {
    statusCode: 200,
    schema: wrapSuccess(
      { type: 'array', items: schemas.instagramConversationSchema },
      [schemas.instagramConversationExample],
      schemas.instagramConversationChangesMetaProperties,
    ),
    example: null,
  },
  'GET /api/v1/app/social/instagram/conversations/{instagram_conversation_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramConversationSchema, schemas.instagramConversationExample),
    example: null,
  },
  'PATCH /api/v1/app/social/instagram/conversations/{instagram_conversation_id}': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramConversationSchema, schemas.instagramConversationExample),
    example: null,
  },
  'GET /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramConversationMessageSchema, [
      schemas.instagramConversationMessageExample,
    ]),
    example: null,
  },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramConversationMessageSchema,
      schemas.instagramConversationMessageExample,
    ),
    example: null,
  },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_conversation_message_id}/reactions':
    {
      statusCode: 200,
      schema: wrapSuccess(
        schemas.instagramConversationMessageSchema,
        schemas.instagramConversationMessageExample,
      ),
      example: null,
    },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/typing': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramTypingSentSchema, schemas.instagramTypingSentExample),
    example: null,
  },
  'GET /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/notes': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramConversationNoteSchema, [
      schemas.instagramConversationNoteExample,
    ]),
    example: null,
  },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/notes': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramConversationNoteSchema,
      schemas.instagramConversationNoteExample,
    ),
    example: null,
  },
  'DELETE /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/notes/{instagram_conversation_note_id}':
    {
      statusCode: 204,
      schema: null,
      example: null,
    },
  // The comment inbox (feat-instagram-engage routes-final § 1, routes 175–179).
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/comments': {
    statusCode: 200,
    schema: wrapUncountedPaginated(schemas.instagramCommentSchema, [
      schemas.instagramCommentExample,
    ]),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace':
    {
      statusCode: 200,
      schema: wrapSuccess(
        schemas.automationCommentTraceSchema,
        schemas.automationCommentTraceExample,
      ),
      example: null,
    },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/automation-outcomes':
    {
      statusCode: 200,
      schema: wrapSuccess(schemas.automationOutcomesSchema, schemas.automationOutcomesExample),
      example: null,
    },
  // feat-never-silent route 4: the support diagnostics, no personal data.
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/diagnostics': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramAccountDiagnosticsSchema,
      schemas.instagramAccountDiagnosticsExample,
    ),
    example: null,
  },
  'GET /api/v1/app/social/instagram/accounts/{channel_account_id}/health': {
    statusCode: 200,
    schema: wrapSuccess(
      schemas.instagramAccountHealthSchema,
      schemas.instagramAccountHealthExample,
    ),
    example: null,
  },
  'POST /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/replies':
    {
      statusCode: 200,
      schema: wrapSuccess(schemas.instagramCommentSchema, schemas.instagramCommentExample),
      example: null,
    },
  'POST /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/hide':
    {
      statusCode: 200,
      schema: wrapSuccess(schemas.instagramCommentSchema, schemas.instagramCommentExample),
      example: null,
    },
  'POST /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/unhide':
    {
      statusCode: 200,
      schema: wrapSuccess(schemas.instagramCommentSchema, schemas.instagramCommentExample),
      example: null,
    },
  'DELETE /api/v1/app/social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}':
    {
      statusCode: 204,
      schema: null,
      example: null,
    },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/take': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramConversationSchema, schemas.instagramConversationExample),
    example: null,
  },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/release': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramConversationSchema, schemas.instagramConversationExample),
    example: null,
  },
  'POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/read': {
    statusCode: 200,
    schema: wrapSuccess(schemas.instagramConversationSchema, schemas.instagramConversationExample),
    example: null,
  },

  // ── Instagram webhook events ──
  'GET /api/v1/app/social/instagram/webhook-events': {
    statusCode: 200,
    schema: wrapPaginated(schemas.instagramWebhookEventSchema, [
      schemas.instagramWebhookEventExample,
    ]),
    example: null,
  },
};
