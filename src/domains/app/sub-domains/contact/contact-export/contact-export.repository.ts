import { and, asc, eq, getTableColumns, gt, inArray, isNotNull, sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { readOldestOverdueSeconds } from '@/infrastructure/database/utils/batch-delete.util.js';
import { databaseNowTimestamp } from '@/shared/utils/infrastructure/database-timestamp.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  CONTACT_EXPORT_KEEP_HOURS,
  CONTACT_EXPORT_MAX_ATTEMPTS,
  CONTACT_EXPORT_PENDING_STALE_SECONDS,
  CONTACT_EXPORT_PROCESSING_STALE_SECONDS,
  type ContactExportErrorCode,
} from './contact-export.constants.js';
import { contact_exports } from './contact-export.schema.js';

/** One `app.contact_exports` row as Drizzle reads it. */
export type ContactExportRow = typeof contact_exports.$inferSelect;

/** An export with its account's public id (`cha_…`) — what the Contact export object shows. */
export type ContactExportViewRow = ContactExportRow & { channel_account_public_id: string };

/** The account an export names: its internal id, public id and display name (the file name). */
export interface ContactExportChannelAccount {
  id: number;
  public_id: string;
  display_name: string;
}

/** An expired export the clean-up purges (WC-7): its id, public id and object key. */
export interface ContactExportExpiredRow {
  id: number;
  public_id: string;
  s3_key: string;
}

/** `now() + 24 h` on the database clock — the row's and file's end (CE7). */
const KEEP_UNTIL = sql`now() + make_interval(hours => ${CONTACT_EXPORT_KEEP_HOURS})`;

/**
 * A running export the requester's read may restart (CE9, AU-A15), on the database clock: `pending`
 * since its last queue for over 2 minutes, or `processing` since its build's claim for over 15.
 */
const IS_STALE = sql`(
  (${contact_exports.status} = 'pending'
    AND ${contact_exports.updated_at} < now() - make_interval(secs => ${CONTACT_EXPORT_PENDING_STALE_SECONDS}))
  OR (${contact_exports.status} = 'processing'
    AND ${contact_exports.processing_started_at} < now() - make_interval(secs => ${CONTACT_EXPORT_PROCESSING_STALE_SECONDS}))
)`;

/**
 * Drizzle access to `app.contact_exports` (feat-audience routes-final § 1.D, CEC4): the request's
 * insert and running read, the requester's read, the stale re-queue and give-up (CE9), the build's
 * claim, completion and failure, and the hourly clean-up's reads and deletes (CE7).
 *
 * @remarks
 * - **Algorithm:** every single-row statement names `organization_id` (tenant isolation does not
 *   rest on RLS alone). The build's writes are guarded by the claim — `status = 'processing'` and
 *   the `attempt_count` the claim read — so a build the status read already restarted writes
 *   nothing. Every time comes from the database clock.
 * - **Failure modes:** a second running export of the same requester and account breaks the
 *   partial unique index (23505) — the service re-reads the running one.
 * - **Side effects:** writes `app.contact_exports` only; reads `app.channel_accounts` (join-only,
 *   the same app domain).
 * - **Notes:** the routes and the build run inside their own unit of work (resolved handle); the
 *   clean-up binds a retention handle ({@link createRetentionContactExportRepository}).
 */
