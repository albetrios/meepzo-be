import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireAuth,
  requireOrganizationScope,
  requirePrincipal,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import {
  buildAuditActorFields,
  recordScopedAuditEvent,
} from '@/shared/utils/infrastructure/audit-request-context.util.js';
import { CONTACT_EXPORT_AUDIT_RESOURCE_TYPE } from './contact-export.constants.js';
import type { ContactExportService } from './contact-export.service.js';
import type { ContactExportCaller, ContactExportCreateInput } from './contact-export.types.js';
import { validateCreateContactExportBody } from './contact-export.validator.js';

/** A request on one export (RC-8). */
type ContactExportRequest = FastifyRequest<{ Params: { contact_export_id: string } }>;

/**
 * The caller of an export route (CE2): the verified organization scope and the signed-in user, the
 * export's requester and only reader — an organization API key has no user, so it gets `401`.
 */
function contactExportCallerOf(request: FastifyRequest): ContactExportCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: requireAuth(request).userId,
  };
}

/** The audit's `selection` (CEC6): the named contacts, the filter, or the whole account. */
function exportSelectionKind(input: ContactExportCreateInput): 'ids' | 'filter' | 'account' {
  if (input.contactPublicIds !== null) return 'ids';
  if (input.filter !== null) return 'filter';
  return 'account';
}

/** Writes one export audit entry after the route's work committed (best-effort, `INFO`). */
async function recordContactExportAudit({
  request,
  action,
  metadata,
}: {
  request: FastifyRequest;
  action: 'app.contact_export.create' | 'app.contact_export.url_minted';
  metadata: Record<string, unknown>;
}): Promise<void> {
  await recordScopedAuditEvent({
    request,
    input: {
      ...buildAuditActorFields(requirePrincipal(request)),
      action,
      resource_type: CONTACT_EXPORT_AUDIT_RESOURCE_TYPE,
      organizationPublicId: requireOrganizationScope(request).organizationPublicId,
      severity: 'INFO',
      metadata,
    },
  });
}

/**
 * Builds the handler map for the contact export routes (feat-audience routes-final § 1.D, RC-7 and
 * RC-8): reads the requester, validates the body or the path id, calls {@link ContactExportService}
 * and shapes the answer.
 *
 * @remarks
 * Audit (CEC6): `app.contact_export.create` (resource type `contact_export`, metadata
 * `contact_export_public_id`, `channel_account_public_id` and `selection` `ids`, `filter` or
 * `account`) when RC-7 created an export — not when it answered the requester's running one; and
 * `app.contact_export.url_minted` (metadata `contact_export_public_id`) on every RC-8 read that
 * minted a download link (CE6), as the GDPR export records each mint. Both after the work, best
 * effort.
 */
export function createContactExportController(service: ContactExportService) {
  return {
    createContactExport: async (request: FastifyRequest, _reply: FastifyReply) => {
      const caller = contactExportCallerOf(request);
      const input = validateCreateContactExportBody(request.body);
      const { contactExport, isCreated } = await service.requestExport({ caller, input });
      if (isCreated) {
        await recordContactExportAudit({
          request,
          action: 'app.contact_export.create',
          metadata: {
            contact_export_public_id: contactExport.id,
            channel_account_public_id: contactExport.channel_account_id,
            selection: exportSelectionKind(input),
          },
        });
      }
      return successResponse({ data: contactExport, request_id: getRequestIdentifier(request) });
    },
    getContactExport: async (request: ContactExportRequest, _reply: FastifyReply) => {
      const caller = contactExportCallerOf(request);
      const contactExportPublicId = validatePublicIdParam({
        value: request.params.contact_export_id,
        fieldName: 'contact_export_id',
      });
      const { contactExport, isDownloadUrlMinted } = await service.getExport({
        caller,
        contactExportPublicId,
      });
      if (isDownloadUrlMinted) {
        await recordContactExportAudit({
          request,
          action: 'app.contact_export.url_minted',
          metadata: { contact_export_public_id: contactExport.id },
        });
      }
      return successResponse({ data: contactExport, request_id: getRequestIdentifier(request) });
    },
  };
}
