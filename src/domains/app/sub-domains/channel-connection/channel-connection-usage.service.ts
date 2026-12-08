import {
  getCachedChannelConnectionUsage,
  invalidateCachedChannelConnectionUsage,
  setCachedChannelConnectionUsage,
  writeThroughCachedChannelConnectionUsage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.cache.js';
import { ChannelConnectionUsageMeter } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage-meter.js';
import { env } from '@/shared/config/env.config.js';
import type {
  ChannelConnectionUsageEntry,
  ChannelConnectionUsageStore,
  ChannelConnectionUsageTarget,
  MetaAppUsageStore,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.types.js';
import type { MetaGraphUsageRecorder } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  decideMetaUsagePace,
  type MetaGraphUsageReading,
  type MetaUsageDecision,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { recordMetaUsageReading } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { ChannelConnectionUsageRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.repository.js';

/**
 * Which entries of a connection a pace is read from: one asset and/or type, else all of them.
 *
 * @remarks
 * S13: Meta reports usage per asset and type, so a lane reads its own account's entries and
 * leaves a sibling account's hot asset out of its pace.
 */
export interface ReadConnectionUsageOptions extends ChannelConnectionUsageTarget {
  /**
   * Only the entries of these asset ids — e.g. the Instagram account a lane sends from and the
   * connection's business (SN23: a business-wide reading holds every account of the connection, an
   * account's own reading only that account).
   */
  assetIds?: readonly string[] | undefined;
  /** Only the entries of this use-case type (e.g. `instagram`). */
  type?: string | undefined;
  /** The clock; defaults to now. */
  now?: Date | undefined;
}

/**
 * A connection's usage read: its pace and the entries it was decided from.
 *
 * @remarks
 * The entries are returned for logging and the sending status; callers act on `pace` and
 * `waitUntil` only.
 */
export interface ConnectionUsage extends MetaUsageDecision {
  /** The matching entries; `[]` when none is kept — then the pace is `normal`. */
  entries: ChannelConnectionUsageEntry[];
}

/**
 * The usage service of the channel connection (routes-final § 1 MC19, MCC12).
 *
 * @remarks
 * Built by {@link createChannelConnectionUsageService}; the app container wires it over the
 * Postgres store (`channel-connection-usage.repository.ts`).
 */
export interface ChannelConnectionUsageService {
  /**
   * The pace before a Meta call on this connection: the strictest of its matching entries
   * (`wait` over `slow` over `normal`) — every channel's engine calls it (MC19).
   */
  readConnectionUsage(options: ReadConnectionUsageOptions): Promise<ConnectionUsage>;
  /**
   * The recorder the Meta client calls with each answer's usage on this connection; `isSweep` marks
   * the missed-comment sweep's calls (its usage share, fix-dm-engine-hardening IA3).
   */
  buildUsageRecorder(
    target: ChannelConnectionUsageTarget & { isSweep?: boolean | undefined },
  ): MetaGraphUsageRecorder;
  /**
   * Whether the missed-comment sweep has used its share of this connection's recent Meta calls in
   * this process (fix-dm-engine-hardening IA3) — always `false` while `SCALED_SWEEPS_ENABLED` is off.
   */
  isSweepShareSpent(target: ChannelConnectionUsageTarget & { now?: Date | undefined }): boolean;
  /**
   * Meta's latest app-wide usage percent this process saw (`X-App-Usage`), or `null` — the paced
   * callback-check duty's rate (fix-dm-engine-hardening CC4, K5; per process, D48).
   */
  readAppUsagePercent(): number | null;
}

/** The order of strictness of a pace. */
const PACE_STRICTNESS = { normal: 0, slow: 1, wait: 2 } as const;

/** The stricter of two decisions; between two waits, the later end. */
function stricterDecision({
  first,
  second,
}: {
  first: MetaUsageDecision;
  second: MetaUsageDecision;
}): MetaUsageDecision {
  if (PACE_STRICTNESS[first.pace] !== PACE_STRICTNESS[second.pace]) {
    return PACE_STRICTNESS[first.pace] > PACE_STRICTNESS[second.pace] ? first : second;
  }
  if (first.pace === 'wait' && second.waitUntil !== null && first.waitUntil !== null) {
    return second.waitUntil.getTime() > first.waitUntil.getTime() ? second : first;
  }
  return first;
}

/** The meter key of Meta's app-wide usage (one per process, beside the per-connection keys). */
const APP_USAGE_METER_KEY = 'meta-app';

/** `<organization>:<connection>` — the key of a connection's local reading and its meter. */
function connectionKeyOf(target: ChannelConnectionUsageTarget): string {
  return `${target.scope.organizationPublicId}:${target.channelConnectionPublicId}`;
}

/** `stored` with each (asset, type) of `local` replaced when the local reading is newer. */
function mergeNewerEntries({
  stored,
  local,
}: {
  stored: readonly ChannelConnectionUsageEntry[];
  local: readonly ChannelConnectionUsageEntry[];
}): ChannelConnectionUsageEntry[] {
  const merged = new Map(stored.map((entry) => [`${entry.assetId}:${entry.type}`, entry]));
  for (const entry of local) {
    const key = `${entry.assetId}:${entry.type}`;
    const current = merged.get(key);
    if (current === undefined || current.readAt.getTime() < entry.readAt.getTime()) {
      merged.set(key, entry);
    }
  }
  return [...merged.values()];
}

/** The reading's business entries, stamped with the reading's time. */
function entriesOf(reading: MetaGraphUsageReading): ChannelConnectionUsageEntry[] {
  return reading.businessUseCases.map((entry) => ({ ...entry, readAt: reading.readAt }));
}

/**
 * Feeds one Meta answer's business figures to `meta_usage_*` (fix-instagram-pipeline-tuning T1,
 * P-D5) — this process's memory only, the connection never a label.
 */
function feedUsageMetric({
  target,
  reading,
}: {
  target: ChannelConnectionUsageTarget;
  reading: MetaGraphUsageReading;
}): void {
  recordMetaUsageReading({
    connectionKey: connectionKeyOf(target),
    entries: reading.businessUseCases,
    readAtMilliseconds: reading.readAt.getTime(),
  });
}

/** The pre-R6 recorder: every reading written, the cache tombstoned. */
async function recordEveryReading({
  usageStore,
  appUsageStore,
  target,
  reading,
}: {
  usageStore: ChannelConnectionUsageStore;
  appUsageStore: MetaAppUsageStore | undefined;
  target: ChannelConnectionUsageTarget;
  reading: MetaGraphUsageReading;
}): Promise<void> {
  if (reading.businessUseCases.length > 0) {
    await usageStore.writeConnectionUsageEntries({ ...target, entries: entriesOf(reading) });
    await invalidateCachedChannelConnectionUsage({
      organizationPublicId: target.scope.organizationPublicId,
      channelConnectionPublicId: target.channelConnectionPublicId,
    });
  }
  if (reading.appUsagePercent !== null && appUsageStore !== undefined) {
    await appUsageStore.writeAppUsage({
      usagePercent: reading.appUsagePercent,
      readAt: reading.readAt,
    });
  }
}

/**
 * Builds the channel connection's usage service over its Postgres store (P32) and the Redis copy
 * (`channel-connection-usage.cache.ts`, P5).
 *
 * @remarks
 * - **Algorithm:** `readConnectionUsage` reads the cache (keyed by the verified organization scope
 *   and the connection), else the store, populates the cache, keeps the entries matching
 *   `assetIds` / `type`, and returns the strictest pace ({@link decideMetaUsagePace} per entry).
 *   `buildUsageRecorder` returns the function the Meta client calls after each answer (with
 *   `SCALED_SWEEPS_ENABLED`, it first counts the call per connection, the sweep's apart, for
 *   `isSweepShareSpent` — R14, IA3): it writes
 *   the business entries through the store (its own unit, never a send's transaction; the store
 *   keeps the newer reading per asset and type), tombstones the cache after the write, and writes
 *   the app-level usage through `appUsageStore` when one is given. Every answer's business figures
 *   also go to `recordMetaUsageReading` (`meta_usage_percent_max`, `meta_usage_connections{band}` —
 *   fix-instagram-pipeline-tuning T1, P-D5; this process's memory only).
 * - **Failure modes:** a cache failure falls through to Postgres (fail open); a store read failure
 *   propagates (the caller decides — a sender retries); a recorder failure is logged and swallowed
 *   (the Meta client never fails a call on it).
 * - **Side effects:** Redis reads/writes; the store's writes.
 * - **Notes:** the Postgres store is `app.channel_connection_usages` (one row per connection,
 *   asset and type); the app container wires this service; R18 adds the app-level store on `sending_states`; sub-domain 6
 *   reads it through `InstagramSendAccessService` (R20 — the attachment upload; R42 — every lane
 *   turn and the fast lane), which also passes the connection's recorder to each call (SN23).
 */
export function createChannelConnectionUsageService({
  usageStore,
  appUsageStore,
  usageMeter = new ChannelConnectionUsageMeter(),
}: {
  usageStore: ChannelConnectionUsageStore;
  appUsageStore?: MetaAppUsageStore | undefined;
  /** The process's meter (R6); one per service, which the app container builds once. */
  usageMeter?: ChannelConnectionUsageMeter | undefined;
}): ChannelConnectionUsageService {
  /** The newest entries this process read from Meta, per connection (R6 — merged into reads). */
  const localEntries = new Map<string, ChannelConnectionUsageEntry[]>();

  /** The R6 recorder: counts the call, keeps the reading locally, writes only on a due flush. */
  async function recordMetered({
    target,
    reading,
  }: {
    target: ChannelConnectionUsageTarget;
    reading: MetaGraphUsageReading;
  }): Promise<void> {
    const nowMilliseconds = reading.readAt.getTime();
    const organizationPublicId = target.scope.organizationPublicId;
    usageMeter.recordCall({ organizationPublicId, nowMilliseconds });
    const entries = entriesOf(reading);
    if (entries.length > 0) {
      const key = connectionKeyOf(target);
      localEntries.set(
        key,
        mergeNewerEntries({ stored: localEntries.get(key) ?? [], local: entries }),
      );
      const highestPercent = Math.max(...entries.map((entry) => entry.usagePercent));
      if (usageMeter.shouldFlush({ key, highestPercent, nowMilliseconds })) {
        await usageStore.writeConnectionUsageEntries({ ...target, entries });
        await writeThroughCachedChannelConnectionUsage({
          organizationPublicId,
          channelConnectionPublicId: target.channelConnectionPublicId,
          entries: await usageStore.readConnectionUsageEntries(target),
          version: nowMilliseconds,
        });
      }
    }
    if (reading.appUsagePercent === null) return;
    usageMeter.recordAppUsage(reading.appUsagePercent);
    const isAppFlushDue = usageMeter.shouldFlush({
      key: APP_USAGE_METER_KEY,
      highestPercent: reading.appUsagePercent,
      nowMilliseconds,
    });
    if (isAppFlushDue && appUsageStore !== undefined) {
      await appUsageStore.writeAppUsage({
        usagePercent: reading.appUsagePercent,
        readAt: reading.readAt,
      });
    }
  }

  async function readEntries(
    target: ChannelConnectionUsageTarget,
  ): Promise<ChannelConnectionUsageEntry[]> {
    const cacheKey = {
      organizationPublicId: target.scope.organizationPublicId,
      channelConnectionPublicId: target.channelConnectionPublicId,
    };
    const cached = await getCachedChannelConnectionUsage(cacheKey);
    if (cached !== null) return cached;
    const entries = await usageStore.readConnectionUsageEntries(target);
    await setCachedChannelConnectionUsage({ ...cacheKey, entries });
    return entries;
  }

  return {
    async readConnectionUsage({ assetIds, type, now = new Date(), ...target }) {
      const isMetered = env.BILLING_PERIOD_COUNTERS_ENABLED;
      const stored = await readEntries(target);
      const local = isMetered ? (localEntries.get(connectionKeyOf(target)) ?? []) : [];
      const entries = mergeNewerEntries({ stored, local }).filter(
        (entry) =>
          (assetIds === undefined || assetIds.includes(entry.assetId)) &&
          (type === undefined || entry.type === type),
      );
      const decision = entries.reduce<MetaUsageDecision>(
        (strictest, entry) =>
          stricterDecision({
            first: strictest,
            second: decideMetaUsagePace({
              usagePercent: entry.usagePercent,
              waitUntil: entry.waitUntil,
              now,
            }),
          }),
        { pace: 'normal', waitUntil: null },
      );
      const isBraked =
        isMetered &&
        usageMeter.isBraked({
          organizationPublicId: target.scope.organizationPublicId,
          nowMilliseconds: now.getTime(),
        });
      return {
        ...(isBraked
          ? stricterDecision({ first: decision, second: { pace: 'slow', waitUntil: null } })
          : decision),
        entries,
      };
    },

    isSweepShareSpent({ now = new Date(), ...target }) {
      return (
        env.SCALED_SWEEPS_ENABLED &&
        usageMeter.isSweepShareSpent({
          connectionKey: connectionKeyOf(target),
          nowMilliseconds: now.getTime(),
        })
      );
    },

    readAppUsagePercent: () => usageMeter.readAppUsage(),

    buildUsageRecorder({ isSweep = false, ...target }) {
      return async (reading) => {
        feedUsageMetric({ target, reading });
        if (env.SCALED_SWEEPS_ENABLED) {
          usageMeter.recordConnectionCall({
            connectionKey: connectionKeyOf(target),
            isSweep,
            nowMilliseconds: reading.readAt.getTime(),
          });
        }
        try {
          await (env.BILLING_PERIOD_COUNTERS_ENABLED
            ? recordMetered({ target, reading })
            : recordEveryReading({ usageStore, appUsageStore, target, reading }));
        } catch (error) {
          logger.warn(
            {
              event: 'channel_connection.usage.record_failed',
              channel_connection_public_id: target.channelConnectionPublicId,
              error_name: (error as Error | null)?.name,
            },
            'Meta usage could not be written',
          );
        }
      };
    },
  };
}

/**
 * The Postgres {@link ChannelConnectionUsageStore} (P32: Postgres holds the usage) — each call one
 * unit of work in the target's organization scope over `ChannelConnectionUsageRepository`.
 *
 * @remarks
 * - **Algorithm:** `withAppDatabaseContext` with the target's scope; a caller already inside a unit
 *   for that organization joins it (the recorder runs after a Meta call, outside any unit, so it
 *   opens its own — never a send's transaction).
 * - **Failure modes:** a database failure propagates to the usage service (which logs a write
 *   failure and lets a read failure through).
 * - **Side effects:** the repository's writes.
 * - **Notes:** the one store the app container gives {@link createChannelConnectionUsageService}.
 */
export function createChannelConnectionUsagePostgresStore(
  repository: ChannelConnectionUsageRepository,
): ChannelConnectionUsageStore {
  return {
    readConnectionUsageEntries: (target) =>
      withAppDatabaseContext({
        scope: target.scope,
        callback: () =>
          repository.listEntries({
            organizationPublicId: target.scope.organizationPublicId,
            channelConnectionPublicId: target.channelConnectionPublicId,
          }),
      }),
    writeConnectionUsageEntries: async ({ entries, ...target }) => {
      await withAppDatabaseContext({
        scope: target.scope,
        callback: () =>
          repository.upsertEntries({
            organizationPublicId: target.scope.organizationPublicId,
            channelConnectionPublicId: target.channelConnectionPublicId,
            entries,
          }),
      });
    },
  };
}
