import { randomUUID } from 'node:crypto';
import type { MessageQuotaPeriodKey } from './message-month-count.repository.js';
import type { Redis } from 'ioredis';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  type RequestScopedPostgresDatabase,
  setLocalDatabaseConfig,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  claimRedisSemaphoreSlot,
  countRedisSemaphoreSlots,
  releaseRedisSemaphoreSlot,
} from '@/infrastructure/cache/redis-semaphore.util.js';
import { env } from '@/shared/config/env.config.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import {
  type InstagramOutgoingMessageKey,
  InstagramOutgoingMessageRepository,
  type InstagramOutgoingMessageRow,
} from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import {
  type InstagramSendAttemptKey,
  InstagramSendAttemptRepository,
} from './instagram-outgoing-message/instagram-send-attempt.repository.js';
import type {
  InstagramOutgoingMessageChannel,
  InstagramOutgoingMessageReason,
  InstagramSendAttemptCountGroup,
} from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import type { InstagramSendClaimStep } from './instagram-sending.types.js';
import {
  InstagramSendLaneRepository,
  type InstagramSendLaneRow,
} from './instagram-send-lane.repository.js';
import { InstagramSendMinuteCountRepository } from './instagram-send-minute-count.repository.js';
import { MessageMonthCountRepository } from './message-month-count.repository.js';
import { settleCachedMessageMonthCountAfterWrite } from './message-month-count.cache.js';
import {
  FAST_LANE_SETTINGS,
  INSTAGRAM_SEND_CORE_SETTINGS,
  INSTAGRAM_SEND_FAST_SENDING_MAX,
  type InstagramSendLane,
} from './instagram-sending.constants.js';

/** Logical key prefix of gate 1's per-account, per-group sorted set (SN3). */
const GATE_ONE_KEY_PREFIX = 'app:instagram_send_gate';

/**
 * Logical key prefix of gate 1 as a counting semaphore (fix-dm-engine-hardening SN7, K9,
 * `FAIR_SENDING_ENABLED`): each member scored with when its claim lapses (an hour on), not when it
 * was made — a key of its own, so the two scorings never mix in one set when the flag changes.
 */
const GATE_ONE_SLOT_KEY_PREFIX = 'app:instagram_send_gate_slot';

/** Gate 1's key, built from the verified job scope and the account's public id (SN3). */
function gateOneKey({
  organizationPublicId,
  channelAccountPublicId,
  countGroup,
  isSlotSet = env.FAIR_SENDING_ENABLED,
}: {
  organizationPublicId: string;
  channelAccountPublicId: string;
  countGroup: InstagramSendAttemptCountGroup;
  /** The semaphore's key (the flag on) — read at call time by default. */
  isSlotSet?: boolean;
}): string {
  const prefix = isSlotSet ? GATE_ONE_SLOT_KEY_PREFIX : GATE_ONE_KEY_PREFIX;
  return `${prefix}:${organizationPublicId}:${channelAccountPublicId}:${countGroup}`;
}

/**
 * One send's place in gate 1 (fix-dm-engine-hardening SN7): the semaphore key and the claim's
 * nonce, given back when the send's counts are.
 *
 * @remarks
 * Notes: `null` from {@link InstagramSendGateService.claimGateOne} means no place was taken (gate 1
 * refused, skipped or failed open) — nothing to give back.
 */
export interface InstagramGateOneSlot {
  key: string;
  nonce: string;
}

/**
 * What the claim's one commit is asked to do (SN3).
 *
 * @remarks
 * Notes: the limits are read before the commit (the lane's settings). The month reads no limit
 * (change-flowdm-no-limits IS1): a counted DM is only added to it.
 */
