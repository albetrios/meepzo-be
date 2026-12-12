import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getActingUserPublicId,
  getRequestIdentifier,
  requireOrganizationScope,
  requirePrincipal,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import {
  buildAuditActorFields,
  recordScopedAuditEvent,
} from '@/shared/utils/infrastructure/audit-request-context.util.js';
import { CONTACT_TAG_AUDIT_RESOURCE } from './contact-tag.constants.js';
import { serializeContactTagChange } from './contact-tag.serializer.js';
import type { ContactTagService } from './contact-tag.service.js';
import type { ContactTagCaller } from './contact-tag.types.js';
import {
  validateMergeContactTagsBody,
  validateUpdateContactTagBody,
} from './contact-tag.validator.js';

/** A request on one tag (routes 3 and 5). */
type ContactTagRequest = FastifyRequest<{ Params: { contact_tag_id: string } }>;

/** The `{contact_tag_id}` path id, validated. */
function contactTagPublicIdOf(request: ContactTagRequest): string {
  return validatePublicIdParam({
    value: request.params.contact_tag_id,
    fieldName: 'contact_tag_id',
  });
}

/** The caller of a tag route: the verified organization scope and the acting user (`usr_…`). */
function contactTagCallerOf(request: FastifyRequest): ContactTagCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? '',
  };
}

/**
 * Builds the handler map for the tag routes (feat-notifications-links-tags-and-inbox routes-final
 * § 2 — routes 3–5): validates the path id or body, calls {@link ContactTagService} and shapes the
 * answer — the tag with its `job`, and `meta.warnings` (CG8) on a rename or merge.
 *
 * @remarks
 * Audit, each after the commit, best-effort, public ids only (never a tag name — it may carry
 * personal words): `app.contact_tag.update` (INFO), `app.contact_tag.merge` (WARNING) and
 * `app.contact_tag.delete` (WARNING).
 */
export function createContactTagController(service: ContactTagService) {
  /** One audit entry of a tag route (resource `contact_tag`). */
  async function recordContactTagAudit({
    request,
    action,
    severity,
    metadata,
  }: {
    request: FastifyRequest;
    action: string;
    severity: 'INFO' | 'WARNING';
    metadata: Record<string, unknown>;
  }): Promise<void> {
    await recordScopedAuditEvent({
      request,
      input: {
        ...buildAuditActorFields(requirePrincipal(request)),
        action,
        resource_type: CONTACT_TAG_AUDIT_RESOURCE,
        organizationPublicId: requireOrganizationScope(request).organizationPublicId,
        severity,
        metadata,
      },
    });
  }

  return {
    updateContactTag: async (request: ContactTagRequest, _reply: FastifyReply) => {
      const contactTagPublicId = contactTagPublicIdOf(request);
      const input = validateUpdateContactTagBody(request.body);
      const result = await service.changeTag({
        caller: contactTagCallerOf(request),
        contactTagPublicId,
        input,
      });
      const { data, warnings } = serializeContactTagChange(result);
      await recordContactTagAudit({
        request,
        action: 'app.contact_tag.update',
        severity: 'INFO',
        metadata: {
          contact_tag_public_id: contactTagPublicId,
          target_contact_tag_public_id: data.id,
          changed_fields: [
            ...(input.name === undefined ? [] : ['name']),
            ...(input.color === undefined ? [] : ['color']),
          ],
          matched_count: data.job?.matched_count ?? 0,
        },
      });
      return successResponse({
        data,
        request_id: getRequestIdentifier(request),
        extraMeta: { warnings },
      });
    },
    mergeContactTags: async (request: FastifyRequest, _reply: FastifyReply) => {
      const input = validateMergeContactTagsBody(request.body);
      const result = await service.mergeTags({ caller: contactTagCallerOf(request), ...input });
      const { data, warnings } = serializeContactTagChange(result);
      await recordContactTagAudit({
        request,
        action: 'app.contact_tag.merge',
        severity: 'WARNING',
        metadata: {
          source_contact_tag_public_ids: input.sourcePublicIds,
          target_contact_tag_public_id: input.targetPublicId,
          matched_count: data.job?.matched_count ?? 0,
        },
      });
      return successResponse({
        data,
        request_id: getRequestIdentifier(request),
        extraMeta: { warnings },
      });
    },
    deleteContactTag: async (request: ContactTagRequest, reply: FastifyReply) => {
      const contactTagPublicId = contactTagPublicIdOf(request);
      await service.deleteTag({ caller: contactTagCallerOf(request), contactTagPublicId });
      await recordContactTagAudit({
        request,
        action: 'app.contact_tag.delete',
        severity: 'WARNING',
        metadata: { contact_tag_public_id: contactTagPublicId },
      });
      return reply.code(204).send();
    },
  };
}
