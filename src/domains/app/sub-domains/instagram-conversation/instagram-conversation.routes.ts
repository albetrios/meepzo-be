import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import type { InstagramConversationService } from './instagram-conversation.service.js';
import { createInstagramConversationController } from './instagram-conversation.controller.js';
import {
  emptyInstagramConversationActionBodyDto,
  instagramConversationChangesQueryDto,
  instagramConversationIdParamsDto,
  listInstagramConversationsQueryDto,
  markInstagramConversationReadBodyDto,
  updateInstagramConversationBodyDto,
} from './instagram-conversation.dto.js';

/** The organization-scoped rate limit and the plan-gate reason every conversation write carries. */
const WRITE_CONFIG = {
  ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
  planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
};

/**
 * Returns the Fastify plugin that registers the team inbox's conversation routes
 * (feat-instagram-inbox routes-final § 2.A, routes 155–162), mounted under `/api/v1/app`: the list
 * (155), the badge counts (156), the changes poll (157), one conversation (158), its change (159),
 * take (160), release (161) and mark read (162).
 *
 * @remarks
 * Gates (2.4, CV3): `contact:read` on 155–158 and 162; `contact:update` on 159–161 (Owner, Admin,
 * Editor). None takes `X-Idempotency-Key` (take, release and read are safe to repeat; 159 takes an
 * optional `expected_updated_at`). The writes carry the organization-scoped rate limit and no plan
 * gate (a contact's data, no paid work); the reads ride the global limiter. Route 163 (typing)
 * lands with the direct send at ROUTE row R8.
 */
export function instagramConversationRoutes(
  service: InstagramConversationService,
): FastifyPluginAsync {
  const controller = createInstagramConversationController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/conversations',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List Instagram conversations',
          description:
            "Lists the team inbox: one conversation per contact, newest message first — each with its contact (id, username, full name, picture), account, state (open, waiting_on_us, waiting_on_contact, closed), who holds it (a member, or the Instagram app when someone answered there), the unread count, the newest message's sender type, kind, preview and time, the 24-hour messaging window (is_open, ends_at) and the response times. Filter by state, assignee (me, none or a member id mem_…; an unknown member gives an empty page), is_unread, is_window_closing (open and shutting within 2 hours), channel_account_id (an unknown one gives an empty page), tag (the contact holds it) and q (a username, 2–64 characters). Cursor pages: limit (1–100) and after. An erased contact's conversation is never listed. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
          querystring: listInstagramConversationsQueryDto,
        },
      },
      controller.listInstagramConversations,
    );
    zodApplication.get(
      '/social/instagram/conversations/counts',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Count Instagram conversations',
          description:
            "The team inbox's badge counts: unread (conversations with unread messages), mine (the ones the caller holds; 0 for an API key), unassigned (open ones nobody holds) and waiting_on_us. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
        },
      },
      controller.getInstagramConversationCounts,
    );
    zodApplication.get(
      '/social/instagram/conversations/changes',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Poll Instagram conversation changes',
          description:
            "What changed in the team inbox since a cursor, for polling without a reload: since is the last answer's meta.next_since, or — for the first poll — the ISO 8601 time the list was loaded. Answers the changed conversations (oldest change first, at most 100; poll again for more) and meta.next_since, which trails the newest change by 30 seconds so a change still committing is not missed — a conversation can come back on the next poll; merge by id. A cursor older than 24 hours answers meta.is_full_reload_needed true and no list: reload the list, then poll with the new next_since. 400 invalid_field on since when it is neither. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
          querystring: instagramConversationChangesQueryDto,
        },
      },
      controller.listInstagramConversationChanges,
    );
    zodApplication.get<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Get an Instagram conversation',
          description:
            "Opens one conversation of the team inbox, as the list shows it. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
        },
      },
      controller.getInstagramConversation,
    );
    zodApplication.patch<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Update an Instagram conversation',
          description:
            "Changes one conversation: state (open, waiting_on_us, waiting_on_contact, closed), taken_by_member_id (a member id mem_… assigns it — while a member holds it every automation DM to the contact waits; null unassigns it, and closing it ends the hold too: the DMs that waited start going at once) and snoozed_until (a future time at most 30 days ahead; null wakes it). Send at least one field; an optional expected_updated_at answers 409 record_changed when it changed since it was read. 400 invalid_field for a past or too-far snooze or a member who is not an active member here. Answers the conversation. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: updateInstagramConversationBodyDto,
        },
      },
      controller.updateInstagramConversation,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/take',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Take an Instagram conversation',
          description:
            "The caller takes one conversation: they hold it, and every automation DM to the contact on that account waits until it is released, closed, or 24 hours pass with no team reply. Taking one the caller already holds changes nothing; one the Instagram app holds is taken over. 409 instagram_conversation_taken when another member holds it (reassign it with the update instead). 403 membership_required for an API key. The body is empty. Answers the conversation. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: emptyInstagramConversationActionBodyDto,
        },
      },
      controller.takeInstagramConversation,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/release',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Release an Instagram conversation',
          description:
            "Releases one conversation: nobody holds it and the automations resume for the contact — the automation DMs that waited while it was held start going at once. Any member who may update contacts can release it. 409 instagram_conversation_not_taken when nobody holds it. The body is empty. Answers the conversation. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: emptyInstagramConversationActionBodyDto,
        },
      },
      controller.releaseInstagramConversation,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/read',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Mark an Instagram conversation read',
          description:
            "Marks one conversation read for the team: the unread count goes to 0, or — with up_to_message_id (a message id igcm_… of this conversation) — only the contact's messages after it stay unread. Safe to repeat. 404 instagram_conversation_message_not_found when the message is not this conversation's. Answers the conversation. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_READ permission.",
          tags: ['Instagram conversation'],
          params: instagramConversationIdParamsDto,
          body: markInstagramConversationReadBodyDto,
        },
      },
      controller.markInstagramConversationRead,
    );
  };
}
