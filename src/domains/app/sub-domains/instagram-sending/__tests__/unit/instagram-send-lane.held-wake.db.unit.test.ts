import { ErrorCode, Job, Queue } from 'bullmq';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeWithHardeningFlags,
  setHardeningFlags,
} from '@/tests/helpers/hardening-flags.helper.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import {
  INSTAGRAM_SEND_FAST_QUEUE_NAME,
  closeInstagramSendFastQueue,
  enqueueInstagramSendFastMessage,
  instagramSendFastMessageJobId,
  promoteInstagramSendFastMessages,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import { FAST_LANE_SETTINGS } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MINUTE = 60_000;

type FastTicket = Parameters<typeof instagramSendFastMessageJobId>[0] & {
  organizationPublicId: string;
  channelAccountPublicId: string;
};

/**
 * "Wake a contact's held messages" (fix-instagram-automation-test-run SN7, SNC7 — ROUTE row R5):
 * her waiting fast messages' held tickets promoted (a real `delayed` job on the fast queue), a lost
 * one added under its id, only hers, then the account's lanes' turn tickets — and it never throws.
 * Every hardening flag off (its schema default) and on. Runs in the organization's job scope (`test:rls-role` safe).
 */
describe('InstagramSendLaneService.wakeContactHeldMessages (database)', () => {
  const service = new InstagramSendLaneService(
    new InstagramSendLaneRepository(),
    new InstagramSendStopRepository(),
  );
  let restoreFlags: () => void = () => undefined;
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;
  let automationId: number;

  async function contactNamed(username: string) {
    return insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username,
      last_direct_message_received_at: new Date(),
    });
  }

  async function waitingMessage({
    contactId,
    lane = 'fast',
    status = 'waiting',
    asks = 0,
    notBefore,
  }: {
    contactId: number;
    lane?: 'fast' | 'slow';
    status?: 'waiting' | 'sent';
    asks?: number;
    /** When it may go; the factory's default is now (due). */
    notBefore?: Date;
  }) {
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId,
      contactId,
      isOpenKeyLeftOut: true,
    });
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      lane,
      channel: lane === 'fast' ? 'direct' : 'private_reply',
      ...(lane === 'slow' ? { message_type: 'opening_message', message_number: null } : {}),
      status,
      reason: null,
      sent_at: status === 'sent' ? new Date() : null,
      asks,
      ...(notBefore === undefined ? {} : { not_before: notBefore }),
    });
  }

  function target(contactId: number) {
    return {
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      channelAccountPublicId: account.public_id,
      contactId,
    };
  }

  /** The account-wide wake's target: the account, no contact (fix-instagram-access-wake F3). */
  function accountTarget() {
    return {
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      channelAccountPublicId: account.public_id,
    };
  }

  /** A promote that records the tickets in the order read and promotes them all. */
  function recordingPromote(promoted: FastTicket[]) {
    return async (tickets: Parameters<typeof promoteInstagramSendFastMessages>[0]) => {
      promoted.push(...(tickets as unknown as readonly FastTicket[]));
      return { promoted: tickets.length, notPromoted: [] };
    };
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    automationId = (
      await insertAutomation({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        status: 'live',
      })
    ).id;
  });

  afterEach(() => {
    restoreFlags();
  });

  afterAll(async () => {
    await closeInstagramSendFastQueue();
  });

  it.each([false, true])(
    'tickets only her waiting fast messages (their asks in the id), adds only the ones not promoted, then the lanes’ turns (hardening flags on: %s)',
    async (isOn) => {
      restoreFlags = setHardeningFlags({ isOn });
      const riya = await contactNamed('riya.k');
      const other = await contactNamed('other');
      const first = await waitingMessage({ contactId: riya.id });
      const reopened = await waitingMessage({ contactId: riya.id, asks: 2 });
      await waitingMessage({ contactId: riya.id, lane: 'slow' });
      await waitingMessage({ contactId: riya.id, status: 'sent' });
      await waitingMessage({ contactId: other.id });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() + interval '5 minutes'
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
      const promoted: FastTicket[] = [];
      const added: FastTicket[] = [];
      const laneTurns: Array<{ lane: string; turnNumber: number }> = [];

      await service.wakeContactHeldMessages({
        ...target(riya.id),
        // The first is promoted (a `delayed` hold); the reopened one is not (lost or finished).
        promoteFastMessages: async (tickets) => {
          promoted.push(...(tickets as unknown as readonly FastTicket[]));
          const notPromoted = tickets.filter(
            (ticket) => ticket.instagramMessagePublicId === reopened.public_id,
          );
          return { promoted: tickets.length - notPromoted.length, notPromoted };
        },
        addFastMessages: async (tickets) => {
          added.push(...tickets);
          return { added: 0, present: tickets.length };
        },
        enqueueLaneTurn: async (ticket) => {
          laneTurns.push(ticket);
        },
      });

      const expectedIds = [`fast-${first.public_id}-0`, `fast-${reopened.public_id}-r2-0`].sort();
      expect(promoted.map((ticket) => instagramSendFastMessageJobId(ticket)).sort()).toEqual(
        expectedIds,
      );
      // Only the tickets it did not promote are looked up again by the add (Close review).
      expect(added.map((ticket) => instagramSendFastMessageJobId(ticket))).toEqual([
        `fast-${reopened.public_id}-r2-0`,
      ]);
      expect(added.every((ticket) => ticket.organizationPublicId === organization.public_id)).toBe(
        true,
      );
      expect(added.every((ticket) => ticket.channelAccountPublicId === account.public_id)).toBe(
        true,
      );
      const slow = (await readLaneRows(account.channel_account_id)).find(
        (lane) => lane.lane === 'slow',
      )!;
      expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
      // The sleeping slow lane is woken; the idle reply and broadcast lanes are marked due now (D18).
      expect(laneTurns).toEqual([
        expect.objectContaining({ lane: 'slow', turnNumber: 1, delayMilliseconds: 0 }),
        expect.objectContaining({ lane: 'reply', turnNumber: 1, delayMilliseconds: 0 }),
        expect.objectContaining({ lane: 'broadcast', turnNumber: 1, delayMilliseconds: 0 }),
      ]);
    },
  );

  it('promotes her real `delayed` fast ticket (a `conversation_taken` hold) to run now', async () => {
    const riya = await contactNamed('riya.k');
    const held = await waitingMessage({ contactId: riya.id });
    const ticket = {
      organizationPublicId: organization.public_id,
      channelAccountPublicId: account.public_id,
      instagramMessagePublicId: held.public_id,
      automationRunStartedAt: held.automation_run_started_at.toISOString(),
      tries: 0,
    };
    await enqueueInstagramSendFastMessage({ ...ticket, delayMilliseconds: 5 * MINUTE });
    const queue = new Queue(INSTAGRAM_SEND_FAST_QUEUE_NAME, {
      connection: getBullMQConnectionOptions(),
      prefix: getBullMQKeyPrefix(),
    });
    try {
      const jobId = instagramSendFastMessageJobId(ticket);
      expect(await (await queue.getJob(jobId))?.getState()).toBe('delayed');

      await service.wakeContactHeldMessages({
        ...target(riya.id),
        enqueueLaneTurn: async () => undefined,
      });

      // Only this test's own job is asserted: other suites can leave jobs on the shared test queue.
      const job = await queue.getJob(jobId);
      expect(await job?.getState()).toBe('waiting');
      expect((await queue.getDelayed()).map((delayed) => delayed.id)).not.toContain(jobId);
      await job?.remove();
    } finally {
      await queue.close();
    }
  });

  it.each([false, true])(
    'runs each database unit in the caller’s slot and every queue call outside it (hardening flags on: %s)',
    async (isOn) => {
      restoreFlags = setHardeningFlags({ isOn });
      const riya = await contactNamed('riya.k');
      await waitingMessage({ contactId: riya.id });
      let isInSlot = false;
      let slotUnits = 0;
      const queueCallsInSlot: string[] = [];

      await service.wakeContactHeldMessages({
        ...target(riya.id),
        runInDatabaseSlot: async (callback) => {
          slotUnits += 1;
          isInSlot = true;
          try {
            return await callback();
          } finally {
            isInSlot = false;
          }
        },
        promoteFastMessages: async (tickets) => {
          if (isInSlot) queueCallsInSlot.push('promote');
          return { promoted: 0, notPromoted: [...tickets] };
        },
        addFastMessages: async (tickets) => {
          if (isInSlot) queueCallsInSlot.push('add');
          return { added: tickets.length, present: 0 };
        },
        enqueueLaneTurn: async () => {
          if (isInSlot) queueCallsInSlot.push('lane turn');
        },
      });

      // Her held read, then the lanes' three units (idle lanes due, the wake, the read).
      expect(slotUnits).toBe(4);
      expect(queueCallsInSlot).toEqual([]);
    },
  );

  describeWithHardeningFlags({
    title: 'promoteInstagramSendFastMessages',
    body: () => {
      const tickets = () => [
        { instagramMessagePublicId: generatePublicId('instagramMessage'), tries: 0 },
        { instagramMessagePublicId: generatePublicId('instagramMessage'), tries: 0 },
      ];

      async function enqueueDelayed(ticket: { instagramMessagePublicId: string; tries: number }) {
        await enqueueInstagramSendFastMessage({
          organizationPublicId: organization.public_id,
          channelAccountPublicId: account.public_id,
          automationRunStartedAt: new Date().toISOString(),
          ...ticket,
          delayMilliseconds: 5 * MINUTE,
        });
      }

      async function removeJobs(list: ReturnType<typeof tickets>) {
        const queue = new Queue(INSTAGRAM_SEND_FAST_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        try {
          for (const ticket of list) {
            await (await queue.getJob(instagramSendFastMessageJobId(ticket)))?.remove();
          }
        } finally {
          await queue.close();
        }
      }

      // biome-ignore lint/suspicious/noDuplicateTestHooks: describeWithHardeningFlags declares this block's own describe; Biome cannot see it.
      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('promotes a delayed ticket and answers the one with no job as not promoted', async () => {
        const [held, lost] = tickets() as [
          ReturnType<typeof tickets>[0],
          ReturnType<typeof tickets>[0],
        ];
        await enqueueDelayed(held);

        const answer = await promoteInstagramSendFastMessages([held, lost]);

        expect(answer).toEqual({ promoted: 1, notPromoted: [lost] });
        await removeJobs([held, lost]);
      });

      it('answers a job that left `delayed` before the promote (BullMQ JobNotInState) as not promoted', async () => {
        const [held] = tickets() as [ReturnType<typeof tickets>[0]];
        await enqueueDelayed(held);
        vi.spyOn(Job.prototype, 'promote').mockRejectedValueOnce(
          Object.assign(new Error('Job x is not in the delayed state. promote'), {
            code: ErrorCode.JobNotInState,
          }),
        );

        expect(await promoteInstagramSendFastMessages([held])).toEqual({
          promoted: 0,
          notPromoted: [held],
        });
        await removeJobs([held]);
      });

      it('rethrows any other promote error (Close review: no bare catch)', async () => {
        const [held] = tickets() as [ReturnType<typeof tickets>[0]];
        await enqueueDelayed(held);
        const redisDown = new Error('redis down');
        vi.spyOn(Job.prototype, 'promote').mockRejectedValueOnce(redisDown);

        await expect(promoteInstagramSendFastMessages([held])).rejects.toBe(redisDown);
        await removeJobs([held]);
      });
    },
  });

  it.each([false, true])(
    'never throws: a failed promote, add or lane ticket is logged and the lanes are still woken (hardening flags on: %s)',
    async (isOn) => {
      restoreFlags = setHardeningFlags({ isOn });
      const riya = await contactNamed('riya.k');
      await waitingMessage({ contactId: riya.id });
      await operatorQuery`
        UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() + interval '5 minutes'
        WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
      const redisDown = new Error('redis down');

      await expect(
        service.wakeContactHeldMessages({
          ...target(riya.id),
          promoteFastMessages: async () => {
            throw redisDown;
          },
          addFastMessages: async () => {
            throw redisDown;
          },
          enqueueLaneTurn: async () => {
            throw redisDown;
          },
        }),
      ).resolves.toBeUndefined();
      expect(
        (await readLaneRows(account.channel_account_id)).find((lane) => lane.lane === 'slow'),
      ).toMatchObject({ state: 'ready', turn_number: '1' });
    },
  );

  /**
   * fix-instagram-access-wake F3: route 154's `on` answer that ends an `access_off` stop wakes the
   * account's due waiting fast messages — the same wake with no contact.
   */
  describe('account-wide (no contact) — fix-instagram-access-wake F3', () => {
    it.each([false, true])(
      'tickets the due waiting fast messages of every contact on the account, skipping slow, sent, later-dated and other-account ones, then the lanes’ turns (hardening flags on: %s)',
      async (isOn) => {
        restoreFlags = setHardeningFlags({ isOn });
        const riya = await contactNamed('riya.k');
        const sam = await contactNamed('sam.p');
        const riyaDue = await waitingMessage({ contactId: riya.id });
        const samDue = await waitingMessage({ contactId: sam.id, asks: 1 });
        await waitingMessage({ contactId: riya.id, lane: 'slow' });
        await waitingMessage({ contactId: sam.id, status: 'sent' });
        const later = await waitingMessage({ contactId: sam.id });
        await operatorQuery`
          UPDATE app.instagram_outgoing_messages SET not_before = now() + interval '10 minutes'
          WHERE id = ${later.id}`;
        // A due waiting fast message of another account of the same organization is not this account's.
        const otherAccount = await insertInstagramAccount({ organizationId: organization.id });
        const otherContact = await insertContact({
          organizationId: organization.id,
          instagramAccountId: otherAccount.id,
          username: 'other.account',
          last_direct_message_received_at: new Date(),
        });
        const otherAutomation = await insertAutomation({
          organizationId: organization.id,
          channelAccountId: otherAccount.channel_account_id,
          status: 'live',
        });
        await insertInstagramOutgoingMessage({
          run: await insertAutomationRun({
            organizationId: organization.id,
            automationId: otherAutomation.id,
            contactId: otherContact.id,
            isOpenKeyLeftOut: true,
          }),
          channelAccountId: otherAccount.channel_account_id,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
          reason: null,
          sent_at: null,
        });
        await operatorQuery`
          UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = now() + interval '5 minutes'
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
        const promoted: FastTicket[] = [];
        const added: FastTicket[] = [];
        const laneTurns: Array<{ lane: string; turnNumber: number }> = [];

        await service.wakeContactHeldMessages({
          ...accountTarget(),
          // Riya's is promoted (a `delayed` hold); Sam's is not (its ticket was dropped at the stop).
          promoteFastMessages: async (tickets) => {
            promoted.push(...(tickets as unknown as readonly FastTicket[]));
            const notPromoted = tickets.filter(
              (ticket) => ticket.instagramMessagePublicId === samDue.public_id,
            );
            return { promoted: tickets.length - notPromoted.length, notPromoted };
          },
          addFastMessages: async (tickets) => {
            added.push(...tickets);
            return { added: tickets.length, present: 0 };
          },
          enqueueLaneTurn: async (ticket) => {
            laneTurns.push(ticket);
          },
        });

        expect(promoted.map((ticket) => instagramSendFastMessageJobId(ticket)).sort()).toEqual(
          [`fast-${riyaDue.public_id}-0`, `fast-${samDue.public_id}-r1-0`].sort(),
        );
        expect(added.map((ticket) => instagramSendFastMessageJobId(ticket))).toEqual([
          `fast-${samDue.public_id}-r1-0`,
        ]);
        expect(
          promoted.every(
            (ticket) =>
              ticket.organizationPublicId === organization.public_id &&
              ticket.channelAccountPublicId === account.public_id,
          ),
        ).toBe(true);
        expect(laneTurns).toEqual([
          expect.objectContaining({ lane: 'slow', turnNumber: 1, delayMilliseconds: 0 }),
          expect.objectContaining({ lane: 'reply', turnNumber: 1, delayMilliseconds: 0 }),
          expect.objectContaining({ lane: 'broadcast', turnNumber: 1, delayMilliseconds: 0 }),
        ]);
      },
    );

    it.each([false, true])(
      'tickets at most FAST_LANE_SETTINGS.contactHeldWakeMax, oldest `not_before` first (hardening flags on: %s)',
      async (isOn) => {
        restoreFlags = setHardeningFlags({ isOn });
        const maximum = FAST_LANE_SETTINGS.contactHeldWakeMax;
        const total = maximum + 2;
        const now = Date.now();
        const inserted: Array<{ publicId: string; notBefore: number }> = [];
        // Inserted newest first, so the row order is not the `not_before` order.
        for (let index = 0; index < total; index += 1) {
          const contact = await contactNamed(`contact.${String(index)}`);
          const notBefore = now - (index + 1) * MINUTE;
          const message = await waitingMessage({
            contactId: contact.id,
            notBefore: new Date(notBefore),
          });
          inserted.push({ publicId: message.public_id, notBefore });
        }
        const promoted: FastTicket[] = [];

        await service.wakeContactHeldMessages({
          ...accountTarget(),
          promoteFastMessages: recordingPromote(promoted),
          addFastMessages: async () => ({ added: 0, present: 0 }),
          enqueueLaneTurn: async () => undefined,
        });

        const oldestFirst = [...inserted]
          .sort((left, right) => left.notBefore - right.notBefore)
          .slice(0, maximum)
          .map((message) => message.publicId);
        expect(promoted.map((ticket) => ticket.instagramMessagePublicId)).toEqual(oldestFirst);
      },
    );

    it.each([false, true])(
      'with a contact, still tickets her later-dated waiting fast message — the contact wake is unchanged (hardening flags on: %s)',
      async (isOn) => {
        restoreFlags = setHardeningFlags({ isOn });
        const riya = await contactNamed('riya.k');
        const later = await waitingMessage({
          contactId: riya.id,
          notBefore: new Date(Date.now() + 10 * MINUTE),
        });
        const promoted: FastTicket[] = [];

        await service.wakeContactHeldMessages({
          ...target(riya.id),
          promoteFastMessages: recordingPromote(promoted),
          addFastMessages: async () => ({ added: 0, present: 0 }),
          enqueueLaneTurn: async () => undefined,
        });

        expect(promoted.map((ticket) => instagramSendFastMessageJobId(ticket))).toEqual([
          `fast-${later.public_id}-0`,
        ]);
      },
    );
  });
});