export interface InstagramSendClaimInput {
  scope: OrganizationPrincipalDatabaseScope;
  key: InstagramOutgoingMessageKey;
  lane: InstagramSendLane;
  channel: InstagramOutgoingMessageChannel | null;
  countGroup: InstagramSendAttemptCountGroup;
  /** Gate 2's hour limit of the group (the lane's, from the account's settings). */
  hourLimit: number;
  /** Her limit an hour (`person_hour_limit`); `null` = not checked (not a DM). */
  personHourLimit: number | null;
  /** The quota period, read before the commit (fix-dm-engine-hardening R4); absent = the calendar month. */
  monthPeriod?: MessageQuotaPeriodKey | undefined;
  /**
   * The composition's last-moment checks and writes (fix-dm-engine-hardening SNM1), run after every
   * refusal and before the counts: a reason answers `skipped` (its writes kept, nothing claimed).
   */
  claimStep?: InstagramSendClaimStep | undefined;
  /** The fenced claim: Meta's call follows the commit at once — its attempt begins the call (SNM1). */
  isCallStarting?: boolean | undefined;
  /** The send's payload fingerprint for its attempt (SNM4). */
  payloadFingerprint?: string | null | undefined;
}

/**
 * The claim's answer (SN3): claimed, or why the message stays `waiting`.
 *
 * @remarks
 * Notes: a refusal changed nothing.
 */
export type InstagramSendClaim =
  | {
      kind: 'claimed';
      message: InstagramOutgoingMessageRow;
      attempt: InstagramSendAttemptKey;
    }
  | {
      kind: 'refused';
      reason:
        | 'gone'
        | 'hour_limit'
        | 'person_limit'
        | 'person_busy'
        | 'fast_busy'
        /** Her conversation is taken in the team inbox (feat-instagram-inbox CV4, WC-14). */
        | 'conversation_taken';
    }
  /** The claim step found the message can never go (SNM1): it still waits, to be skipped. */
  | { kind: 'skipped'; reason: InstagramOutgoingMessageReason };

/**
 * The two gates and the month count of a send (feat-instagram-dm-sending routes-final § 6 SN3, SN8,
 * SNC3, SNC7): gate 1 in Redis (advisory), then one Postgres commit that checks gate 2 and her hour
 * limit, adds to the minute and month counts, marks the message `sending` and starts its attempt.
 *
 * @remarks
 * - **Algorithm:** gate 1 — a sorted set per account and count group of the last hour's claims
 *   (100 ms timeout; after 3 timeouts in a row skipped for 30 s; never inside a transaction). The
 *   claim — one unit with `lock_timeout` 1 s and `statement_timeout` 5 s: a fast or broadcast
 *   message first takes her contact (`NO KEY UPDATE SKIP LOCKED`, plan §30.14 step 6) and a fast one
 *   finds none of hers `sending` (else `person_busy`, plan §30.2 steps 2, 5); a DM to a contact whose
 *   inbox conversation is taken waits (`conversation_taken`, feat-instagram-inbox WC-14); the lane row locked (two
 *   claims of one account and group never check and add at once), the message still `waiting` in
 *   this lane and channel, the fast places — the account's 20 `sending`, 5 audio, the organization's
 *   25 (S21; else `fast_busy`) — gate 2 (the 61 minute rows of the group against the hour limit), her
 *   sent messages of the last hour, the
 *   adds (a counted DM one more in the month's slot — the month is counted, never refused, locked
 *   or stopped on: change-flowdm-no-limits IS1, K6), `sending` (a fast one + 1 on `sending_count`),
 *   the attempt.
 * - **Failure modes:** gate 1 fails open (Postgres decides, P32); database errors roll the claim back
 *   (nothing was sent, the ticket goes back).
 * - **Side effects:** the claim's rows; after commit the month's Redis copy is tombstoned (TTL-only with BILLING_PERIOD_COUNTERS_ENABLED, R6) and gate 1
 *   records the claim.
 * - **Notes:** the month's 80 % / 100 % notices and the `plan_limit` stop at the limit are gone
 *   (change-flowdm-no-limits IS1, IS4) — DMs are counted, nothing blocks on the count.
 */
export class InstagramSendGateService {
  private gateOneTimeoutsInARow = 0;
  private gateOneSkippedUntil = 0;

  constructor(
    private readonly options: {
      /** Gate 1's Redis (the cache connection); `null` skips gate 1 (Postgres decides). */
      redis?: Redis | null | undefined;
    },
  ) {}

