import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { connectRedis, redisConnection } from '@/infrastructure/cache/redis.client.js';
import {
  runWorkerRedisWatchTick,
  WORKER_REDIS_MARKER_KEY,
} from '@/infrastructure/queue/worker-runtime/worker-redis-watch.js';
import { buildLaneHarness } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { readInstagramOutgoingMessages } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { rebuildInstagramGateOneFromPostgres } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-sending-watch.processor.js';
import { CHAOS_REDIS_PROXY_NAME } from '@/tests/chaos/chaos.constants.js';
import {
  type ChaosSendingAccount,
  type ChaosSendingOrganization,
  type ChaosWaitingDirectMessage,
  chaosSlowLaneRules,
  fakeChaosMetaSends,
  insertChaosSendingAccount,
  insertChaosWaitingDirectMessage,
  readChaosMonthUsed,
  turnOnSendingHardeningFlagsForChaos,
  waitUntilChaosDependencyAnswers,
} from '@/tests/chaos/helpers/instagram-send-chaos.js';
import {
  resetChaosTestingListeningProxyFailuresGloballyViaToxiproxy,
  setChaosTestingListeningProxyEnabledAdministrativeSwitch,
} from '@/tests/chaos/helpers/toxiproxy.client.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupTestRedis } from '@/tests/helpers/test-redis.js';

/** The organization's job scope, as the send worker mints it from a ticket. */
function jobScopeOf(organization: ChaosSendingOrganization) {
  return PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
}

/** The account's hour limit in this test: gate 1 and gate 2 both hold at 3 DMs an hour. */
const HOUR_LIMIT = 3;

/**
 * Chaos: Redis lost mid-send (fix-dm-engine-hardening D13, AC-5; routes-final § 6 SN7, SNC4, SNC9 "gate
 * 1 after an outage", K9, WC-21; D58's risk "the semaphore rebuild after a Redis loss is only unit /
 * e2e tested"). Gate 1 is the atomic Redis semaphore (`FAIR_SENDING_ENABLED`) on the real cache
 * connection through the Redis Toxiproxy listener; gate 2 (the Postgres minute counts) is the truth.
 * Redis drops after gate 1 took a DM's place and before its claim; while it is away gate 1 fails open
 * and Postgres decides, so the hour limit still holds and nothing is sent twice. Redis then comes
 * back empty (a replaced instance): the worker's "Redis lost" watch rebuilds gate 1's semaphore from
 * Postgres under its one lock, and gate 1 is a true hint again. The send core, claim, saves and the
 * watch are the real ones under `SEND_FENCE_ENABLED`, `FAIR_SENDING_ENABLED` and
 * `BILLING_PERIOD_COUNTERS_ENABLED`; only Meta is faked (nock).
 */
