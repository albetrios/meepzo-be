import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { connectRedis } from '@/infrastructure/cache/redis.client.js';
import {
  metaGraphCircuit,
  metaGraphSendCircuit,
  metaGraphTokenCircuit,
} from '@/infrastructure/resilience/circuit-breaker.js';
import { buildLaneHarness } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import {
  readInstagramOutgoingMessages,
  readInstagramSendAttempts,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { CHAOS_POSTGRES_PROXY_NAME } from '@/tests/chaos/chaos.constants.js';
import {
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

/** Cuts Postgres the way a failover does: every pooled connection drops, new ones are refused. */
async function cutPostgres(): Promise<void> {
  await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_POSTGRES_PROXY_NAME, false);
}

/** The new primary answers: the listener is back and the pools reconnect on their own. */
async function restorePostgres(): Promise<void> {
  await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_POSTGRES_PROXY_NAME, true);
  await waitUntilChaosDependencyAnswers({ probe: () => operatorQuery`SELECT 1` });
}

/**
 * Chaos: a Postgres failover mid-send (fix-dm-engine-hardening D13, AC-5; routes-final § 6.A SNM2,
 * SNM4, SNM6, SNMC8; AC-1 "a delivered DM's id is always recorded"). Postgres drops between Meta's
 * answer and the send's saves (the Toxiproxy listener disabled from inside the faked Meta call). The
 * send core, gates (gate 1 on the real Redis), claim, saves, nets and repair are the real ones under
 * `SEND_FENCE_ENABLED`, `FAIR_SENDING_ENABLED` and `BILLING_PERIOD_COUNTERS_ENABLED`; only Meta is
 * faked (nock). D59: the per-class Meta circuits are read under the failover too.
 */
