import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import type { SavedReplyService } from './saved-reply.service.js';
import { createSavedReplyController } from './saved-reply.controller.js';
import {
  createSavedReplyBodyDto,
  listSavedRepliesQueryDto,
  savedReplyIdParamsDto,
  updateSavedReplyBodyDto,
} from './saved-reply.dto.js';

/** The OpenAPI tag of every saved-reply route. */
const TAGS = ['Saved replies'];

/**
 * Returns the Fastify plugin that registers the saved-reply routes (feat-instagram-inbox
 * routes-final § 3, routes 170–174), mounted under `/api/v1/app`: the list (170), add (171), open
 * (172), change (173) and delete (174).
 *
 * @remarks
 * Gates (3.4, SR2 — the contact codes): `contact:read` on 170 and 172; `contact:update` on 171, 173
 * and 174. 171 needs `X-Idempotency-Key` (`idempotencyRequired`); 173 takes an optional
 * `expected_updated_at`; 174 answers `204`. A saved reply is template text, no paid work: the adds
 * and changes are plan-open as drafts (the reply that sends one is checked when it sends), the
 * delete as removing. The writes carry the organization-scoped rate limit; the reads ride the
 * global limiter.
 */
export function savedReplyRoutes(service: SavedReplyService): FastifyPluginAsync {
  const controller = createSavedReplyController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/saved-replies',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List saved replies',
          description:
            "Lists the organization's saved replies — reusable reply texts shared across channels — each with its title, text, how often it was used and when last. Search q over the title; sort by title (default, A to Z) or use_count (most used first), order asc or desc. The first page carries an estimated total. Team organizations only. Requires CONTACT_READ permission.",
          tags: TAGS,
          querystring: listSavedRepliesQueryDto,
        },
      },
      controller.listSavedReplies,
    );
    zodApplication.post(
      '/saved-replies',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.DRAFT },
        },
        schema: {
          summary: 'Create a saved reply',
          description:
            'Adds a saved reply: title (1–100 characters after trim, unique in the organization in any case — else 409 saved_reply_title_taken) and text (1–1,000 UTF-8 bytes; may hold {first_name} and {username}, filled from the contact when a reply uses it). An organization holds at most 500 — past that 409 resource_limit_reached. Answers the saved reply. Needs X-Idempotency-Key. Team organizations only. Requires CONTACT_UPDATE permission.',
          tags: TAGS,
          body: createSavedReplyBodyDto,
        },
      },
      controller.createSavedReply,
    );
    zodApplication.get<{ Params: { saved_reply_id: string } }>(
      '/saved-replies/:saved_reply_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Get a saved reply',
          description:
            "Opens one saved reply. 404 saved_reply_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.",
          tags: TAGS,
          params: savedReplyIdParamsDto,
        },
      },
      controller.getSavedReply,
    );
    zodApplication.patch<{ Params: { saved_reply_id: string } }>(
      '/saved-replies/:saved_reply_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.DRAFT },
        },
        schema: {
          summary: 'Update a saved reply',
          description:
            "Changes a saved reply's title or text — at least one; messages already sent keep the text they sent. A title another reply has (any case) answers 409 saved_reply_title_taken. Optional expected_updated_at answers 409 record_changed when it changed since it was read. 404 saved_reply_not_found when it is not this organization's. Answers the saved reply. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: TAGS,
          params: savedReplyIdParamsDto,
          body: updateSavedReplyBodyDto,
        },
      },
      controller.updateSavedReply,
    );
    zodApplication.delete<{ Params: { saved_reply_id: string } }>(
      '/saved-replies/:saved_reply_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.REMOVING },
        },
        schema: {
          summary: 'Delete a saved reply',
          description:
            'Deletes a saved reply for good; messages already sent keep the text they sent. A repeat answers 404 saved_reply_not_found. Team organizations only. Requires CONTACT_UPDATE permission.',
          tags: TAGS,
          params: savedReplyIdParamsDto,
        },
      },
      controller.deleteSavedReply,
    );
  };
}
