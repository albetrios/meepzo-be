import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { instagramConversationIdParamsDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.dto.js';
import type { InstagramConversationMessageService } from './instagram-conversation-message.service.js';
import { createInstagramConversationMessageController } from './instagram-conversation-message.controller.js';
import {
  emptyInstagramTypingBodyDto,
  instagramConversationMessageParamsDto,
  listInstagramConversationMessagesQueryDto,
  reactToInstagramMessageBodyDto,
  retryInstagramTeamReplyBodyDto,
  sendInstagramTeamReplyBodyDto,
} from './instagram-conversation-message.dto.js';

/** The organization-scoped rate limit and the plan-gate reason every direct call carries. */
const WRITE_CONFIG = {
  ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
  planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
};

/** The errors every direct Meta call answers (2.B.9), for the route descriptions. */
const DIRECT_CALL_ERRORS =
  "409 instagram_conversation_window_closed (with window_ends_at) outside the contact's 24-hour window; 409 instagram_account_sending_stopped (with stop_reason login_expired, access_off or account_not_shared) while the account is stopped; 429 meta_usage_wait with Retry-After while Meta's usage is at its limit; 503 instagram_unavailable when Meta is down.";

/**
 * Returns the Fastify plugin that registers the team inbox's message routes (feat-instagram-inbox
 * routes-final § 2.B and route 163 of § 2.A — ROUTE row R8), mounted under `/api/v1/app`: the
 * thread (164), the team reply sent directly (165), a reaction (166), the typing indicator (163) and
 * a failed team reply's retry (feat-notifications-links-tags-and-inbox route 7, ROUTE row R8).
 *
 * @remarks
 * Gates (2.4): `contact:read` on 164; `contact:update` on 163, 165, 166 and the retry (Owner, Admin,
 * Editor). Routes 165 and the retry need `X-Idempotency-Key` (`idempotencyRequired`); typing and reactions are safe to
 * repeat. The writes carry the organization-scoped rate limit and no plan gate (team replies are no
 * automated DMs and never count against the plan's month, I-D10); the read rides the global
 * limiter.
 */
export function instagramConversationMessageRoutes(
  service: InstagramConversationMessageService,
): FastifyPluginAsync {
  const controller = createInstagramConversationMessageController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/messages',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List an Instagram conversation’s messages',
          description:
            "Lists one conversation's messages both ways, newest first: the contact's, the automations', the broadcasts', the team's replies and the account's own from the Instagram app — each with its sender type, kind, text, files (Meta's link while it lives), the message it answers, its reaction, the automation, broadcast or member who sent it, a team reply's send status and failure reason, whether it was edited or unsent, when it was seen and sent; sent_content — the buttons (title, kind url or tap, url), quick replies (title) and cards (title, subtitle, image_upload_id, url, buttons) an automation or broadcast sent, with the drawn version_number and the original URLs (null for every other message); and tap — her tap's source (button, quick_reply or starter), title and the automation or broadcast whose message carried it (null when the message is no tap). Filter by kind and sender_type; cursor paging (limit 1–100, after). 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          querystring: listInstagramConversationMessagesQueryDto,
        },
      },
      controller.listInstagramConversationMessages,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/messages',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: { idempotencyRequired: true, ...WRITE_CONFIG },
        schema: {
          summary: 'Reply in an Instagram conversation',
          description: `Sends a team member's reply to the contact directly — no lane, no pacing, not counted against the plan's monthly DM limit. Body: text (1–1,000 UTF-8 bytes) and/or upload_id (a usable message-media upload of this organization: png or jpeg, a voice note or a pdf), optional reply_to_message_id (a message of this conversation), optional saved_reply_id (a saved reply of this organization: its text when text is left out, {first_name} and {username} filled from the contact, its use counted). The reply is saved sending, sent to Meta, then saved sent with Meta's id or failed with its reason. Once any part may have reached Meta the answer is the reply (200), never an error: failed with no_answer when Meta did not answer in time (it may have been delivered — do not send it again), sent with text_not_sent when the file went but the text did not; a repeat with the same key replays that answer and never calls Meta again. The 503 means nothing reached Meta. the conversation moves to waiting_on_contact and, when nobody holds it, the replier takes it. Requires X-Idempotency-Key. ${DIRECT_CALL_ERRORS} 400 on none of text, file and saved reply, a text too long, an unusable upload or an unknown reply_to_message_id; 404 saved_reply_not_found when saved_reply_id is not this organization's (nothing is sent). 403 membership_required for an API key. Answers the message. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: sendInstagramTeamReplyBodyDto,
        },
      },
      controller.sendInstagramTeamReply,
    );
    zodApplication.post<{
      Params: { instagram_conversation_id: string; instagram_conversation_message_id: string };
    }>(
      '/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'React to an Instagram message',
          description: `Reacts to one message of the contact with emoji (Meta's reaction set), or takes the reaction back with action unreact — sent to Meta only, nothing is stored. ${DIRECT_CALL_ERRORS} 404 instagram_conversation_message_not_found when the message is not this conversation's, has no Meta id or was unsent. Answers the message. 404 instagram_conversation_not_found when the conversation is not this organization's. Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Instagram conversation'],
          params: instagramConversationMessageParamsDto,
          body: reactToInstagramMessageBodyDto,
        },
      },
      controller.reactToInstagramMessage,
    );
    zodApplication.post<{
      Params: { instagram_conversation_id: string; instagram_conversation_message_id: string };
    }>(
      '/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: { idempotencyRequired: true, ...WRITE_CONFIG },
        schema: {
          summary: 'Retry a failed team reply in an Instagram conversation',
          description: `Re-sends a team member's failed reply the same way — its stored text, file and the message it answers — on the same message (same id, never a second message): the reply is set sending, sent to Meta, then saved sent with Meta's id (its sent_at moved to the retry time, so it shows last in the thread) or failed again with its reason (its sent_at unchanged). Body: optional confirm_resend (boolean, default false). Answers the message, sent or failed. Once any part may have reached Meta the answer is the message (200) — failed with no_answer when Meta did not answer in time; a repeat with the same key replays that answer and never calls Meta again. Requires X-Idempotency-Key. 409 instagram_message_not_retryable when the message is not a failed team reply, is already being sent again, or its file is no longer usable; 409 instagram_message_maybe_delivered when it failed with no_answer, or was left sending and settled worker_lost (it may have arrived), and confirm_resend is not true. ${DIRECT_CALL_ERRORS} 400 on a non-boolean confirm_resend or an unknown field. 404 instagram_conversation_message_not_found when the message is not this conversation's. 404 instagram_conversation_not_found when the conversation is not this organization's or its contact was erased. 422 for a personal organization (team only). Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Instagram conversation'],
          params: instagramConversationMessageParamsDto,
          body: retryInstagramTeamReplyBodyDto,
        },
      },
      controller.retryInstagramTeamReply,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/typing',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Send the typing indicator in an Instagram conversation',
          description: `Shows the contact that a team member is typing (Meta's typing_on). The body is empty. ${DIRECT_CALL_ERRORS} Answers { is_sent: true }. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: emptyInstagramTypingBodyDto,
        },
      },
      controller.sendInstagramTyping,
    );
  };
}
