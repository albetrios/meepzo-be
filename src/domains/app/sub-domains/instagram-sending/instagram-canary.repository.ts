import { sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { instagram_outgoing_messages } from './instagram-outgoing-message/instagram-outgoing-message.schema.js';
import { instagram_send_attempts } from './instagram-outgoing-message/instagram-send-attempt.schema.js';

/**
 * What the canary pass sends through (fix-dm-engine-hardening R8b): the canary organization's
 * connected Instagram account and its contact.
 */
export interface InstagramCanaryTarget {
  /** The canary organization's internal id, resolved in the same read (no lookup outside a context). */
  organizationId: number;
  channelAccountId: number;
  channelAccountPublicId: string;
  contactId: number;
  /** Her provider id — the synthetic inbound DM's sender. */
  instagramUserId: string;
}

/** The previous canary message as the pass checks it. */
export interface InstagramCanaryMessageCheck {
  publicId: string;
  status: string;
  /** The message's saved Meta id. */
  instagramMessageId: string | null;
  /** The newest attempt's saved Meta id (R7: written first, unfenced). */
  attemptProviderMessageId: string | null;
}

/** The rows of a raw `execute` — postgres-js answers an array, node-postgres `{ rows }`. */
function rowsOf<Row>(result: unknown): Row[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as Row[];
}

/**
 * The synthetic canary's reads (fix-dm-engine-hardening D36, ROUTE row R8b): its target — the
 * canary organization (by its public id, live only) with its oldest connected Instagram account and
 * that account's oldest live contact with a provider id — and the previous pass's canary message,
 * with its attempt's Meta id.
 *
 * @remarks
 * Notes: reads only, in the canary organization's job scope (RLS); every statement names the
 * organization — the target read by its public id, joining `tenancy.organizations`, so the pass
 * resolves its organization inside its own database context, never through a context-free lookup. The message read is bounded by the pass window (runs a day before it), so it
 * prunes the week-split messages and the day-split attempts.
 */
export class InstagramCanaryRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The canary organization's id with its account and contact, or `null` when the organization (or
   * a soft-deleted one), the account or the contact is missing (ops did not set it up).
   */
  async findTarget({
    organizationPublicId,
  }: {
    organizationPublicId: string;
  }): Promise<InstagramCanaryTarget | null> {
    const result = await this.db().execute(sql`
      SELECT o.id AS organization_id,
             a.id AS channel_account_id, a.public_id AS channel_account_public_id,
             c.id AS contact_id, c.instagram_user_id
      FROM ${organizations} AS o
      JOIN ${channel_accounts} AS a ON a.organization_id = o.id
      JOIN LATERAL (
        SELECT c.id, c.instagram_user_id
        FROM ${contacts} AS c
        WHERE c.organization_id = o.id
          AND c.channel_account_id = a.id
          AND c.deleted_at IS NULL
          AND c.instagram_user_id IS NOT NULL
        ORDER BY c.id
        LIMIT 1
      ) AS c ON true
      WHERE o.public_id = ${organizationPublicId}
        AND o.deleted_at IS NULL
        AND a.channel = 'instagram'
        AND a.connection_status = 'connected'
      ORDER BY a.connected_at, a.id
      LIMIT 1
    `);
    const [row] = rowsOf<{
      organization_id: number | string;
      channel_account_id: number | string;
      channel_account_public_id: string;
      contact_id: number | string;
      instagram_user_id: string;
    }>(result);
    if (row === undefined) return null;
    return {
      organizationId: Number(row.organization_id),
      channelAccountId: Number(row.channel_account_id),
      channelAccountPublicId: row.channel_account_public_id,
      contactId: Number(row.contact_id),
      instagramUserId: row.instagram_user_id,
    };
  }

  /**
   * The account's newest message made and due between `createdAfter` and `createdBefore` (the
   * previous pass's — a message still waiting for a later time, a nudge, is left out), with its
   * newest attempt's Meta id; `null` when there is none.
   */
  async findNewestMessageBetween({
    organizationId,
    channelAccountId,
    createdAfter,
    createdBefore,
  }: {
    organizationId: number;
    channelAccountId: number;
    createdAfter: Date;
    createdBefore: Date;
  }): Promise<InstagramCanaryMessageCheck | null> {
    const after = createdAfter.toISOString();
    const before = createdBefore.toISOString();
    const result = await this.db().execute(sql`
      SELECT m.public_id, m.status, m.instagram_message_id,
             (SELECT t.provider_message_id
              FROM ${instagram_send_attempts} AS t
              WHERE t.organization_id = ${organizationId}
                AND t.instagram_message_id = m.id
                AND t.started_at >= ${after}::timestamptz
              ORDER BY t.started_at DESC, t.id DESC
              LIMIT 1) AS attempt_provider_message_id
      FROM ${instagram_outgoing_messages} AS m
      WHERE m.organization_id = ${organizationId}
        AND m.channel_account_id = ${channelAccountId}
        AND m.automation_run_started_at >= ${after}::timestamptz - interval '1 day'
        AND m.created_at >= ${after}::timestamptz
        AND m.created_at < ${before}::timestamptz
        AND m.not_before < ${before}::timestamptz
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    `);
    const [row] = rowsOf<{
      public_id: string;
      status: string;
      instagram_message_id: string | null;
      attempt_provider_message_id: string | null;
    }>(result);
    if (row === undefined) return null;
    return {
      publicId: row.public_id,
      status: row.status,
      instagramMessageId: row.instagram_message_id,
      attemptProviderMessageId: row.attempt_provider_message_id,
    };
  }
}