  private redis(): Redis | null {
    return this.options.redis === undefined ? redisConnection : this.options.redis;
  }

  /** Runs one gate-1 Redis step within its timeout; a timeout or error answers `null`. */
  private async withGateOneTimeout<T>(step: (redis: Redis) => Promise<T>): Promise<T | null> {
    const redis = this.redis();
    if (redis === null || Date.now() < this.gateOneSkippedUntil) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const answer = await Promise.race([
        step(redis),
        new Promise<'timeout'>((resolve) => {
          timer = setTimeout(
            () => resolve('timeout'),
            INSTAGRAM_SEND_CORE_SETTINGS.gateOneTimeoutMilliseconds,
          );
        }),
      ]);
      if (answer === 'timeout') {
        this.gateOneTimeoutsInARow += 1;
        if (this.gateOneTimeoutsInARow >= INSTAGRAM_SEND_CORE_SETTINGS.gateOneTimeoutsBeforeSkip) {
          this.gateOneSkippedUntil =
            Date.now() + INSTAGRAM_SEND_CORE_SETTINGS.gateOneSkipMilliseconds;
          this.gateOneTimeoutsInARow = 0;
          logger.warn({}, 'app.instagram_send.gate_one_skipped');
        }
        return null;
      }
      this.gateOneTimeoutsInARow = 0;
      return answer;
    } catch (error) {
      logger.warn(
        { error_name: (error as Error | null)?.name },
        'app.instagram_send.gate_one_failed',
      );
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  /**
   * Gate 1 (SN3): whether the group's claims of the last hour in Redis are under the hour limit — an
   * advisory look that only saves a wasted claim. Fails open.
   *
   * @remarks
   * Algorithm: drop members older than an hour, count. Failure modes: a timeout or Redis error
   * answers `true`. Side effects: the prune.
   */
  async passGateOne({
    scope,
    channelAccountPublicId,
    countGroup,
    hourLimit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    countGroup: InstagramSendAttemptCountGroup;
    hourLimit: number;
  }): Promise<boolean> {
    if (countGroup === 'none') return true;
    const key = gateOneKey({
      organizationPublicId: scope.organizationPublicId,
      channelAccountPublicId,
      countGroup,
    });
    const count = await this.withGateOneTimeout(async (redis) => {
      await redis.zremrangebyscore(key, 0, Date.now() - MILLISECONDS_PER_HOUR);
      return redis.zcard(key);
    });
    return count === null || count < hourLimit;
  }

  /**
   * Records one committed claim in gate 1 (SN3), after the claim's commit.
   *
   * @remarks
   * Algorithm: one member at now, the key kept an hour. Failure modes: none (fails open, logged).
   * Side effects: the Redis key.
   */
  async recordGateOne({
    scope,
    channelAccountPublicId,
    countGroup,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    countGroup: InstagramSendAttemptCountGroup;
  }): Promise<void> {
    if (countGroup === 'none') return;
    const key = gateOneKey({
      organizationPublicId: scope.organizationPublicId,
      channelAccountPublicId,
      countGroup,
    });
    const now = Date.now();
    await this.withGateOneTimeout(async (redis) => {
      await redis.zadd(key, now, `${String(now)}-${randomUUID()}`);
      await redis.pexpire(key, MILLISECONDS_PER_HOUR);
    });
  }

  /**
   * Gate 1 as an atomic semaphore (fix-dm-engine-hardening SN7, K9, F17; `FAIR_SENDING_ENABLED`):
   * one Lua call prunes the lapsed claims, counts and adds this send's place — two sends never pass
   * on the last place together. Answers `passed` with the place taken (`slot`, `null` when Redis
   * timed out or failed — fail open), or `refused` when the hour is full in Redis — then Postgres's
   * gate 2 decides in the claim (SN7: a refusal here is a hint, never the answer).
   *
   * @remarks
   * Algorithm: `claimRedisSemaphoreSlot` (`redis-semaphore.util.ts`), limit = the hour limit, each
   * place lapsing an hour on; within gate 1's 100 ms timeout and its skip after 3 timeouts. Failure
   * modes: none (fails open, logged). Side effects: the Redis key.
   */
  async claimGateOne({
    scope,
    channelAccountPublicId,
    countGroup,
    hourLimit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    countGroup: InstagramSendAttemptCountGroup;
    hourLimit: number;
  }): Promise<{ kind: 'passed'; slot: InstagramGateOneSlot | null } | { kind: 'refused' }> {
    if (countGroup === 'none') return { kind: 'passed', slot: null };
    const key = gateOneKey({
      organizationPublicId: scope.organizationPublicId,
      channelAccountPublicId,
      countGroup,
      isSlotSet: true,
    });
    const claimed = await this.withGateOneTimeout(async (redis) => ({
      nonce: await claimRedisSemaphoreSlot({
        key,
        limit: hourLimit,
        ttlMilliseconds: MILLISECONDS_PER_HOUR,
        client: redis,
      }),
    }));
    if (claimed === null) return { kind: 'passed', slot: null };
    return claimed.nonce === null
      ? { kind: 'refused' }
      : { kind: 'passed', slot: { key, nonce: claimed.nonce } };
  }

  /**
   * Gives a send's gate-1 place back (fix-dm-engine-hardening SN7): its claim was refused, or its
   * counts were given back (a sure "not sent", a stop). `null` does nothing.
   *
   * @remarks
   * Algorithm: `releaseRedisSemaphoreSlot` (one `ZREM`) within gate 1's timeout. Failure modes: none
   * (logged; the place lapses within the hour). Side effects: the Redis key.
   */
  async giveBackGateOne(slot: InstagramGateOneSlot | null): Promise<void> {
    if (slot === null) return;
    await this.withGateOneTimeout((redis) =>
      releaseRedisSemaphoreSlot({ key: slot.key, nonce: slot.nonce, client: redis }),
    );
  }

  /**
   * Rebuilds gate 1 from Postgres's minute counts after Redis was lost (WC-21, SN10 — ROUTE row
   * R48): each minute row becomes that many members at its minute, the key kept an hour. Answers
   * how many keys it wrote.
   *
   * @remarks
   * Algorithm: one `ZADD` per row with members `rebuild-<minute>-<n>` (a second rebuild of the same
   * minute writes the same members, so twice changes nothing), `PEXPIRE` an hour. With
   * `FAIR_SENDING_ENABLED` the semaphore's key, each member scored with when it lapses (its minute
   * plus an hour, SN7). Failure modes: a
   * Redis error propagates (the rebuild is tried again; gate 1 fails open meanwhile). Side effects:
   * the Redis keys. Notes: the keys are built from the stored public ids — a maintenance rebuild,
   * not a request.
   */
  async rebuildGateOne(
    rows: readonly {
      organizationPublicId: string;
      channelAccountPublicId: string;
      countGroup: string;
      minuteStart: Date;
      count: number;
    }[],
  ): Promise<number> {
    const redis = this.redis();
    if (redis === null) return 0;
    const isSlotSet = env.FAIR_SENDING_ENABLED;
    const keys = new Set<string>();
    for (const row of rows) {
      if (row.countGroup === 'none' || row.count <= 0) continue;
      const key = gateOneKey({
        organizationPublicId: row.organizationPublicId,
        channelAccountPublicId: row.channelAccountPublicId,
        countGroup: row.countGroup as InstagramSendAttemptCountGroup,
        isSlotSet,
      });
      const score = row.minuteStart.getTime() + (isSlotSet ? MILLISECONDS_PER_HOUR : 0);
      const members: (string | number)[] = [];
      for (let index = 0; index < row.count; index += 1) {
        members.push(score, `rebuild-${String(score)}-${String(index)}`);
      }
      await redis.zadd(key, ...members);
      await redis.pexpire(key, MILLISECONDS_PER_HOUR);
      keys.add(key);
    }
    return keys.size;
  }

  /**
   * Gate 1's count of the last hour for one account and group (WC-20, the repair's comparison with
   * the minute counts) — `null` when Redis did not answer in time.
   *
   * @remarks
   * Algorithm: one `ZCOUNT` over the last hour (no prune — a read only). Failure modes: a timeout or
   * Redis error answers `null`. Side effects: none. Notes: the ids come from the duty's database
   * read under the job's own scope (K8), never from a request.
   */
  async readGateOneCount({
    scope,
    channelAccountPublicId,
    countGroup,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    countGroup: InstagramSendAttemptCountGroup;
  }): Promise<number | null> {
    if (countGroup === 'none') return 0;
    const key = gateOneKey({
      organizationPublicId: scope.organizationPublicId,
      channelAccountPublicId,
      countGroup,
    });
    if (env.FAIR_SENDING_ENABLED) {
      // SN7: the semaphore's places not yet lapsed.
      return this.withGateOneTimeout((redis) => countRedisSemaphoreSlots({ key, client: redis }));
    }
    return this.withGateOneTimeout((redis) =>
      redis.zcount(key, Date.now() - MILLISECONDS_PER_HOUR, '+inf'),
    );
  }

  /**
   * The claim's one commit (SN3 (a)–(d), SN8): gate 2, her hour, the adds, `sending` and the
   * attempt — or why the message stays `waiting`.
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: database errors roll it back. Side effects: the
   * rows; the month's copy tombstoned after commit (TTL-only with the R6 flag).
   */
  async claimSend(input: InstagramSendClaimInput): Promise<InstagramSendClaim> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async (databaseHandle) => {
        await setLocalDatabaseConfig({ databaseHandle, key: 'lock_timeout', value: '1s' });
        await setLocalDatabaseConfig({ databaseHandle, key: 'statement_timeout', value: '5s' });
        return this.claimInUnit({ input, databaseHandle });
      },
    });
  }

  /**
   * {@link claimInUnit}'s locks in order: her contact (fast and broadcast lanes, skip locked — plan
   * §30.2 step 7, §30.14 step 6), her other fast sends, then the lane row and its fast places.
   * Answers the refusal, or `null` when the send may go on.
   */
  private async busyRefusal({
    input,
    found,
    databaseHandle,
    lanes,
    messages,
  }: {
    input: InstagramSendClaimInput;
    found: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
    lanes: InstagramSendLaneRepository;
    messages: InstagramOutgoingMessageRepository;
  }): Promise<'person_busy' | 'fast_busy' | null> {
    const contact = { organizationId: found.organization_id, contactId: found.contact_id };
    if (input.lane === 'fast' || input.lane === 'broadcast') {
      const isHers = await new ContactRepository(databaseHandle).lockForFastSend(contact);
      if (!isHers) return 'person_busy';
    }
    if (input.lane === 'fast' && (await messages.countFastSending(contact)) > 0) {
      return 'person_busy';
    }
    const laneRow = await lanes.lockLane({
      organizationId: found.organization_id,
      channelAccountId: found.channel_account_id,
      lane: input.lane,
    });
    if (input.lane === 'fast' && laneRow !== null) {
      const isBusy = await this.isFastLaneBusy({ found, laneRow, lanes, messages });
      if (isBusy) return 'fast_busy';
    }
    return null;
  }

  /** {@link claimSend}'s unit. */
  private async claimInUnit({
    input,
    databaseHandle,
  }: {
    input: InstagramSendClaimInput;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<InstagramSendClaim> {
    const messages = new InstagramOutgoingMessageRepository(databaseHandle);
    const found = await messages.findByKey(input.key);
    if (found === null || found.status !== 'waiting' || found.lane !== input.lane) {
      return { kind: 'refused', reason: 'gone' };
    }
    const account = {
      organizationId: found.organization_id,
      channelAccountId: found.channel_account_id,
    };
    // The team inbox's hand-off hold (feat-instagram-inbox CV4, WC-14): a DM to a contact whose
    // conversation is taken waits; the reply lane's public replies and hides are no DMs.
    if (
      input.lane !== 'reply' &&
      (await messages.isContactConversationTaken({
        organizationId: found.organization_id,
        contactId: found.contact_id,
      }))
    ) {
      return { kind: 'refused', reason: 'conversation_taken' };
    }
    const lanes = new InstagramSendLaneRepository(databaseHandle);
    const busyRefusal = await this.busyRefusal({ input, found, databaseHandle, lanes, messages });
    if (busyRefusal !== null) return { kind: 'refused', reason: busyRefusal };
    const minutes = new InstagramSendMinuteCountRepository(databaseHandle);
    const hourRefusal = await this.hourLimitRefusal({ input, found, messages, minutes });
    if (hourRefusal !== null) return { kind: 'refused', reason: hourRefusal };
    const isCounted = found.is_counted_as_direct_message;
    const skipReason = (await input.claimStep?.()) ?? null;
    if (skipReason !== null) return { kind: 'skipped', reason: skipReason };
    if (input.countGroup !== 'none') {
      await minutes.addToMinute({ ...account, countGroup: input.countGroup, count: 1 });
    }
    if (isCounted) {
      await new MessageMonthCountRepository(databaseHandle).addToMonth({
        ...account,
        count: 1,
        period: input.monthPeriod,
      });
      await runEnqueueAfterCommit(() =>
        settleCachedMessageMonthCountAfterWrite(input.scope.organizationPublicId),
      );
    }
    const message = await messages.claimWaiting({
      key: input.key,
      lane: input.lane,
      channel: input.channel,
    });
    if (message === null) return { kind: 'refused', reason: 'gone' };
    if (input.lane === 'fast') await lanes.addToSendingCount({ ...account, delta: 1 });
    const attempt = await new InstagramSendAttemptRepository(databaseHandle).start({
      ...account,
      messageId: message.id,
      automationId: message.automation_id,
      contactId: message.contact_id,
      lane: input.lane,
      countGroup: input.countGroup,
      isCallStarting: input.isCallStarting,
      payloadFingerprint: input.payloadFingerprint,
    });
    return { kind: 'claimed', message, attempt };
  }

  /**
   * {@link claimInUnit}'s fast places (plan §30.2 step 8, S21): the account's 20 `sending`, its 5
   * audio messages, and the organization's cap across its accounts.
   */
  private async isFastLaneBusy({
    found,
    laneRow,
    lanes,
    messages,
  }: {
    found: InstagramOutgoingMessageRow;
    laneRow: InstagramSendLaneRow;
    lanes: InstagramSendLaneRepository;
    messages: InstagramOutgoingMessageRepository;
  }): Promise<boolean> {
    if (laneRow.sending_count >= INSTAGRAM_SEND_FAST_SENDING_MAX) return true;
    if (found.message_kind === 'audio') {
      const audioSending = await messages.countFastSending({
        organizationId: found.organization_id,
        channelAccountId: found.channel_account_id,
        messageKind: 'audio',
      });
      if (audioSending >= FAST_LANE_SETTINGS.audioSendingMax) return true;
    }
    const organizationSending = await lanes.sumOrganizationSendingCount(found.organization_id);
    return organizationSending >= FAST_LANE_SETTINGS.organizationSendingMax;
  }

  /**
   * {@link claimInUnit}'s hour checks: the account's count group over its last-hour limit
   * (`hour_limit`), else a counted DM over the person's last-hour limit (`person_limit`), else `null`.
   */
  private async hourLimitRefusal({
    input,
    found,
    messages,
    minutes,
  }: {
    input: InstagramSendClaimInput;
    found: InstagramOutgoingMessageRow;
    messages: InstagramOutgoingMessageRepository;
    minutes: InstagramSendMinuteCountRepository;
  }): Promise<'hour_limit' | 'person_limit' | null> {
    if (input.countGroup !== 'none') {
      const lastHour = await minutes.sumLastHour({
        organizationId: found.organization_id,
        channelAccountId: found.channel_account_id,
        countGroup: input.countGroup,
      });
      if (lastHour >= input.hourLimit) return 'hour_limit';
    }
    if (found.is_counted_as_direct_message && input.personHourLimit !== null) {
      const hers = await messages.countSentToContactInLastHour({
        organizationId: found.organization_id,
        contactId: found.contact_id,
      });
      if (hers >= input.personHourLimit) return 'person_limit';
    }
    return null;
  }
}