export class ContactExportRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** The organization's channel account by public id (any status), or `null` (RC-7). */
  async findChannelAccount({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string;
  }): Promise<ContactExportChannelAccount | null> {
    const rows = await this.db()
      .select({
        id: channel_accounts.id,
        public_id: channel_accounts.public_id,
        display_name: channel_accounts.display_name,
      })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.public_id, channelAccountPublicId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** The export's account by internal id, or `null` (the build's file name and the serializer). */
  async findChannelAccountById({
    organizationId,
    channelAccountId,
  }: {
    organizationId: number;
    channelAccountId: number;
  }): Promise<ContactExportChannelAccount | null> {
    const rows = await this.db()
      .select({
        id: channel_accounts.id,
        public_id: channel_accounts.public_id,
        display_name: channel_accounts.display_name,
      })
      .from(channel_accounts)
      .where(
        and(
          eq(channel_accounts.organization_id, organizationId),
          eq(channel_accounts.id, channelAccountId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * RC-7's row (CE1, CE3, CE7): `pending`, attempt 1 (this first queue), the object key set (as the
   * GDPR export's), kept until `now() + 24 h`.
   */
  async insert({
    organizationId,
    channelAccountId,
    publicId,
    requestedByUserId,
    selection,
    s3Key,
  }: {
    organizationId: number;
    channelAccountId: number;
    publicId: string;
    requestedByUserId: number;
    selection: ContactSelection;
    s3Key: string;
  }): Promise<ContactExportRow> {
    const [row] = await this.db()
      .insert(contact_exports)
      .values({
        public_id: publicId,
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        requested_by_user_id: requestedByUserId,
        selection,
        status: 'pending',
        attempt_count: 1,
        s3_key: s3Key,
        expires_at: KEEP_UNTIL,
      })
      .returning();
    if (row === undefined) throw new Error('contact export insert returned no row');
    return row;
  }

  /** The requester's running (`pending` / `processing`) export of the account, or `null` (CE3). */
  async findRunning({
    organizationId,
    channelAccountId,
    requestedByUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    requestedByUserId: number;
  }): Promise<ContactExportRow | null> {
    const rows = await this.db()
      .select()
      .from(contact_exports)
      .where(
        and(
          eq(contact_exports.organization_id, organizationId),
          eq(contact_exports.channel_account_id, channelAccountId),
          eq(contact_exports.requested_by_user_id, requestedByUserId),
          inArray(contact_exports.status, ['pending', 'processing']),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /** The export by public id when this user asked for it (CE2), with its account's public id. */
  async findForRequester({
    organizationId,
    contactExportPublicId,
    requestedByUserId,
  }: {
    organizationId: number;
    contactExportPublicId: string;
    requestedByUserId: number;
  }): Promise<ContactExportViewRow | null> {
    const rows = await this.db()
      .select({
        ...getTableColumns(contact_exports),
        channel_account_public_id: channel_accounts.public_id,
      })
      .from(contact_exports)
      .innerJoin(
        channel_accounts,
        and(
          eq(channel_accounts.organization_id, contact_exports.organization_id),
          eq(channel_accounts.id, contact_exports.channel_account_id),
        ),
      )
      .where(
        and(
          eq(contact_exports.organization_id, organizationId),
          eq(contact_exports.public_id, contactExportPublicId),
          eq(contact_exports.requested_by_user_id, requestedByUserId),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Counts an attempt on a stale running export and puts it back to `pending` (CE9, WC-6) — while
   * it has attempts left; the row, or `null` when it is not stale (or has none left).
   */
  async requeueStale({
    organizationId,
    contactExportId,
  }: {
    organizationId: number;
    contactExportId: number;
  }): Promise<ContactExportRow | null> {
    const rows = await this.db()
      .update(contact_exports)
      .set({
        status: 'pending',
        attempt_count: sql`${contact_exports.attempt_count} + 1`,
        processing_started_at: null,
        updated_at: databaseNowTimestamp,
      })
      .where(
        and(
          eq(contact_exports.organization_id, organizationId),
          eq(contact_exports.id, contactExportId),
          sql`${contact_exports.attempt_count} < ${CONTACT_EXPORT_MAX_ATTEMPTS}`,
          IS_STALE,
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Fails a stale running export with no attempt left, `export_stuck` (CE9); the row, or `null`
   * when it is not stale (or still has attempts).
   */
  async failStale({
    organizationId,
    contactExportId,
  }: {
    organizationId: number;
    contactExportId: number;
  }): Promise<ContactExportRow | null> {
    const rows = await this.db()
      .update(contact_exports)
      .set({
        status: 'failed',
        error_code: 'export_stuck',
        failed_at: databaseNowTimestamp,
        updated_at: databaseNowTimestamp,
      })
      .where(
        and(
          eq(contact_exports.organization_id, organizationId),
          eq(contact_exports.id, contactExportId),
          sql`${contact_exports.attempt_count} >= ${CONTACT_EXPORT_MAX_ATTEMPTS}`,
          IS_STALE,
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * The build's claim (WC-5): a `pending` export moves to `processing` with its build's start; the
   * row, or `null` when it is not `pending` (another build has it, it ended) or is gone.
   */
  async claimForBuild({
    organizationId,
    contactExportPublicId,
  }: {
    organizationId: number;
    contactExportPublicId: string;
  }): Promise<ContactExportRow | null> {
    const rows = await this.db()
      .update(contact_exports)
      .set({
        status: 'processing',
        processing_started_at: databaseNowTimestamp,
        updated_at: databaseNowTimestamp,
      })
      .where(
        and(
          eq(contact_exports.organization_id, organizationId),
          eq(contact_exports.public_id, contactExportPublicId),
          eq(contact_exports.status, 'pending'),
        ),
      )
      .returning();
    return rows[0] ?? null;
  }

  /**
   * Completes the claimed build (WC-5, CE7): the counts, the file's name and size, `completed_at`
   * and `expires_at = completed_at + 24 h`; `false` when the claim was lost (restarted meanwhile).
   */
  async complete({
    organizationId,
    contactExportId,
    attemptCount,
    rowCount,
    isTruncated,
    fileName,
    byteSize,
  }: {
    organizationId: number;
    contactExportId: number;
    /** The `attempt_count` the claim read. */
    attemptCount: number;
    rowCount: number;
    isTruncated: boolean;
    fileName: string;
    byteSize: number;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(contact_exports)
      .set({
        status: 'completed',
        row_count: rowCount,
        is_truncated: isTruncated,
        file_name: fileName,
        byte_size: byteSize,
        completed_at: databaseNowTimestamp,
        expires_at: KEEP_UNTIL,
        updated_at: databaseNowTimestamp,
      })
      .where(claimedBuild({ organizationId, contactExportId, attemptCount }))
      .returning({ id: contact_exports.id });
    return rows.length > 0;
  }

  /** Fails the claimed build with `errorCode` (WC-5); `false` when the claim was lost. */
  async fail({
    organizationId,
    contactExportId,
    attemptCount,
    errorCode,
  }: {
    organizationId: number;
    contactExportId: number;
    /** The `attempt_count` the claim read. */
    attemptCount: number;
    errorCode: ContactExportErrorCode;
  }): Promise<boolean> {
    const rows = await this.db()
      .update(contact_exports)
      .set({
        status: 'failed',
        error_code: errorCode,
        failed_at: databaseNowTimestamp,
        updated_at: databaseNowTimestamp,
      })
      .where(claimedBuild({ organizationId, contactExportId, attemptCount }))
      .returning({ id: contact_exports.id });
    return rows.length > 0;
  }

  /**
   * One keyset page of exports past `expires_at` by `cutoff` (any status) that name an object — the
   * hourly clean-up's read (CE7, WC-7), across organizations.
   */
  async listExpired({
    cutoff,
    afterId,
    limit,
  }: {
    cutoff: Date;
    afterId: number;
    limit: number;
  }): Promise<ContactExportExpiredRow[]> {
    const rows = await this.db()
      .select({
        id: contact_exports.id,
        public_id: contact_exports.public_id,
        s3_key: contact_exports.s3_key,
      })
      .from(contact_exports)
      .where(
        and(expiredBy(cutoff), isNotNull(contact_exports.s3_key), gt(contact_exports.id, afterId)),
      )
      .orderBy(asc(contact_exports.id))
      .limit(limit);
    return rows.flatMap((row) => (row.s3_key === null ? [] : [{ ...row, s3_key: row.s3_key }]));
  }

  /** Deletes the clean-up's rows whose file is gone (CE7, WC-7). */
  async deleteByIds(contactExportIds: readonly number[]): Promise<void> {
    if (contactExportIds.length === 0) return;
    await this.db()
      .delete(contact_exports)
      .where(inArray(contact_exports.id, [...contactExportIds]));
  }

  /** Seconds the oldest export past `expires_at` is overdue by `cutoff` — the clean-up's gauge. */
  async readExpiredOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: contact_exports,
      column: contact_exports.expires_at,
      cutoff,
      whereCondition: expiredBy(cutoff),
    });
  }
}

/** The build's claim guard: still `processing` under the attempt the claim read (WC-5). */
function claimedBuild({
  organizationId,
  contactExportId,
  attemptCount,
}: {
  organizationId: number;
  contactExportId: number;
  attemptCount: number;
}) {
  return and(
    eq(contact_exports.organization_id, organizationId),
    eq(contact_exports.id, contactExportId),
    eq(contact_exports.status, 'processing'),
    eq(contact_exports.attempt_count, attemptCount),
  );
}

/** The clean-up's due rows: `expires_at` by `cutoff`. */
function expiredBy(cutoff: Date) {
  return sql`${contact_exports.expires_at} <= ${cutoff.toISOString()}::timestamptz`;
}

/**
 * {@link ContactExportRepository} on the retention handle (`runGlobalRetentionWorkerJob`) — the
 * hourly app table clean-up's read and delete (CE7, WC-7).
 */
export function createRetentionContactExportRepository(
  databaseHandle: WorkerDatabaseHandle,
): ContactExportRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new ContactExportRepository(databaseHandle);
}
