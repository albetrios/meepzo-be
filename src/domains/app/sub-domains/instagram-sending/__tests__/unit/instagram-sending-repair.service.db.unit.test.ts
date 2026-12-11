import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import type { ChannelMessageResultInput } from '@/domains/app/app.channel-ports.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import {
  type InstagramRepairFastTicket,
  type InstagramRepairLaneTicket,
  InstagramSendingRepairService,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending-repair.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { withHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * The sending repair duties against the database (feat-instagram-dm-sending § 6 SN6, SNC5 — ROUTE
 * row R47; WC-13–WC-15, WC-17–WC-20; AC-17.13, AC-17.19, AC-6.15): each duty repairs what it owns,
 * and running it twice changes nothing (SNC5's DB test per duty). The reads run under the
 * global-retention arm, each change in the organization's job scope (`pnpm test:rls-role` safe);
 * the queues' "add missing" producers are recorders.
 */
describe('InstagramSendingRepairService (database)', () => {
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
  let run: Awaited<ReturnType<typeof insertAutomationRun>>;
  let automation: Awaited<ReturnType<typeof insertAutomation>>;
  let recorded: ChannelMessageResultInput[];
  let laneTickets: InstagramRepairLaneTicket[];
  let fastTickets: InstagramRepairFastTicket[];
  let service: InstagramSendingRepairService;

  const context = (): RepairDutyContext => ({ now: new Date(), isBudgetSpent: () => false });

  async function laneOf(lane: string) {
    const [row] = await operatorQuery<
      {
        state: string;
        turn_number: number;
        next_run_at: Date | null;
        wait_reason: string | null;
        sending_count: number;
      }[]
    >`
      SELECT state, turn_number::int, next_run_at, wait_reason, sending_count
      FROM app.instagram_send_lanes
      WHERE channel_account_id = ${account.channel_account_id} AND lane = ${lane}`;
    return row!;
  }

  async function messageOf(publicId: string) {
    const rows = await readInstagramOutgoingMessages(organization.id);
    return rows.find((row) => row.public_id === publicId)!;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      last_direct_message_received_at: new Date(),
    });
    automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
    });
    run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
    });
    recorded = [];
    laneTickets = [];
    fastTickets = [];
    service = new InstagramSendingRepairService({
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      messageService: new InstagramOutgoingMessageService({
        recordRunMessageResult: async (input) => {
          recorded.push(input);
        },
        recordBroadcastMessageResult: async () => undefined,
      }),
      gateService: { readGateOneCount: async () => 0 },
      addLaneTurns: async (tickets) => {
        laneTickets.push(...tickets);
        return { added: tickets.length };
      },
      addFastMessages: async (tickets) => {
        fastTickets.push(...tickets);
        return { added: tickets.length };
      },
      runInDatabaseSlot: (callback) => callback(),
    });
  });

  it('settles a send past its lease as unknown · worker_lost, one with a Meta id as sent, a follow check back to waiting — and a second run changes nothing (WC-14, AC-17.19, D17)', async () => {
    const sendingAt = new Date(Date.now() - 3 * MINUTE);
    const lost = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'sending',
      reason: null,
      sending_at: sendingAt,
    });
    const answered = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_number: 2,
      status: 'sending',
      reason: null,
      sending_at: sendingAt,
      instagram_message_id: 'mid.lost-save',
    });
    const followCheck = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'follow_check',
      message_number: null,
      channel: null,
      is_counted_as_direct_message: false,
      status: 'sending',
      reason: null,
      sending_at: sendingAt,
    });
    const fresh = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_number: 3,
      status: 'sending',
      reason: null,
      sending_at: new Date(),
    });

    expect((await service.settleStuckSends(context())).done).toBe(3);
    expect(await messageOf(lost.public_id)).toMatchObject({
      status: 'unknown',
      reason: 'worker_lost',
    });
    expect(await messageOf(answered.public_id)).toMatchObject({ status: 'sent', reason: null });
    expect(await messageOf(followCheck.public_id)).toMatchObject({ status: 'waiting' });
    expect(await messageOf(fresh.public_id)).toMatchObject({ status: 'sending' });
    expect(recorded.map((entry) => entry.result).sort()).toEqual(['sent', 'unknown']);

    expect((await service.settleStuckSends(context())).done).toBe(0);
    expect(recorded).toHaveLength(2);
  });

  /**
   * fix-reopen-stale-meta-id P-D9 / P-D11: with the fence off a stuck row's own Meta id is an
   * earlier send's (a reopen kept it) and never proof, but the stuck claim's own attempt id is — one a
   * fenced claim wrote before a crash, the fence then turned off.
   */
  it('with the fence off, settles a stuck send sent only by its own attempt id, never by an id a reopen kept on the message (fix-reopen-stale-meta-id P-D9, P-D11)', () =>
    withHardeningFlags({
      isOn: false,
      run: async () => {
        const sendingAt = new Date(Date.now() - 3 * MINUTE);
        const fencedBeforeCrash = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          status: 'sending',
          reason: null,
          sending_at: sendingAt,
          instagram_message_id: 'mid.fenced',
        });
        const reopened = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          message_number: 2,
          status: 'sending',
          reason: null,
          sending_at: sendingAt,
          instagram_message_id: 'mid.earlier-send',
        });
        await operatorQuery`
          INSERT INTO app.instagram_send_attempts
            (organization_id, channel_account_id, instagram_message_id, contact_id, lane,
             count_group, started_at, call_started_at, provider_message_id)
          VALUES
            (${organization.id}, ${account.channel_account_id}, ${fencedBeforeCrash.id},
             ${fencedBeforeCrash.contact_id}, 'slow', 'open', ${sendingAt.toISOString()}::timestamptz,
             ${sendingAt.toISOString()}::timestamptz, 'mid.fenced'),
            (${organization.id}, ${account.channel_account_id}, ${reopened.id},
             ${reopened.contact_id}, 'slow', 'open', ${sendingAt.toISOString()}::timestamptz,
             NULL, NULL)`;

        expect((await service.settleStuckSends(context())).done).toBe(2);
        expect(await messageOf(fencedBeforeCrash.public_id)).toMatchObject({
          status: 'sent',
          instagram_message_id: 'mid.fenced',
        });
        expect(await messageOf(reopened.public_id)).toMatchObject({
          status: 'unknown',
          reason: 'worker_lost',
          instagram_message_id: null,
        });
      },
    }));

  it('releases a lane whose turn lease ran out with a new turn and its ticket, once (WC-14, AC-17.19)', async () => {
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'working', working_turn = 0,
        lease_until = now() - interval '1 minute'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    expect((await service.settleStuckSends(context())).done).toBe(1);
    expect(await laneOf('slow')).toMatchObject({ state: 'sleeping', turn_number: 1 });
    expect(laneTickets).toEqual([
      expect.objectContaining({
        lane: 'slow',
        turnNumber: 1,
        channelAccountPublicId: account.public_id,
      }),
    ]);
    expect((await service.settleStuckSends(context())).done).toBe(0);
    expect(laneTickets).toHaveLength(1);
  });

  it('re-adds a late turn, wakes an idle lane with work, re-adds a late fast message and fixes the fast count (WC-13, AC-17.19)', async () => {
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() - interval '5 minutes'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = NULL
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'reply'`;
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET sending_count = 3
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'fast'`;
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
    const late = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'waiting',
      reason: null,
      not_before: new Date(Date.now() - 5 * MINUTE),
    });

    const first = await service.repairLostTurns(context());
    expect(first.done).toBe(4);
    expect(laneTickets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lane: 'slow', turnNumber: 0 }),
        expect.objectContaining({ lane: 'reply', turnNumber: 1 }),
      ]),
    );
    expect(await laneOf('reply')).toMatchObject({ state: 'ready', turn_number: 1 });
    expect(fastTickets).toEqual([
      expect.objectContaining({ instagramMessagePublicId: late.public_id, tries: 0 }),
    ]);
    expect((await laneOf('fast')).sending_count).toBe(0);

    // The idle lane and the count are repaired; a ticket still late is offered again — the queue's
    // job id keeps a present one (late but present) from being added twice.
    laneTickets = [];
    fastTickets = [];
    await service.repairLostTurns(context());
    expect(laneTickets).toEqual([expect.objectContaining({ lane: 'slow', turnNumber: 0 })]);
    expect(await laneOf('reply')).toMatchObject({ turn_number: 1 });
  });

  /** fix-slow-lane-held-wake P-D1, P-D7 (WC-2): the one idle rule, wider, in the repair. */
  it('wakes a lane asleep on a held message time when another message is due, never a lane asleep on its gap (fix-slow-lane-held-wake AC-3, AC-4)', async () => {
    // Person A's opening DM is held 22 hours (one opening DM per person per 24 hours); the slow
    // lane sleeps on its time.
    const heldUntil = new Date(Date.now() + 22 * 60 * MINUTE);
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'sleeping', wait_reason = 'not_before',
        next_run_at = ${heldUntil.toISOString()}::timestamptz
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    // The reply lane sleeps on its pacing gap with a reply due: it keeps its sleep (P-D7).
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'sleeping', wait_reason = 'gap',
        next_run_at = now() + interval '10 minutes'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'reply'`;
    const held = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'opening_message',
      message_number: null,
      lane: 'slow',
      channel: 'private_reply',
      status: 'waiting',
      reason: null,
      not_before: heldUntil,
    });
    // P-D11: a due DM its pick never sends — of a paused (keep) automation, or of a stopped one on
    // the slow lane — is no work: the repair leaves the lane asleep and adds no ticket.
    for (const columns of [
      { status: 'paused' },
      { status: 'live', stopped_reason: 'bad_text', stopped_at: new Date() },
    ]) {
      const notSentAutomation = await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        ...columns,
      });
      await insertInstagramOutgoingMessage({
        run: await insertAutomationRun({
          organizationId: organization.id,
          automationId: notSentAutomation.id,
          contactId: (
            await insertContact({ organizationId: organization.id, instagramAccountId: account.id })
          ).id,
        }),
        channelAccountId: account.channel_account_id,
        message_type: 'opening_message',
        message_number: null,
        lane: 'slow',
        channel: 'private_reply',
        status: 'waiting',
        reason: null,
        not_before: new Date(Date.now() - MINUTE),
      });
    }
    expect((await service.repairLostTurns(context())).done).toBe(0);
    expect(await laneOf('slow')).toMatchObject({
      state: 'sleeping',
      turn_number: 0,
      wait_reason: 'not_before',
    });
    expect(laneTickets).toEqual([]);

    const otherPersonRun = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: (
        await insertContact({ organizationId: organization.id, instagramAccountId: account.id })
      ).id,
    });
    await insertInstagramOutgoingMessage({
      run: otherPersonRun,
      channelAccountId: account.channel_account_id,
      message_type: 'opening_message',
      message_number: null,
      lane: 'slow',
      channel: 'private_reply',
      status: 'waiting',
      reason: null,
      not_before: new Date(Date.now() - MINUTE),
    });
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
      not_before: new Date(Date.now() - MINUTE),
    });

    const startedAt = Date.now();
    expect((await service.repairLostTurns(context())).done).toBe(1);
    const slow = await laneOf('slow');
    expect(slow).toMatchObject({ state: 'ready', turn_number: 1, wait_reason: null });
    expect(slow.next_run_at?.getTime()).toBeGreaterThan(startedAt - 5_000);
    expect(slow.next_run_at?.getTime()).toBeLessThan(Date.now() + 5_000);
    expect(laneTickets).toEqual([
      expect.objectContaining({
        lane: 'slow',
        turnNumber: 1,
        channelAccountPublicId: account.public_id,
      }),
    ]);
    expect(await laneOf('reply')).toMatchObject({
      state: 'sleeping',
      turn_number: 0,
      wait_reason: 'gap',
    });
    expect(await messageOf(held.public_id)).toMatchObject({
      status: 'waiting',
      not_before: heldUntil,
    });

    // The woken lane is due, no longer idle: a second run wakes nothing.
    expect((await service.repairLostTurns(context())).done).toBe(0);
    expect(laneTickets).toHaveLength(1);
  });

  /** fix-dm-engine-hardening SN10, SN13, WC-15 (`FAIR_SENDING_ENABLED` on in the harness). */
  it('wakes a held lane with work once the account test is free — never an idle one, a held test or an inactive organization (WC-15, SN13)', async () => {
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET state = 'stopped', stop_reason = 'too_fast',
        stop_until = now() - interval '5 minutes', stop_count = 1, wait_reason = 'stop'
      WHERE channel_account_id = ${account.channel_account_id} AND lane IN ('slow', 'reply')`;
    // The reply lane has work; the slow lane is idle.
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
    // Another lane holds the account's test: nothing wakes (and the late-lane step leaves the
    // stopped lanes to the wake).
    await operatorQuery`
      UPDATE app.instagram_send_lanes SET testing_lane = 'fast', testing_until = now() + interval '1 minute'
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    await service.repairLostTurns(context());
    expect(laneTickets).toEqual([]);

    await operatorQuery`
      UPDATE app.instagram_send_lanes SET testing_lane = NULL, testing_until = NULL
      WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    await service.repairLostTurns(context());
    expect(laneTickets).toEqual([expect.objectContaining({ lane: 'reply', turnNumber: 0 })]);

    // K12: a suspended organization's held lanes are left stopped.
    laneTickets = [];
    await operatorQuery`UPDATE tenancy.organizations SET status = 'SUSPENDED' WHERE id = ${organization.id}`;
    await service.repairLostTurns(context());
    expect(laneTickets).toEqual([]);
  });

  /**
   * fix-idle-lane-test-loop AC-7: a lane turn's end never re-tickets a stopped lane whose stop is
   * over, so with the hardening flags off (production's default) the late-lane step is its one wake —
   * idle or not; with them on it is left to the held-lane wake, which needs work.
   */
  it.each([false, true])(
    're-adds a stopped lane whose stop ended over a minute ago, idle too, only with the hardening flags off (hardening flags on: %s)',
    (isOn) =>
      withHardeningFlags({
        isOn,
        run: async () => {
          await operatorQuery`
            UPDATE app.instagram_send_lanes SET state = 'stopped', stop_reason = 'too_fast',
              stop_until = now() - interval '5 minutes', stop_count = 1, wait_reason = 'stop'
            WHERE channel_account_id = ${account.channel_account_id} AND lane = 'broadcast'`;
          await service.repairLostTurns(context());
          expect(laneTickets.filter((ticket) => ticket.lane === 'broadcast')).toEqual(
            isOn ? [] : [expect.objectContaining({ lane: 'broadcast' })],
          );
          // The repair only re-adds the turn; the lane stays stopped until a test ends the stop.
          expect(await laneOf('broadcast')).toMatchObject({ state: 'stopped' });
        },
      }),
  );

  it('expires a waiting opening DM 7 days minus 30 minutes after its comment, expired also behind a stored plan_limit or plan_downgrade (change-flowdm-no-limits IS7), never twice (WC-15, AC-17.13)', async () => {
    const old = new Date(Date.now() - 7 * DAY);
    const opening = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'opening_message',
      message_number: null,
      lane: 'slow',
      channel: 'private_reply',
      status: 'waiting',
      reason: null,
      trigger_occurred_at: old,
    });
    const young = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'public_reply',
      message_number: null,
      lane: 'reply',
      channel: 'comment_reply',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
      trigger_occurred_at: new Date(Date.now() - 6 * DAY),
    });
    expect((await service.expireWaitingMessages(context())).done).toBe(1);
    expect(await messageOf(opening.public_id)).toMatchObject({
      status: 'expired',
      reason: 'expired',
    });
    expect(await messageOf(young.public_id)).toMatchObject({ status: 'waiting' });
    expect(recorded).toEqual([expect.objectContaining({ result: 'skipped', reason: 'expired' })]);
    expect((await service.expireWaitingMessages(context())).done).toBe(0);

    // Behind a `plan_limit` left from before the deploy: plain `expired` — the month limit is gone,
    // so `plan_limit` is never written as a reason (change-flowdm-no-limits IS7).
    await operatorQuery`
      UPDATE app.channel_accounts SET plan_stop_reason = 'plan_limit', plan_stopped_at = now()
      WHERE id = ${account.channel_account_id}`;
    const behindLimit = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'hide_comment',
      message_number: null,
      lane: 'reply',
      channel: 'comment_hide',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
      trigger_occurred_at: old,
    });
    expect((await service.expireWaitingMessages(context())).done).toBe(1);
    expect(await messageOf(behindLimit.public_id)).toMatchObject({
      status: 'expired',
      reason: 'expired',
    });

    // Behind a `plan_downgrade` left from before the deploy: plain `expired` too — the account cap is
    // gone, so `plan_downgrade` is never written as a reason (change-flowdm-no-limits IS7).
    await operatorQuery`
      UPDATE app.channel_accounts SET plan_stop_reason = 'plan_downgrade', plan_stopped_at = now()
      WHERE id = ${account.channel_account_id}`;
    const downgradeRun = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: (
        await insertContact({ organizationId: organization.id, instagramAccountId: account.id })
      ).id,
    });
    const behindDowngrade = await insertInstagramOutgoingMessage({
      run: downgradeRun,
      channelAccountId: account.channel_account_id,
      message_type: 'hide_comment',
      message_number: null,
      lane: 'reply',
      channel: 'comment_hide',
      is_counted_as_direct_message: false,
      status: 'waiting',
      reason: null,
      trigger_occurred_at: old,
    });
    expect((await service.expireWaitingMessages(context())).done).toBe(1);
    expect(await messageOf(behindDowngrade.public_id)).toMatchObject({
      status: 'expired',
      reason: 'expired',
    });
  });

  it('skips a waiting DM whose chat window closed and leaves an open one waiting (WC-17)', async () => {
    const closedContact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      last_direct_message_received_at: new Date(Date.now() - 2 * DAY),
    });
    const closedRun = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: closedContact.id,
    });
    const closed = await insertInstagramOutgoingMessage({
      run: closedRun,
      channelAccountId: account.channel_account_id,
      message_type: 'nudge',
      message_number: null,
      status: 'waiting',
      reason: null,
    });
    const open = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'waiting',
      reason: null,
    });
    expect((await service.skipClosedWindows(context())).done).toBe(1);
    expect(await messageOf(closed.public_id)).toMatchObject({
      status: 'skipped',
      reason: 'window_closed',
    });
    expect(await messageOf(open.public_id)).toMatchObject({ status: 'waiting' });
    expect((await service.skipClosedWindows(context())).done).toBe(0);
  });

  it('trims a "Reply like a person" automation to its limit of waiting replies, oldest first, hides kept (WC-18)', async () => {
    // The limit is 500 in the settings; a small one keeps the fixture short.
    const trimming = new InstagramSendingRepairService({
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
      messageService: new InstagramOutgoingMessageService({
        recordRunMessageResult: async (input) => {
          recorded.push(input);
        },
        recordBroadcastMessageResult: async () => undefined,
      }),
      gateService: { readGateOneCount: async () => 0 },
      addLaneTurns: async () => ({ added: 0 }),
      addFastMessages: async () => ({ added: 0 }),
      runInDatabaseSlot: (callback) => callback(),
      replyBacklogMax: 2,
    });
    await operatorQuery`
      UPDATE app.automations SET is_reply_like_person_enabled = true WHERE id = ${automation.id}`;
    const replies = [];
    for (let index = 0; index < 4; index += 1) {
      const contact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
      });
      const replyRun = await insertAutomationRun({
        organizationId: organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      replies.push(
        await insertInstagramOutgoingMessage({
          run: replyRun,
          channelAccountId: account.channel_account_id,
          message_type: 'public_reply',
          message_number: null,
          lane: 'reply',
          channel: 'comment_reply',
          is_counted_as_direct_message: false,
          status: 'waiting',
          reason: null,
          created_at: new Date(Date.now() - (10 - index) * MINUTE),
        }),
      );
    }
    const hide = await insertInstagramOutgoingMessage({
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
    await operatorQuery`
      INSERT INTO app.automation_reply_states (organization_id, automation_id, channel_account_id,
        waiting_count)
      VALUES (${organization.id}, ${automation.id}, ${account.channel_account_id}, 4)`;

    expect((await trimming.trimReplyBacklog(context())).done).toBe(2);
    for (const [index, reply] of replies.entries()) {
      expect(await messageOf(reply.public_id)).toMatchObject(
        index < 2 ? { status: 'skipped', reason: 'hour_limit' } : { status: 'waiting' },
      );
    }
    expect(await messageOf(hide.public_id)).toMatchObject({ status: 'waiting' });
    const [state] = await operatorQuery<{ waiting_count: number }[]>`
      SELECT waiting_count FROM app.automation_reply_states WHERE automation_id = ${automation.id}`;
    expect(state?.waiting_count).toBe(2);
    expect((await trimming.trimReplyBacklog(context())).done).toBe(0);
  });

  it('cancels the waiting messages made before a pause with Cancel, not the ones after (WC-19, AC-6.15)', async () => {
    const before = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      status: 'waiting',
      reason: null,
      created_at: new Date(Date.now() - 10 * MINUTE),
    });
    await operatorQuery`
      UPDATE app.automations SET status = 'paused', cancelled_before_at = now() - interval '5 minutes'
      WHERE id = ${automation.id}`;
    const after = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_number: 2,
      status: 'waiting',
      reason: null,
    });
    expect((await service.cancelPausedAutomationMessages(context())).done).toBe(1);
    expect(await messageOf(before.public_id)).toMatchObject({
      status: 'cancelled',
      reason: 'cancelled_by_owner',
    });
    expect(await messageOf(after.public_id)).toMatchObject({ status: 'waiting' });
    expect((await service.cancelPausedAutomationMessages(context())).done).toBe(0);
  });

  it('deletes minute counts over 2 hours old and keeps the rest (WC-20)', async () => {
    await operatorQuery`
      INSERT INTO app.instagram_send_minute_counts (organization_id, channel_account_id, count_group,
        minute_start, count)
      VALUES
        (${organization.id}, ${account.channel_account_id}, 'open', date_trunc('minute', now() - interval '3 hours'), 4),
        (${organization.id}, ${account.channel_account_id}, 'open', date_trunc('minute', now()), 2)`;
    expect((await service.keepSendCounts({ ...context(), isDailyCheck: true })).done).toBe(1);
    const [left] = await operatorQuery<{ total: number }[]>`
      SELECT count(*)::int AS total FROM app.instagram_send_minute_counts
      WHERE channel_account_id = ${account.channel_account_id}`;
    expect(left?.total).toBe(1);
    expect((await service.keepSendCounts({ ...context(), isDailyCheck: false })).done).toBe(0);
  });
});
