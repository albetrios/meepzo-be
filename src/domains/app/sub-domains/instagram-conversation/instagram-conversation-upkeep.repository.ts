import { sql } from 'drizzle-orm';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type RequestScopedPostgresDatabase,
  assertWorkerDatabaseContext,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { INSTAGRAM_CONVERSATION_IDLE_RELEASE_HOURS } from './instagram-conversation.constants.js';

/** One conversation (or message) a duty acts on, with its organization for the job scope. */
export interface InstagramConversationUpkeepRow {
  id: string;
  organization_id: string;
  organization_public_id: string;
}

/** A message row a duty acts on — its key carries `sent_at` (the month split). */
export interface InstagramConversationMessageUpkeepRow extends InstagramConversationUpkeepRow {
  public_id: string;
  sent_at: string | Date;
}

/**
 * A released conversation's keys (fix-instagram-automation-test-run IA2): the account and the
 * contact whose held messages the upkeep wakes after the release's commit.
 */
export interface InstagramConversationReleasedKeys {
  channel_account_id: number;
  channel_account_public_id: string;
  contact_id: number;
}

/** The rows of a raw `execute` — postgres-js answers an array, node-postgres `{ rows }`. */
function rowsOf<Row>(result: unknown): Row[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
}

/**
 * The idle condition of a taken conversation (CV4, WC-11): no team message — and no take, no new
 * Instagram-app message — for {@link INSTAGRAM_CONVERSATION_IDLE_RELEASE_HOURS}.
 */
function idleSince(now: Date) {
  return sql`c.taken_by IS NOT NULL
    AND COALESCE(GREATEST(c.taken_at, c.last_team_message_at), c.updated_at)
      < ${now.toISOString()}::timestamptz - make_interval(hours => ${INSTAGRAM_CONVERSATION_IDLE_RELEASE_HOURS})`;
}

/**
 * The inbox upkeep's reads across organizations (feat-instagram-inbox WC-6, WC-10, WC-11, WC-12 —
 * ROUTE row R11), keyset by id, each a piece of the duty; and the org-scoped writes of a release
 * and a wake-up, guarded on the state they change.
 *
 * @remarks
 * Notes: reads run under the retention arm (`createRetentionInstagramConversationUpkeepRepository`),
 * writes in the organization's job scope (`createWorkerInstagramConversationUpkeepRepository`).
 */
export class InstagramConversationUpkeepRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /** Taken conversations idle past the release hours (WC-11). */
  async listIdleTaken({
    now,
    afterId,
    limit,
  }: {
    now: Date;
    afterId: number;
    limit: number;
  }): Promise<InstagramConversationUpkeepRow[]> {
    return rowsOf(
      await this.db().execute(sql`
        SELECT c.id::text, c.organization_id::text, o.public_id AS organization_public_id
        FROM app.instagram_conversations c
        JOIN tenancy.organizations o ON o.id = c.organization_id
        WHERE ${idleSince(now)} AND c.id > ${afterId} AND o.deleted_at IS NULL
        ORDER BY c.id
        LIMIT ${limit}`),
    );
  }

  /**
   * Releases one idle conversation (WC-11): its account and contact (IA2's wake), or `null` when it
   * is no longer taken or idle.
   */
  async releaseIdle({
    organizationId,
    conversationId,
    now,
  }: {
    organizationId: number;
    conversationId: number;
    now: Date;
  }): Promise<InstagramConversationReleasedKeys | null> {
    const [row] = rowsOf<{
      channel_account_id: string;
      channel_account_public_id: string;
      contact_id: string;
    }>(
      await this.db().execute(sql`
        UPDATE app.instagram_conversations c
        SET taken_by = NULL, taken_by_membership_id = NULL, taken_at = NULL,
            updated_at = GREATEST(clock_timestamp(), c.created_at)
        FROM app.channel_accounts ca
        WHERE c.organization_id = ${organizationId} AND c.id = ${conversationId}
          AND ca.organization_id = c.organization_id AND ca.id = c.channel_account_id
          AND ${idleSince(now)}
        RETURNING c.channel_account_id::text, ca.public_id AS channel_account_public_id,
          c.contact_id::text`),
    );
    if (row === undefined) return null;
    return {
      channel_account_id: Number(row.channel_account_id),
      channel_account_public_id: row.channel_account_public_id,
      contact_id: Number(row.contact_id),
    };
  }

  /** Snoozed conversations whose time has come (WC-10). */
  async listDueSnoozes({
    now,
    afterId,
    limit,
  }: {
    now: Date;
    afterId: number;
    limit: number;
  }): Promise<InstagramConversationUpkeepRow[]> {
    return rowsOf(
      await this.db().execute(sql`
        SELECT c.id::text, c.organization_id::text, o.public_id AS organization_public_id
        FROM app.instagram_conversations c
        JOIN tenancy.organizations o ON o.id = c.organization_id
        WHERE c.snoozed_until IS NOT NULL AND c.snoozed_until <= ${now.toISOString()}::timestamptz
          AND c.id > ${afterId} AND o.deleted_at IS NULL
        ORDER BY c.id
        LIMIT ${limit}`),
    );
  }

  /** Wakes one snoozed conversation (WC-10): the snooze cleared, a closed one open again. */
  async wakeSnooze({
    organizationId,
    conversationId,
    now,
  }: {
    organizationId: number;
    conversationId: number;
    now: Date;
  }): Promise<boolean> {
    return (
      rowsOf(
        await this.db().execute(sql`
          UPDATE app.instagram_conversations c
          SET snoozed_until = NULL,
              state = CASE WHEN c.state = 'closed' THEN 'open' ELSE c.state END,
              updated_at = GREATEST(clock_timestamp(), c.created_at)
          WHERE c.organization_id = ${organizationId} AND c.id = ${conversationId}
            AND c.snoozed_until IS NOT NULL
            AND c.snoozed_until <= ${now.toISOString()}::timestamptz
          RETURNING c.id`),
      ).length > 0
    );
  }

  /**
   * Team replies still `sending` from before `sendingBefore` (WC-12); recent month parts only. A
   * retried reply (A4 IX3) counts from its retry — its `sent_at` moved to the retry time — so a retry
   * in flight is never settled `worker_lost` under it.
   */
  async listStuckTeamReplies({
    sendingBefore,
    afterId,
    limit,
  }: {
    sendingBefore: Date;
    afterId: number;
    limit: number;
  }): Promise<InstagramConversationMessageUpkeepRow[]> {
    return rowsOf(
      await this.db().execute(sql`
        SELECT m.id::text, m.organization_id::text, o.public_id AS organization_public_id,
               m.public_id, m.sent_at
        FROM app.instagram_conversation_messages m
        JOIN tenancy.organizations o ON o.id = m.organization_id
        WHERE m.send_status = 'sending'
          AND m.created_at < ${sendingBefore.toISOString()}::timestamptz
          AND m.sent_at < ${sendingBefore.toISOString()}::timestamptz
          AND m.sent_at > ${sendingBefore.toISOString()}::timestamptz - interval '2 days'
          AND m.id > ${afterId} AND o.deleted_at IS NULL
        ORDER BY m.id
        LIMIT ${limit}`),
    );
  }

  /**
   * Her messages with a file still on Meta's link and no copy (WC-6's lost-enqueue sweep): arrived
   * between `giveUpBefore` and `lateBefore`, not unsent — never a file whose copy was refused for good
   * or whose link already expired (re-adding those would download them again every minute). Served
   * by `idx_instagram_conversation_messages_files_to_copy`.
   */
  async listLateFileCopies({
    lateBefore,
    giveUpBefore,
    afterId,
    limit,
  }: {
    lateBefore: Date;
    giveUpBefore: Date;
    afterId: number;
    limit: number;
  }): Promise<InstagramConversationMessageUpkeepRow[]> {
    return rowsOf(
      await this.db().execute(sql`
        SELECT m.id::text, m.organization_id::text, o.public_id AS organization_public_id,
               m.public_id, m.sent_at
        FROM app.instagram_conversation_messages m
        JOIN tenancy.organizations o ON o.id = m.organization_id
        WHERE m.sender_type = 'contact' AND m.attachments <> '[]'::jsonb AND m.is_unsent = false
          AND m.sent_at >= ${giveUpBefore.toISOString()}::timestamptz
          AND m.created_at < ${lateBefore.toISOString()}::timestamptz
          AND m.id > ${afterId} AND o.deleted_at IS NULL
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(m.attachments) AS file
            WHERE file->>'meta_url' IS NOT NULL AND file->>'upload_id' IS NULL
              AND file->>'copy_refused_at' IS NULL
              AND (file->>'meta_url_expires_at' IS NULL
                OR (file->>'meta_url_expires_at')::timestamptz > now()))
        ORDER BY m.id
        LIMIT ${limit}`),
    );
  }
}

/** {@link InstagramConversationUpkeepRepository} on a retention handle — the reads across organizations. */
export function createRetentionInstagramConversationUpkeepRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramConversationUpkeepRepository {
  assertWorkerDatabaseContext(['global_retention_cleanup']);
  return new InstagramConversationUpkeepRepository(databaseHandle);
}

/** {@link InstagramConversationUpkeepRepository} on an organization's job handle — the guarded writes. */
export function createWorkerInstagramConversationUpkeepRepository(
  databaseHandle: WorkerDatabaseHandle,
): InstagramConversationUpkeepRepository {
  assertWorkerDatabaseContext(['organization']);
  return new InstagramConversationUpkeepRepository(databaseHandle);
}
