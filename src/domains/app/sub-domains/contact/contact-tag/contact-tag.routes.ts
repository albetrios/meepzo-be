import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import { createContactTagController } from './contact-tag.controller.js';
import {
  contactTagIdParamsDto,
  mergeContactTagsBodyDto,
  updateContactTagBodyDto,
} from './contact-tag.dto.js';
import type { ContactTagService } from './contact-tag.service.js';

/**
 * Returns the Fastify plugin that registers the tag routes (feat-notifications-links-tags-and-inbox
 * routes-final § 2 — routes 3–5), mounted under `/api/v1/app`: rename / recolour (3), merge (4) and
 * delete (5). The list (route 2, `GET /contact-tags`) stays in the contact routes.
 *
 * @remarks
 * Gates (CG10): `contact:update` on all three — deleting a tag deletes no contact. Route 4 needs
 * `X-Idempotency-Key` (`idempotencyRequired`); route 3 takes an optional `expected_updated_at`;
 * route 5 answers `204`. A tag is a contact's data, no paid work: plan-open as the contact routes
 * are. The organization-scoped rate limit on every write.
 */
export function contactTagRoutes(service: ContactTagService): FastifyPluginAsync {
  const controller = createContactTagController(service);
  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.post(
      '/contact-tags/merge',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Merge contact tags',
          description:
            "Merges 1–20 source tags (source_tag_ids, distinct, not the target) into target_tag_id, all of one channel account (else 422 contact_tag_account_mismatch). Each source's contacts get the target — held once; a contact at the 50-tag maximum loses the source and keeps the target — through a background job that records no tag events, so no tag_added automation starts. The target keeps its id and colour; a source's row goes when its job ends. Answers the target tag with job { is_queued, matched_count } and meta.warnings — the automations and segments still naming a source. 409 contact_tag_change_running while another change of one of the tags runs; 404 contact_tag_not_found when a tag is not this organization's. Needs X-Idempotency-Key. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          body: mergeContactTagsBodyDto,
        },
      },
      controller.mergeContactTags,
    );
    zodApplication.patch<{ Params: { contact_tag_id: string } }>(
      '/contact-tags/:contact_tag_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Update a contact tag',
          description:
            "Renames and / or recolours a tag — at least one of name (1–50 characters after a comma becomes a space and the ends are trimmed; case is kept) and color (gray, red, orange, yellow, green, teal, blue, indigo, purple or pink). A colour alone starts no job. A new name nobody holds renames the tag and swaps it on its contacts through a background job that records no tag events; a name another tag holds merges this tag into that one (it keeps its id and colour). Answers the tag (the target, on a merge) with job { is_queued, matched_count } or null, and meta.warnings — the automations and segments still naming the old name. Optional expected_updated_at answers 409 contact_tag_changed when it changed since it was read; 409 contact_tag_change_running while another change of it runs; 404 contact_tag_not_found when it is not this organization's. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          params: contactTagIdParamsDto,
          body: updateContactTagBodyDto,
        },
      },
      controller.updateContactTag,
    );
    zodApplication.delete<{ Params: { contact_tag_id: string } }>(
      '/contact-tags/:contact_tag_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.REMOVING },
        },
        schema: {
          summary: 'Delete a contact tag',
          description:
            "Deletes a tag: its row now, and a background job removes it from every contact holding it (removed tag events, as the bulk remove). No contact is deleted. The list's used_by says beforehand which automations and segments name it. 409 contact_tag_change_running while another change of it runs; a repeat answers 404 contact_tag_not_found. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          params: contactTagIdParamsDto,
        },
      },
      controller.deleteContactTag,
    );
  };
}