describe('Chaos resilience: a Postgres failover between the Meta call and the result save', () => {
  let restoreFlags: () => void;
  let organization: ChaosSendingOrganization;
  let sendingAccount: ChaosSendingAccount;

  beforeAll(async () => {
    restoreFlags = turnOnSendingHardeningFlagsForChaos();
    await connectRedis();
  });

  afterAll(async () => {
    restoreFlags();
    nock.cleanAll();
    await resetChaosTestingListeningProxyFailuresGloballyViaToxiproxy();
    await Promise.all(
      [metaGraphCircuit, metaGraphSendCircuit, metaGraphTokenCircuit].map((circuit) =>
        circuit.reset(),
      ),
    );
  });

  beforeEach(async () => {
    nock.cleanAll();
    await Promise.all(
      [metaGraphCircuit, metaGraphSendCircuit, metaGraphTokenCircuit].map((circuit) =>
        circuit.reset(),
      ),
    );
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    sendingAccount = await insertChaosSendingAccount(organization);
  });

  afterEach(async () => {
    nock.cleanAll();
    await setChaosTestingListeningProxyEnabledAdministrativeSwitch(CHAOS_POSTGRES_PROXY_NAME, true);
  });

  /** The real core for the account; `sleep` is its wait between result-save tries. */
  function buildHarness(sleep: (milliseconds: number) => Promise<void>) {
    return buildLaneHarness({
      organization,
      account: sendingAccount.account,
      laneRules: () => ({ slow: chaosSlowLaneRules({ organization }) }),
      coreDependencies: {
        // Gate 1 on the real Redis (the cache connection), as a worker runs it.
        gateService: new InstagramSendGateService({
          laneService: new InstagramSendLaneService(
            new InstagramSendLaneRepository(),
            new InstagramSendStopRepository(),
          ),
        }),
        sleep,
      },
    });
  }

  function buildRepair(messageService: InstagramOutgoingMessageService) {
    return new InstagramSendingRepairService({
      jobScopeFor: () => jobScopeOf(organization),
      messageService,
      gateService: { readGateOneCount: async () => 0 },
      addLaneTurns: async (tickets) => ({ added: tickets.length }),
      addFastMessages: async (tickets) => ({ added: tickets.length }),
      runInDatabaseSlot: (callback) => callback(),
    });
  }

  async function circuitStates() {
    return {
      read: await metaGraphCircuit.getState(),
      send: await metaGraphSendCircuit.getState(),
      token: await metaGraphTokenCircuit.getState(),
    };
  }

  it('a failover that ends inside the save’s retries: every delivered DM’s id is recorded, none is sent twice, and no Meta circuit opens (SNM2, D59)', async () => {
    // Five DMs: as many as the Meta send circuit's failure threshold, so a Postgres error counted
    // against Meta would have opened it.
    const directMessages: ChaosWaitingDirectMessage[] = [];
    for (let index = 0; index < 5; index += 1) {
      directMessages.push(await insertChaosWaitingDirectMessage({ organization, sendingAccount }));
    }
    const meta = fakeChaosMetaSends({
      instagramUserId: sendingAccount.instagramUserId,
      // Meta got the call; Postgres fails over before its answer is saved.
      beforeAnswer: cutPostgres,
    });
    const waits: number[] = [];
    let waitsThisTurn = 0;
    const harness = buildHarness(async (milliseconds) => {
      waits.push(milliseconds);
      waitsThisTurn += 1;
      // The new primary answers during the save's second wait (after ~3 s of outage in production).
      if (waitsThisTurn === 2) await restorePostgres();
    });

    for (let index = 0; index < directMessages.length; index += 1) {
      waitsThisTurn = 0;
      await harness.turn('slow');
      await restorePostgres();
    }

    expect(meta.count()).toBe(5);
    // Meta's id commit (the first write after the call) met the outage and waited the save's ladder
    // (1 s, then 2 s) each time, getting through on its third try; the result save then went at once.
    expect(waits).toEqual([1000, 2000, 1000, 2000, 1000, 2000, 1000, 2000, 1000, 2000]);
    const messages = await readInstagramOutgoingMessages(organization.id);
    expect(messages.map((row) => row.status)).toEqual(['sent', 'sent', 'sent', 'sent', 'sent']);
    // The oldest waiting DM goes first, so call n is message n: each holds its own call's id.
    expect(messages.map((row) => row.instagram_message_id)).toEqual(meta.messageIds);
    const attempts = await readInstagramSendAttempts(organization.id);
    expect(attempts).toHaveLength(5);
    expect(attempts.every((attempt) => attempt.result_group === 'sent')).toBe(true);
    // SNM2: the id is on the attempt too (the fact the repair and the nets read).
    expect(attempts.map((attempt) => attempt.provider_message_id)).toEqual(meta.messageIds);
    expect(await readChaosMonthUsed(organization.id)).toBe(5);
    // D59: a Postgres error after a delivered call never counts against Meta — no class opens.
    expect(await circuitStates()).toEqual({ read: 'CLOSED', send: 'CLOSED', token: 'CLOSED' });

    // The repair at the lease's end finds nothing to settle; another turn sends nothing again.
    await buildRepair(harness.messageService).settleStuckSends({
      now: new Date(Date.now() + 10 * MINUTE),
      isBudgetSpent: () => false,
    });
    await harness.turn('slow');
    expect(meta.count()).toBe(5);
    expect((await readInstagramOutgoingMessages(organization.id)).map((row) => row.status)).toEqual(
      ['sent', 'sent', 'sent', 'sent', 'sent'],
    );
  });

  it('a failover that outlasts the save’s retries: the repair settles the send unknown (never a blind resend) and Meta’s echo records its id once Postgres is back (SNM4, SNM6)', async () => {
    const directMessage = await insertChaosWaitingDirectMessage({ organization, sendingAccount });
    const meta = fakeChaosMetaSends({
      instagramUserId: sendingAccount.instagramUserId,
      beforeAnswer: cutPostgres,
    });
    // Every save try meets the outage: the ladder runs out while Postgres is still failing over.
    const harness = buildHarness(async () => {});

    // The turn's own release meets the outage too; the lane is left to its repair.
    await harness.turn('slow').catch(() => undefined);
    await restorePostgres();

    expect(meta.count()).toBe(1);
    const [stuck] = await readInstagramOutgoingMessages(organization.id);
    expect(stuck).toMatchObject({ status: 'sending', instagram_message_id: null });
    const [attempt] = await readInstagramSendAttempts(organization.id);
    expect(attempt?.call_started_at).not.toBeNull();
    expect(attempt?.provider_message_id).toBeNull();

    // Meta redelivers its echo webhook once intake's Postgres is back: the send is still in flight,
    // so the echo is held for the repair (net 2).
    const echoed = await deliverChaosEcho({
      scope: jobScopeOf(organization),
      messageService: harness.messageService,
      organization,
      sendingAccount,
      directMessage,
      providerMessageId: meta.messageIds[0]!,
    });
    expect(echoed).toBe('held');

    // At the lease's end the repair settles by facts: a call that began without an id is unknown,
    // and the held echo with its fingerprint proves it sent.
    await buildRepair(harness.messageService).settleStuckSends({
      now: new Date(Date.now() + 10 * MINUTE),
      isBudgetSpent: () => false,
    });
    const [settled] = await readInstagramOutgoingMessages(organization.id);
    expect(settled).toMatchObject({ status: 'sent', instagram_message_id: meta.messageIds[0] });
    expect(await readChaosMonthUsed(organization.id)).toBe(1);

    // Nothing is waiting, so no turn can send her the DM again.
    await harness.turn('slow').catch(() => undefined);
    expect(meta.count()).toBe(1);
    expect(await circuitStates()).toEqual({ read: 'CLOSED', send: 'CLOSED', token: 'CLOSED' });
  });
});
