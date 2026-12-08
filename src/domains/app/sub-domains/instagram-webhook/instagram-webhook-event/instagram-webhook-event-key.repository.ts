import { and, between, eq, gte, inArray, sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  RESOURCE_QUOTA_LOCK_NAMESPACE,
  acquireResourceQuotaLock,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { INSTAGRAM_WEBHOOK_ERASED_KEY_PREFIX } from './instagram-webhook-event.constants.js';
import { instagram_webhook_event_keys } from './instagram-webhook-event-key.schema.js';

/** One key the store function claims: the event key and the UTC day of Meta's time (`YYYY-MM-DD`). */
export interface InstagramWebhookEventKeyDay {
  /** WH9's key, at most 512 characters. */
  eventKey: string;
  /** The UTC day of Meta's own time for the item — the partition key (WH20). */
  eventDay: string;
}

/**
 * The one order every unit takes an account's event keys in — the WH7 key locks and the key insert
 * (fix-lock-order-upkeep-keys): by key. Two units taking the same keys in one order never wait on each
 * other in a circle.
 */
function compareEventKeys(left: string, right: string): number {
  // By code unit, never the runtime's locale: the API and the worker must sort alike.
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * Drizzle access to `app.instagram_webhook_event_keys` (routes-final § 5.B.3, WH20, WHC12): the
 * write — claim a delivery's keys, so only the new ones get an event row — the read of the same keys
 * on nearby days (a repeat whose day moved), and (fix-dm-engine-hardening) the per-key advisory
 * lock around both (WH7), the marker reads (unsend WH5, erasure WH6) and the erasure marker's write. No routes, no reads by id, no updates; the keys go with their day part (the shared upkeep, ROUTE R49).
 *
 * @remarks
 * - **Algorithm:** one `INSERT … ON CONFLICT DO NOTHING RETURNING` on the primary key
 *   `(organization_id, channel_account_id, event_key, event_day)`: a key already seen on that Meta
 *   day returns nothing. The nearby-day read is one `SELECT` on the same key's prefix columns plus
 *   the day range (the parts it names).
 * - **Failure modes:** a database error propagates — the store unit then fails as a whole and Meta
 *   delivers again.
 * - **Side effects:** inserts key rows only.
 * - **Notes:** runs inside the caller's `withAppDatabaseContext` (the store function's unit, in the
 *   organization's `VERIFIED` scope or the job's) — the repository never mints a scope.
 */
export class InstagramWebhookEventKeyRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The keys of one account already saved on a day between `fromDay` and `toDay` (inclusive) — the
   * store function's look for a repeat whose Meta day moved (WH20).
   */
  async findKeysBetweenDays({
    organizationId,
    channelAccountId,
    eventKeys,
    fromDay,
    toDay,
  }: {
    /** `tenancy.organizations.id`. */
    organizationId: number;
    /** `app.channel_accounts.id`. */
    channelAccountId: number;
    eventKeys: readonly string[];
    /** `YYYY-MM-DD`. */
    fromDay: string;
    /** `YYYY-MM-DD`. */
    toDay: string;
  }): Promise<InstagramWebhookEventKeyDay[]> {
    if (eventKeys.length === 0) return [];
    return this.db()
      .select({
        eventKey: instagram_webhook_event_keys.event_key,
        eventDay: instagram_webhook_event_keys.event_day,
      })
      .from(instagram_webhook_event_keys)
      .where(
        and(
          eq(instagram_webhook_event_keys.organization_id, organizationId),
          eq(instagram_webhook_event_keys.channel_account_id, channelAccountId),
          inArray(instagram_webhook_event_keys.event_key, [...eventKeys]),
          between(instagram_webhook_event_keys.event_day, fromDay, toDay),
        ),
      );
  }

  /**
   * Takes a transaction-scoped advisory lock per event key of one account (fix-dm-engine-hardening
   * WH7, F35), in sorted order so two deliveries never wait on each other in a circle: the store
   * function's nearby-day look and its key insert then run one writer at a time per key — the second
   * writer around UTC midnight sees the first one's key.
   */
  async lockEventKeys({
    organizationId,
    channelAccountId,
    eventKeys,
  }: {
    /** `tenancy.organizations.id`. */
    organizationId: number;
    /** `app.channel_accounts.id`. */
    channelAccountId: number;
    eventKeys: readonly string[];
  }): Promise<void> {
    const sortedEventKeys = [...new Set(eventKeys)].sort(compareEventKeys);
    for (const eventKey of sortedEventKeys) {
      await acquireResourceQuotaLock({
        namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.INSTAGRAM_WEBHOOK_EVENT_KEY,
        key: `${organizationId}:${channelAccountId}:${eventKey}`,
        databaseHandle: this.db(),
      });
    }
  }

  /**
   * When a marker key of one account was last saved since `sinceDay` (inclusive): the latest
   * `received_at` of `eventKey` — the unsend marker (WH5) or her erasure marker (WH6) — or `null`
   * when none.
   */
  async findLatestKeyReceivedAt({
    organizationId,
    channelAccountId,
    eventKey,
    sinceDay,
  }: {
    /** `tenancy.organizations.id`. */
    organizationId: number;
    /** `app.channel_accounts.id`. */
    channelAccountId: number;
    eventKey: string;
    /** `YYYY-MM-DD`: the first day part read. */
    sinceDay: string;
  }): Promise<Date | null> {
    const [row] = await this.db()
      .select({
        receivedAt: sql<Date | string | null>`max(${instagram_webhook_event_keys.received_at})`,
      })
      .from(instagram_webhook_event_keys)
      .where(
        and(
          eq(instagram_webhook_event_keys.organization_id, organizationId),
          eq(instagram_webhook_event_keys.channel_account_id, channelAccountId),
          eq(instagram_webhook_event_keys.event_key, eventKey),
          gte(instagram_webhook_event_keys.event_day, sinceDay),
        ),
      );
    return row?.receivedAt == null ? null : new Date(row.receivedAt);
  }

  /**
   * Saves her erasure marker (fix-dm-engine-hardening WH6, F30) in the erase's unit:
   * `erased:<her Instagram id>` on her contact's account, filed under today's UTC day with
   * `received_at` = now (a second erase the same day moves it). Her id stays only as long as her
   * stored events keep it (8 days, the day part).
   */
  async insertErasureMarker({
    organizationId,
    contactId,
    instagramUserId,
  }: {
    /** `tenancy.organizations.id`. */
    organizationId: number;
    /** `app.contacts.id` of the contact being erased. */
    contactId: number;
    /** Her Instagram id, still on the contact while the erase's steps run. */
    instagramUserId: string;
  }): Promise<void> {
    await this.db().execute(sql`
      INSERT INTO ${instagram_webhook_event_keys}
        (organization_id, channel_account_id, event_key, event_day, received_at)
      SELECT ${contacts.organization_id}, ${contacts.channel_account_id},
             ${`${INSTAGRAM_WEBHOOK_ERASED_KEY_PREFIX}:${instagramUserId}`},
             (now() AT TIME ZONE 'UTC')::date, now()
        FROM ${contacts}
       WHERE ${contacts.organization_id} = ${organizationId}
         AND ${contacts.id} = ${contactId}
      ON CONFLICT (organization_id, channel_account_id, event_key, event_day)
      DO UPDATE SET received_at = excluded.received_at
    `);
  }

  /**
   * Inserts the keys of one account `ON CONFLICT DO NOTHING` and returns the ones this statement
   * inserted — the keys never seen before on their Meta day (WH9 step 6). The rows go in sorted (by
   * key, then day), the order of {@link InstagramWebhookEventKeyRepository.lockEventKeys}: one
   * statement inserts its rows in order and waits on a key another unit inserted but has not
   * committed, so with `SCALED_SWEEPS_ENABLED` off (no key locks first) two units listing the same
   * keys in opposite orders would deadlock (fix-lock-order-upkeep-keys).
   */
  async insertNewKeys({
    organizationId,
    channelAccountId,
    keys,
  }: {
    /** `tenancy.organizations.id`. */
    organizationId: number;
    /** `app.channel_accounts.id`. */
    channelAccountId: number;
    keys: readonly InstagramWebhookEventKeyDay[];
  }): Promise<InstagramWebhookEventKeyDay[]> {
    if (keys.length === 0) return [];
    const rows = await this.db()
      .insert(instagram_webhook_event_keys)
      .values(
        [...keys]
          .sort(
            (left, right) =>
              compareEventKeys(left.eventKey, right.eventKey) ||
              compareEventKeys(left.eventDay, right.eventDay),
          )
          .map((key) => ({
            organization_id: organizationId,
            channel_account_id: channelAccountId,
            event_key: key.eventKey,
            event_day: key.eventDay,
          })),
      )
      .onConflictDoNothing()
      .returning({
        eventKey: instagram_webhook_event_keys.event_key,
        eventDay: instagram_webhook_event_keys.event_day,
      });
    return rows;
  }
}
