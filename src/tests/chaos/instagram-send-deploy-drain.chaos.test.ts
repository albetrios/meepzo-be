import { Queue } from 'bullmq';
import nock from 'nock';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { connectRedis } from '@/infrastructure/cache/redis.client.js';
import type { WorkerHandle } from '@/infrastructure/queue/bootstrap.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import {
  resetShutdownBudgetForTests,
  startShutdownBudget,
} from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { drainWorkerHandles } from '@/infrastructure/queue/worker-runtime/worker-close.util.js';
import {
  awaitStartedWork,
  resetStartedWorkForTests,
} from '@/infrastructure/queue/worker-runtime/worker-drain.util.js';
import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { buildLaneHarness } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { readLaneRows } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  readInstagramOutgoingMessages,
  readInstagramSendAttempts,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import type { InstagramLaneTurnWork } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { addMissingInstagramSendFastMessages } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  addMissingInstagramSendLaneTurns,
  closeInstagramSendSlowQueue,
  enqueueInstagramSendLaneTurn,
  INSTAGRAM_SEND_SLOW_QUEUE_NAME,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';
import { createInstagramSendSlowWorker } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-send-slow.worker.js';
import { CHAOS_POSTGRES_PROXY_NAME } from '@/tests/chaos/chaos.constants.js';
import {
  type ChaosMetaSendLog,
  type ChaosSendingAccount,
  type ChaosSendingOrganization,
  type ChaosWaitingDirectMessage,
  chaosSlowLaneRules,
  deliverChaosEcho,
  fakeChaosMetaSends,
  insertChaosSendingAccount,
  insertChaosWaitingDirectMessage,
  readChaosMonthUsed,
  turnOnSendingHardeningFlagsForChaos,
  waitUntilChaosCondition,
  waitUntilChaosDependencyAnswers,
} from '@/tests/chaos/helpers/instagram-send-chaos.js';
import {
  resetChaosTestingListeningProxyFailuresGloballyViaToxiproxy,
  setChaosTestingListeningProxyEnabledAdministrativeSwitch,
} from '@/tests/chaos/helpers/toxiproxy.client.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

const MINUTE = 60_000;

/** The organization's job scope, as the send worker mints it from a ticket. */
function jobScopeOf(organization: ChaosSendingOrganization) {
  return PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
}

/** The deploy's close budget in this test (production's default is 15 s). */
const SHUTDOWN_BUDGET_MILLISECONDS = 4_000;
/** How long Meta holds the answer of the call the drain lets finish. */
const FINISHED_CALL_MILLISECONDS = 1_500;
/** How long Meta holds the answer of the call that outlives the close budget. */
const CUT_CALL_MILLISECONDS = 7_000;

