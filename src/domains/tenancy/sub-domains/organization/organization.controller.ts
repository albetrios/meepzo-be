import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse, successResponse } from '@/shared/utils/http/response.util.js';
import {
  getActingUserPublicId,
  getRequestIdentifier,
  requireAuth,
  requireOrganizationScope,
  requirePrincipal,
} from '@/shared/utils/http/request.util.js';
import type { OrganizationService } from './organization.service.js';
import type { AuditService } from '@/domains/audit/audit.service.js';
import { AuditSerializer } from '@/domains/audit/audit.serializer.js';
import {
  buildAuditActorFields,
  listBodyFieldNames,
  recordScopedAuditEvent,
} from '@/shared/utils/infrastructure/audit-request-context.util.js';

/**
 * Builds the Fastify handler map for the organization routes — account-level
 * `/organizations` (create, by-slug lookup) and the active-organization
 * `/organization` resource (get/update/delete, logo upload/delete, audit-log
 * listing). Wraps service calls with `requireAuth`, public-id validation, and
 * `successResponse` / `paginatedResponse` shaping. The optional
 * {@link AuditService} is required only by `listOrganizationAuditLogs`. Create, update and
 * delete record a scoped audit event in the organization's own log.
 */
export function createOrganizationController({
  service,
  auditService,
}: {
  service: OrganizationService;
  auditService?: AuditService | undefined;
}) {
  return {
    getOrganization: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const id = requireOrganizationScope(request).organizationPublicId;
      const data = await service.getByPublicId({ public_id: id, user_public_id: auth.userId });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    getOrganizationBySlug: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const { slug } = (request.params as { slug: string }) ?? { slug: '' };
      const data = await service.getBySlug({ slug, user_public_id: auth.userId });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    createOrganization: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      // The request's address picks the currency (change-billing-and-team D3): the service reads its
      // country from the IP-to-place file sign-in uses.
      const data = await service.create({
        body: request.body,
        owner_user_public_id: auth.userId,
        ip_address: request.ip,
      });
      // Recorded in the new organization's own log, so its admins can see who created it.
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'tenancy.organization.create',
          resource_type: 'organization',
          organizationPublicId: data.id,
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    updateOrganization: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requirePrincipal(request);
      const id = requireOrganizationScope(request);
      const data = await service.update({
        scope: id,
        body: request.body,
        updated_by_user_public_id: getActingUserPublicId(auth),
      });
      const changedFields = listBodyFieldNames(request.body);
      await recordScopedAuditEvent({
        request,
        input: {
          ...buildAuditActorFields(auth),
          action: 'tenancy.organization.update',
          resource_type: 'organization',
          organizationPublicId: id.organizationPublicId,
          // A status change (suspend / archive) decides whether the organization can be used at all.
          severity: changedFields.includes('status') ? 'WARNING' : 'INFO',
          metadata: { changed_fields: changedFields },
        },
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    deleteOrganization: async (request: FastifyRequest, reply: FastifyReply) => {
      const auth = requirePrincipal(request);
      const id = requireOrganizationScope(request);
      const { erasedInstagram } = await service.delete(id);
      await recordScopedAuditEvent({
        request,
        input: {
          ...buildAuditActorFields(auth),
          action: 'tenancy.organization.delete',
          resource_type: 'organization',
          organizationPublicId: id.organizationPublicId,
          severity: 'WARNING',
          // Launch D54: the Instagram accounts the delete revoked and erased.
          ...(erasedInstagram === null
            ? {}
            : {
                metadata: {
                  erased_instagram_account_public_ids: erasedInstagram.instagramAccountPublicIds,
                  erased_instagram_post_count: erasedInstagram.erasedPostCount,
                },
              }),
        },
      });
      return reply.code(204).send();
    },
    uploadLogo: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requirePrincipal(request);
      const id = requireOrganizationScope(request);
      const data = await service.uploadLogo({
        scope: id,
        body: request.body,
        updated_by_user_public_id: getActingUserPublicId(auth),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    deleteLogo: async (request: FastifyRequest, reply: FastifyReply) => {
      const auth = requirePrincipal(request);
      const id = requireOrganizationScope(request);
      await service.deleteLogo({
        scope: id,
        updated_by_user_public_id: getActingUserPublicId(auth),
      });
      return reply.code(204).send();
    },
    listOrganizationAuditLogs: async (request: FastifyRequest, _reply: FastifyReply) => {
      if (!auditService) throw new Error('Audit service not configured');
      const scope = requireOrganizationScope(request);
      const organizationId = scope.organizationPublicId;
      const query = {
        ...(request.query as Record<string, unknown>),
        organization_id: organizationId,
      };
      const result = await auditService.listForOrganization({
        organization_public_id: organizationId,
        query,
      });
      // sec-T finding #4 + sec-re-08: route organization-scoped audit log rows through
      // `AuditSerializer.many` so (a) the sensitive-metadata denylist runs and
      // (b) the strip-only allowlist drops every top-level bigint id, surfacing
      // the resolved actor/target/organization public ids instead. The admin
      // path (`audit.controller.ts`) does the same.
      return paginatedResponse({
        data: AuditSerializer.many({ items: result.items, resolution: result.resolution }),
        request_id: getRequestIdentifier(request),
        pagination: {
          per_page: result.limit,
          next: result.next_cursor,
          has_more: result.has_more,
          ...(result.total !== null ? { estimated_total: result.total } : {}),
        },
      });
    },
  };
}
