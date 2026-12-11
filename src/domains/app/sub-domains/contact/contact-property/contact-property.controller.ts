import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getActingUserPublicId,
  getRequestIdentifier,
  requireOrganizationScope,
  requirePrincipal,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import type { ContactPropertyService } from './contact-property.service.js';
import type { ContactPropertyCaller } from './contact-property.types.js';
import {
  validateCreateContactPropertyBody,
  validateListContactPropertiesQuery,
  validateUpdateContactPropertyBody,
} from './contact-property.validator.js';

/** A request on one property (RC-3 … RC-5). */
type ContactPropertyRequest = FastifyRequest<{ Params: { contact_property_id: string } }>;

/** The `{contact_property_id}` path id, validated. */
function contactPropertyPublicIdOf(request: ContactPropertyRequest): string {
  return validatePublicIdParam({
    value: request.params.contact_property_id,
    fieldName: 'contact_property_id',
  });
}

/** The caller of a write route: the verified organization scope and the acting user (`usr_…`). */
function contactPropertyCallerOf(request: FastifyRequest): ContactPropertyCaller {
  return {
    scope: requireOrganizationScope(request),
    userPublicId: getActingUserPublicId(requirePrincipal(request)) ?? '',
  };
}

/**
 * Builds the handler map for the contact property routes (feat-audience routes-final § 1.B, RC-1 …
 * RC-5): reads the organization scope, validates the query, path id or body, calls
 * {@link ContactPropertyService} and shapes the answer.
 *
 * @remarks
 * The list answers every property of the account in one `data` array (at most 20, no paging —
 * CP10); the delete answers `204`. No audit entry (the plan names none for these routes).
 */
export function createContactPropertyController(service: ContactPropertyService) {
  return {
    listContactProperties: async (request: FastifyRequest, _reply: FastifyReply) => {
      const query = validateListContactPropertiesQuery(request.query);
      const data = await service.listContactProperties({
        scope: requireOrganizationScope(request),
        channelAccountPublicId: query.channelAccountPublicId,
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    getContactProperty: async (request: ContactPropertyRequest, _reply: FastifyReply) => {
      const data = await service.getContactProperty({
        scope: requireOrganizationScope(request),
        contactPropertyPublicId: contactPropertyPublicIdOf(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    createContactProperty: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.createContactProperty({
        caller: contactPropertyCallerOf(request),
        input: validateCreateContactPropertyBody(request.body),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    updateContactProperty: async (request: ContactPropertyRequest, _reply: FastifyReply) => {
      const data = await service.updateContactProperty({
        caller: contactPropertyCallerOf(request),
        contactPropertyPublicId: contactPropertyPublicIdOf(request),
        input: validateUpdateContactPropertyBody(request.body),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    deleteContactProperty: async (request: ContactPropertyRequest, reply: FastifyReply) => {
      await service.deleteContactProperty({
        caller: contactPropertyCallerOf(request),
        contactPropertyPublicId: contactPropertyPublicIdOf(request),
      });
      return reply.code(204).send();
    },
  };
}
