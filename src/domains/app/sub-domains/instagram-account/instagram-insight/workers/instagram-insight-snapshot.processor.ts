import { z } from 'zod';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  runGlobalRetentionWorkerJob,
  type WorkerDatabaseHandle,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  MILLISECONDS_PER_DAY,
  MILLISECONDS_PER_HOUR,
  MILLISECONDS_PER_SECOND,
} from '@/shared/constants/ttl.constants.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type InstagramMediaGraphItem,
  listInstagramMedia,
  type MetaGraphUsageRecorder,
  readInstagramAccountDemographics,
  readInstagramAccountInsights,
  readInstagramMediaInsights,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  describeMetaGraphError,
  MetaGraphApiError,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { isMetaTokenRefused } from '@/domains/app/sub-domains/channel-connection/channel-connection-error.util.js';
import { createRetentionInstagramAccountRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account.repository.js';
import type { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import type { ChannelAccountService } from '@/domains/app/sub-domains/channel-account/channel-account.service.js';
import type { AutomationService } from '@/domains/app/sub-domains/automation/automation.service.js';
import { enqueueInstagramTask } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-tasks.queue.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type {
  InstagramSendAccess,
  InstagramTaskHandler,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import {
  INSTAGRAM_ACCOUNT_DEMOGRAPHIC_BREAKDOWNS,
  INSTAGRAM_ACCOUNT_INSIGHT_METRICS,
  INSTAGRAM_INSIGHT_RECENT_MEDIA_DAYS,
  INSTAGRAM_INSIGHT_SNAPSHOT_MEDIA_MAX,
  INSTAGRAM_MEDIA_INSIGHT_METRICS,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.constants.js';
import type {
  InstagramInsightService,
  InstagramInsightSnapshotWrite,
} from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight.service.js';
import {
  INSTAGRAM_INSIGHT_SNAPSHOT_JOB_NAME,
  INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_MAX_PAGES,
  INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_PAGE_SIZE,
} from './instagram-insight-snapshot.constants.js';

/**
 * Input of one account's snapshot task.
 *
 * @remarks
 * Notes: the account's public id only — the organization rides on the task's job data.
 */
export const instagramInsightSnapshotInputSchema = z.object({
  channelAccountPublicId: z.string().min(1).max(28),
});

/** Why a snapshot made no Meta call. */
type SnapshotSkipReason =
  | 'not_connected'
  | 'permission_not_granted'
  | 'already_taken'
  | 'usage_wait';

/**
 * What one account's snapshot did (logged as `app.instagram_insight.snapshot_completed`).
 *
 * @remarks
 * Algorithm: `taken` with how many posts were snapshotted beside the account; `skipped` without a
 * Meta call (not connected, no `instagram_manage_insights`, the day already taken, Meta's usage says
 * wait); `unavailable` — Meta down or busy, nothing stored, the next hour tries again; `broken` — Meta
 * refused the token (code 190). Failure modes: none — a value. Side effects: none.
 */
export type InstagramInsightSnapshotResult =
  | { outcome: 'skipped'; reason: SnapshotSkipReason }
  | { outcome: 'unavailable' }
  | { outcome: 'broken' }
  | { outcome: 'taken'; snapshotDate: string; mediaCount: number };

/**
 * The services one snapshot uses (each its owner's): the account's send access, Meta usage and
 * recorder; the `insights` feature check and the guarded break; the snapshot's reads and write; the
 * stored posts; the account's live comment automations (their posts are snapshotted whatever their age).
 *
 * @remarks
 * Notes: structural `Pick`s, wired by `createAppContainer` into the `instagram-tasks` handlers.
 */
export interface InstagramInsightSnapshotServices {
  instagramSendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  channelAccountService: Pick<
    ChannelAccountService,
    'canChannelAccountUseFeature' | 'markAccountBroken'
  >;
  instagramInsightService: Pick<
    InstagramInsightService,
    'readSnapshotDay' | 'hasAccountSnapshot' | 'recordSnapshot'
  >;
  instagramMediaService: Pick<InstagramMediaService, 'upsertFromInstagram'>;
  automationService: Pick<AutomationService, 'listLiveCommentAutomations'>;
}

/**
 * The Meta reads one snapshot makes — the real client's by default; tests pass nock or fakes.
 *
 * @remarks
 * Notes: each takes the account's token, the request id and the connection's usage recorder.
 */
export interface InstagramInsightSnapshotReaders {
  listMedia: typeof listInstagramMedia;
  readAccountInsights: typeof readInstagramAccountInsights;
  readAccountDemographics: typeof readInstagramAccountDemographics;
  readMediaInsights: typeof readInstagramMediaInsights;
}

/** The real client's reads. */
const META_READERS: InstagramInsightSnapshotReaders = {
  listMedia: listInstagramMedia,
  readAccountInsights: readInstagramAccountInsights,
  readAccountDemographics: readInstagramAccountDemographics,
  readMediaInsights: readInstagramMediaInsights,
};

/** Meta down, busy or the circuit open: nothing stored, the next hour tries again (IN2). */
function isMetaUnavailable(error: unknown): boolean {
  if (error instanceof MetaGraphApiError) {
    return error.errorClass === 'outage' || error.errorClass === 'throttled';
  }
  return true;
}

/** Everything the Meta reads of one snapshot share. */
interface SnapshotCall {
  encryptedAccessToken: string;
  instagramUserId: string;
  requestId: string;
  recordUsage: MetaGraphUsageRecorder | undefined;
}

/** What the database step before the Meta reads found: the account ready to read, with its day. */
interface ReadySnapshot {
  outcome: 'ready';
  access: InstagramSendAccess;
  encryptedAccessToken: string;
  snapshotDate: string;
  since: number;
  until: number;
  automatedMediaIds: string[];
  recordUsage: MetaGraphUsageRecorder | undefined;
}

/** One snapshot write before the account and day are added. */
type SnapshotWriteValues = Omit<InstagramInsightSnapshotWrite, 'channelAccount' | 'snapshotDate'>;

/** The organization's ended day and whether the account already has it (one unit). */
async function readSnapshotDay({
  scope,
  access,
  services,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  access: InstagramSendAccess;
  services: InstagramInsightSnapshotServices;
}) {
  return withAppDatabaseContext({
    scope,
    callback: async (databaseHandle: WorkerDatabaseHandle) => {
      const organizationDay = await services.instagramInsightService.readSnapshotDay({
        databaseHandle,
        organizationId: access.channelAccount.organizationId,
      });
      const isTaken = await services.instagramInsightService.hasAccountSnapshot({
        databaseHandle,
        channelAccount: access.channelAccount,
        snapshotDate: organizationDay.yesterday,
      });
      return { organizationDay, isTaken };
    },
  });
}

/** The account, its permission, its ended day and Meta's usage — every read before a Meta call. */
async function prepareSnapshot({
  scope,
  channelAccountPublicId,
  services,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  channelAccountPublicId: string;
  services: InstagramInsightSnapshotServices;
}): Promise<ReadySnapshot | { outcome: 'skipped'; reason: SnapshotSkipReason }> {
  const access = await services.instagramSendAccessService
    .readSendAccess({ scope, channelAccountPublicId })
    .catch(() => null);
  if (access?.isSendable !== true || access.encryptedAccessToken === null) {
    return { outcome: 'skipped', reason: 'not_connected' };
  }
  const { channelAccount } = access;
  const check = await services.channelAccountService.canChannelAccountUseFeature({
    scope,
    organizationId: channelAccount.organizationId,
    channelAccountId: channelAccount.channelAccountId,
    feature: 'insights',
  });
  // IN2: without the permission no call — the capability read says why.
  if (!check.isAllowed) return { outcome: 'skipped', reason: 'permission_not_granted' };
  const day = await readSnapshotDay({ scope, access, services });
  // Never twice for one day (WC-1): the account's row is the day's last write.
  if (day.isTaken) return { outcome: 'skipped', reason: 'already_taken' };
  const pace = await services.instagramSendAccessService.readSendPace({ scope, access });
  if (pace.pace === 'wait') return { outcome: 'skipped', reason: 'usage_wait' };
  const automations = await services.automationService.listLiveCommentAutomations({
    scope,
    channelAccount,
  });
  return {
    outcome: 'ready',
    access,
    encryptedAccessToken: access.encryptedAccessToken,
    snapshotDate: day.organizationDay.yesterday,
    since: day.organizationDay.yesterdayStartSeconds,
    until: day.organizationDay.todayStartSeconds,
    automatedMediaIds: automations.flatMap((automation) =>
      automation.target_instagram_media_id === null ? [] : [automation.target_instagram_media_id],
    ),
    recordUsage: services.instagramSendAccessService.buildUsageRecorder({ scope, access }),
  };
}

/**
 * The posts snapshotted this day (N-D5): the account's posts and reels of the last 30 days (one page
 * of its media, newest first) and any post a live automation runs on, at most
 * {@link INSTAGRAM_INSIGHT_SNAPSHOT_MEDIA_MAX}.
 *
 * @remarks
 * - **Algorithm:** the listed posts whose time is within the 30 days, then the automations' posts,
 *   without repeats, cut to the bound.
 * - **Failure modes:** none — a post without a readable time is left out.
 * - **Side effects:** none; pure.
 */
export function chooseInstagramInsightSnapshotMedia({
  listed,
  automatedMediaIds,
  now,
}: {
  listed: readonly InstagramMediaGraphItem[];
  automatedMediaIds: readonly string[];
  now: Date;
}): { recent: InstagramMediaGraphItem[]; mediaIds: string[] } {
  const oldest = now.getTime() - INSTAGRAM_INSIGHT_RECENT_MEDIA_DAYS * MILLISECONDS_PER_DAY;
  const recent = listed.filter((item) => {
    const postedAt = item.timestamp === undefined ? Number.NaN : Date.parse(item.timestamp);
    return Number.isFinite(postedAt) && postedAt >= oldest;
  });
  const mediaIds = [...new Set([...recent.map((item) => item.id), ...automatedMediaIds])].slice(
    0,
    INSTAGRAM_INSIGHT_SNAPSHOT_MEDIA_MAX,
  );
  return { recent, mediaIds };
}

/** Each chosen post's numbers; a post Meta refuses (a metric it does not offer for it) is left out. */
async function readMediaSnapshots({
  call,
  mediaIds,
  readers,
}: {
  call: SnapshotCall;
  mediaIds: readonly string[];
  readers: InstagramInsightSnapshotReaders;
}): Promise<SnapshotWriteValues[]> {
  const writes: SnapshotWriteValues[] = [];
  for (const instagramMediaId of mediaIds) {
    try {
      const metrics = await readers.readMediaInsights({
        ...call,
        instagramMediaId,
        metrics: INSTAGRAM_MEDIA_INSIGHT_METRICS,
      });
      writes.push({ subject: 'media', instagramMediaId, metrics, demographics: null });
    } catch (error) {
      if (isMetaTokenRefused(error) || isMetaUnavailable(error)) throw error;
      logger.info(
        { requestId: call.requestId, instagramMediaId, failure: describeMetaGraphError(error) },
        'app.instagram_insight.media_read_refused',
      );
    }
  }
  return writes;
}

/**
 * Meta's numbers of the day (outside any database context): every chosen post, then the account —
 * read last, so a failure before it stores nothing and the next hour starts over.
 */
async function readSnapshots({
  call,
  prepared,
  readers,
  now,
}: {
  call: SnapshotCall;
  prepared: ReadySnapshot;
  readers: InstagramInsightSnapshotReaders;
  now: Date;
}): Promise<{ recent: InstagramMediaGraphItem[]; writes: SnapshotWriteValues[] }> {
  const page = await readers.listMedia({ ...call, limit: INSTAGRAM_INSIGHT_SNAPSHOT_MEDIA_MAX });
  const { recent, mediaIds } = chooseInstagramInsightSnapshotMedia({
    listed: page.items,
    automatedMediaIds: prepared.automatedMediaIds,
    now,
  });
  const writes = await readMediaSnapshots({ call, mediaIds, readers });
  const accountMetrics = await readers.readAccountInsights({
    ...call,
    metrics: INSTAGRAM_ACCOUNT_INSIGHT_METRICS,
    since: prepared.since,
    until: prepared.until,
  });
  // The audience fails open: Meta holds it back below its follower threshold (IN3).
  const demographics = await readers
    .readAccountDemographics({ ...call, breakdowns: INSTAGRAM_ACCOUNT_DEMOGRAPHIC_BREAKDOWNS })
    .catch((error: unknown) => {
      if (isMetaTokenRefused(error)) throw error;
      return null;
    });
  writes.push({
    subject: 'account',
    instagramMediaId: null,
    metrics: accountMetrics,
    demographics,
  });
  return { recent, writes };
}

/** The recent posts kept as stored posts, then every row of the day in one unit (the account's last). */
async function storeSnapshots({
  scope,
  prepared,
  read,
  services,
  runInDatabaseSlot,
}: {
  scope: OrganizationPrincipalDatabaseScope;
  prepared: ReadySnapshot;
  read: { recent: InstagramMediaGraphItem[]; writes: SnapshotWriteValues[] };
  services: InstagramInsightSnapshotServices;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<void> {
  const { channelAccount } = prepared.access;
  // Routes 186–187 show a stored post's link and thumbnail.
  for (const mediaItem of read.recent) {
    await runInDatabaseSlot(() =>
      services.instagramMediaService.upsertFromInstagram({ scope, channelAccount, mediaItem }),
    );
  }
  await runInDatabaseSlot(() =>
    withAppDatabaseContext({
      scope,
      callback: async (databaseHandle: WorkerDatabaseHandle) => {
        for (const write of read.writes) {
          await services.instagramInsightService.recordSnapshot({
            databaseHandle,
            snapshot: { ...write, channelAccount, snapshotDate: prepared.snapshotDate },
          });
        }
      },
    }),
  );
}

/**
 * One account's snapshot, as {@link createInstagramInsightSnapshotTaskHandler} describes it.
 *
 * @remarks
 * - **Algorithm:** the database step before any call, the Meta reads, then the store.
 * - **Failure modes:** as the handler's; returns the outcome rather than throwing for Meta.
 * - **Side effects:** Meta calls and the day's rows; `now` and the readers are injectable.
 */
export async function takeInstagramInsightSnapshot({
  organizationPublicId,
  channelAccountPublicId,
  requestId,
  runInDatabaseSlot,
  services,
  readers = META_READERS,
  now = new Date(),
}: {
  organizationPublicId: string;
  channelAccountPublicId: string;
  requestId: string;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  services: InstagramInsightSnapshotServices;
  readers?: InstagramInsightSnapshotReaders | undefined;
  now?: Date | undefined;
}): Promise<InstagramInsightSnapshotResult> {
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId });
  const prepared = await runInDatabaseSlot(() =>
    prepareSnapshot({ scope, channelAccountPublicId, services }),
  );
  if (prepared.outcome === 'skipped') return prepared;
  const call: SnapshotCall = {
    encryptedAccessToken: prepared.encryptedAccessToken,
    instagramUserId: prepared.access.instagramUserId,
    requestId,
    recordUsage: prepared.recordUsage,
  };
  const logFields = { requestId, organizationPublicId, channelAccountPublicId };
  let read: Awaited<ReturnType<typeof readSnapshots>>;
  try {
    read = await readSnapshots({ call, prepared, readers, now });
  } catch (error) {
    if (isMetaTokenRefused(error)) {
      logger.warn(
        { ...logFields, failure: describeMetaGraphError(error) },
        'app.instagram_insight.token_refused',
      );
      await runInDatabaseSlot(() =>
        services.channelAccountService.markAccountBroken({
          scope,
          organizationId: prepared.access.channelAccount.organizationId,
          channelAccountId: prepared.access.channelAccount.channelAccountId,
          requestId,
          stopReason: 'login_expired',
        }),
      );
      return { outcome: 'broken' };
    }
    if (!isMetaUnavailable(error)) throw error;
    logger.info(
      { ...logFields, failure: describeMetaGraphError(error) },
      'app.instagram_insight.snapshot_unavailable',
    );
    return { outcome: 'unavailable' };
  }
  await storeSnapshots({ scope, prepared, read, services, runInDatabaseSlot });
  return {
    outcome: 'taken',
    snapshotDate: prepared.snapshotDate,
    mediaCount: read.writes.length - 1,
  };
}

/**
 * One account's daily snapshot on `instagram-tasks` (feat-instagram-insights WC-1, IN2, IN3, N-D5).
 *
 * @remarks
 * - **Algorithm:** in a database slot: the account's send access (connected, with a token), the
 *   `insights` feature check (no `instagram_manage_insights` → no call), the organization's ended day
 *   (yesterday in its time zone, K4) — already taken → nothing — and Meta's usage (`wait` → nothing).
 *   Then, outside any unit, Meta's reads: the account's media (one page; the last 30 days' posts and
 *   reels) and every chosen post's numbers, then the account's day and its audience. Then the recent
 *   posts stored, and one unit with every post's row and the account's row last.
 * - **Failure modes:** Meta down, busy or the circuit open → `unavailable`, nothing stored — the next
 *   hourly task tries again within the day (IN2); a day still missing is a gap, never back-filled.
 *   Only Meta's code 190 breaks the account (`login_expired`); a post Meta refuses is left out; the
 *   audience fails open. A database error propagates (the task's retry).
 * - **Side effects:** Meta calls on the account's token, each with the connection's usage recorder;
 *   `app.instagram_media` rows refreshed; `app.instagram_insight_snapshots` rows.
 * - **Notes:** ⚠️ the metric names are unverified against Meta (owner test NO1). Logs carry ids and
 *   outcomes only.
 */
export function createInstagramInsightSnapshotTaskHandler({
  services,
  readers = META_READERS,
  readNow = () => new Date(),
}: {
  services: InstagramInsightSnapshotServices;
  readers?: InstagramInsightSnapshotReaders | undefined;
  readNow?: () => Date;
}): InstagramTaskHandler {
  return {
    callsMeta: true,
    inputSchema: instagramInsightSnapshotInputSchema,
    async run({ organizationPublicId, taskInput, context }) {
      const { channelAccountPublicId } = instagramInsightSnapshotInputSchema.parse(taskInput);
      const result = await takeInstagramInsightSnapshot({
        organizationPublicId,
        channelAccountPublicId,
        requestId: context.jobId,
        runInDatabaseSlot: (callback) => context.runInDatabaseSlot(callback),
        services,
        readers,
        now: readNow(),
      });
      logger.info(
        { jobId: context.jobId, organizationPublicId, channelAccountPublicId, ...result },
        'app.instagram_insight.snapshot_completed',
      );
    },
  };
}

/**
 * What one hourly sweep did (WC-1).
 *
 * @remarks
 * Algorithm: `skipped` while this deployment may not send (the task worker is off); else how many
 * connected accounts were listed and handed a task. Failure modes: none — a value. Side effects: none.
 */
export type InstagramInsightSnapshotSweepResult =
  | { outcome: 'skipped'; reason: 'sending_disabled' }
  | { outcome: 'swept'; listedCount: number; addedCount: number; capped: boolean };

/** Hands one page's accounts their task of this hour; answers how many were added. */
async function enqueueSnapshotTasks({
  candidates,
  hour,
  enqueue,
}: {
  candidates: ReadonlyArray<{
    id: number;
    organizationPublicId: string;
    instagramAccountPublicId: string;
  }>;
  hour: number;
  enqueue: typeof enqueueInstagramTask;
}): Promise<number> {
  const hourSeconds = MILLISECONDS_PER_HOUR / MILLISECONDS_PER_SECOND;
  let addedCount = 0;
  for (const candidate of candidates) {
    try {
      await enqueue({
        jobName: INSTAGRAM_INSIGHT_SNAPSHOT_JOB_NAME,
        jobId: `insight-snapshot-${candidate.instagramAccountPublicId}-${String(hour)}`,
        organizationPublicId: candidate.organizationPublicId,
        taskInput: { channelAccountPublicId: candidate.instagramAccountPublicId },
        delayMilliseconds: (candidate.id % hourSeconds) * MILLISECONDS_PER_SECOND,
      });
      addedCount += 1;
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: candidate.organizationPublicId,
          channelAccountPublicId: candidate.instagramAccountPublicId,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_insight.snapshot_enqueue_failed',
      );
    }
  }
  return addedCount;
}

/**
 * The hourly sweep of the daily snapshot (WC-1): every connected Instagram account of every live
 * organization gets one snapshot task this hour, spread over it.
 *
 * @remarks
 * - **Algorithm:** off unless `env.SENDING_ENABLED` (the task worker runs only then). Pages of the
 *   connected accounts through the subscription sweep's cross-organization read
 *   (`listConnectedForWebhookSubscriptionSweep` under `runGlobalRetentionWorkerJob`, `USING`-only
 *   sweep arm), then, with the context closed, one task per account keyed by the account and the UTC
 *   hour, delayed by the account's id modulo the hour's seconds.
 * - **Failure modes:** a failed read throws to BullMQ; a failed add is logged
 *   (`app.instagram_insight.snapshot_enqueue_failed`) and the next hour adds the account again.
 *   Reaching the page cap logs `…snapshot_sweep_capped` at error.
 * - **Side effects:** tasks on `instagram-tasks`; no row is changed.
 * - **Notes:** a repeatable job on the Instagram webhook queue (`scheduler.ts`), run by its worker
 *   (the missed-comment sweep's pattern). A task whose account already has its day makes no Meta call.
 */
export async function runInstagramInsightSnapshotSweepJob({
  now = new Date(),
  enqueue = enqueueInstagramTask,
}: {
  now?: Date | undefined;
  enqueue?: typeof enqueueInstagramTask | undefined;
} = {}): Promise<InstagramInsightSnapshotSweepResult> {
  if (!env.SENDING_ENABLED) return { outcome: 'skipped', reason: 'sending_disabled' };
  const hour = Math.floor(now.getTime() / MILLISECONDS_PER_HOUR);
  let afterId = 0;
  let listedCount = 0;
  let addedCount = 0;
  for (let page = 0; page < INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_MAX_PAGES; page += 1) {
    const cursor = afterId;
    const candidates = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionInstagramAccountRepository(
        databaseHandle,
      ).listConnectedForWebhookSubscriptionSweep({
        afterId: cursor,
        limit: INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_PAGE_SIZE,
      }),
    );
    listedCount += candidates.length;
    afterId = candidates.at(-1)?.id ?? afterId;
    addedCount += await enqueueSnapshotTasks({ candidates, hour, enqueue });
    if (candidates.length < INSTAGRAM_INSIGHT_SNAPSHOT_SWEEP_PAGE_SIZE) {
      return { outcome: 'swept', listedCount, addedCount, capped: false };
    }
  }
  logger.error({ listedCount, addedCount }, 'app.instagram_insight.snapshot_sweep_capped');
  return { outcome: 'swept', listedCount, addedCount, capped: true };
}
