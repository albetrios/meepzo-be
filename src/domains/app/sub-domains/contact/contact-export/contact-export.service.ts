import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { channelAccountNotFoundError } from '@/domains/app/sub-domains/channel-account/channel-account-error.util.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import type {
  ContactExportPage,
  ContactPropertyValueOutput,
  ContactSelection,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import type { ContactPropertyService } from '@/domains/app/sub-domains/contact/contact-property/contact-property.service.js';
import type { ContactPropertyColumn } from '@/domains/app/sub-domains/contact/contact-property/contact-property.types.js';
import { NotFoundError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { isPostgresUniqueViolation } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { toCsv } from '@/shared/utils/text/csv.util.js';
import {
  CONTACT_EXPORT_BYTE_ORDER_MARK,
  CONTACT_EXPORT_CONTENT_TYPE,
  CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS,
  CONTACT_EXPORT_FILE_NAME_MAX_LENGTH,
  CONTACT_EXPORT_FIXED_COLUMNS,
  CONTACT_EXPORT_MAX_ROWS,
  CONTACT_EXPORT_PAGE_SIZE,
  CONTACT_EXPORT_S3_PREFIX,
  type ContactExportErrorCode,
  type ContactExportFixedColumn,
} from './contact-export.constants.js';
import type {
  ContactExportChannelAccount,
  ContactExportRepository,
  ContactExportRow,
} from './contact-export.repository.js';
import { serializeContactExport } from './contact-export.serializer.js';
import type {
  ContactExportBuildOutcome,
  ContactExportCaller,
  ContactExportCreateInput,
  ContactExportQueuePort,
  ContactExportReadResult,
  ContactExportRequestResult,
} from './contact-export.types.js';

/**
 * `404 contact_export_not_found` — absent, purged, another organization's or another member's
 * (CE2, 1.D.9).
 *
 * @remarks
 * Failure modes: none — it builds the error. Side effects: none.
 */
export function contactExportNotFoundError(): NotFoundError {
  return new NotFoundError('Contact export').withReason('contact_export_not_found');
}

/** Runs one unit of work in the job's database slot (the task runtime's), or directly. */
type DatabaseSlotRunner = <T>(callback: () => Promise<T>) => Promise<T>;

/** What the build's claim read (WC-5): the row, its account, its property columns and requester. */
interface ContactExportClaim {
  organizationId: number;
  row: ContactExportRow;
  account: ContactExportChannelAccount;
  propertyColumns: ContactPropertyColumn[];
  /** `usr_…` of the requester; empty when that user is gone (`assignee=me` then selects nobody). */
  requesterUserPublicId: string;
}

/** The built file (WC-5): the CSV's bytes and what the row records about it. */
interface ContactExportFile {
  body: Buffer;
  rowCount: number;
  isTruncated: boolean;
}

/**
 * The export services and ports the app container wires (CEC5).
 *
 * @remarks
 * Notes: `contactService` and `contactPropertyService` read the contacts, her counts and her
 * property values; `objectStorage` stores the file and mints its links (the container passes the
 * S3 adapter); `exportQueue` adds the build to the shared database-task queue (AU-A20) — so the
 * service imports no channel and no adapter.
 */
export interface ContactExportServiceDependencies {
  contactExportRepository: ContactExportRepository;
  organizationService: Pick<
    OrganizationService,
    | 'requireOrganizationByPublicId'
    | 'resolveUserInternalIdByPublicId'
    | 'resolveUserPublicIdByInternalId'
  >;
  contactService: Pick<ContactService, 'checkExportFilter' | 'readExportPage'>;
  contactPropertyService: Pick<
    ContactPropertyService,
    'listPropertyColumns' | 'listValuesForContacts'
  >;
  objectStorage: ObjectStoragePort;
  exportQueue: ContactExportQueuePort;
}

/** The object key of an export's file: `contact-export/<org_…>/<cexp_…>.csv` — public ids only (CE7). */
function contactExportS3Key({
  organizationPublicId,
  contactExportPublicId,
}: {
  organizationPublicId: string;
  contactExportPublicId: string;
}): string {
  return `${CONTACT_EXPORT_S3_PREFIX}/${organizationPublicId}/${contactExportPublicId}.csv`;
}

/**
 * The download name (1.D.3): `contacts-<username or cha_…>-<YYYY-MM-DD>.csv` — the account's shown
 * name without its `@`, letters, digits, `.` and `_` only; its `cha_…` when nothing is left; the
 * name cut to fit {@link CONTACT_EXPORT_FILE_NAME_MAX_LENGTH}.
 */
function contactExportFileName({
  account,
  builtAt,
}: {
  account: ContactExportChannelAccount;
  builtAt: Date;
}): string {
  const suffix = `-${builtAt.toISOString().slice(0, 10)}.csv`;
  const prefix = 'contacts-';
  const username = account.display_name
    .replace(/^@/, '')
    .replaceAll(/[^A-Za-z0-9._]/g, '')
    .slice(0, CONTACT_EXPORT_FILE_NAME_MAX_LENGTH - prefix.length - suffix.length);
  return `${prefix}${username === '' ? account.public_id : username}${suffix}`;
}

/**
 * One CSV row (CE5, AU-A14): the fixed columns from her row, activity and counts, then her property
 * values by key — a `one_of` value as its option's label; a property she has no value for is absent
 * (an empty cell). Dates and booleans are written by `toCsv` (ISO, `true` / `false`), tags joined
 * with `|`.
 */
function toExportRecord({
  contact,
  propertyColumns,
  values,
}: {
  contact: ContactExportPage['contacts'][number];
  propertyColumns: readonly ContactPropertyColumn[];
  values: Readonly<Record<string, ContactPropertyValueOutput>> | undefined;
}): Record<string, unknown> {
  const fixed = {
    username: contact.username,
    full_name: contact.full_name,
    email: contact.email,
    phone: contact.phone,
    followers_count: contact.followers_count,
    is_following_account: contact.is_following_account,
    is_followed_by_account: contact.is_followed_by_account,
    tags: contact.tags,
    came_in_via: contact.came_in_via,
    first_seen_at: contact.first_seen_at,
    last_message_received_at: contact.last_message_received_at,
    messages_sent: contact.messagesSent,
    comments: contact.comment_count,
    automations_triggered: contact.automationsTriggered,
  } satisfies Record<ContactExportFixedColumn, unknown>;
  const record: Record<string, unknown> = { ...fixed };
  for (const column of propertyColumns) {
    const value = values?.[column.key];
    record[column.key] =
      column.type === 'one_of' && value !== undefined
        ? (column.options?.find((option) => option.value === value)?.label ?? value)
        : value;
  }
  return record;
}

/**
 * The contact CSV export (feat-audience routes-final § 1.D, CE1–CE10, CEC5): RC-7 starts one (or
 * answers the requester's running one), RC-8 reads it back with a fresh download link, and the
 * `contact-export` job builds the file.
 *
 * @remarks
 * - **Algorithm:** {@link requestExport} checks the request in one unit (team organization, the
 *   account, the filter), returns the requester's running export of that account or inserts a
 *   `pending` one (attempt 1), then queues the build after the commit. {@link getExport} reads the
 *   requester's own export; a stale running one is re-queued (attempt + 1) or, with no attempt
 *   left, failed `export_stuck` (CE9); a completed, unexpired one gets a fresh 15-minute presigned
 *   link, outside any unit. {@link buildExport} claims the row, reads the account's contacts in
 *   pages of 1,000 (each its own unit: the page, her counts, her property values) up to 100,000
 *   rows, uploads the CSV once outside any unit, then completes the row in a final unit.
 * - **Failure modes:** `404 channel_account_not_found`, `404 contact_export_not_found`, `400` at
 *   `body.filter…`, `422` / `404 team_organization_required` on a personal organization. The build
 *   ends `failed` with `selection_invalid` (the stored filter no longer reads), `storage_failed`
 *   (the upload failed) or `build_failed` (anything else, then rethrown); a build whose claim was
 *   lost (the status read restarted it) writes nothing.
 * - **Side effects:** `app.contact_exports` rows; one `contact-export` job per queue; one object per
 *   export (`contact-export/<org_…>/<cexp_…>.csv`); presigned links.
 * - **Notes:** no notification (CE8) — the screen polls RC-8. The file is never rewritten, so an
 *   erased contact may sit in it until it is purged, 24 hours at most (CE10).
 */
export class ContactExportService {
  constructor(private readonly dependencies: ContactExportServiceDependencies) {}

  /**
   * RC-7 (CE1, CE3): starts an export of one account's contacts — the named ids, the filter's
   * matches or the whole account — or answers the requester's running export of that account.
   *
   * @remarks
   * Algorithm: one unit — the team check (`422` on a personal organization), the account (`404
   * channel_account_not_found`), the filter checked as the bulk routes check theirs (`400` at
   * `body.filter…`), the requester's running export (answered as it is), else a `pending` row
   * (attempt 1, its object key, kept 24 hours); a race on the one-running index re-reads the
   * winner. After the commit the build is queued — a failed add is logged, never thrown: the
   * requester's status read re-queues it after 2 minutes (CE9). Side effects: the row; one job.
   */
  async requestExport({
    caller,
    input,
  }: {
    caller: ContactExportCaller;
    input: ContactExportCreateInput;
  }): Promise<ContactExportRequestResult> {
    const { scope, userPublicId } = caller;
    let request: { row: ContactExportRow; channelAccountPublicId: string; isCreated: boolean };
    try {
      request = await withAppDatabaseContext({
        scope,
        callback: async () => {
          const { organizationId, requesterId } = await this.requireTeamRequester({
            caller,
            isWrite: true,
          });
          const account = await this.requireChannelAccount({
            organizationId,
            channelAccountPublicId: input.channelAccountPublicId,
          });
          if (input.filter !== null) {
            await this.dependencies.contactService.checkExportFilter({
              organizationId,
              channelAccountId: account.id,
              filter: input.filter,
              userPublicId,
            });
          }
          const running = await this.dependencies.contactExportRepository.findRunning({
            organizationId,
            channelAccountId: account.id,
            requestedByUserId: requesterId,
          });
          if (running !== null) {
            return { row: running, channelAccountPublicId: account.public_id, isCreated: false };
          }
          const contactExportPublicId = generatePublicId('contactExport');
          const selection: ContactSelection = {
            contactPublicIds: input.contactPublicIds,
            filter: input.filter,
          };
          const row = await this.dependencies.contactExportRepository.insert({
            organizationId,
            channelAccountId: account.id,
            publicId: contactExportPublicId,
            requestedByUserId: requesterId,
            selection,
            s3Key: contactExportS3Key({
              organizationPublicId: scope.organizationPublicId,
              contactExportPublicId,
            }),
          });
          return { row, channelAccountPublicId: account.public_id, isCreated: true };
        },
      });
    } catch (error) {
      if (!isPostgresUniqueViolation(error)) throw error;
      request = await this.readRunningAfterRace({ caller, input, error });
    }
    if (request.isCreated) {
      await this.enqueueQuietly({
        organizationPublicId: scope.organizationPublicId,
        requesterUserPublicId: userPublicId,
        row: request.row,
      });
    }
    return {
      contactExport: serializeContactExport({
        row: request.row,
        channel_account_public_id: request.channelAccountPublicId,
      }),
      isCreated: request.isCreated,
    };
  }

  /**
   * RC-8 (CE2, CE6, CE9): the requester's own export, re-queuing a stale running one, with a fresh
   * download link when it is completed and unexpired.
   *
   * @remarks
   * Algorithm: one unit — the team check (`404 team_organization_required` on a personal
   * organization), the export by public id for this requester (`404 contact_export_not_found` for
   * another member's, another organization's or a purged one); a running export past its stale age
   * (2 minutes `pending`, 15 minutes `processing`) with no attempt left is failed `export_stuck`,
   * else it is put back to `pending` with one more attempt and queued after the commit. A
   * `completed` export whose `expires_at` is ahead gets a presigned GET valid 15 minutes, named
   * `file_name`, minted outside any unit on every read. Side effects: the row on a re-queue or a
   * give-up; one job on a re-queue; a presigned link (the controller audits it).
   */
  async getExport({
    caller,
    contactExportPublicId,
  }: {
    caller: ContactExportCaller;
    contactExportPublicId: string;
  }): Promise<ContactExportReadResult> {
    const read = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const { organizationId, requesterId } = await this.requireTeamRequester({
          caller,
          isWrite: false,
        });
        const found = await this.dependencies.contactExportRepository.findForRequester({
          organizationId,
          contactExportPublicId,
          requestedByUserId: requesterId,
        });
        if (found === null) throw contactExportNotFoundError();
        const channelAccountPublicId = found.channel_account_public_id;
        if (found.status !== 'pending' && found.status !== 'processing') {
          return { row: found, channelAccountPublicId, isRequeued: false };
        }
        const restarted = await this.restartIfStale({ organizationId, row: found });
        return { ...restarted, channelAccountPublicId };
      },
    });
    if (read.isRequeued) {
      // Only the requester reads her export (CE2), so the caller is the build's requester.
      await this.enqueueQuietly({
        organizationPublicId: caller.scope.organizationPublicId,
        requesterUserPublicId: caller.userPublicId,
        row: read.row,
      });
    }
    const download = await this.mintDownload(read.row);
    return {
      contactExport: serializeContactExport({
        row: read.row,
        channel_account_public_id: read.channelAccountPublicId,
        download,
      }),
      isDownloadUrlMinted: download !== undefined,
    };
  }

  /**
   * WC-5 — builds one export's CSV and stores it (the `contact-export` job, CE4–CE7).
   *
   * @remarks
   * - **Algorithm:** the claim (`pending` → `processing`, in one unit with the account, its property
   *   columns and the requester's public id) — not `pending` → `skipped`; then pages of
   *   {@link CONTACT_EXPORT_PAGE_SIZE} in internal-key order, each its own unit in the job's slot:
   *   `ContactService.readExportPage` (the stored selection, her counts) and
   *   `ContactPropertyService.listValuesForContacts`, written straight to CSV text with the fixed
   *   column list; past {@link CONTACT_EXPORT_MAX_ROWS} the file is cut and marked truncated (the
   *   last page asks one row more to know). The file — a byte-order mark, then the CSV — is
   *   uploaded with one `putObject` outside any unit; a final unit completes the row
   *   (`expires_at = completed_at + 24 h`).
   * - **Failure modes:** an unreadable stored filter → `failed` `selection_invalid`; an upload error
   *   → `failed` `storage_failed`; any other error → `failed` `build_failed` (best effort) and
   *   rethrown (the job's one attempt, then the dead letter). The final unit failing deletes the
   *   object (best effort) and rethrows. A lost claim (restarted by the status read) writes nothing
   *   and keeps the object — the restarted build writes the same key.
   * - **Side effects:** the row; one object.
   * - **Notes:** `scope` is the job's and names the requester: a saved `assignee=me` filter reads
   *   her membership through `auth.users`, whose row-level security shows a user only her own row.
   *   `limits` is injectable for tests (a small cap or page).
   */
  async buildExport({
    scope,
    contactExportPublicId,
    runInDatabaseSlot,
    limits,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    contactExportPublicId: string;
    /** The job's database slot; absent = run the unit directly. */
    runInDatabaseSlot?: DatabaseSlotRunner | undefined;
    limits?: { maxRows: number; pageSize: number } | undefined;
  }): Promise<ContactExportBuildOutcome> {
    const inSlot: DatabaseSlotRunner = runInDatabaseSlot ?? ((callback) => callback());
    const claim = await inSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: () => this.claimForBuild({ scope, contactExportPublicId }),
      }),
    );
    if (claim === null) return { kind: 'skipped' };
    const failBuild = (errorCode: ContactExportErrorCode) =>
      this.failClaimedBuild({ scope, claim, errorCode, inSlot });
    let file: ContactExportFile | 'unreadable';
    try {
      file = await this.buildFile({
        scope,
        claim,
        inSlot,
        maxRows: limits?.maxRows ?? CONTACT_EXPORT_MAX_ROWS,
        pageSize: limits?.pageSize ?? CONTACT_EXPORT_PAGE_SIZE,
      });
    } catch (error) {
      await failBuild('build_failed').catch(() => undefined);
      throw error;
    }
    if (file === 'unreadable') return failBuild('selection_invalid');
    // The row's object-storage path, not a secret: gitleaks' generic-api-key rule matches the name.
    const s3Key = claim.row.s3_key; // gitleaks:allow
    try {
      await this.dependencies.objectStorage.putObject({
        key: s3Key,
        body: file.body,
        contentType: CONTACT_EXPORT_CONTENT_TYPE,
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: scope.organizationPublicId,
          contactExportPublicId,
          error_name: (error as Error | null)?.name,
        },
        'app.contact_export.storage_failed',
      );
      return failBuild('storage_failed');
    }
    return this.completeBuild({ scope, claim, file, s3Key, inSlot });
  }

  /** The caller's organization (team only) and her internal user id, in the caller's unit. */
  private async requireTeamRequester({
    caller,
    isWrite,
  }: {
    caller: ContactExportCaller;
    isWrite: boolean;
  }): Promise<{ organizationId: number; requesterId: number }> {
    const organization = await this.dependencies.organizationService.requireOrganizationByPublicId(
      caller.scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    const requesterId = await this.dependencies.organizationService.resolveUserInternalIdByPublicId(
      caller.userPublicId,
    );
    if (requesterId === null) {
      if (isWrite) throw new NotFoundError('User');
      throw contactExportNotFoundError();
    }
    return { organizationId: organization.id, requesterId };
  }

  /** The organization's channel account by public id, else `404 channel_account_not_found`. */
  private async requireChannelAccount({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<ContactExportChannelAccount> {
    const account = await this.dependencies.contactExportRepository.findChannelAccount({
      organizationId,
      channelAccountPublicId,
    });
    if (account === null) throw channelAccountNotFoundError();
    return account;
  }

  /**
   * RC-7 lost a race on the one-running index (CE3): the winner's running export, read in a fresh
   * unit (the failed insert ended the first); the error again when none is running any more.
   */
  private async readRunningAfterRace({
    caller,
    input,
    error,
  }: {
    caller: ContactExportCaller;
    input: ContactExportCreateInput;
    error: unknown;
  }): Promise<{ row: ContactExportRow; channelAccountPublicId: string; isCreated: boolean }> {
    const running = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const { organizationId, requesterId } = await this.requireTeamRequester({
          caller,
          isWrite: true,
        });
        const account = await this.requireChannelAccount({
          organizationId,
          channelAccountPublicId: input.channelAccountPublicId,
        });
        const row = await this.dependencies.contactExportRepository.findRunning({
          organizationId,
          channelAccountId: account.id,
          requestedByUserId: requesterId,
        });
        return row === null ? null : { row, channelAccountPublicId: account.public_id };
      },
    });
    if (running === null) throw error;
    return { ...running, isCreated: false };
  }

  /**
   * A running export past its stale age (CE9, WC-6), in the caller's unit: failed `export_stuck`
   * with no attempt left, else back to `pending` with one more attempt; unchanged otherwise.
   */
  private async restartIfStale({
    organizationId,
    row,
  }: {
    organizationId: number;
    row: ContactExportRow;
  }): Promise<{ row: ContactExportRow; isRequeued: boolean }> {
    const repository = this.dependencies.contactExportRepository;
    const stuck = await repository.failStale({ organizationId, contactExportId: row.id });
    if (stuck !== null) return { row: stuck, isRequeued: false };
    const requeued = await repository.requeueStale({ organizationId, contactExportId: row.id });
    return requeued === null ? { row, isRequeued: false } : { row: requeued, isRequeued: true };
  }

  /** A fresh 15-minute link for a completed, unexpired export (CE6), outside any unit; else none. */
  private async mintDownload(
    row: ContactExportRow,
  ): Promise<{ url: string; expiresAt: Date } | undefined> {
    if (
      row.status !== 'completed' ||
      row.file_name === null ||
      row.expires_at.getTime() <= Date.now()
    ) {
      return undefined;
    }
    const expiresAt = new Date(Date.now() + CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS * 1000);
    const url = await this.dependencies.objectStorage.createPresignedDownloadUrl({
      key: row.s3_key,
      expiresInSeconds: CONTACT_EXPORT_DOWNLOAD_LINK_SECONDS,
      fileName: row.file_name,
    });
    return { url, expiresAt };
  }

  /**
   * Queues the build of `row`'s current attempt after a commit, naming its requester (the build's
   * scope): a failure is logged, never thrown.
   */
  private async enqueueQuietly({
    organizationPublicId,
    requesterUserPublicId,
    row,
  }: {
    organizationPublicId: string;
    requesterUserPublicId: string;
    row: ContactExportRow;
  }): Promise<void> {
    try {
      await this.dependencies.exportQueue.enqueueContactExport({
        organizationPublicId,
        contactExportPublicId: row.public_id,
        requesterUserPublicId,
        attemptNumber: row.attempt_count,
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId,
          contactExportPublicId: row.public_id,
          error_name: (error as Error | null)?.name,
        },
        'app.contact_export.enqueue_failed',
      );
    }
  }

  /** The build's claim unit (WC-5): the row moved to `processing`, its account, columns and requester. */
  private async claimForBuild({
    scope,
    contactExportPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    contactExportPublicId: string;
  }): Promise<ContactExportClaim | null> {
    const organization = await this.dependencies.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    const repository = this.dependencies.contactExportRepository;
    const row = await repository.claimForBuild({
      organizationId: organization.id,
      contactExportPublicId,
    });
    if (row === null) return null;
    const account = await repository.findChannelAccountById({
      organizationId: organization.id,
      channelAccountId: row.channel_account_id,
    });
    if (account === null) return null;
    const propertyColumns = await this.dependencies.contactPropertyService.listPropertyColumns({
      organizationId: organization.id,
      channelAccountId: account.id,
    });
    const requesterUserPublicId =
      row.requested_by_user_id === null
        ? null
        : await this.dependencies.organizationService.resolveUserPublicIdByInternalId(
            row.requested_by_user_id,
          );
    return {
      organizationId: organization.id,
      row,
      account,
      propertyColumns,
      requesterUserPublicId: requesterUserPublicId ?? '',
    };
  }

  /**
   * The CSV's bytes (CE4, CE5, AU-A14): the header (fixed columns, then the property keys), then the
   * contacts page by page — each page its own unit — up to `maxRows`; `unreadable` when the stored
   * filter no longer reads.
   */
  private async buildFile({
    scope,
    claim,
    inSlot,
    maxRows,
    pageSize,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    claim: ContactExportClaim;
    inSlot: DatabaseSlotRunner;
    maxRows: number;
    pageSize: number;
  }): Promise<ContactExportFile | 'unreadable'> {
    const columns = [
      ...CONTACT_EXPORT_FIXED_COLUMNS,
      ...claim.propertyColumns.map((column) => column.key),
    ];
    const header = toCsv({ rows: [], columns });
    const chunks = [CONTACT_EXPORT_BYTE_ORDER_MARK, header];
    let rowCount = 0;
    let isTruncated = false;
    let afterContactId = 0;
    for (;;) {
      const remaining = maxRows - rowCount;
      const limit = Math.min(pageSize, remaining + 1);
      const page = await inSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: () => this.readExportRecords({ claim, afterContactId, limit }),
        }),
      );
      if (page === 'unreadable') return 'unreadable';
      let records = page.records;
      if (records.length > remaining) {
        isTruncated = true;
        records = records.slice(0, remaining);
      }
      // Every page carries the same header line; only the first keeps it.
      chunks.push(toCsv({ rows: records, columns }).slice(header.length));
      rowCount += records.length;
      if (isTruncated || page.records.length < limit || page.lastContactId === null) break;
      afterContactId = page.lastContactId;
    }
    return { body: Buffer.from(chunks.join(''), 'utf8'), rowCount, isTruncated };
  }

  /** One page's CSV records (WC-5), in the page's unit: the contacts, her counts and her values. */
  private async readExportRecords({
    claim,
    afterContactId,
    limit,
  }: {
    claim: ContactExportClaim;
    afterContactId: number;
    limit: number;
  }): Promise<{ records: Record<string, unknown>[]; lastContactId: number | null } | 'unreadable'> {
    const page = await this.dependencies.contactService.readExportPage({
      organizationId: claim.organizationId,
      channelAccountId: claim.account.id,
      selection: claim.row.selection,
      requesterUserPublicId: claim.requesterUserPublicId,
      afterContactId,
      limit,
    });
    if (page === 'unreadable') return 'unreadable';
    const values =
      claim.propertyColumns.length === 0 || page.contacts.length === 0
        ? new Map<number, Readonly<Record<string, ContactPropertyValueOutput>>>()
        : await this.dependencies.contactPropertyService.listValuesForContacts({
            organizationId: claim.organizationId,
            contactIds: page.contacts.map((contact) => contact.id),
          });
    return {
      records: page.contacts.map((contact) =>
        toExportRecord({
          contact,
          propertyColumns: claim.propertyColumns,
          values: values.get(contact.id),
        }),
      ),
      lastContactId: page.lastContactId,
    };
  }

  /** Fails the claimed build with `errorCode` in its own unit (WC-5); a lost claim writes nothing. */
  private async failClaimedBuild({
    scope,
    claim,
    errorCode,
    inSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    claim: ContactExportClaim;
    errorCode: ContactExportErrorCode;
    inSlot: DatabaseSlotRunner;
  }): Promise<ContactExportBuildOutcome> {
    const isFailed = await inSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: () =>
          this.dependencies.contactExportRepository.fail({
            organizationId: claim.organizationId,
            contactExportId: claim.row.id,
            attemptCount: claim.row.attempt_count,
            errorCode,
          }),
      }),
    );
    return isFailed ? { kind: 'failed', errorCode } : { kind: 'superseded' };
  }

  /**
   * The final unit (WC-5, CE7): the row completed with its counts, file name and size; a unit that
   * fails deletes the object (best effort) and rethrows; a lost claim keeps the object (the
   * restarted build writes the same key).
   */
  private async completeBuild({
    scope,
    claim,
    file,
    s3Key,
    inSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    claim: ContactExportClaim;
    file: ContactExportFile;
    s3Key: string;
    inSlot: DatabaseSlotRunner;
  }): Promise<ContactExportBuildOutcome> {
    const byteSize = file.body.length;
    let isCompleted: boolean;
    try {
      isCompleted = await inSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: () =>
            this.dependencies.contactExportRepository.complete({
              organizationId: claim.organizationId,
              contactExportId: claim.row.id,
              attemptCount: claim.row.attempt_count,
              rowCount: file.rowCount,
              isTruncated: file.isTruncated,
              fileName: contactExportFileName({ account: claim.account, builtAt: new Date() }),
              byteSize,
            }),
        }),
      );
    } catch (error) {
      const objectDelete = await this.dependencies.objectStorage.deleteObject(s3Key);
      if (objectDelete.kind !== 'deleted') {
        logger.warn(
          {
            organizationPublicId: scope.organizationPublicId,
            contactExportPublicId: claim.row.public_id,
          },
          'app.contact_export.complete_object_delete_failed',
        );
      }
      throw error;
    }
    if (!isCompleted) return { kind: 'superseded' };
    return {
      kind: 'completed',
      rowCount: file.rowCount,
      isTruncated: file.isTruncated,
      byteSize,
    };
  }
}
