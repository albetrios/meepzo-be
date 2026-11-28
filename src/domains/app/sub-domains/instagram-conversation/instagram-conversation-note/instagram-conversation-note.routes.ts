import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { instagramConversationIdParamsDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.dto.js';
import type { InstagramConversationNoteService } from './instagram-conversation-note.service.js';
import { createInstagramConversationNoteController } from './instagram-conversation-note.controller.js';
import {
  addInstagramConversationNoteBodyDto,
  instagramConversationNoteParamsDto,
  listInstagramConversationNotesQueryDto,
} from './instagram-conversation-note.dto.js';

/** The OpenAPI tag of every conversation route. */
const TAGS = ['Instagram conversation'];

/** The organization-scoped rate limit and the plan-gate reason every note write carries. */
const WRITE_CONFIG = {
  ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
  planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
};

/**
 * Returns the Fastify plugin that registers the team inbox's note routes (feat-instagram-inbox
 * routes-final § 2.C — ROUTE row R9), mounted under `/api/v1/app`: the list (167), add (168) and
 * remove (169).
 *
 * @remarks
 * Gates (2.4): `contact:read` on 167; `contact:update` on 168 and 169 — another member's note also
 * needs `contact:delete` (checked in the service). Route 168 needs `X-Idempotency-Key`
 * (`idempotencyRequired`); 169 is safe to repeat (a deleted note answers 404). The writes carry the
 * organization-scoped rate limit and the open plan gate (notes never count against the plan); the
 * read rides the global limiter.
 */
export function instagramConversationNoteRoutes(
  service: InstagramConversationNoteService,
): FastifyPluginAsync {
  const controller = createInstagramConversationNoteController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/notes',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List an Instagram conversation’s notes',
          description:
            "Lists the team's internal notes on one conversation, newest first — each with its text, the member who wrote it (a member who left keeps their notes) and when. Notes are never sent and never shown to the contact. A deleted note is never listed. Cursor paging (limit 1–100, after). 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_READ permission.",
          tags: TAGS,
          params: instagramConversationIdParamsDto,
          querystring: listInstagramConversationNotesQueryDto,
        },
      },
      controller.listInstagramConversationNotes,
    );
    zodApplication.post<{ Params: { instagram_conversation_id: string } }>(
      '/social/instagram/conversations/:instagram_conversation_id/notes',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: { idempotencyRequired: true, ...WRITE_CONFIG },
        schema: {
          summary: 'Add a note to an Instagram conversation',
          description:
            "Adds an internal note written by the calling member — never sent, never shown to the contact. Body: text (1–2,000 characters once trimmed). Requires X-Idempotency-Key. 400 on a blank or too-long text. 403 membership_required for an API key (a note has a member as its author). Answers the note. 404 instagram_conversation_not_found when it is not this organization's or its contact was erased. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: TAGS,
          params: instagramConversationIdParamsDto,
          body: addInstagramConversationNoteBodyDto,
        },
      },
      controller.addInstagramConversationNote,
    );
    zodApplication.delete<{
      Params: { instagram_conversation_id: string; instagram_conversation_note_id: string };
    }>(
      '/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: WRITE_CONFIG,
        schema: {
          summary: 'Remove a note from an Instagram conversation',
          description:
            "Removes one note (soft — it is no longer listed). A member removes their own note with CONTACT_UPDATE; another member's note also needs CONTACT_DELETE, else 403 instagram_conversation_note_not_author. 404 instagram_conversation_note_not_found when the note is not this conversation's or was already removed; 404 instagram_conversation_not_found when the conversation is not this organization's. Answers 204. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: TAGS,
          params: instagramConversationNoteParamsDto,
        },
      },
      controller.deleteInstagramConversationNote,
    );
  };
}
