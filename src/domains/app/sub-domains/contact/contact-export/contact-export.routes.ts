import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
  MODERATE_AUTHED_RATE_LIMIT,
} from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { PLAN_GATE_OPEN_REASON } from '@/domains/billing/sub-domains/entitlement/entitlement.constants.js';
import {
  CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS,
  CONTACT_EXPORT_FIXED_COLUMNS,
  CONTACT_EXPORT_KEEP_HOURS,
  CONTACT_EXPORT_MAX_ROWS,
} from './contact-export.constants.js';
import type { ContactExportService } from './contact-export.service.js';
import { createContactExportController } from './contact-export.controller.js';
import { contactExportIdParamsDto, createContactExportBodyDto } from './contact-export.dto.js';

/** The Contact export object, as both routes' descriptions name it (routes-final § 1.D.6). */
const CONTACT_EXPORT_OBJECT = `id (cexp_…), channel_account_id, status (pending, processing, completed, failed), row_count, is_truncated, file_name, byte_size, download_url and download_url_expires_at (both null unless completed and unexpired), expires_at, error_code (selection_invalid, storage_failed, build_failed, export_stuck — null unless failed), created_at, completed_at and failed_at`;

/**
 * Returns the Fastify plugin that registers the contact export routes (feat-audience routes-final
 * § 1.D, RC-7 and RC-8), mounted under `/api/v1/app`: start an export (RC-7) and read it back with
 * a fresh download link (RC-8).
 *
 * @remarks
 * Gates (1.D.4): `contact:export` on both (Owner and Admin), and the requester only — another
 * member's export answers `404`. RC-7 needs `X-Idempotency-Key` (`idempotencyRequired`). Both are
 * plan-open as `CONTACT` (CE11). RC-7 carries the GDPR export's expensive budget keyed per
 * organization + actor (`EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`: its rate limit runs
 * before the controller's `401`, so an API key keyed by IP would share one bucket with every other
 * tenant's integration behind that address — audit #14); RC-8 `MODERATE_AUTHED_RATE_LIMIT` (it
 * mints links).
 */
export function contactExportRoutes(service: ContactExportService): FastifyPluginAsync {
  const controller = createContactExportController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.post(
      '/contact-exports',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_EXPORT)],
        config: {
          idempotencyRequired: true,
          ...EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Start a contact export',
          description: `Starts a CSV export of one channel account's contacts (channel_account_id, required): the contacts named by contact_ids (1–500, no repeats), every match of filter (the contact list's filters, conditions included, without sort and paging; a filter error answers 400 at body.filter…), or — with neither — the whole account; not both (400). The file is built in the background, up to ${CONTACT_EXPORT_MAX_ROWS.toLocaleString('en-US')} rows (past that it is cut and is_truncated is true): a UTF-8 CSV with a byte-order mark, the columns ${CONTACT_EXPORT_FIXED_COLUMNS.join(', ')}, then one column per custom property (a one-of value as its label); dates in ISO 8601, true / false, tags joined with |. Read it back with GET /contact-exports/{contact_export_id} until status is completed. While your export of that account is pending or processing, a new request answers that one. The file and the export are deleted ${CONTACT_EXPORT_KEEP_HOURS} hours after it is built. Answers the export: ${CONTACT_EXPORT_OBJECT}. 404 channel_account_not_found when the account is not this organization's. Needs a signed-in user (an API key answers 401) and X-Idempotency-Key. Team organizations only. Requires CONTACT_EXPORT permission.`,
          tags: ['Contact'],
          body: createContactExportBodyDto,
        },
      },
      controller.createContactExport,
    );
    zodApplication.get<{ Params: { contact_export_id: string } }>(
      '/contact-exports/:contact_export_id',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.CONTACT_EXPORT)],
        config: {
          ...MODERATE_AUTHED_RATE_LIMIT.config,
          planGate: { open: PLAN_GATE_OPEN_REASON.CONTACT },
        },
        schema: {
          summary: 'Get a contact export',
          description: `Reads one of your contact exports: ${CONTACT_EXPORT_OBJECT}. When it is completed and not yet expired, every read answers a fresh download_url valid ${CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS / 60} minutes, which downloads the file under file_name. A pending export not picked up within 2 minutes, or a processing one not done within 15, is started again (at most 3 times, then failed with export_stuck). A failed build is not an error answer: status is failed with error_code. 404 contact_export_not_found when it is not yours, not this organization's, or was deleted. Needs a signed-in user (an API key answers 401). Team organizations only. Requires CONTACT_EXPORT permission.`,
          tags: ['Contact'],
          params: contactExportIdParamsDto,
        },
      },
      controller.getContactExport,
    );
  };
}
