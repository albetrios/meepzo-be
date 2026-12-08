import nock from 'nock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { recordDuplicateDelivery } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import {
  resetShutdownBudgetForTests,
  startShutdownBudget,
} from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import {
  awaitStartedWork,
  countStartedWork,
  resetStartedWorkForTests,
} from '@/infrastructure/queue/worker-runtime/worker-drain.util.js';
import { env } from '@/shared/config/env.config.js';
import { ServiceUnavailableError } from '@/shared/errors/auth.error.js';
import { encryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';
import {
  META_GRAPH_BASE_URL,
  sendInstagramMessage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
  readInstagramSendAttempts,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import { fingerprintInstagramPayload } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import { instagram_send_attempts } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-send-attempt.schema.js';
import { InstagramSendCoreService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { InstagramSendingRepairService } from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { INSTAGRAM_SEND_CORE_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import type {
  InstagramSendCall,
  InstagramSendLaneRules,
  InstagramSendTicketContext,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';

vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/infrastructure/observability/metrics/prometheus-metrics.js')
  >()),
  recordDuplicateDelivery: vi.fn(),
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TEXT = 'Here is the link';
const MINUTE = 60_000;

const context: InstagramSendTicketContext = {
  jobId: 'fence-ticket',
  runInDatabaseSlot: (callback) => callback(),
  returnTicket: async () => {
    throw new Error('ticket returned');
  },
};

/**
 * The fenced send against the database (fix-dm-engine-hardening routes-final § 6.A SNM1–SNM6, SNMC8;
 * ROUTE row R8; `SEND_FENCE_ENABLED` on): compose before the claim, the lease checked before the
 * call, Meta's id written first, the three duplicate nets, and the repair settling by facts. The
 * lanes' rules are a test plug sending one DM through the real Meta client (nock); the gates, the
 * claim, the saves, the nets and the repair are the real services in the organization's job scope.
 */
describe('the fenced send (database)', () => {
  const isFenced = env.SEND_FENCE_ENABLED;
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
  let contact: Awaited<ReturnType<typeof insertContact>>;
  let run: Awaited<ReturnType<typeof insertAutomationRun>>;
  let laneService: InstagramSendLaneService;
  let messageService: InstagramOutgoingMessageService;
  let repair: InstagramSendingRepairService;
  let clock: number;
  let beforeCall: (() => Promise<void>) | null;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const igUserId = () => `1784${account.channel_account_id}`;
  const fingerprint = () =>
    fingerprintInstagramPayload({
      recipientInstagramUserId: contact.instagram_user_id!,
      text: TEXT,
      attachmentType: null,
    });

  /** The slow lane's plug: the oldest waiting message, one DM to her through the real client. */
  function rules({ onCompose }: { onCompose?: () => Promise<void> } = {}): InstagramSendLaneRules {
    const call: InstagramSendCall = async ({ access, recordUsage }) => {
      await beforeCall?.();
      const sent = await sendInstagramMessage({
        encryptedAccessToken: access.encryptedAccessToken ?? '',
        instagramUserId: access.instagramUserId,
        recipient: { id: contact.instagram_user_id! },
        message: { text: TEXT },
        requestId: 'fence-test',
        recordUsage,
      });
      return { instagramMessageId: sent.messageId };
    };
    return {
      readLimits: async () => ({ hourLimit: 600, personHourLimit: null }),
      pickNextMessage: async ({ target }) => {
        const [next] = await operatorQuery<
          { public_id: string; automation_run_started_at: Date }[]
        >`
          SELECT public_id, automation_run_started_at FROM app.instagram_outgoing_messages
          WHERE channel_account_id = ${target.channelAccountId} AND lane = 'slow' AND status = 'waiting'
          ORDER BY id LIMIT 1`;
        return next === undefined
          ? { key: null, nextRunAt: null, waitReason: null }
          : {
              key: {
                organizationId: organization.id,
                publicId: next.public_id,
                automationRunStartedAt: next.automation_run_started_at,
              },
            };
      },
      composeMessage: async () => {
        await onCompose?.();
        return { kind: 'send', uploadPublicId: null, call, payloadFingerprint: fingerprint() };
      },
    };
  }

  function buildCore({
    laneRules = rules(),
    gateService = new InstagramSendGateService({ laneService, redis: null }),
    messages = messageService,
  }: {
    laneRules?: InstagramSendLaneRules;
    gateService?: Pick<
      InstagramSendGateService,
      'passGateOne' | 'recordGateOne' | 'claimGateOne' | 'giveBackGateOne' | 'claimSend'
    >;
    /** The message service the core writes through (a test makes its database unreachable). */
    messages?: Pick<
      InstagramOutgoingMessageService,
      'saveSendResult' | 'settleWaitingMessages' | 'recordProviderMessageId' | 'settleProvenResend'
    >;
  } = {}): InstagramSendCoreService {
    return new InstagramSendCoreService({
      laneService,
      messageService: messages,
      gateService,
      accessService: {
        readSendAccess: async () => ({
          channelAccount: {
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
          },
          channelAccountPublicId: account.public_id,
          channelConnection: { organizationId: organization.id, channelConnectionId: 7 },
          channelConnectionPublicId: 'chc_ccccccccccccccccccccc',
          clientBusinessId: '5550001',
          instagramUserId: igUserId(),
          encryptedAccessToken: encryptFieldSecret('EAAG-fence'),
          isSendable: true,
        }),
        readSendPace: async () => ({ pace: 'normal', waitUntil: null }),
        buildUsageRecorder: () => undefined,
      },
      attachmentService: {
        findOrUploadAttachment: async () => ({ status: 'unusable' }),
        forgetAttachment: async () => true,
      },
      sendingStateService: new SendingStateService(),
      readMonthLimit: async () => 1000,
      breakPort: {
        markConnectionBroken: async () => true,
        markAccountBroken: async () => true,
      },
      laneRules: { slow: laneRules },
      producers: { enqueueLaneTurn: async () => {}, enqueueFastMessage: async () => {} },
      sleep: async () => {},
      clock: () => clock,
    });
  }

  async function turn(core: InstagramSendCoreService) {
    const [lane] = (
      await new InstagramSendLaneRepository().listByAccount({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      })
    ).filter((row) => row.lane === 'slow');
    await core.workLaneTurn({
      ticket: {
        organizationPublicId: organization.public_id,
        channelAccountPublicId: account.public_id,
        lane: 'slow',
        turnNumber: lane!.turn_number,
      },
      scope: scope(),
      context,
    });
  }

  function waitingDirectMessage() {
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'opening_message',
      message_number: null,
      lane: 'slow',
      channel: 'private_reply',
      is_counted_as_direct_message: true,
      status: 'waiting',
      reason: null,
    });
  }

  function metaAnswers(messageId: string) {
    return nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/${igUserId()}/messages`)
      .query(true)
      .reply(200, { recipient_id: '1', message_id: messageId });
  }

  async function monthUsed(): Promise<number> {
    const [row] = await operatorQuery<{ used: number }[]>`
      SELECT COALESCE(sum(count), 0)::int AS used FROM app.message_month_counts
      WHERE organization_id = ${organization.id}`;
    return Number(row?.used ?? 0);
  }

  async function heldEchoes() {
    return operatorQuery<{ provider_message_id: string; payload_fingerprint: string }[]>`
      SELECT provider_message_id, payload_fingerprint FROM app.instagram_unmatched_echoes
      WHERE organization_id = ${organization.id} ORDER BY id`;
  }

  function echo(providerMessageId: string) {
    return messageService.matchEchoedMessage({
      scope: scope(),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      contactInstagramUserId: contact.instagram_user_id!,
      instagramMessageId: providerMessageId,
      withinMinutes: 10,
      echoText: TEXT,
      echoAttachmentType: null,
    });
  }

  function duplicateNets(): string[] {
    return vi.mocked(recordDuplicateDelivery).mock.calls.map(([input]) => input.net);
  }

  beforeAll(() => {
    env.SEND_FENCE_ENABLED = true;
  });

  afterAll(() => {
    env.SEND_FENCE_ENABLED = isFenced;
  });

  beforeEach(async () => {
    await cleanupDatabase();
    nock.cleanAll();
    vi.mocked(recordDuplicateDelivery).mockClear();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      last_direct_message_received_at: new Date(),
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
    });
    laneService = new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    );
    messageService = new InstagramOutgoingMessageService({
      recordRunMessageResult: async () => undefined,
      recordBroadcastMessageResult: async () => undefined,
    });
    repair = new InstagramSendingRepairService({
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      messageService,
      gateService: { readGateOneCount: async () => 0 },
      addLaneTurns: async (tickets) => ({ added: tickets.length }),
      addFastMessages: async (tickets) => ({ added: tickets.length }),
      runInDatabaseSlot: (callback) => callback(),
    });
    clock = Date.now();
    beforeCall = null;
  });

  afterEach(() => {
    nock.cleanAll();
    resetShutdownBudgetForTests();
    resetStartedWorkForTests();
  });

  it('composes before the claim: a lease running out mid-compose leaves nothing to settle, and the call begins with the claim (SNM1)', async () => {
    const message = await waitingDirectMessage();
    const statusesAfterRepair: string[] = [];
    const core = buildCore({
      laneRules: rules({
        onCompose: async () => {
          // A slow compose: the repair runs far past any lease and finds no claimed message.
          await repair.settleStuckSends({
            now: new Date(Date.now() + 10 * MINUTE),
            isBudgetSpent: () => false,
          });
          const [row] = await readInstagramOutgoingMessages(organization.id);
          statusesAfterRepair.push(row!.status);
        },
      }),
    });
    const meta = metaAnswers('mid.once');
    await turn(core);
    expect(statusesAfterRepair).toEqual(['waiting']);
    expect(meta.isDone()).toBe(true);
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({
      public_id: message.public_id,
      status: 'sent',
      instagram_message_id: 'mid.once',
    });
    const [attempt] = await readInstagramSendAttempts(organization.id);
    expect(attempt?.call_started_at).not.toBeNull();
    expect(attempt).toMatchObject({
      provider_message_id: 'mid.once',
      payload_fingerprint: fingerprint(),
      result_group: 'sent',
    });
  });

  it('never calls Meta when the claim’s lease ran out before the call: the message waits again, its counts back (SNM1)', async () => {
    await waitingDirectMessage();
    const realGate = new InstagramSendGateService({ laneService, redis: null });
    const core = buildCore({
      gateService: {
        passGateOne: (input) => realGate.passGateOne(input),
        recordGateOne: (input) => realGate.recordGateOne(input),
        claimGateOne: (input) => realGate.claimGateOne(input),
        giveBackGateOne: (slot) => realGate.giveBackGateOne(slot),
        claimSend: async (input) => {
          const claimed = await realGate.claimSend(input);
          clock += INSTAGRAM_SEND_CORE_SETTINGS.leaseSeconds * 1000 + 1;
          return claimed;
        },
      },
    });
    const meta = metaAnswers('mid.never');
    await turn(core);
    expect(meta.isDone()).toBe(false);
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({ status: 'waiting', instagram_message_id: null, tries: 0 });
    expect(await monthUsed()).toBe(0);
  });

  it('a deploy that begins after the claim but before the call leaves no unknown: the message waits again, its counts back, and the repair keeps it waiting (K6, SNM8, AC-7)', async () => {
    await waitingDirectMessage();
    const realGate = new InstagramSendGateService({ laneService, redis: null });
    const core = buildCore({
      gateService: {
        passGateOne: (input) => realGate.passGateOne(input),
        recordGateOne: (input) => realGate.recordGateOne(input),
        claimGateOne: (input) => realGate.claimGateOne(input),
        giveBackGateOne: (slot) => realGate.giveBackGateOne(slot),
        claimSend: async (input) => {
          const claimed = await realGate.claimSend(input);
          // The worker's shutdown begins between the claim's commit and the Meta call.
          startShutdownBudget();
          return claimed;
        },
      },
    });
    const meta = metaAnswers('mid.drained');
    await turn(core);
    expect(meta.isDone()).toBe(false);
    expect(countStartedWork()).toBe(0);
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({ status: 'waiting', instagram_message_id: null, tries: 0 });
    expect(await monthUsed()).toBe(0);
    await repair.settleStuckSends({
      now: new Date(Date.now() + 10 * MINUTE),
      isBudgetSpent: () => false,
    });
    const [afterRepair] = await readInstagramOutgoingMessages(organization.id);
    expect(afterRepair?.status).toBe('waiting');
  });

  /** fix-dm-engine-hardening SN7, SN8, AC-13 (`FAIR_SENDING_ENABLED` on in the harness). */
  function gateOneCore(gateAnswer: Awaited<ReturnType<InstagramSendGateService['claimGateOne']>>) {
    const realGate = new InstagramSendGateService({ laneService, redis: null });
    const givenBack: unknown[] = [];
    const core = buildCore({
      gateService: {
        passGateOne: async () => false,
        recordGateOne: (input) => realGate.recordGateOne(input),
        claimGateOne: async () => gateAnswer,
        giveBackGateOne: async (given) => {
          givenBack.push(given);
        },
        claimSend: (input) => realGate.claimSend(input),
      },
    });
    return { core, givenBack };
  }

  it('a full gate 1 is a hint: Postgres decides and the DM goes (SN7)', async () => {
    const { core, givenBack } = gateOneCore({ kind: 'refused' });
    await waitingDirectMessage();
    const meta = metaAnswers('mid.gate-one-hint');
    await turn(core);
    expect(meta.isDone()).toBe(true);
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'sent',
    });
    expect(givenBack).toEqual([]);
  });

  it('a sure "not sent" gives its gate-1 place back and backs off inside her window (SN7, SN8, AC-13)', async () => {
    const slot = { key: 'gate-one-key', nonce: 'nonce-1' };
    const { core, givenBack } = gateOneCore({ kind: 'passed', slot });
    await waitingDirectMessage();
    const startedAt = Date.now();
    // Our own failure before the call left: surely not sent (`never_connected`).
    beforeCall = async () => {
      throw new Error('the call never left');
    };
    await turn(core);
    const [waiting] = await readInstagramOutgoingMessages(organization.id);
    expect(givenBack).toEqual([slot]);
    expect(waiting).toMatchObject({ status: 'waiting', connection_failures: 1, tries: 0 });
    // Full jitter on a 5 s first step: somewhere in [now, now + 5 s].
    expect(waiting!.not_before!.getTime()).toBeLessThanOrEqual(startedAt + 6_000);
  });

  it('a deploy that begins before the claim claims nothing: the message keeps waiting, no attempt (K6, SNM8)', async () => {
    await waitingDirectMessage();
    const core = buildCore({
      laneRules: rules({
        onCompose: async () => {
          startShutdownBudget();
        },
      }),
    });
    const meta = metaAnswers('mid.never-claimed');
    await turn(core);
    expect(meta.isDone()).toBe(false);
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({ status: 'waiting', tries: 0 });
    expect(await readInstagramSendAttempts(organization.id)).toHaveLength(0);
    expect(await monthUsed()).toBe(0);
  });

  it('a deploy that begins during the call lets it finish, save included, before the drain ends (K6, SNM8)', async () => {
    const message = await waitingDirectMessage();
    let drained: ReturnType<typeof awaitStartedWork> | null = null;
    beforeCall = async () => {
      startShutdownBudget();
      drained = awaitStartedWork({ timeoutMilliseconds: 15_000 });
    };
    const meta = metaAnswers('mid.finished');
    await turn(buildCore());
    expect(meta.isDone()).toBe(true);
    expect(await drained).toEqual({ startedCount: 1, unfinishedCount: 0 });
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({
      public_id: message.public_id,
      status: 'sent',
      instagram_message_id: 'mid.finished',
    });
  });

  it('a database the context cannot reach right after the call (its cause-less ServiceUnavailableError) is waited out: Meta’s id and the save get through (SNM2, SN4; R21 failover chaos)', async () => {
    const message = await waitingDirectMessage();
    const unreachableTries = { idCommit: 2, save: 2 };
    const core = buildCore({
      messages: {
        recordProviderMessageId: async (input) => {
          if (unreachableTries.idCommit > 0) {
            unreachableTries.idCommit -= 1;
            throw new ServiceUnavailableError();
          }
          return messageService.recordProviderMessageId(input);
        },
        saveSendResult: async (input) => {
          if (unreachableTries.save > 0) {
            unreachableTries.save -= 1;
            throw new ServiceUnavailableError();
          }
          return messageService.saveSendResult(input);
        },
        settleWaitingMessages: (input) => messageService.settleWaitingMessages(input),
        settleProvenResend: (input) => messageService.settleProvenResend(input),
      },
    });
    const meta = metaAnswers('mid.after-failover');
    await turn(core);
    expect(meta.isDone()).toBe(true);
    expect(unreachableTries).toEqual({ idCommit: 0, save: 0 });
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      public_id: message.public_id,
      status: 'sent',
      instagram_message_id: 'mid.after-failover',
    });
    expect((await readInstagramSendAttempts(organization.id))[0]).toMatchObject({
      provider_message_id: 'mid.after-failover',
      result_group: 'sent',
    });
  });

  it('net 2: an echo of a send in flight is held and claimed by its id write; a second echo with its fingerprint is a duplicate (SNM2, SNM4, WH8)', async () => {
    await waitingDirectMessage();
    const outcomes: string[] = [];
    beforeCall = async () => {
      // Meta's echo can come before the call's own answer is saved.
      outcomes.push(await echo('mid.fast-echo'));
    };
    metaAnswers('mid.fast-echo');
    await turn(buildCore());
    expect(outcomes).toEqual(['held']);
    expect(await heldEchoes()).toEqual([]);
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'sent',
      instagram_message_id: 'mid.fast-echo',
    });
    expect(await echo('mid.fast-echo')).toBe('confirmed');
    expect(duplicateNets()).toEqual([]);
    expect(await echo('mid.second-delivery')).toBe('duplicate');
    expect(duplicateNets()).toEqual(['echo']);
  });

  it('net 1: a second Meta id for one message is counted at the save; the first id stays (SNM3)', async () => {
    const message = await waitingDirectMessage();
    metaAnswers('mid.first');
    await turn(buildCore());
    const [attempt] = await readInstagramSendAttempts(organization.id);
    const outcome = await messageService.recordProviderMessageId({
      scope: scope(),
      key: {
        organizationId: organization.id,
        publicId: message.public_id,
        automationRunStartedAt: message.automation_run_started_at,
      },
      attempt: { organizationId: organization.id, id: attempt!.id, startedAt: attempt!.started_at },
      channelAccountId: account.channel_account_id,
      providerMessageId: 'mid.second',
    });
    expect(outcome).toBe('duplicate');
    expect(duplicateNets()).toEqual(['save']);
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'sent',
      instagram_message_id: 'mid.first',
    });
  });

  it('net 3: a reopened unknown whose earlier call’s echo is held is settled sent and never sent again (SNM5)', async () => {
    await waitingDirectMessage();
    nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/${igUserId()}/messages`)
      .query(true)
      .replyWithError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await turn(buildCore());
    const [lost] = await readInstagramOutgoingMessages(organization.id);
    expect(lost?.status).toBe('unknown');
    await operatorQuery`
      INSERT INTO app.instagram_unmatched_echoes
        (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint)
      VALUES (${organization.id}, ${account.channel_account_id}, ${contact.id}, 'mid.delivered', ${fingerprint()})`;
    // Her next message reopens the step (D17).
    await operatorQuery`
      UPDATE app.instagram_outgoing_messages SET status = 'waiting', reason = NULL, asks = asks + 1
      WHERE id = ${lost!.id}`;
    const again = metaAnswers('mid.twice');
    await turn(buildCore());
    expect(again.isDone()).toBe(false);
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'sent',
      instagram_message_id: 'mid.delivered',
    });
    expect(await heldEchoes()).toEqual([]);
    expect(duplicateNets()).toEqual(['resend']);
    expect(await monthUsed()).toBe(1);
  });

  it('the repair settles a stuck send by its facts: no call → waiting, a call without an id → unknown, an id → sent (SNM6, WC-8)', async () => {
    const sendingAt = new Date(Date.now() - 3 * MINUTE);
    const stuck = async ({
      messageNumber,
      callStartedAt,
      providerMessageId,
    }: {
      messageNumber: number;
      callStartedAt: Date | null;
      providerMessageId: string | null;
    }) => {
      const message = await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_number: messageNumber,
        status: 'sending',
        reason: null,
        sending_at: sendingAt,
      });
      await getOperatorDatabase().insert(instagram_send_attempts).values({
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        instagram_message_id: message.id,
        automation_id: run.automation_id,
        contact_id: contact.id,
        lane: 'fast',
        count_group: 'fast',
        started_at: sendingAt,
        call_started_at: callStartedAt,
        provider_message_id: providerMessageId,
      });
      return message;
    };
    const neverCalled = await stuck({
      messageNumber: 1,
      callStartedAt: null,
      providerMessageId: null,
    });
    const lost = await stuck({
      messageNumber: 2,
      callStartedAt: sendingAt,
      providerMessageId: null,
    });
    const delivered = await stuck({
      messageNumber: 3,
      callStartedAt: sendingAt,
      providerMessageId: 'mid.attempt-only',
    });
    const outcome = await repair.settleStuckSends({ now: new Date(), isBudgetSpent: () => false });
    expect(outcome.done).toBe(3);
    const byId = new Map(
      (await readInstagramOutgoingMessages(organization.id)).map((row) => [row.id, row]),
    );
    expect(byId.get(neverCalled.id)).toMatchObject({ status: 'waiting', reason: null, tries: 0 });
    expect(byId.get(lost.id)).toMatchObject({ status: 'unknown', reason: 'worker_lost' });
    expect(byId.get(delivered.id)).toMatchObject({
      status: 'sent',
      instagram_message_id: 'mid.attempt-only',
    });
  });

  it('the held-echo duty proves a send that ended unknown, and drops a held echo after 15 minutes (WC-9)', async () => {
    await waitingDirectMessage();
    beforeCall = async () => {
      await echo('mid.lost-answer');
    };
    nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/${igUserId()}/messages`)
      .query(true)
      .replyWithError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await turn(buildCore());
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('unknown');
    expect(await heldEchoes()).toHaveLength(1);
    await repair.settleStuckSends({ now: new Date(), isBudgetSpent: () => false });
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'sent',
      instagram_message_id: 'mid.lost-answer',
    });
    expect(await heldEchoes()).toEqual([]);

    await operatorQuery`
      INSERT INTO app.instagram_unmatched_echoes
        (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint, received_at)
      VALUES (${organization.id}, ${account.channel_account_id}, ${contact.id}, 'mid.stale',
        ${'a'.repeat(64)}, now() - interval '16 minutes')`;
    await repair.settleStuckSends({ now: new Date(), isBudgetSpent: () => false });
    expect(await heldEchoes()).toEqual([]);
  });
});
