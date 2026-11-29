import { and, asc, count, eq, gte, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  type BatchDeleteResult,
  deleteInBatchesByCondition,
  readOldestOverdueSeconds,
} from '@/infrastructure/database/utils/batch-delete.util.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { instagram_unmatched_echoes } from './instagram-unmatched-echo.schema.js';

/** One `app.instagram_unmatched_echoes` row as Drizzle reads it. */
export type InstagramUnmatchedEchoRow = typeof instagram_unmatched_echoes.$inferSelect;

/** The account and person a held echo is about. */
export interface InstagramUnmatchedEchoTarget {
  organizationId: number;
  channelAccountId: number;
  contactId: number;
}

/**
 * Drizzle access to `app.instagram_unmatched_echoes` (fix-dm-engine-hardening R8, § 6.A SNM4, SNM5,
 * WH8, WC-9): the echoes of our sends that matched no message yet, held for 15 minutes.
 *
 * @remarks
 * - **Algorithm:** hold (one insert, a repeat of Meta's id ignored), count by fingerprint, claim by
 *   Meta's id (a save that wrote it), find by fingerprint (net 3), delete one.
 * - **Failure modes:** the CHECKs refuse a bad fingerprint (23514); a contact or account erased
 *   cascades its rows away.
 * - **Side effects:** writes `app.instagram_unmatched_echoes` only.
 * - **Notes:** every query names the organization (FORCE RLS) except the hourly clean-up's
 *   cross-organization delete (fix-dm-engine-hardening WC-23, AW3), bound to a retention handle
 *   ({@link createRetentionInstagramUnmatchedEchoRepository}); the repair's cross-organization read is
 *   the sending repair repository's.
 */
export class InstagramUnmatchedEchoRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Her live contact id on the account by her Instagram id (an echo names no contact of ours). */
  async findContactId({
    organizationId,
    channelAccountId,
    contactInstagramUserId,
  }: {
    organizationId: number;
    channelAccountId: number;
    contactInstagramUserId: string;
  }): Promise<number | null> {
    const [row] = await this.db()
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          eq(contacts.instagram_user_id, contactInstagramUserId),
        ),
      )
      .limit(1);
    return row?.id ?? null;
  }

  /** Holds one echo; answers whether it is new (`false`: Meta's id is already held). */
  async hold({
    target,
    providerMessageId,
    payloadFingerprint,
  }: {
    target: InstagramUnmatchedEchoTarget;
    providerMessageId: string;
    payloadFingerprint: string;
  }): Promise<boolean> {
    const inserted = await this.db()
      .insert(instagram_unmatched_echoes)
      .values({
        organization_id: target.organizationId,
        channel_account_id: target.channelAccountId,
        contact_id: target.contactId,
        provider_message_id: providerMessageId,
        payload_fingerprint: payloadFingerprint,
        received_at: sql`now()`,
      })
      .onConflictDoNothing()
      .returning({ id: instagram_unmatched_echoes.id });
    return inserted.length > 0;
  }

  /** Her held echoes with one fingerprint received since `since` (net 2). */
  async countHeld({
    target,
    payloadFingerprint,
    since,
  }: {
    target: InstagramUnmatchedEchoTarget;
    payloadFingerprint: string;
    since: Date;
  }): Promise<number> {
    const [row] = await this.db()
      .select({ total: count() })
      .from(instagram_unmatched_echoes)
      .where(
        and(
          this.whereTarget(target),
          eq(instagram_unmatched_echoes.payload_fingerprint, payloadFingerprint),
          gte(instagram_unmatched_echoes.received_at, since),
        ),
      );
    return Number(row?.total ?? 0);
  }

  /** A save wrote Meta's id: the held echo with that id is ours, claimed (deleted). Answers how many. */
  async claimByProviderMessageId({
    organizationId,
    channelAccountId,
    providerMessageId,
  }: {
    organizationId: number;
    channelAccountId: number;
    providerMessageId: string;
  }): Promise<number> {
    const claimed = await this.db()
      .delete(instagram_unmatched_echoes)
      .where(
        and(
          eq(instagram_unmatched_echoes.organization_id, organizationId),
          eq(instagram_unmatched_echoes.channel_account_id, channelAccountId),
          eq(instagram_unmatched_echoes.provider_message_id, providerMessageId),
        ),
      )
      .returning({ id: instagram_unmatched_echoes.id });
    return claimed.length;
  }

  /** Her oldest held echo with one fingerprint received since `since` (net 3), or `null`. */
  async findHeld({
    target,
    payloadFingerprint,
    since,
  }: {
    target: InstagramUnmatchedEchoTarget;
    payloadFingerprint: string;
    since: Date;
  }): Promise<InstagramUnmatchedEchoRow | null> {
    const [row] = await this.db()
      .select()
      .from(instagram_unmatched_echoes)
      .where(
        and(
          this.whereTarget(target),
          eq(instagram_unmatched_echoes.payload_fingerprint, payloadFingerprint),
          gte(instagram_unmatched_echoes.received_at, since),
        ),
      )
      .orderBy(asc(instagram_unmatched_echoes.received_at), asc(instagram_unmatched_echoes.id))
      .limit(1);
    return row ?? null;
  }

  /** One held echo of the organization by id, or `null`. */
  async findById({
    organizationId,
    id,
  }: {
    organizationId: number;
    id: number;
  }): Promise<InstagramUnmatchedEchoRow | null> {
    const [row] = await this.db()
      .select()
      .from(instagram_unmatched_echoes)
      .where(
        and(
          eq(instagram_unmatched_echoes.organization_id, organizationId),
          eq(instagram_unmatched_echoes.id, id),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Deletes one held echo; answers whether it was there. */
  async deleteById({
    organizationId,
    id,
  }: {
    organizationId: number;
    id: number;
  }): Promise<boolean> {
    const deleted = await this.db()
      .delete(instagram_unmatched_echoes)
      .where(
        and(
          eq(instagram_unmatched_echoes.organization_id, organizationId),
          eq(instagram_unmatched_echoes.id, id),
        ),
      )
      .returning({ id: instagram_unmatched_echoes.id });
    return deleted.length > 0;
  }

  /**
   * The hourly clean-up (fix-dm-engine-hardening WC-23, AW3, D23): deletes echoes received before
   * `cutoff` (15 minutes ago — the repair drops them first; this is the backstop), at most
   * `maxBatches` batches in this unit of work (`idx_instagram_unmatched_echoes_received`). Needs the
   * retention context.
   */
  async deleteReceivedBefore({
    cutoff,
    maxBatches,
  }: {
    cutoff: Date;
    maxBatches: number;
  }): Promise<BatchDeleteResult> {
    return deleteInBatchesByCondition({
      databaseHandle: this.db(),
      table: instagram_unmatched_echoes,
      idColumn: instagram_unmatched_echoes.id,
      whereCondition: sql`${instagram_unmatched_echoes.received_at} < ${cutoff.toISOString()}::timestamptz`,
      maxBatches,
      logContext: 'instagram-unmatched-echo-retention',
      tableLabel: 'app.instagram_unmatched_echoes',
    });
  }

  /** Seconds the oldest echo received before `cutoff` is past it — the clean-up's gauge (P92). */
  async readReceivedOverdueSeconds(cutoff: Date): Promise<number> {
    return readOldestOverdueSeconds({
      databaseHandle: this.db(),
      table: instagram_unmatched_echoes,
      column: instagram_unmatched_echoes.received_at,
      cutoff,
      whereCondition: sql`${instagram_unmatched_echoes.received_at} < ${cutoff.toISOString()}::timestamptz`,
    });
  }

  /** The `WHERE` of her echoes on the account. */
  private whereTarget(target: InstagramUnmatchedEchoTarget) {
    return and(
      eq(instagram_unmatched_echoes.organization_id, target.organizationId),
      eq(instagram_unmatched_echoes.channel_account_id, target.channelAccountId),
      eq(instagram_unmatched_echoes.contact_id, target.contactId),
    );
  }
}

/**
 * {@link InstagramUnmatchedEchoRepository} bound to a retention handle (`runGlobalRetentionWorkerJob`)
 * — only the hourly clean-up's delete of echoes held past 15 minutes (WC-23); the policy's sweep arm
 * is in `USING`.
 */
export function createRetentionInstagramUnmatchedEchoRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramUnmatchedEchoRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramUnmatchedEchoRepository(databaseHandle);
}
