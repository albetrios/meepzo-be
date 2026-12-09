import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES } from '@/shared/utils/idempotency/idempotency-fingerprint.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import {
  CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT,
  CONTACT_PROPERTY_OPTIONS_MAX_COUNT,
  CONTACT_PROPERTY_RESERVED_KEYS,
  CONTACT_PROPERTY_TYPES,
} from './contact-property.constants.js';
import type { ContactPropertyService } from './contact-property.service.js';
import { createContactPropertyController } from './contact-property.controller.js';
import {
  contactPropertyIdParamsDto,
  createContactPropertyBodyDto,
  listContactPropertiesQueryDto,
  updateContactPropertyBodyDto,
} from './contact-property.dto.js';

/** The Contact property object, as every route's description names it (routes-final § 1.B.6). */
const CONTACT_PROPERTY_OBJECT = `id (cprop_…), channel_account_id, key, label, type (${CONTACT_PROPERTY_TYPES.join(', ')}), options ([{ value, label }] for one_of, else null), created_at and updated_at`;

/**
 * Returns the Fastify plugin that registers the contact property routes (feat-audience routes-final
 * § 1.B, RC-1 … RC-5), mounted under `/api/v1/app`: the list (RC-1), add (RC-2), open (RC-3),
 * change (RC-4) and delete (RC-5).
 *
 * @remarks
 * Gates (1.B.4): `contact:read` on RC-1 and RC-3; `contact:update` on RC-2, RC-4 and RC-5. RC-2
 * needs `X-Idempotency-Key` (`idempotencyRequired`); RC-4 takes an optional `expected_updated_at`;
 * RC-5 answers `204`. A property is a contact's data, no paid work: the writes are plan-open as
 * `CONTACT` (AU-A26). The writes carry the organization-scoped rate limit; the reads ride the
 * global limiter.
 */
export function contactPropertyRoutes(service: ContactPropertyService): FastifyPluginAsync {
  const controller = createContactPropertyController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/contact-properties',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'List contact properties',
          description: `Lists every custom property of one channel account (channel_account_id, required) — at most ${CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT}, oldest first, in one page with no paging. Each is ${CONTACT_PROPERTY_OBJECT}. 404 channel_account_not_found when the account is not this organization's. Team organizations only. Requires CONTACT_READ permission.`,
          tags: ['Contact'],
          querystring: listContactPropertiesQueryDto,
        },
      },
      controller.listContactProperties,
    );
    zodApplication.post(
      '/contact-properties',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          idempotencyRequired: true,
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Create a contact property',
          description: `Adds a custom property to one channel account's contacts: channel_account_id; key (a lowercase letter, then up to 39 lowercase letters, digits or underscores; fixed once created; unique in the account — else 409 contact_property_key_taken; not one of the export's fixed columns ${CONTACT_PROPERTY_RESERVED_KEYS.join(', ')} — else 400; not one that reads as a secret — one of ${[...IDEMPOTENCY_SECRET_RESPONSE_FIELD_NAMES].join(', ')}, or a key holding a secret fragment such as token or password — else 400); label (1–50 characters after trim, unique in the account in any case — else 409 contact_property_label_taken); type (${CONTACT_PROPERTY_TYPES.join(', ')}; fixed once created); options (required for one_of and refused for every other type: 1–${CONTACT_PROPERTY_OPTIONS_MAX_COUNT} { value, label }, value 1–40 lowercase letters, digits or underscores, each value once and each label once in any case). An account holds at most ${CONTACT_PROPERTIES_MAX_PER_CHANNEL_ACCOUNT} — past that 409 resource_limit_reached. Values are set on the contact (PATCH /contacts/{contact_id}, properties) and filtered with the property condition. Answers the property: ${CONTACT_PROPERTY_OBJECT}. 404 channel_account_not_found when the account is not this organization's. Needs X-Idempotency-Key. Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Contact'],
          body: createContactPropertyBodyDto,
        },
      },
      controller.createContactProperty,
    );
    zodApplication.get<{ Params: { contact_property_id: string } }>(
      '/contact-properties/:contact_property_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_READ)],
        schema: {
          summary: 'Get a contact property',
          description: `Opens one custom property: ${CONTACT_PROPERTY_OBJECT}. 404 contact_property_not_found when it is not this organization's or was deleted. Team organizations only. Requires CONTACT_READ permission.`,
          tags: ['Contact'],
          params: contactPropertyIdParamsDto,
        },
      },
      controller.getContactProperty,
    );
    zodApplication.patch<{ Params: { contact_property_id: string } }>(
      '/contact-properties/:contact_property_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Update a contact property',
          description: `Relabels a custom property or changes its options — at least one of label and options; key and type are fixed (sending either answers 400). label: 1–50 characters after trim, unique in the account in any case (else 409 contact_property_label_taken). options (one_of only — else 400): the full new list of 1–${CONTACT_PROPERTY_OPTIONS_MAX_COUNT} { value, label }; a new value adds an option, a new label relabels one, and an option left out is removed together with every contact's value holding it — refused with 409 contact_property_in_use while a saved segment, or a broadcast that is not done or cancelled, names that option in its conditions. Optional expected_updated_at answers 409 record_changed when it changed since it was read. 404 contact_property_not_found when it is not this organization's. Answers the property. Team organizations only. Requires CONTACT_UPDATE permission.`,
          tags: ['Contact'],
          params: contactPropertyIdParamsDto,
          body: updateContactPropertyBodyDto,
        },
      },
      controller.updateContactProperty,
    );
    zodApplication.delete<{ Params: { contact_property_id: string } }>(
      '/contact-properties/:contact_property_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_UPDATE)],
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Delete a contact property',
          description:
            "Deletes a custom property for good, with every contact's value of it. Refused with 409 contact_property_in_use while a saved segment, or a broadcast that is not done or cancelled, names it in its conditions — change those first. A repeat answers 404 contact_property_not_found. Team organizations only. Requires CONTACT_UPDATE permission.",
          tags: ['Contact'],
          params: contactPropertyIdParamsDto,
        },
      },
      controller.deleteContactProperty,
    );
  };
}
