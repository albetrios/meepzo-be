import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { encryptFieldSecret } from '@/shared/utils/security/field-secret-encryption.util.js';
import type { ChannelMessageResultInput } from '@/domains/app/app.channel-ports.js';
import {
  META_GRAPH_BASE_URL,
  sendInstagramMessage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import type { MetaUsageDecision } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-usage.util.js';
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
import {
  insertLanes,
  readStopRows,
  setMonthCount,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import {
  type InstagramSendBreakPort,
  InstagramSendCoreService,
} from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import type {
  InstagramSendAccess,
  InstagramSendLaneRules,
  InstagramSendTicketContext,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import type { InstagramSendLane } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { withHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type TestAccount = Awaited<ReturnType<typeof insertInstagramAccount>>;
type TestRun = Awaited<ReturnType<typeof insertAutomationRun>>;

/** A ticket put back by the core (BullMQ's `DelayedError` in a real worker). */
class TicketReturned extends Error {
  constructor(readonly delayMilliseconds: number) {
    super('ticket returned');
  }
}

const context: InstagramSendTicketContext = {
  jobId: 'test-ticket',
  runInDatabaseSlot: (callback) => callback(),
  returnTicket: async (delayMilliseconds) => {
    throw new TicketReturned(delayMilliseconds);
  },
};

/**
 * The send core against the database (feat-instagram-dm-sending routes-final § 6 SN3–SN5, SN8, SN23;
 * SNC3, SNC4, SNC7 — ROUTE row R42; AC-17.8–AC-17.12, AC-17.16, AC-17.17; D17). The lanes' own
 * rules are a test plug (R43–R45 build the real ones): the slow and reply lanes pick the next
 * waiting message and send it as a private reply or a direct message through the real Meta client,
 * whose wire is nock. The lanes, gates, counts, result save, stops and the global row are the real
 * services in the organization's job scope (`pnpm test:rls-role` safe).
 */
describe('InstagramSendCoreService (database)', () => {
  let organization: { id: number; public_id: string };
  let account: TestAccount;
  let sisterAccount: TestAccount;
  let run: TestRun;
  let pace: MetaUsageDecision;
  let monthLimit: number | null;
  let recorded: ChannelMessageResultInput[];
  let breaks: Array<{ kind: string; input: unknown }>;
  let enqueued: Array<{ lane: string; turnNumber: number; delayMilliseconds?: number | undefined }>;
  let core: InstagramSendCoreService;
  let laneService: InstagramSendLaneService;
  let sendingState: SendingStateService;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const token = encryptFieldSecret('EAAG-send-core');

  function accessOf(target: TestAccount): InstagramSendAccess {
    return {
      channelAccount: {
        organizationId: organization.id,
        channelAccountId: target.channel_account_id,
      },
      channelAccountPublicId: target.public_id,
      channelConnection: { organizationId: organization.id, channelConnectionId: 7 },
      channelConnectionPublicId: 'chc_ccccccccccccccccccccc',
      clientBusinessId: '5550001',
      instagramUserId: `1784${target.channel_account_id}`,
      encryptedAccessToken: token,
      isSendable: true,
    };
  }

  /** The test plug of a lane: the oldest waiting message of the lane, sent through the real client. */
  function rulesOf(lane: InstagramSendLane): InstagramSendLaneRules {
    return {
      readLimits: async () => ({ hourLimit: 600, personHourLimit: null }),
      pickNextMessage: async ({ target }) => {
        const [next] = await operatorQuery<
          { public_id: string; automation_run_started_at: Date }[]
        >`
          SELECT public_id, automation_run_started_at FROM app.instagram_outgoing_messages
          WHERE channel_account_id = ${target.channelAccountId} AND lane = ${lane} AND status = 'waiting'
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
      composeMessage: async ({ message }) => ({
        kind: 'send',
        uploadPublicId: null,
        call: async ({ access, recordUsage }) => {
          const sent = await sendInstagramMessage({
            encryptedAccessToken: access.encryptedAccessToken ?? '',
            instagramUserId: access.instagramUserId,
            recipient:
              message.channel === 'private_reply'
                ? { comment_id: '17900000000000001' }
                : { id: '9001' },
            message: { text: 'Here is the link' },
            requestId: 'send-core-test',
            recordUsage,
          });
          return { instagramMessageId: sent.messageId };
        },
      }),
    };
  }

  function buildCore(
    overrides: Partial<ConstructorParameters<typeof InstagramSendCoreService>[0]> = {},
  ): InstagramSendCoreService {
    const messageService = new InstagramOutgoingMessageService({
      recordRunMessageResult: async (input) => {
        recorded.push(input);
      },
      recordBroadcastMessageResult: async () => undefined,
    });
    const breakPort: InstagramSendBreakPort = {
      markConnectionBroken: async (input) => {
        breaks.push({ kind: 'connection', input });
        return true;
      },
      markAccountBroken: async (input) => {
        breaks.push({ kind: 'account', input });
        return true;
      },
    };
    return new InstagramSendCoreService({
      laneService,
      messageService,
      gateService: new InstagramSendGateService({ laneService, redis: null }),
      accessService: {
        readSendAccess: async ({ channelAccountPublicId }) =>
          accessOf(channelAccountPublicId === sisterAccount.public_id ? sisterAccount : account),
        readSendPace: async () => pace,
        buildUsageRecorder: () => undefined,
      },
      attachmentService: {
        findOrUploadAttachment: async () => ({ status: 'unusable' }),
        forgetAttachment: async () => true,
      },
      sendingStateService: sendingState,
      readMonthLimit: async () => monthLimit,
      breakPort,
      laneRules: { slow: rulesOf('slow'), reply: rulesOf('reply'), fast: rulesOf('fast') },
      producers: {
        enqueueLaneTurn: async (input) => {
          enqueued.push(input);
        },
        enqueueFastMessage: async () => {},
      },
      sleep: async () => {},
      ...overrides,
    });
  }

  async function waitingOpeningMessage(target: TestAccount = account, targetRun: TestRun = run) {
    return insertInstagramOutgoingMessage({
      run: targetRun,
      channelAccountId: target.channel_account_id,
      message_type: 'opening_message',
      message_number: null,
      lane: 'slow',
      channel: 'private_reply',
      is_counted_as_direct_message: true,
      status: 'waiting',
      reason: null,
    });
  }

  async function laneRow(target: TestAccount, lane: InstagramSendLane) {
    const rows = await new InstagramSendLaneRepository().listByAccount({
      organizationId: organization.id,
      channelAccountId: target.channel_account_id,
    });
    return rows.find((row) => row.lane === lane)!;
  }

  async function turn(lane: 'slow' | 'reply' | 'broadcast', target: TestAccount = account) {
    const row = await laneRow(target, lane);
    await core.workLaneTurn({
      ticket: {
        organizationPublicId: organization.public_id,
        channelAccountPublicId: target.public_id,
        lane,
        turnNumber: row.turn_number,
      },
      scope: scope(),
      context,
    });
  }

  /** The slow lane's plug composing every DM with a file (`upl_aaaaaaaaaaaaaaaaaaaaa`). */
  function slowRulesWithFile(): InstagramSendLaneRules {
    const slow = rulesOf('slow');
    return {
      ...slow,
      composeMessage: async (input) => {
        const composed = await slow.composeMessage(input);
        return composed.kind === 'send'
          ? { ...composed, uploadPublicId: 'upl_aaaaaaaaaaaaaaaaaaaaa' }
          : composed;
      },
    };
  }

  function metaAnswers(
    status: number,
    body: object,
    igUserId = `1784${account.channel_account_id}`,
  ) {
    return nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/${igUserId}/messages`)
      .query(true)
      .reply(status, body);
  }

  async function monthUsed(): Promise<number> {
    const [row] = await operatorQuery<{ used: number }[]>`
      SELECT COALESCE(sum(count), 0)::int AS used FROM app.message_month_counts
      WHERE organization_id = ${organization.id}`;
    return Number(row?.used ?? 0);
  }

  async function minuteCount(target: TestAccount = account): Promise<number> {
    const [row] = await operatorQuery<{ total: number }[]>`
      SELECT COALESCE(sum(count), 0)::int AS total FROM app.instagram_send_minute_counts
      WHERE channel_account_id = ${target.channel_account_id}`;
    return Number(row?.total ?? 0);
  }

  beforeEach(async () => {
    await cleanupDatabase();
    nock.cleanAll();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    sisterAccount = await insertInstagramAccount({ organizationId: organization.id });
    for (const target of [account, sisterAccount]) {
      await insertLanes({
        organizationId: organization.id,
        channelAccountId: target.channel_account_id,
      });
    }
    const contact = await insertContact({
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
    pace = { pace: 'normal', waitUntil: null };
    monthLimit = 1000;
    recorded = [];
    breaks = [];
    enqueued = [];
    laneService = new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    );
    sendingState = new SendingStateService();
    core = buildCore();
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('sends one message a turn: the minute and month counts in the claim, sent, the engine told, the next turn queued (AC-17.8, AC-17.17)', async () => {
    const message = await waitingOpeningMessage();
    const meta = metaAnswers(200, { recipient_id: '9001', message_id: 'mid.sent.1' });
    await turn('slow');
    expect(meta.isDone()).toBe(true);
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved).toMatchObject({
      public_id: message.public_id,
      status: 'sent',
      instagram_message_id: 'mid.sent.1',
    });
    expect(await minuteCount()).toBe(1);
    expect(await monthUsed()).toBe(1);
    const [attempt] = await readInstagramSendAttempts(organization.id);
    expect(attempt).toMatchObject({ result_group: 'sent', count_group: 'open', lane: 'slow' });
    expect(recorded).toHaveLength(1);
    const slow = await laneRow(account, 'slow');
    expect(slow).toMatchObject({ state: 'sleeping', working_turn: null, turn_number: 1 });
    expect(enqueued).toContainEqual(expect.objectContaining({ lane: 'slow', turnNumber: 1 }));
  });

  it('counts a public reply in no month (AC-17.17)', async () => {
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'public_reply',
      message_number: null,
      lane: 'reply',
      channel: 'comment_reply',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
    });
    nock(META_GRAPH_BASE_URL)
      .post(/\/v27\.0\/\d+\/messages/)
      .query(true)
      .reply(200, { message_id: 'mid.reply' });
    await turn('reply');
    expect(await monthUsed()).toBe(0);
    expect(await minuteCount()).toBe(1);
  });

  it('counts a hide and a follow check in no month, as count group none (AC-17.17)', async () => {
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'hide_comment',
      message_number: null,
      lane: 'reply',
      channel: 'comment_hide',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
    });
    nock(META_GRAPH_BASE_URL)
      .post(/\/v27\.0\/\d+\/messages/)
      .query(true)
      .reply(200, { message_id: 'mid.hide' });
    await turn('reply');
    const followCheck = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'follow_check',
      message_number: null,
      lane: 'fast',
      channel: null,
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
    });
    nock(META_GRAPH_BASE_URL)
      .post(/\/v27\.0\/\d+\/messages/)
      .query(true)
      .reply(200, { message_id: 'mid.follow' });
    await core.sendFastMessage({
      ticket: {
        organizationPublicId: organization.public_id,
        channelAccountPublicId: account.public_id,
        instagramMessagePublicId: followCheck.public_id,
        automationRunStartedAt: followCheck.automation_run_started_at.toISOString(),
        tries: 0,
      },
      scope: scope(),
      context,
    });
    const attempts = await readInstagramSendAttempts(organization.id);
    expect(attempts).toHaveLength(2);
    expect(attempts.map((attempt) => attempt.count_group)).toEqual(['none', 'none']);
    expect(await monthUsed()).toBe(0);
  });

  it('holds the hour limit from Postgres alone, also for two claims racing in one minute (AC-17.8)', async () => {
    // Two people's list messages in the fast lane (one of hers at a time is R44's): one fast hour
    // place left.
    const other = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      last_direct_message_received_at: new Date(),
    });
    const otherRun = await insertAutomationRun({
      organizationId: organization.id,
      automationId: run.automation_id,
      contactId: other.id,
    });
    const [first, second] = await Promise.all(
      [run, otherRun].map((messageRun) =>
        insertInstagramOutgoingMessage({
          run: messageRun,
          channelAccountId: account.channel_account_id,
          message_number: 1,
          status: 'waiting',
          reason: null,
        }),
      ),
    );
    const gate = new InstagramSendGateService({ laneService, redis: null });
    const claims = await Promise.all(
      [first!, second!].map((message) =>
        gate.claimSend({
          scope: scope(),
          key: {
            organizationId: organization.id,
            publicId: message.public_id,
            automationRunStartedAt: message.automation_run_started_at,
          },
          lane: 'fast',
          channel: 'direct',
          countGroup: 'fast',
          hourLimit: 1,
          personHourLimit: null,
          monthLimit: null,
        }),
      ),
    );
    expect(claims.filter((claim) => claim.kind === 'claimed')).toHaveLength(1);
    expect(claims.filter((claim) => claim.kind === 'refused')).toEqual([
      { kind: 'refused', reason: 'hour_limit' },
    ]);
    expect(await minuteCount()).toBe(1);
  });

  it('stops at the month limit: the claim refuses, every account takes plan_limit, the reply lane goes on (SN8, P3)', async () => {
    monthLimit = 5;
    await setMonthCount({ organizationId: organization.id, count: 5 });
    await waitingOpeningMessage();
    const meta = metaAnswers(200, { message_id: 'mid.never' });
    await turn('slow');
    expect(meta.isDone()).toBe(false);
    const [kept] = await readInstagramOutgoingMessages(organization.id);
    expect(kept?.status).toBe('waiting');
    const accounts = await operatorQuery<{ plan_stop_reason: string | null }[]>`
      SELECT plan_stop_reason FROM app.channel_accounts WHERE organization_id = ${organization.id}`;
    expect(accounts.map((row) => row.plan_stop_reason)).toEqual(['plan_limit', 'plan_limit']);
    expect(await laneRow(account, 'slow')).toMatchObject({ state: 'stopped' });
    expect((await readStopRows(account.channel_account_id)).map((row) => row.reason)).toContain(
      'plan_limit',
    );
    // The reply lane is not held by plan_limit (D62): its public reply still goes.
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'public_reply',
      message_number: null,
      lane: 'reply',
      channel: 'comment_reply',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
    });
    nock(META_GRAPH_BASE_URL)
      .post(/\/v27\.0\/\d+\/messages/)
      .query(true)
      .reply(200, { message_id: 'mid.reply' });
    await turn('reply');
    const statuses = (await readInstagramOutgoingMessages(organization.id)).map(
      (row) => row.status,
    );
    expect(statuses).toEqual(['waiting', 'sent']);
  });

  it('starts the plan stop with the DM that fills the month (SN8)', async () => {
    monthLimit = 1;
    await waitingOpeningMessage();
    metaAnswers(200, { message_id: 'mid.last' });
    await turn('slow');
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
    const [row] = await operatorQuery<{ plan_stop_reason: string | null }[]>`
      SELECT plan_stop_reason FROM app.channel_accounts WHERE id = ${account.channel_account_id}`;
    expect(row?.plan_stop_reason).toBe('plan_limit');
  });

  it('saves an unclear answer as unknown and never sends it again (AC-17.9, D17)', async () => {
    await waitingOpeningMessage();
    nock(META_GRAPH_BASE_URL)
      .post(/\/v27\.0\/\d+\/messages/)
      .query(true)
      .replyWithError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await turn('slow');
    const [saved] = await readInstagramOutgoingMessages(organization.id);
    expect(saved?.status).toBe('unknown');
    expect(await monthUsed()).toBe(1);
    const second = metaAnswers(200, { message_id: 'mid.twice' });
    await turn('slow');
    await turn('slow');
    expect(second.isDone()).toBe(false);
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('unknown');
  });

  it('retries a failed result save inside the send and, when it keeps failing, leaves the message sending (SN4, AC-17.9)', async () => {
    await waitingOpeningMessage();
    metaAnswers(200, { message_id: 'mid.lost-save' });
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
    let saves = 0;
    const real = new InstagramOutgoingMessageService({
      recordRunMessageResult: async (input) => {
        recorded.push(input);
      },
      recordBroadcastMessageResult: async () => undefined,
    });
    core = buildCore({
      messageService: {
        settleWaitingMessages: (input) => real.settleWaitingMessages(input),
        recordProviderMessageId: (input) => real.recordProviderMessageId(input),
        settleProvenResend: (input) => real.settleProvenResend(input),
        saveSendResult: async () => {
          saves += 1;
          throw deadlock;
        },
      },
    });
    await turn('slow');
    expect(saves).toBe(4);
    const [stuck] = await readInstagramOutgoingMessages(organization.id);
    expect(stuck?.status).toBe('sending');
    // fix-dm-engine-hardening SNM2: with the fence on, Meta's id was written first — the failed
    // save never lost it.
    const fencedId = env.SEND_FENCE_ENABLED ? 'mid.lost-save' : null;
    expect(stuck?.instagram_message_id).toBe(fencedId);
    const [attempt] = await readInstagramSendAttempts(organization.id);
    expect(attempt?.provider_message_id).toBe(fencedId);
    // A later ticket finds it not waiting: never sent again by itself.
    const again = metaAnswers(200, { message_id: 'mid.again' });
    await turn('slow');
    expect(again.isDone()).toBe(false);
  });

  /**
   * fix-never-connected-retry-and-attachment-claim — both bugs live on the hardening flags' production
   * default (off); the harness turns them on, so each case sets them off itself.
   */
  describe('a sure "not sent" with the hardening flags off', () => {
    /** Seconds from now to the message's `not_before`, rounded. */
    function secondsUntil(notBefore: Date | null | undefined): number {
      return Math.round(((notBefore?.getTime() ?? 0) - Date.now()) / 1_000);
    }

    /** The slow lane's plug composing a DM with a file, its file preparation throwing `error`. */
    function coreWithFailingFile(error: Error): {
      core: InstagramSendCoreService;
      calls: () => number;
    } {
      let calls = 0;
      const withFile = slowRulesWithFile();
      const built = buildCore({
        attachmentService: {
          findOrUploadAttachment: async () => {
            calls += 1;
            throw error;
          },
          forgetAttachment: async () => true,
        },
        laneRules: { slow: withFile, reply: rulesOf('reply'), fast: rulesOf('fast') },
      });
      return { core: built, calls: () => calls };
    }

    it('counts every "never connected" and waits 5 s, then 15 s — never 5 s again (AC-2)', async () => {
      await withHardeningFlags({
        isOn: false,
        run: async () => {
          await waitingOpeningMessage();
          for (const [connectionFailures, waitSeconds] of [
            [1, 5],
            [2, 15],
          ] as const) {
            nock(META_GRAPH_BASE_URL)
              .post(/\/v27\.0\/\d+\/messages/)
              .query(true)
              .replyWithError(
                Object.assign(new Error('connect refused'), { code: 'ECONNREFUSED' }),
              );
            await turn('slow');
            const [back] = await readInstagramOutgoingMessages(organization.id);
            expect(back).toMatchObject({
              status: 'waiting',
              tries: 0,
              connection_failures: connectionFailures,
            });
            expect(secondsUntil(back?.not_before)).toBe(waitSeconds);
            // The next turn may take it at once (the plug reads `waiting` only; the wait is not the subject).
            await operatorQuery`UPDATE app.instagram_outgoing_messages SET not_before = NULL WHERE id = ${back!.id}`;
          }
          expect(await monthUsed()).toBe(0);
        },
      });
    });

    it('a database error while the file is prepared after the claim puts the message back, never unknown (AC-4)', async () => {
      await withHardeningFlags({
        isOn: false,
        run: async () => {
          await waitingOpeningMessage();
          const meta = metaAnswers(200, { message_id: 'mid.never' });
          const failing = coreWithFailingFile(
            Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }),
          );
          core = failing.core;
          await turn('slow');
          expect(failing.calls()).toBe(1);
          expect(meta.isDone()).toBe(false);
          const [back] = await readInstagramOutgoingMessages(organization.id);
          expect(back).toMatchObject({
            status: 'waiting',
            reason: null,
            tries: 0,
            connection_failures: 1,
          });
          expect(secondsUntil(back?.not_before)).toBe(5);
          const [attempt] = await readInstagramSendAttempts(organization.id);
          expect(attempt?.result_group).toBe('never_connected');
          // The claim's counts went back: nothing reached Meta.
          expect(await monthUsed()).toBe(0);
          expect(await minuteCount()).toBe(0);
        },
      });
    });

    it('with the fence on, the file is still prepared before the claim and its error claims nothing (AC-5)', async () => {
      await withHardeningFlags({
        isOn: true,
        run: async () => {
          await waitingOpeningMessage();
          const failing = coreWithFailingFile(new Error('file store unreachable'));
          core = failing.core;
          // Before the claim the error propagates as today (the ticket goes back); nothing to assert on it.
          await turn('slow').catch(() => undefined);
          expect(failing.calls()).toBe(1);
          const [kept] = await readInstagramOutgoingMessages(organization.id);
          expect(kept).toMatchObject({ status: 'waiting', tries: 0, connection_failures: 0 });
          expect(await readInstagramSendAttempts(organization.id)).toHaveLength(0);
          expect(await monthUsed()).toBe(0);
        },
      });
    });
  });

  /**
   * fix-attachment-upload-stop — Meta refusing the file's upload with a stop answer starts the same
   * stop as a refused DM, with the fence on (file prepared before the claim) and off (after it).
   */
  describe('an upload Meta refuses with a stop answer', () => {
    /** Meta's refusal of the upload, with its Graph code. */
    function uploadRefusal({ code, httpStatus }: { code: number; httpStatus: number }) {
      return new MetaGraphApiError({
        errorClass: code === 190 ? 'auth' : 'refused',
        category: 'http_4xx',
        httpStatus,
        details: { code, subcode: null, type: 'OAuthException', fbtraceId: null },
        fallbackMessage: 'the upload was refused',
      });
    }

    /** The core whose slow lane sends a file Meta's upload refuses with `refusal`; no DM call is made. */
    function coreWithRefusedUpload(refusal: MetaGraphApiError): InstagramSendCoreService {
      return buildCore({
        attachmentService: {
          findOrUploadAttachment: async () => ({ status: 'upload_failed', error: refusal }),
          forgetAttachment: async () => true,
        },
        laneRules: { slow: slowRulesWithFile(), reply: rulesOf('reply'), fast: rulesOf('fast') },
      });
    }

    for (const isFenceOn of [true, false]) {
      const fence = isFenceOn ? 'fence on' : 'fence off';

      it(`too fast (613) on the upload stops the slow and the broadcast lane; the message waits, no try used (${fence}, AC-1, AC-3)`, async () => {
        await withHardeningFlags({
          isOn: isFenceOn,
          run: async () => {
            await waitingOpeningMessage();
            const meta = metaAnswers(200, { message_id: 'mid.never' });
            core = coreWithRefusedUpload(uploadRefusal({ code: 613, httpStatus: 400 }));
            await turn('slow');
            expect(meta.isDone()).toBe(false);
            expect((await laneRow(account, 'slow')).stop_reason).toBe('too_fast');
            expect((await laneRow(account, 'broadcast')).stop_reason).toBe('too_fast');
            expect((await laneRow(account, 'reply')).stop_reason).toBeNull();
            expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
              status: 'waiting',
              tries: 0,
            });
            expect(await monthUsed()).toBe(0);
          },
        });
      });

      it(`login expired (190) on the upload breaks the connection (${fence}, AC-2, AC-3)`, async () => {
        await withHardeningFlags({
          isOn: isFenceOn,
          run: async () => {
            await waitingOpeningMessage();
            core = coreWithRefusedUpload(uploadRefusal({ code: 190, httpStatus: 401 }));
            await turn('slow');
            expect(breaks).toHaveLength(1);
            expect(breaks[0]).toMatchObject({
              kind: 'connection',
              input: { channelConnection: { organizationId: organization.id } },
            });
            expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
              status: 'waiting',
              tries: 0,
            });
          },
        });
      });

      it(`a plain upload refusal (100) still uses a try and starts no stop (${fence}, AC-4)`, async () => {
        await withHardeningFlags({
          isOn: isFenceOn,
          run: async () => {
            await waitingOpeningMessage();
            core = coreWithRefusedUpload(uploadRefusal({ code: 100, httpStatus: 400 }));
            await turn('slow');
            expect((await laneRow(account, 'slow')).stop_reason).toBeNull();
            expect(breaks).toHaveLength(0);
            expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
              status: 'waiting',
              tries: 1,
            });
            const [attempt] = await readInstagramSendAttempts(organization.id);
            expect(attempt?.result_group).toBe('attachment');
          },
        });
      });
    }
  });

  it('a block on the slow lane stops the account, not its sister; a passed test the next day ends it at half speed (AC-17.10)', async () => {
    await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 368 } });
    await turn('slow');
    const [back] = await readInstagramOutgoingMessages(organization.id);
    expect(back).toMatchObject({ status: 'waiting', tries: 0 });
    expect(await monthUsed()).toBe(0);
    expect(await minuteCount()).toBe(0);
    for (const lane of ['slow', 'reply', 'fast', 'broadcast'] as const) {
      expect((await laneRow(account, lane)).stop_reason).toBe('blocked');
    }
    const blocked = await laneRow(account, 'slow');
    expect(blocked.stop_until!.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    for (const lane of ['slow', 'reply', 'fast', 'broadcast'] as const) {
      expect((await laneRow(sisterAccount, lane)).stop_reason).toBeNull();
    }
    // Sending starts again by itself: the stopped lane's ticket waits for the stop's end.
    expect(enqueued).toContainEqual(expect.objectContaining({ lane: 'slow' }));
    // The next day: the stop's time is over, one test DM goes, the stop ends, half speed for 24 h.
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_until = now() - interval '1 minute'
      WHERE channel_account_id = ${account.channel_account_id}`;
    metaAnswers(200, { message_id: 'mid.test' });
    await turn('slow');
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
    const freed = await laneRow(account, 'slow');
    expect(freed.stop_reason).toBeNull();
    expect(freed.half_speed_until!.getTime() - Date.now()).toBeGreaterThan(23 * 3_600_000);
    expect(freed.testing_lane).toBeNull();
    expect((await readStopRows(account.channel_account_id)).at(-1)).toMatchObject({
      reason: 'blocked',
      ended_by: 'test',
    });
  });

  /** Runs `body` with `FAIR_SENDING_ENABLED` off — today's behaviour (the harness turns it on). */
  async function withFairSendingOff(body: () => Promise<void>): Promise<void> {
    const saved = env.FAIR_SENDING_ENABLED;
    env.FAIR_SENDING_ENABLED = false;
    try {
      await body();
    } finally {
      env.FAIR_SENDING_ENABLED = saved;
    }
  }

  it("a send's own access_off answer stops every lane and stores message access off (feat-meta-connect-flow 3.10)", async () => {
    const stored: unknown[] = [];
    core = buildCore({
      messageAccessPort: {
        recordMessageAccess: async (input) => {
          stored.push(input);
          return { status: input.status, checkedAt: new Date() };
        },
      },
    });
    await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 10, error_subcode: 2_534_077 } });
    await turn('slow');
    for (const lane of ['slow', 'reply', 'fast', 'broadcast'] as const) {
      expect((await laneRow(account, lane)).stop_reason).toBe('access_off');
    }
    expect(stored).toEqual([
      expect.objectContaining({
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        },
        status: 'off',
      }),
    ]);
  });

  it("Meta's 2534037 refusal skips the message as conversation_owned_elsewhere, stops no lane and records the account's routing fact (feat-never-silent RG1, RG3)", async () => {
    const stored: unknown[] = [];
    core = buildCore({
      routingPort: {
        recordRoutingOwnedElsewhere: async (input) => {
          stored.push(input);
          return true;
        },
      },
    });
    const message = await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 100, error_subcode: 2_534_037 } });
    await turn('slow');
    const [row] = await operatorQuery<Array<{ status: string; reason: string | null }>>`
      SELECT status, reason FROM app.instagram_outgoing_messages WHERE public_id = ${message.public_id}`;
    expect(row).toEqual({ status: 'skipped', reason: 'conversation_owned_elsewhere' });
    const [attempt] = await operatorQuery<Array<{ result_group: string }>>`
      SELECT result_group FROM app.instagram_send_attempts
      WHERE channel_account_id = ${account.channel_account_id} ORDER BY started_at DESC LIMIT 1`;
    expect(attempt?.result_group).toBe('conversation_owned_elsewhere');
    expect((await laneRow(account, 'slow')).stop_reason).toBeNull();
    expect(stored).toEqual([
      expect.objectContaining({
        channelAccount: {
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
        },
      }),
    ]);
  });

  /** A waiting opening DM on the sister account (her own contact, automation and run). */
  async function sisterWaitingOpeningMessage() {
    const sisterContact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: sisterAccount.id,
      last_direct_message_received_at: new Date(),
    });
    const sisterAutomation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: sisterAccount.channel_account_id,
      status: 'live',
    });
    const sisterRun = await insertAutomationRun({
      organizationId: organization.id,
      automationId: sisterAutomation.id,
      contactId: sisterContact.id,
    });
    return waitingOpeningMessage(sisterAccount, sisterRun);
  }

  it('too fast stops only that lane; code 4 with a subcode only that lane; code 4 alone from 2 accounts stops every account (AC-17.11)', () =>
    withFairSendingOff(async () => {
      await waitingOpeningMessage();
      metaAnswers(400, { error: { code: 613 } });
      await turn('slow');
      expect((await laneRow(account, 'slow')).stop_reason).toBe('too_fast');
      expect((await laneRow(account, 'fast')).stop_reason).toBeNull();

      await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_reason = NULL, stop_until = NULL, stop_count = 0, stop_error_code = NULL,
        stop_error_subcode = NULL, state = 'ready'
      WHERE channel_account_id = ${account.channel_account_id}`;
      metaAnswers(400, { error: { code: 4, error_subcode: 1_390_008 } });
      await turn('slow');
      expect((await laneRow(account, 'slow')).stop_reason).toBe('account_flagged');
      expect((await laneRow(account, 'reply')).stop_reason).toBeNull();

      await sendingState.ensureSendingState({ environmentId: 'test' });
      await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_reason = NULL, stop_until = NULL, stop_count = 0, stop_error_code = NULL,
        stop_error_subcode = NULL, state = 'ready'
      WHERE channel_account_id = ${account.channel_account_id}`;
      metaAnswers(400, { error: { code: 4 } });
      await turn('slow');
      // One account alone: that lane, as too fast.
      expect((await laneRow(account, 'slow')).stop_reason).toBe('too_fast');
      expect(await sendingState.readAllAccountsStop()).toBeNull();
      // A second account within 5 minutes: every account.
      const sisterContact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: sisterAccount.id,
        last_direct_message_received_at: new Date(),
      });
      const sisterAutomation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: sisterAccount.channel_account_id,
        status: 'live',
      });
      const sisterRun = await insertAutomationRun({
        organizationId: organization.id,
        automationId: sisterAutomation.id,
        contactId: sisterContact.id,
      });
      await waitingOpeningMessage(sisterAccount, sisterRun);
      metaAnswers(400, { error: { code: 4 } }, `1784${sisterAccount.channel_account_id}`);
      await turn('slow', sisterAccount);
      expect(await sendingState.readAllAccountsStop()).toMatchObject({ reason: 'app_limit' });
    }));

  /** fix-dm-engine-hardening SN9, K7, WC-19, AC-12 (`FAIR_SENDING_ENABLED` on in the harness). */
  it('code 4 from two accounts of one organization stops only that organization; a second organization starts the platform stop (SN9, AC-12)', async () => {
    await sendingState.ensureSendingState({ environmentId: 'test' });
    await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 4 } });
    await turn('slow');
    // The organization's every lane, on both its accounts, stops as too fast; the platform goes on.
    for (const target of [account, sisterAccount]) {
      for (const lane of ['slow', 'reply', 'fast', 'broadcast'] as const) {
        expect((await laneRow(target, lane)).stop_reason).toBe('too_fast');
      }
    }
    expect(await sendingState.readAllAccountsStop()).toBeNull();

    // Its second account meets the limit too, within the window: still only that organization.
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_reason = NULL, stop_until = NULL, stop_count = 0,
        stop_error_code = NULL, stop_error_subcode = NULL, state = 'ready'
      WHERE channel_account_id = ${sisterAccount.channel_account_id}`;
    await sisterWaitingOpeningMessage();
    metaAnswers(400, { error: { code: 4 } }, `1784${sisterAccount.channel_account_id}`);
    await turn('slow', sisterAccount);
    expect(await sendingState.readAllAccountsStop()).toBeNull();
    const [state] = await operatorQuery<{ app_limit_organization_id: number | null }[]>`
      SELECT app_limit_organization_id FROM app.sending_states`;
    expect(Number(state?.app_limit_organization_id)).toBe(organization.id);

    // Another organization within the window: two tenants — the platform stop starts.
    const other = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const otherAccount = await insertInstagramAccount({ organizationId: other.id });
    expect(
      await sendingState.recordAppLimit({
        channelAccountId: otherAccount.channel_account_id,
        organizationId: other.id,
      }),
    ).toBe('all');
    expect(await sendingState.readAllAccountsStop()).toMatchObject({ reason: 'app_limit' });
  });

  it('too fast on one lane, then a passed test, gives that lane half speed for 1 hour (AC-17.11, R48)', async () => {
    await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 613 } });
    await turn('slow');
    expect((await laneRow(account, 'slow')).stop_reason).toBe('too_fast');
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_until = now() - interval '1 minute'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    metaAnswers(200, { message_id: 'mid.after-too-fast' });
    await turn('slow');
    const freed = await laneRow(account, 'slow');
    expect(freed.stop_reason).toBeNull();
    const halfSpeedMilliseconds = freed.half_speed_until!.getTime() - Date.now();
    expect(halfSpeedMilliseconds).toBeGreaterThan(55 * 60_000);
    expect(halfSpeedMilliseconds).toBeLessThanOrEqual(60 * 60_000);
    expect((await laneRow(account, 'fast')).half_speed_until).toBeNull();
  });

  it("a lane group's too fast takes the ladder step of its furthest lane: broadcast already at count 1 → 30 minutes for slow and broadcast (fix-too-fast-group-ladder AC-1, AC-2)", async () => {
    // A fresh group (no lane holds too fast yet): step 1, 15 minutes on both lanes.
    await waitingOpeningMessage();
    metaAnswers(400, { error: { code: 613 } });
    await turn('slow');
    for (const lane of ['slow', 'broadcast'] as const) {
      const row = await laneRow(account, lane);
      expect(row.stop_count).toBe(1);
      const minutes = (row.stop_until!.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThanOrEqual(15);
    }

    // The broadcast lane still holds its too fast (count 1, as a fast-lane 429 leaves it); the slow
    // lane is free again. A slow-lane 429 now stops both at broadcast's next step: 30 minutes.
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_reason = NULL, stop_until = NULL, stop_count = 0,
        stop_error_code = NULL, stop_error_subcode = NULL, state = 'ready'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    metaAnswers(400, { error: { code: 613 } });
    await turn('slow');
    const slow = await laneRow(account, 'slow');
    const broadcast = await laneRow(account, 'broadcast');
    expect(slow.stop_count).toBe(1);
    expect(broadcast.stop_count).toBe(2);
    expect(broadcast.stop_until!.getTime()).toBe(slow.stop_until!.getTime());
    const minutes = (slow.stop_until!.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
  });

  it('tests a down stop with a read-only call first: unclear keeps the stop and uses no person, answered lets the test DM go (plan §33.5 rule 2, R48)', async () => {
    await waitingOpeningMessage();
    await laneService.startLaneStop({
      scope: scope(),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      lanes: 'all',
      reason: 'instagram_down',
      stopUntil: new Date(Date.now() - 60_000),
    });
    const probes: string[] = [];
    let probeAnswer: 'answered' | 'unclear' = 'unclear';
    core = buildCore({
      probeAccount: async ({ access }) => {
        probes.push(access.channelAccountPublicId);
        return probeAnswer;
      },
    });
    // No Meta send is mocked: a DM call here would fail the test (nock refuses it).
    await turn('slow');
    expect(probes).toEqual([account.public_id]);
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'waiting',
      tries: 0,
    });
    const held = await laneRow(account, 'slow');
    expect(held.stop_reason).toBe('instagram_down');
    expect(held.stop_until!.getTime()).toBeGreaterThan(Date.now());
    expect(held.testing_lane).toBeNull();
    expect(await readInstagramSendAttempts(organization.id)).toHaveLength(0);

    probeAnswer = 'answered';
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET stop_until = now() - interval '1 minute'
      WHERE channel_account_id = ${account.channel_account_id}`;
    metaAnswers(200, { message_id: 'mid.after-down' });
    await turn('slow');
    expect(probes).toHaveLength(2);
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
    expect((await laneRow(account, 'slow')).stop_reason).toBeNull();
  });

  it('a token error breaks the connection — every account of it — at once (AC-17.12)', async () => {
    await waitingOpeningMessage();
    metaAnswers(401, { error: { code: 190, error_subcode: 463 } });
    await turn('slow');
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toMatchObject({
      kind: 'connection',
      input: { channelConnection: { organizationId: organization.id, channelConnectionId: 7 } },
    });
    expect((await readInstagramOutgoingMessages(organization.id))[0]).toMatchObject({
      status: 'waiting',
      tries: 0,
    });
  });

  it('waits at 95 % of Meta usage and makes no call (AC-17.16)', async () => {
    await waitingOpeningMessage();
    const waitUntil = new Date(Date.now() + 15 * 60_000);
    pace = { pace: 'wait', waitUntil };
    const meta = metaAnswers(200, { message_id: 'mid.never' });
    await turn('slow');
    expect(meta.isDone()).toBe(false);
    const slow = await laneRow(account, 'slow');
    expect(slow.state).toBe('sleeping');
    expect(slow.next_run_at?.getTime()).toBe(waitUntil.getTime());
  });

  it('doubles the box at 80 % of Meta usage (AC-17.16)', async () => {
    await waitingOpeningMessage();
    pace = { pace: 'slow', waitUntil: null };
    metaAnswers(200, { message_id: 'mid.slow' });
    const before = Date.now();
    await turn('slow');
    const slow = await laneRow(account, 'slow');
    // 600 an hour → a 6 s box, doubled.
    expect(slow.next_run_at!.getTime() - before).toBeGreaterThanOrEqual(12_000);
  });

  it('sends a fast message under its own ticket and finishes a gone one', async () => {
    const message = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'waiting',
      reason: null,
    });
    metaAnswers(200, { message_id: 'mid.fast' });
    const ticket = {
      organizationPublicId: organization.public_id,
      channelAccountPublicId: account.public_id,
      instagramMessagePublicId: message.public_id,
      automationRunStartedAt: message.automation_run_started_at.toISOString(),
      tries: 0,
    };
    await core.sendFastMessage({ ticket, scope: scope(), context });
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('sent');
    await core.sendFastMessage({ ticket, scope: scope(), context });
    expect(await readInstagramSendAttempts(organization.id)).toHaveLength(1);
  });

  it('logs and finishes a ticket of a lane without rules (R43–R45)', async () => {
    await waitingOpeningMessage();
    core = buildCore({ laneRules: {} });
    await turn('slow');
    expect(await laneRow(account, 'slow')).toMatchObject({ state: 'ready', turn_number: 0 });
    expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('waiting');
  });

  /**
   * fix-dm-engine-hardening R17 § 6 SN10, SN13, D18, D19 (`FAIR_SENDING_ENABLED` on in the
   * harness): one owned account test, a test never extends a stop, a held lane parks and is woken
   * by the test's end, and a suspended organization's lanes stop.
   */
  describe('sending fairness (SN10, SN13)', () => {
    let woken: Array<{ lane: string; turnNumber: number }>;

    /** A stop of `reason` on these lanes of the account whose time is already over. */
    async function endedStop(
      lanes: readonly InstagramSendLane[],
      reason: 'too_fast' | 'instagram_down',
    ) {
      await laneService.startLaneStop({
        scope: scope(),
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        lanes,
        reason,
        stopUntil: new Date(Date.now() + 60_000),
      });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET stop_until = now() - interval '1 minute'
        WHERE channel_account_id = ${account.channel_account_id} AND lane = ANY(${[...lanes]})`;
    }

    /** The account's test claim as the lane repository ends it, in the job's scope. */
    function endTestAs(holderLane: InstagramSendLane): Promise<boolean> {
      return withAppDatabaseContext({
        scope: scope(),
        callback: () =>
          new InstagramSendLaneRepository().endAccountTest({
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            holderLane,
          }),
      });
    }

    beforeEach(() => {
      woken = [];
      core = buildCore({
        // The broadcast lane's plug too: its oldest waiting broadcast message (none unless a test adds one).
        laneRules: {
          slow: rulesOf('slow'),
          reply: rulesOf('reply'),
          fast: rulesOf('fast'),
          broadcast: rulesOf('broadcast'),
        },
        producers: {
          enqueueLaneTurn: async (input) => {
            enqueued.push(input);
          },
          enqueueFastMessage: async () => {},
          addLaneTurns: async (tickets) => {
            woken.push(...tickets);
            return { added: tickets.length, present: 0 };
          },
          addFastMessages: async (tickets) => ({ added: tickets.length, present: 0 }),
        },
      });
    });

    it('an idle lane taking the test never pushes the stop back, and is not re-ticketed (D19)', async () => {
      await endedStop(['slow'], 'too_fast');
      const before = (await laneRow(account, 'slow')).stop_until!;
      await turn('slow');
      const after = await laneRow(account, 'slow');
      expect(after.stop_until!.getTime()).toBe(before.getTime());
      expect(after).toMatchObject({ state: 'stopped', testing_lane: null });
      expect(enqueued.filter((ticket) => ticket.lane === 'slow')).toEqual([]);
    });

    /**
     * fix-idle-lane-test-loop AC-1, AC-2, AC-7: the loop the flag-off push-back caused, and the
     * at-once re-ticket that replaced it — D19 and the SN10 hold whatever the hardening flags.
     */
    it.each([false, true])(
      'an idle broadcast lane taking the test never pushes the too fast stop back nor re-tickets a lane at once; the slow lane then tests and sends (hardening flags on: %s)',
      (isOn) =>
        withHardeningFlags({
          isOn,
          run: async () => {
            // A 429 on the slow lane stops the slow and the broadcast lane; its time is over.
            await endedStop(['slow', 'broadcast'], 'too_fast');
            await waitingOpeningMessage();
            const slowEnd = (await laneRow(account, 'slow')).stop_until!.getTime();
            const broadcastEnd = (await laneRow(account, 'broadcast')).stop_until!.getTime();
            const broadcastTurn = (await laneRow(account, 'broadcast')).turn_number;
            enqueued.length = 0;
            woken = [];

            // The broadcast lane has nothing to send: it takes the test and hands it on.
            await turn('broadcast');
            // It really took a turn (a stopped lane is claimed only for the test) and ended the test:
            // with the flags on the test's end wakes the held slow lane, which has work.
            expect((await laneRow(account, 'broadcast')).turn_number).toBe(broadcastTurn + 1);
            expect(woken.map((ticket) => ticket.lane)).toEqual(isOn ? ['slow'] : []);
            expect((await laneRow(account, 'slow')).stop_until!.getTime()).toBe(slowEnd);
            expect((await laneRow(account, 'broadcast')).stop_until!.getTime()).toBe(broadcastEnd);
            expect(await laneRow(account, 'slow')).toMatchObject({
              state: 'stopped',
              testing_lane: null,
            });
            // Neither stopped lane is re-ticketed at once: no loop of empty turns.
            expect(
              enqueued.filter((ticket) => ticket.lane === 'slow' || ticket.lane === 'broadcast'),
            ).toEqual([]);

            // The slow lane, with a message, takes the free test and sends; the passed test ends the stop.
            const meta = metaAnswers(200, {
              recipient_id: '9001',
              message_id: 'mid.test-after-idle',
            });
            await turn('slow');
            expect(meta.isDone()).toBe(true);
            expect((await laneRow(account, 'slow')).stop_reason).toBeNull();
            expect((await laneRow(account, 'broadcast')).stop_reason).toBeNull();
          },
        }),
    );

    it('only the lane holding the test ends it; a lane meeting it parks — no 30 s poll (D18)', async () => {
      await endedStop(['slow'], 'too_fast');
      await withAppDatabaseContext({
        scope: scope(),
        callback: () =>
          new InstagramSendLaneRepository().claimAccountTest({
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            testingLane: 'reply',
            leaseSeconds: 120,
          }),
      });
      await waitingOpeningMessage();
      // The slow lane meets the reply lane's test: the ticket finishes (no TicketReturned).
      await turn('slow');
      expect((await laneRow(account, 'slow')).testing_lane).toBe('reply');
      expect(await endTestAs('slow')).toBe(false);
      expect((await laneRow(account, 'slow')).testing_lane).toBe('reply');
      expect(await endTestAs('reply')).toBe(true);
      expect((await laneRow(account, 'slow')).testing_lane).toBeNull();
    });

    it('a test that ends wakes every held lane with work, and only those (SN10, WC-15)', async () => {
      await endedStop(['slow'], 'too_fast');
      await endedStop(['reply'], 'instagram_down');
      await endedStop(['broadcast'], 'instagram_down');
      await waitingOpeningMessage();
      await insertInstagramOutgoingMessage({
        run,
        channelAccountId: account.channel_account_id,
        message_type: 'public_reply',
        message_number: null,
        lane: 'reply',
        channel: 'comment_reply',
        is_counted_as_direct_message: false,
        status: 'waiting',
        reason: null,
      });
      metaAnswers(200, { message_id: 'mid.test-passed' });
      await turn('slow');
      expect((await laneRow(account, 'slow')).stop_reason).toBeNull();
      // The reply lane (work waiting) is woken at its turn; the idle broadcast lane is not.
      const reply = await laneRow(account, 'reply');
      expect(woken).toEqual([
        expect.objectContaining({ lane: 'reply', turnNumber: reply.turn_number }),
      ]);
    });

    it("a suspended organization's lane stops, not worked (SN13, K12)", async () => {
      await waitingOpeningMessage();
      await operatorQuery`UPDATE tenancy.organizations SET status = 'SUSPENDED' WHERE id = ${organization.id}`;
      await turn('slow');
      expect(await laneRow(account, 'slow')).toMatchObject({ state: 'stopped', next_run_at: null });
      expect((await readInstagramOutgoingMessages(organization.id))[0]?.status).toBe('waiting');
    });
  });
});