describe('Chaos resilience: Redis lost mid-send — gate 1 fails open to Postgres and its semaphore is rebuilt', () => {
  let restoreFlags: () => void;
  let organization: ChaosSendingOrganization;
  let sendingAccount: ChaosSendingAccount;

  const gateService = new InstagramSendGateService({
    laneService: new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    ),
  });

  beforeAll(async () => {
    restoreFlags = turnOnSendingHardeningFlagsForChaos();
    await connectRedis();
  });

  afterAll(async () => {
    restoreFlags();
    nock.cleanAll();
    await resetChaosTestingListeningProxyFailuresGloballyViaToxiproxy();
  });

  beforeEach(async () => {
    nock.cleanAll();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    sendingAccount = await insertChaosSendingAccount(organization);
  });

  afterEach(async () => {
    nock.cleanAll();
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_REDIS_PROXY_NAME, true);
  });

  async function cutRedis(): Promise<void> {
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_REDIS_PROXY_NAME, false);
  }

  async function restoreRedis(): Promise<void> {
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_REDIS_PROXY_NAME, true);
    await waitUntilChaosDependencyAnswers({ probe: () => redisConnection.ping() });
  }

  /** Gate 1's places for the account's opening DMs (the slow lane's count group). */
  function readGateOneCount() {
    return gateService.readGateOneCount({
      scope: jobScopeOf(organization),
      channelAccountPublicId: sendingAccount.account.public_id,
      countGroup: 'open',
    });
  }

  /** The worker's "Redis lost" watch tick with the sending step its registration adds (WC-21). */
  function watchTick() {
    return runWorkerRedisWatchTick({
      clients: [redisConnection],
      rebuildSchedules: async () => {},
      steps: [
        {
          name: 'instagram-send-gate-one',
          run: async () => {
            await rebuildInstagramGateOneFromPostgres({
              gateService,
              runInDatabaseSlot: (callback) => callback(),
            });
          },
        },
      ],
    });
  }

  it('sends carry on while Redis is away, the hour limit holds in Postgres, and gate 1 is rebuilt from Postgres when Redis comes back empty (SN7, K9, WC-21)', async () => {
    const directMessages: ChaosWaitingDirectMessage[] = [];
    for (let index = 0; index < 4; index += 1) {
      directMessages.push(await insertChaosWaitingDirectMessage({ organization, sendingAccount }));
    }
    const thirdPublicId = directMessages[2]!.message.public_id;
    const meta = fakeChaosMetaSends({ instagramUserId: sendingAccount.instagramUserId });
    const harness = buildLaneHarness({
      organization,
      account: sendingAccount.account,
      laneRules: () => ({
        slow: chaosSlowLaneRules({
          organization,
          hourLimit: HOUR_LIMIT,
          // Redis drops mid-send: after gate 1 took the third DM's place, before its claim.
          onCompose: async (message) => {
            if (message.public_id === thirdPublicId) await cutRedis();
          },
        }),
      }),
      coreDependencies: { gateService },
    });
    await redisConnection.set(WORKER_REDIS_MARKER_KEY, 'before-the-loss');
    expect(await watchTick()).toBe('intact');

    // Two DMs with Redis up: each holds its gate-1 place.
    await harness.turn('slow');
    await harness.turn('slow');
    expect(await readGateOneCount()).toBe(2);

    // The third DM loses Redis mid-send and still goes — Redis is never needed past gate 1.
    await harness.turn('slow');
    expect(meta.count()).toBe(3);
    // While Redis is away the watch cannot tell, and does nothing.
    expect(await watchTick()).toBe('unreachable');

    // The fourth DM, Redis still away: gate 1 fails open and Postgres (gate 2) decides — the hour's
    // 3 are used, so it keeps waiting and Meta is never called.
    await harness.turn('slow');
    expect(meta.count()).toBe(3);
    let messages = await readInstagramOutgoingMessages(organization.id);
    expect(messages.map((row) => row.status)).toEqual(['sent', 'sent', 'sent', 'waiting']);

    // Redis comes back empty (a replaced instance: every key of this namespace gone, the marker too).
    await restoreRedis();
    await cleanupTestRedis();
    expect(await readGateOneCount()).toBe(0);

    // The watch sees the marker gone and rebuilds gate 1's semaphore from Postgres's minute counts
    // under its one lock; the next tick finds it intact.
    expect(await watchTick()).toBe('rebuilt');
    expect(await readGateOneCount()).toBe(3);
    expect(await watchTick()).toBe('intact');
    // A rebuilt full hour refuses at gate 1 again (a hint — Postgres would refuse too).
    expect(
      await gateService.claimGateOne({
        scope: jobScopeOf(organization),
        channelAccountPublicId: sendingAccount.account.public_id,
        countGroup: 'open',
        hourLimit: HOUR_LIMIT,
      }),
    ).toEqual({ kind: 'refused' });

    // The fourth DM's next turn with Redis back: still held by the hour, never sent.
    await harness.turn('slow');
    expect(meta.count()).toBe(3);
    messages = await readInstagramOutgoingMessages(organization.id);
    expect(messages.map((row) => row.status)).toEqual(['sent', 'sent', 'sent', 'waiting']);
    // Each delivered DM holds its own call's id: one call per DM, none twice.
    expect(messages.slice(0, 3).map((row) => row.instagram_message_id)).toEqual(meta.messageIds);
    expect(await readChaosMonthUsed(organization.id)).toBe(3);
  });
});
