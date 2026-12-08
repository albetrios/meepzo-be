import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import type { enqueueInstagramSendLaneTurn } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

type LaneTicket = Parameters<typeof enqueueInstagramSendLaneTurn>[0];

/**
 * "Mark an idle lane due" (fix-instagram-automation-test-run SN1, SNC1 — ROUTE row R4; D18, D19,
 * D28): an idle slow / reply lane (`ready` or `sleeping`, no next run, no stop — or, since
 * fix-slow-lane-held-wake P-D1, asleep on a message's time with a later next run) gets a new turn
 * now and its ticket for a message due now — a message dated later marks nothing; a lane with a
 * next run for its pacing (`box`, `gap`), a `working` and a `stopped` lane are never touched; it
 * never throws. And `wakeLaneTurns` marks an idle lane due now (D18). Every
 * case with the hardening flags at their schema default (off) and on. Runs in the organization's
 * job scope (`test:rls-role` safe).
 */
describe('InstagramSendLaneService idle-lane wake (database)', () => {
  const service = new InstagramSendLaneService(
    new InstagramSendLaneRepository(),
    new InstagramSendStopRepository(),
  );
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;

  function target(): {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    channelAccountPublicId: string;
  } {
    return {
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      channelAccountPublicId: account.public_id,
    };
  }

  async function laneOf(lane: string) {
    return (await readLaneRows(account.channel_account_id)).find((row) => row.lane === lane)!;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
  });

  describeWithHardeningFlags({
    title: 'idle-lane wake',
    body: () => {
      it('marks an idle `ready` slow lane due now for a message due now and tickets that turn at once', async () => {
        const tickets: LaneTicket[] = [];
        const before = Date.now();

        await service.markIdleLaneDue({
          ...target(),
          lane: 'slow',
          dueAt: new Date(before),
          enqueueLaneTurn: async (ticket) => {
            tickets.push(ticket);
          },
        });

        const slow = await laneOf('slow');
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(Math.abs(slow.next_run_at!.getTime() - before)).toBeLessThan(5 * SECOND);
        expect(tickets).toEqual([
          expect.objectContaining({
            organizationPublicId: organization.public_id,
            channelAccountPublicId: account.public_id,
            lane: 'slow',
            turnNumber: 1,
            delayMilliseconds: 0,
          }),
        ]);
        // The other lanes are not touched.
        expect(await laneOf('reply')).toMatchObject({
          state: 'ready',
          turn_number: '0',
          next_run_at: null,
        });
      });

      it('leaves the idle lane as it is for a message dated later (its turn or the repair takes it — Close review)', async () => {
        const tickets: LaneTicket[] = [];

        await service.markIdleLaneDue({
          ...target(),
          lane: 'slow',
          dueAt: new Date(Date.now() + 10 * MINUTE),
          enqueueLaneTurn: async (ticket) => {
            tickets.push(ticket);
          },
        });

        expect(await laneOf('slow')).toMatchObject({
          state: 'ready',
          turn_number: '0',
          next_run_at: null,
        });
        expect(tickets).toEqual([]);
      });

      it('a message dated later saved first, then a message due now: the lane is due now (Close review)', async () => {
        const tickets: LaneTicket[] = [];
        const record = async (ticket: LaneTicket) => {
          tickets.push(ticket);
        };

        // A list message with `wait_minutes > 0` is saved for the idle slow lane …
        await service.markIdleLaneDue({
          ...target(),
          lane: 'slow',
          dueAt: new Date(Date.now() + 30 * MINUTE),
          enqueueLaneTurn: record,
        });
        // … then a message due now on the same account.
        const now = Date.now();
        await service.markIdleLaneDue({
          ...target(),
          lane: 'slow',
          dueAt: new Date(now),
          enqueueLaneTurn: record,
        });

        const slow = await laneOf('slow');
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(slow.next_run_at!.getTime()).toBeLessThan(now + 5 * SECOND);
        expect(tickets).toEqual([
          expect.objectContaining({ lane: 'slow', turnNumber: 1, delayMilliseconds: 0 }),
        ]);
      });

      it('marks a reply lane left asleep with no next run by an empty turn due (never before now)', async () => {
        await operatorQuery`
          UPDATE app.instagram_send_lanes SET state = 'sleeping', next_run_at = NULL, turn_number = 4
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'reply'`;
        const tickets: LaneTicket[] = [];
        const before = Date.now();

        await service.markIdleLaneDue({
          ...target(),
          lane: 'reply',
          dueAt: new Date(before - MINUTE),
          enqueueLaneTurn: async (ticket) => {
            tickets.push(ticket);
          },
        });

        const reply = await laneOf('reply');
        expect(reply).toMatchObject({ state: 'ready', turn_number: '5' });
        expect(reply.next_run_at!.getTime()).toBeGreaterThanOrEqual(before - SECOND);
        expect(tickets).toEqual([
          expect.objectContaining({ lane: 'reply', turnNumber: 5, delayMilliseconds: 0 }),
        ]);
      });

      const untouched: Array<{
        name: string;
        set: (channelAccountId: number) => Promise<unknown>;
      }> = [
        {
          name: 'a lane sleeping on its next box',
          set: (channelAccountId) => operatorQuery`
            UPDATE app.instagram_send_lanes SET state = 'sleeping', wait_reason = 'box',
              next_run_at = now() + interval '20 seconds'
            WHERE channel_account_id = ${channelAccountId} AND lane = 'slow'`,
        },
        {
          name: 'a ready lane with its next run',
          set: (channelAccountId) => operatorQuery`
            UPDATE app.instagram_send_lanes SET next_run_at = now() + interval '20 seconds'
            WHERE channel_account_id = ${channelAccountId} AND lane = 'slow'`,
        },
        {
          name: 'a working lane',
          set: (channelAccountId) => operatorQuery`
            UPDATE app.instagram_send_lanes
            SET state = 'working', working_turn = 0, lease_until = now() + interval '1 minute'
            WHERE channel_account_id = ${channelAccountId} AND lane = 'slow'`,
        },
        {
          name: 'a stopped lane (an error stop)',
          set: (channelAccountId) => operatorQuery`
            UPDATE app.instagram_send_lanes
            SET state = 'stopped', stop_reason = 'too_fast', stop_until = now() + interval '15 minutes',
              wait_reason = 'stop'
            WHERE channel_account_id = ${channelAccountId} AND lane = 'slow'`,
        },
      ];

      it.each(untouched)('leaves $name as it is and adds no ticket', async ({ set }) => {
        await set(account.channel_account_id);
        const before = await laneOf('slow');
        const tickets: LaneTicket[] = [];

        await service.markIdleLaneDue({
          ...target(),
          lane: 'slow',
          dueAt: new Date(),
          enqueueLaneTurn: async (ticket) => {
            tickets.push(ticket);
          },
        });

        expect(await laneOf('slow')).toEqual(before);
        expect(tickets).toEqual([]);
      });

      it('never throws: a failed ticket add is logged, the lane stays due for the repair', async () => {
        await expect(
          service.markIdleLaneDue({
            ...target(),
            lane: 'slow',
            dueAt: new Date(),
            enqueueLaneTurn: async () => {
              throw new Error('redis down');
            },
          }),
        ).resolves.toBeUndefined();
        expect(await laneOf('slow')).toMatchObject({ state: 'ready', turn_number: '1' });
      });

      it('wakeLaneTurns marks every idle slow-queue lane due now and tickets it (D18); a waiting lane keeps its time', async () => {
        await operatorQuery`
          UPDATE app.instagram_send_lanes SET state = 'ready', next_run_at = now() + interval '30 seconds'
          WHERE channel_account_id = ${account.channel_account_id} AND lane = 'broadcast'`;
        const tickets: LaneTicket[] = [];

        await service.wakeLaneTurns({
          ...target(),
          enqueueLaneTurn: async (ticket) => {
            tickets.push(ticket);
          },
        });

        expect(await laneOf('slow')).toMatchObject({ state: 'ready', turn_number: '1' });
        expect(await laneOf('reply')).toMatchObject({ state: 'ready', turn_number: '1' });
        // A ready lane with its next run is not woken early (SN1's rule); its ticket is re-added.
        expect(await laneOf('broadcast')).toMatchObject({ state: 'ready', turn_number: '0' });
        // The fast lane has no turns of the slow queue.
        expect(await laneOf('fast')).toMatchObject({ state: 'ready', next_run_at: null });
        const byLane = Object.fromEntries(tickets.map((ticket) => [ticket.lane, ticket]));
        expect(Object.keys(byLane).sort()).toEqual(['broadcast', 'reply', 'slow']);
        expect(byLane.slow).toMatchObject({ turnNumber: 1, delayMilliseconds: 0 });
        expect(byLane.reply).toMatchObject({ turnNumber: 1, delayMilliseconds: 0 });
        expect(byLane.broadcast!.turnNumber).toBe(0);
        expect(byLane.broadcast!.delayMilliseconds).toBeGreaterThan(20 * SECOND);
      });
    },
  });
});
