/**
 * The contact CSV export's vocabulary and limits (feat-audience routes-final § 1.D, CE1–CE9, CEC2): a
 * leaf file of values, so the schema, the service and the job read the same statuses, caps and ages.
 */
import { CONTACT_PROPERTY_RESERVED_KEYS } from '@/domains/app/sub-domains/contact/contact-property/contact-property.constants.js';

/** The export's statuses (1.D.3): `pending` → `processing` → `completed` or `failed`. */
export const CONTACT_EXPORT_STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;

/** One of {@link CONTACT_EXPORT_STATUSES}. */
export type ContactExportStatus = (typeof CONTACT_EXPORT_STATUSES)[number];

/** The statuses of a running export — the one-per-requester-and-account index's (CE3). */
export const CONTACT_EXPORT_RUNNING_STATUSES = ['pending', 'processing'] as const;

/**
 * Why a build failed (1.D.3): the status read gave up re-queuing it (CE9), the stored selection no
 * longer reads, the storage write failed, or anything else broke the build.
 */
export const CONTACT_EXPORT_ERROR_CODES = [
  'export_stuck',
  'selection_invalid',
  'storage_failed',
  'build_failed',
] as const;

/** One of {@link CONTACT_EXPORT_ERROR_CODES}. */
export type ContactExportErrorCode = (typeof CONTACT_EXPORT_ERROR_CODES)[number];

/**
 * The most rows one export writes (CE4, AU-D17): past it the file is cut and the export marked
 * `is_truncated`.
 *
 * @remarks
 * Rationale: the CSV is built in one buffer and uploaded with one `putObject` — 100,000 rows are
 * about 30–50 MB, bounded further by one running export per requester and account (CE3); it is
 * also the bulk selection's cap (`CONTACT_BULK_ACTION_MATCH_MAX_COUNT`). Consequences of change:
 * increasing → a larger buffer in the worker and a longer build (the per-page counts grow with
 * it); decreasing → more exports cut short. Last reviewed: 2026-12-09.
 */
export const CONTACT_EXPORT_MAX_ROWS = 100_000;

/**
 * How many contacts one build page reads (CE4): each page is one short organization-scoped unit of
 * work — the contacts, their engagement counts and their property values.
 *
 * @remarks
 * Rationale: the plan's 1,000 — one page's `messages_sent` count reads every stored message of the
 * page's contacts' conversations (12 months), so a page stays one bounded read, and a 100,000-row
 * export is at most 100 units. Consequences of change: increasing → fewer but longer units (a
 * longer-held pooled connection per page); decreasing → more round trips. Last reviewed:
 * 2026-12-09.
 */
export const CONTACT_EXPORT_PAGE_SIZE = 1_000;

/**
 * How long an export's row and file are kept (CE7, AU-D17): `expires_at` is `created_at + 24 h`,
 * reset to `completed_at + 24 h` at completion; the hourly clean-up deletes the file, then the row.
 *
 * @remarks
 * Rationale: an export is a one-off download of personal data; a day covers the requester's poll
 * and download and bounds how long an erased contact can sit in a file (CE10). Consequences of
 * change: increasing → personal data held longer outside the contact table (update
 * `data-lifecycle-deletion.md`); decreasing → a requester who comes back later finds it gone (404).
 * Last reviewed: 2026-12-09.
 */
export const CONTACT_EXPORT_KEEP_HOURS = 24;

/**
 * How long one download link is valid (CE6): a fresh presigned GET is minted on every status read
 * while the export is `completed` and unexpired.
 *
 * @remarks
 * Rationale: the GDPR export's 15 minutes (`USER_DATA_EXPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS`,
 * sec-U6) — long enough for the browser's one download, short enough that a leaked link dies fast;
 * every mint is audited (`app.contact_export.url_minted`). Consequences of change: increasing → a
 * longer replay window for a leaked link; decreasing → a slow download may outlive its link. Last
 * reviewed: 2026-12-09.
 */
export const CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS = 15 * 60;

/**
 * A `pending` export older than this (since its last queue) is treated as lost and re-queued by the
 * requester's status read (CE9, AU-A15).
 *
 * @remarks
 * Rationale: the job is added right after the commit and the queue picks it up in seconds; two
 * minutes is the resume duties' stale age. Consequences of change: decreasing → a busy queue's
 * waiting job may be added twice (the job id holds one per attempt, the claim lets one build);
 * increasing → a lost job waits longer. Last reviewed: 2026-12-09.
 */
export const CONTACT_EXPORT_PENDING_STALE_SECONDS = 2 * 60;

/**
 * A `processing` export whose build started longer ago than this is treated as lost and re-queued
 * by the requester's status read (CE9, AU-A15).
 *
 * @remarks
 * Rationale: a 100,000-row build is 100 short pages and one upload — well under 15 minutes; past
 * that the worker most likely died. Consequences of change: decreasing → a slow but live build may
 * be started again (its late completion is refused by the claim check, so one file wins);
 * increasing → a crashed build waits longer. Last reviewed: 2026-12-09.
 */
export const CONTACT_EXPORT_PROCESSING_STALE_SECONDS = 15 * 60;

/**
 * The most builds one export gets (CE9): the first queue counts as the first; a stale export at
 * this count is failed with `export_stuck` instead of re-queued.
 */
export const CONTACT_EXPORT_MAX_ATTEMPTS = 3;

/** The object key prefix of the export files: `contact-export/<org_…>/<cexp_…>.csv` (CE7). */
export const CONTACT_EXPORT_S3_PREFIX = 'contact-export';

/** The stored file's content type (AU-A14: UTF-8, with a byte-order mark). */
export const CONTACT_EXPORT_CONTENT_TYPE = 'text/csv; charset=utf-8';

/** The byte-order mark that opens the file, so spreadsheet apps read it as UTF-8 (AU-A14). */
export const CONTACT_EXPORT_BYTE_ORDER_MARK = '\uFEFF';

/** The audit resource type of the export entries (`app.contact_export.create`, `…url_minted`). */
export const CONTACT_EXPORT_AUDIT_RESOURCE_TYPE = 'contact_export';

/** The longest stored file name (the column `contact_exports.file_name`, `varchar(255)`). */
export const CONTACT_EXPORT_FILE_NAME_MAX_LENGTH = 255;

/**
 * The CSV's fixed columns, in order (CE5, AU-D16): the API names as headers (AU-A14) — the same
 * list a custom property's key may not take (`CONTACT_PROPERTY_RESERVED_KEYS`, CP2) — then one
 * column per custom property. Never the team's private note, the Instagram user id or the picture
 * link.
 */
export const CONTACT_EXPORT_FIXED_COLUMNS = CONTACT_PROPERTY_RESERVED_KEYS;

/** One of {@link CONTACT_EXPORT_FIXED_COLUMNS}. */
export type ContactExportFixedColumn = (typeof CONTACT_EXPORT_FIXED_COLUMNS)[number];