/** A promise and the function that settles it. */
function signal(): { promise: Promise<void>; settle: () => void } {
  let settle: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

function pause(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

/** One account of the deploy and where its send stands when the shutdown begins. */
interface DeployedSend {
  sendingAccount: ChaosSendingAccount;
  directMessage: ChaosWaitingDirectMessage;
  meta: ChaosMetaSendLog;
}

/**
 * Chaos: a deploy mid-send (fix-dm-engine-hardening D13, AC-5, AC-7 "a deploy during sends leaves no
 * `unknown` for calls that never started"; routes-final § 6.A SNM1, SNM6, SNM8, K6, WC-10). Five
 * accounts' lane turns run on the real `instagram-send-slow` BullMQ worker (`createInstagramSendSlowWorker`
 * with the real ticket processor) through the Redis Toxiproxy listener; the worker is shut down the
 * way `src/worker.ts` does on SIGTERM — `startShutdownBudget()`, then `drainWorkerHandles()` — while:
 * (A) a Meta call is in flight and ends inside the budget, (B) a claim has committed but its call has
 * not begun, (C) a message is still composing (before its claim), (D) a ticket lands on the closing
 * worker, and (E) a Meta call outlives the close budget. The pools then close (the Postgres listener
 * disabled), the process is gone, and the next deploy's worker, repair and Meta's echo take over. Only
 * Meta is faked (nock). Flags: `SEND_FENCE_ENABLED`, `FAIR_SENDING_ENABLED`,
 * `BILLING_PERIOD_COUNTERS_ENABLED`.
 */
describe('Chaos resilience: a deploy mid-send drains the send worker without an unknown for a call that never began', () => {
  let restoreFlags: () => void;
  const before = {
    shutdownTimeout: env.SHUTDOWN_TIMEOUT_MS,
    databaseSlots: env.WORKER_INSTAGRAM_DATABASE_SLOTS,
  };
  const handles: WorkerHandle[] = [];
  let queue: Queue;

  beforeAll(async () => {
    restoreFlags = turnOnSendingHardeningFlagsForChaos();
    env.SHUTDOWN_TIMEOUT_MS = SHUTDOWN_BUDGET_MILLISECONDS;
    // Room for every held step of the five sends at once (the limiter is made at its first use).
    env.WORKER_INSTAGRAM_DATABASE_SLOTS = 16;
    await connectRedis();
    queue = new Queue(INSTAGRAM_SEND_SLOW_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
    // The harness's own prefix (`<product>:test:`) — no other run's tickets.
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    restoreFlags();
    env.SHUTDOWN_TIMEOUT_MS = before.shutdownTimeout;
    env.WORKER_INSTAGRAM_DATABASE_SLOTS = before.databaseSlots;
    nock.cleanAll();
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_POSTGRES_PROXY_NAME, true);
    await resetChaosTestingListeningProxyFailuresGloballyViaToxiproxy();
    await Promise.race([
      Promise.allSettled(handles.map((handle) => handle.worker?.close(true))),
      pause(10_000),
    ]);
    await queue.obliterate({ force: true }).catch(() => undefined);
    await queue.close();
    await closeInstagramSendSlowQueue();
  }, 60_000);

  afterEach(() => {
    resetShutdownBudgetForTests();
    resetStartedWorkForTests();
    vi.restoreAllMocks();
  });

  it('started calls finish or are repaired, unstarted claims go back to waiting, and nothing is sent twice (K6, SNM6, SNM8)', async () => {
    const organization: ChaosSendingOrganization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
    });
    const inCall = signal();
    const claimed = signal();
    const composing = signal();
    const cutCallStarted = signal();
    const shutdownBegun = signal();

    async function deployedSend({
      beforeAnswer,
    }: {
      beforeAnswer?: () => Promise<void>;
    } = {}): Promise<DeployedSend> {
      const sendingAccount = await insertChaosSendingAccount(organization);
      const directMessage = await insertChaosWaitingDirectMessage({ organization, sendingAccount });
      const meta = fakeChaosMetaSends({
        instagramUserId: sendingAccount.instagramUserId,
        ...(beforeAnswer === undefined ? {} : { beforeAnswer: () => beforeAnswer() }),
      });
      return { sendingAccount, directMessage, meta };
    }
    // Each account's Meta answer is held only on its first call: a second call would be a duplicate.
    let isFinishedCallHeld = true;
    let isCutCallHeld = true;
    const finished = await deployedSend({
      beforeAnswer: async () => {
        if (!isFinishedCallHeld) return;
        isFinishedCallHeld = false;
        inCall.settle();
        await pause(FINISHED_CALL_MILLISECONDS);
      },
    });
    const claimedOnly = await deployedSend();
    const stillComposing = await deployedSend();
    const queuedOnly = await deployedSend();
    const cut = await deployedSend({
      beforeAnswer: async () => {
        if (!isCutCallHeld) return;
        isCutCallHeld = false;
        cutCallStarted.settle();
        await pause(CUT_CALL_MILLISECONDS);
      },
    });
    const sends = [finished, claimedOnly, stillComposing, queuedOnly, cut];

    // One real send core per account (each with its own send access), behind one worker.
    const laneService = new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    );
    const realGate = new InstagramSendGateService({ laneService });
    let messageService: InstagramOutgoingMessageService | null = null;
    // B's claim is held once, in the old deploy; the next deploy's claim goes straight on.
    let isClaimHeldOnce = true;
    const coreByAccount = new Map<string, InstagramLaneTurnWork>();
    for (const send of sends) {
      const isClaimedOnly = send === claimedOnly;
      const harness = buildLaneHarness({
        organization,
        account: send.sendingAccount.account,
        laneRules: () => ({
          slow: chaosSlowLaneRules({
            organization,
            // C composes until the shutdown has begun (the next deploy's compose passes at once).
            onCompose:
              send === stillComposing
                ? async () => {
                    composing.settle();
                    await shutdownBegun.promise;
                  }
                : undefined,
          }),
        }),
        coreDependencies: {
          // The real ticket producers (BullMQ), so a released turn's next ticket waits on the queue.
          producers: undefined,
          gateService: isClaimedOnly
            ? {
                passGateOne: (input) => realGate.passGateOne(input),
                recordGateOne: (input) => realGate.recordGateOne(input),
                claimGateOne: (input) => realGate.claimGateOne(input),
                giveBackGateOne: (slot) => realGate.giveBackGateOne(slot),
                claimSend: async (input) => {
                  const claim = await realGate.claimSend(input);
                  if (!isClaimHeldOnce) return claim;
                  isClaimHeldOnce = false;
                  // The claim has committed; the shutdown begins before its Meta call.
                  claimed.settle();
                  await shutdownBegun.promise;
                  return claim;
                },
              }
            : realGate,
        },
      });
      messageService ??= harness.messageService;
      coreByAccount.set(send.sendingAccount.account.public_id, harness.core);
    }
    const laneTurn: InstagramLaneTurnWork = {
      workLaneTurn: (input) => {
        const core = coreByAccount.get(input.ticket.channelAccountPublicId);
        if (core === undefined) throw new Error('chaos deploy: no core for the ticket’s account');
        return core.workLaneTurn(input);
      },
    };
    const startWorker = () => {
      const handle = createInstagramSendSlowWorker({
        sendingGate: { mayTakeTickets: async () => true },
        laneTurn,
      });
      handles.push(handle);
      return handle;
    };
    const enqueueTurn = async (send: DeployedSend) => {
      const [slowLane] = await readLaneRows(send.sendingAccount.account.channel_account_id);
      await enqueueInstagramSendLaneTurn({
        organizationPublicId: organization.public_id,
        channelAccountPublicId: send.sendingAccount.account.public_id,
        lane: 'slow',
        turnNumber: Number(slowLane!.turn_number),
      });
    };

    // The old deploy: four turns running at once.
    const oldWorker = startWorker();
    for (const send of [finished, claimedOnly, stillComposing, cut]) await enqueueTurn(send);
    await Promise.all([inCall.promise, claimed.promise, composing.promise, cutCallStarted.promise]);

    // SIGTERM — `src/worker.ts`'s order: the one close budget, then the drain of every handle.
    const startedWorkLog = vi.spyOn(logger, 'warn');
    startShutdownBudget();
    // A ticket lands on the closing worker (it never takes it, or gives it straight back).
    await enqueueTurn(queuedOnly);
    shutdownBegun.settle();
    await drainWorkerHandles([oldWorker]);
    // A ran inside the budget; E did not (its call is still out), so the drain logs it unfinished.
    expect(
      startedWorkLog.mock.calls.find(
        ([, message]) => message === 'worker.shutdown.started_work',
      )?.[0],
    ).toEqual({ started: 2, unfinished: 1 });

    // The pools close (`closeDatabase()`): E's answer arrives to a process with no database.
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(
      CHAOS_POSTGRES_PROXY_NAME,
      false,
    );
    await awaitStartedWork({ timeoutMilliseconds: 30_000 });
    await Promise.race([oldWorker.worker?.close(), pause(10_000)]);
    expect(cut.meta.count()).toBe(1);

    // The next deploy: the database is back, a new process starts.
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_POSTGRES_PROXY_NAME, true);
    await waitUntilChaosDependencyAnswers({ probe: () => operatorQuery`SELECT 1` });
    resetShutdownBudgetForTests();

    const statusOf = async (send: DeployedSend) =>
      (await readInstagramOutgoingMessages(organization.id)).find(
        (row) => row.id === send.directMessage.message.id,
      )!;
    const attemptsOf = async (send: DeployedSend) =>
      (await readInstagramSendAttempts(organization.id)).filter(
        (row) => row.instagram_message_id === send.directMessage.message.id,
      );
    expect(await statusOf(finished)).toMatchObject({
      status: 'sent',
      instagram_message_id: finished.meta.messageIds[0],
    });
    // B's claim went back without a call: waiting, its try and its counts given back.
    expect(await statusOf(claimedOnly)).toMatchObject({ status: 'waiting', tries: 0 });
    // C and D never claimed: waiting, no attempt.
    expect(await statusOf(stillComposing)).toMatchObject({ status: 'waiting', tries: 0 });
    expect(await attemptsOf(stillComposing)).toHaveLength(0);
    expect(await statusOf(queuedOnly)).toMatchObject({ status: 'waiting', tries: 0 });
    expect(await attemptsOf(queuedOnly)).toHaveLength(0);
    // E's call began and its answer found no database: still `sending`, no id yet.
    expect(await statusOf(cut)).toMatchObject({ status: 'sending', instagram_message_id: null });
    expect(await readChaosMonthUsed(organization.id)).toBe(2);
    for (const send of [claimedOnly, stillComposing, queuedOnly]) expect(send.meta.count()).toBe(0);

    // The new deploy's repair duty at the lease's end: settled by facts (SNM6).
    const repair = new InstagramSendingRepairService({
      jobScopeFor: () => jobScopeOf(organization),
      messageService: messageService!,
      gateService: realGate,
      addLaneTurns: addMissingInstagramSendLaneTurns,
      addFastMessages: addMissingInstagramSendFastMessages,
      runInDatabaseSlot: (callback) => callback(),
    });
    const repairNow = new Date(Date.now() + 10 * MINUTE);
    await repair.settleStuckSends({ now: repairNow, isBudgetSpent: () => false });
    // AC-7: the only `unknown` is the call that began; none of the calls that never started.
    const afterRepair = await readInstagramOutgoingMessages(organization.id);
    expect(afterRepair.filter((row) => row.status === 'unknown').map((row) => row.id)).toEqual([
      cut.directMessage.message.id,
    ]);
    expect(await statusOf(cut)).toMatchObject({ status: 'unknown', reason: 'worker_lost' });
    const [cutAttempt] = await attemptsOf(cut);
    expect(cutAttempt?.call_started_at).not.toBeNull();

    // Meta's echo of E (its webhook, redelivered) proves it sent — net 2 records its id.
    expect(
      await deliverChaosEcho({
        scope: jobScopeOf(organization),
        messageService: messageService!,
        organization,
        sendingAccount: cut.sendingAccount,
        directMessage: cut.directMessage,
        providerMessageId: cut.meta.messageIds[0]!,
      }),
    ).toBe('confirmed');

    // The new worker takes the tickets the old one left (and the lost-turn repair re-adds any gone).
    startWorker();
    await repair.repairLostTurns({ now: repairNow, isBudgetSpent: () => false });
    await waitUntilChaosCondition({
      condition: async () =>
        (await readInstagramOutgoingMessages(organization.id)).every(
          (row) => row.status === 'sent',
        ),
      timeoutMilliseconds: 60_000,
    });

    // Every DM delivered exactly once, with its own call's id, and counted once.
    for (const send of sends) {
      expect(send.meta.count()).toBe(1);
      expect(await statusOf(send)).toMatchObject({
        status: 'sent',
        instagram_message_id: send.meta.messageIds[0],
      });
    }
    expect(await readChaosMonthUsed(organization.id)).toBe(5);
  });
});
