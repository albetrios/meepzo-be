import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pieces of 2 instead of 500, so three contacts span two pieces (WC-40).
vi.mock(
  '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.constants.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    BROADCAST_AUDIENCE_PIECE_SIZE: 2,
  }),
);

import type { ChannelSendingPort } from '@/domains/app/app.channel-ports.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import {
  type BroadcastAudienceTaskInput,
  broadcastAudienceJobId,
  broadcastAudienceTaskInputSchema,
} from '@/domains/app/sub-domains/broadcast/broadcast-recipient/queues/broadcast-audience.job.schema.js';
import { runBroadcastAudiencePiece } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/workers/broadcast-audience.processor.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOUR = 60 * 60 * 1000;

/**
 * The `broadcast-audience` task (routes-final § 7.C BCC9; WC-40, P214 — ROUTE row R46): piece after
 * piece, each committed alone, chained from the last contact of the one before; the lane woken
 * after each piece that made recipients; the "audience built" mark (7.A.10) set by the last piece
 * only; a replayed piece makes no second row; a stored copy of the conditions that no longer reads
 * cancels the broadcast `audience_invalid` (feat-audience BS4, BRC1, WC-1); with
 * `skip_in_automation` a contact holding an open run is made `skipped` · `in_automation` with no
 * message, for `now` and `scheduled` alike (feat-audience BR1, BRC2). Every unit runs in the
 * organization's job scope.
 */
describe('broadcast-audience task (database, AC-9.5)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  const port: ChannelSendingPort = {
    saveWaitingMessage: async () => ({
      messagePublicId: 'igm_000000000000000000001',
      status: 'waiting',
    }),
    cancelWaitingMessages: async () => 0,
    skipWaitingMessages: async () => 0,
    listContactMessages: async () => [],
    summarizeFailedMessages: async () => {
      throw new Error('not used');
    },
    retryFailedMessages: async () => {
      throw new Error('not used');
    },
  };

  /**
   * A `sending` broadcast of the account (a `now` one, or a `scheduled` one the start duty moved);
   * `skip_in_automation` left out takes the column default `true`.
   */
  async function insertSendingBroadcast({
    conditions = {
      op: 'and',
      items: [{ field: 'tags', match: 'any', values: ['lead'] }],
    },
    mode = 'now',
    skipInAutomation,
  }: {
    conditions?: SegmentConditions;
    mode?: 'now' | 'scheduled';
    skipInAutomation?: boolean;
  } = {}) {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: 'sending',
        mode,
        scheduled_at: mode === 'scheduled' ? new Date(Date.now() - 60_000) : null,
        conditions,
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: new Date(),
        ...(skipInAutomation === undefined ? {} : { skip_in_automation: skipInAutomation }),
      })
      .returning();
    return row!;
  }

  /** The broadcast's recipient rows as `contact id → status · reason`. */
  async function recipientsOf(broadcastId: number): Promise<Map<number, string>> {
    const rows = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcastId),
        ),
      );
    return new Map(rows.map((row) => [row.contact_id, `${row.status} · ${row.reason ?? '-'}`]));
  }

  /** Runs the first audience piece of `broadcastPublicId`; answers the lane wakes it made. */
  async function runFirstPiece({
    recipientService,
    broadcastPublicId,
  }: {
    recipientService: BroadcastRecipientService;
    broadcastPublicId: string;
  }): Promise<number[]> {
    const wakes: number[] = [];
    await runBroadcastAudiencePiece({
      recipientService,
      organizationPublicId: organization.public_id,
      taskInput: broadcastAudienceTaskInputSchema.parse({
        broadcastPublicId,
        channelAccountPublicId: account.public_id,
        pieceNumber: 1,
        afterContactPublicId: null,
      }),
      runInDatabaseSlot: (callback) => callback(),
      wakeSending: async (input) => {
        wakes.push(input.channelAccountId);
      },
      enqueuePiece: async () => undefined,
    });
    return wakes;
  }

  /** Two `lead` contacts whose chat is open — the first holds an open run, the second none. */
  async function leadsOneInRun(): Promise<{ inRun: number; free: number }> {
    const automation = await insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const lead = () =>
      insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: ['lead'],
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
    const inRun = await lead();
    const free = await lead();
    await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: inRun.id,
    });
    return { inRun: inRun.id, free: free.id };
  }

  /** A sending port that records whom each saved message is for. */
  function recordingPort(): { port: ChannelSendingPort; messageContactIds: number[] } {
    const messageContactIds: number[] = [];
    return {
      messageContactIds,
      port: {
        ...port,
        saveWaitingMessage: async (input) => {
          messageContactIds.push(input.contactId);
          return { messagePublicId: 'igm_000000000000000000001', status: 'waiting' };
        },
      },
    };
  }

  async function readBroadcast(broadcastId: number) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcastId));
    return row!;
  }

  it('builds the audience in chained pieces, wakes the lane after each, and marks it built on the last', async () => {
    for (let index = 0; index < 3; index += 1) {
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: ['lead'],
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
    }
    const broadcast = await insertSendingBroadcast();
    const recipientService = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
    const wakes: Array<{ channelAccountId: number; channelAccountPublicId: string }> = [];
    const jobIds: string[] = [];
    const marks: Array<Date | null> = [];

    let next: BroadcastAudienceTaskInput | null = broadcastAudienceTaskInputSchema.parse({
      broadcastPublicId: broadcast.public_id,
      channelAccountPublicId: account.public_id,
      pieceNumber: 1,
      afterContactPublicId: null,
    });
    while (next !== null) {
      const current: BroadcastAudienceTaskInput = next;
      next = null;
      await runBroadcastAudiencePiece({
        recipientService,
        organizationPublicId: organization.public_id,
        taskInput: current,
        runInDatabaseSlot: (callback) => callback(),
        wakeSending: async (input) => {
          wakes.push({
            channelAccountId: input.channelAccountId,
            channelAccountPublicId: input.channelAccountPublicId,
          });
        },
        enqueuePiece: async ({ taskInput }) => {
          jobIds.push(broadcastAudienceJobId(taskInput));
          next = broadcastAudienceTaskInputSchema.parse(taskInput);
        },
      });
      marks.push((await readBroadcast(broadcast.id)).audience_built_at);
    }

    expect(jobIds).toEqual([`bcaud-${broadcast.public_id}-2`]);
    // The first piece left the mark empty; the last one set it.
    expect(marks[0]).toBeNull();
    expect(marks[1]).toBeInstanceOf(Date);
    expect(wakes).toEqual([
      { channelAccountId: account.channel_account_id, channelAccountPublicId: account.public_id },
      { channelAccountId: account.channel_account_id, channelAccountPublicId: account.public_id },
    ]);
    const recipients = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcast.id),
        ),
      );
    expect(recipients).toHaveLength(3);
    expect((await readBroadcast(broadcast.id)).matched).toBe(3);

    // A replayed first piece makes no second row and wakes nothing.
    const replayWakes: number[] = [];
    await runBroadcastAudiencePiece({
      recipientService,
      organizationPublicId: organization.public_id,
      taskInput: broadcastAudienceTaskInputSchema.parse({
        broadcastPublicId: broadcast.public_id,
        channelAccountPublicId: account.public_id,
        pieceNumber: 1,
        afterContactPublicId: null,
      }),
      runInDatabaseSlot: (callback) => callback(),
      wakeSending: async (input) => {
        replayWakes.push(input.channelAccountId);
      },
      enqueuePiece: async () => undefined,
    });
    expect(replayWakes).toEqual([]);
    expect((await readBroadcast(broadcast.id)).matched).toBe(3);
  });

  it('cancels the broadcast audience_invalid when its stored conditions no longer read, adding nobody (WC-1)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
      last_direct_message_received_at: new Date(Date.now() - HOUR),
    });
    // A field this build no longer knows (a rollback): never read as "no condition" (BC5).
    const broadcast = await insertSendingBroadcast({
      conditions: {
        op: 'and',
        items: [{ field: 'zodiac', sign: 'leo' }],
      } as unknown as SegmentConditions,
    });
    const recipientService = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
    const wakes: number[] = [];
    const jobIds: string[] = [];

    await runBroadcastAudiencePiece({
      recipientService,
      organizationPublicId: organization.public_id,
      taskInput: broadcastAudienceTaskInputSchema.parse({
        broadcastPublicId: broadcast.public_id,
        channelAccountPublicId: account.public_id,
        pieceNumber: 1,
        afterContactPublicId: null,
      }),
      runInDatabaseSlot: (callback) => callback(),
      wakeSending: async (input) => {
        wakes.push(input.channelAccountId);
      },
      enqueuePiece: async ({ taskInput }) => {
        jobIds.push(broadcastAudienceJobId(taskInput));
      },
    });

    expect(await readBroadcast(broadcast.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'audience_invalid',
    });
    expect((await readBroadcast(broadcast.id)).cancelled_at).toBeInstanceOf(Date);
    expect(jobIds).toEqual([]);
    expect(wakes).toEqual([]);
    const recipients = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.contact_id, contact.id));
    expect(recipients).toEqual([]);
  });

  it('a now build with skip_in_automation skips her open run as in_automation, no message, counted in matched and skipped (feat-audience BR1)', async () => {
    const { inRun, free } = await leadsOneInRun();
    const broadcast = await insertSendingBroadcast();
    expect(broadcast.skip_in_automation).toBe(true);
    const { port: recording, messageContactIds } = recordingPort();
    const recipientService = new BroadcastRecipientService({
      sendingPorts: { instagram: recording },
    });

    const wakes = await runFirstPiece({ recipientService, broadcastPublicId: broadcast.public_id });

    expect(await recipientsOf(broadcast.id)).toEqual(
      new Map([
        [inRun, 'skipped · in_automation'],
        [free, 'waiting · -'],
      ]),
    );
    expect(messageContactIds).toEqual([free]);
    expect(await readBroadcast(broadcast.id)).toMatchObject({ matched: 2, skipped: 1 });
    // One waiting row was made, so the lane is woken.
    expect(wakes).toEqual([account.channel_account_id]);

    // A replayed piece adds nobody and moves no number (once per person, BR3).
    expect(
      await runFirstPiece({ recipientService, broadcastPublicId: broadcast.public_id }),
    ).toEqual([]);
    expect((await recipientsOf(broadcast.id)).size).toBe(2);
    expect(await readBroadcast(broadcast.id)).toMatchObject({ matched: 2, skipped: 1 });
  });

  it('a piece whose every contact is skipped in_automation wakes no lane (BR3)', async () => {
    const automation = await insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
      last_direct_message_received_at: new Date(Date.now() - HOUR),
    });
    await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
    });
    const broadcast = await insertSendingBroadcast({ skipInAutomation: true });
    const recipientService = new BroadcastRecipientService({ sendingPorts: { instagram: port } });

    expect(
      await runFirstPiece({ recipientService, broadcastPublicId: broadcast.public_id }),
    ).toEqual([]);
    expect(await recipientsOf(broadcast.id)).toEqual(
      new Map([[contact.id, 'skipped · in_automation']]),
    );
    expect(await readBroadcast(broadcast.id)).toMatchObject({ matched: 1, skipped: 1 });
    expect((await readBroadcast(broadcast.id)).audience_built_at).toBeInstanceOf(Date);
  });

  it('with skip_in_automation false she waits for her message as before (AU-D10)', async () => {
    const { inRun, free } = await leadsOneInRun();
    const broadcast = await insertSendingBroadcast({ skipInAutomation: false });
    const { port: recording, messageContactIds } = recordingPort();
    const recipientService = new BroadcastRecipientService({
      sendingPorts: { instagram: recording },
    });

    await runFirstPiece({ recipientService, broadcastPublicId: broadcast.public_id });

    expect(await recipientsOf(broadcast.id)).toEqual(
      new Map([
        [inRun, 'waiting · -'],
        [free, 'waiting · -'],
      ]),
    );
    expect([...messageContactIds].sort((left, right) => left - right)).toEqual(
      [inRun, free].sort((left, right) => left - right),
    );
    expect(await readBroadcast(broadcast.id)).toMatchObject({ matched: 2, skipped: 0 });
  });

  it('a scheduled build skips alike once the start duty moved it to sending (feat-audience BR1)', async () => {
    const { inRun, free } = await leadsOneInRun();
    const broadcast = await insertSendingBroadcast({ mode: 'scheduled', skipInAutomation: true });
    const recipientService = new BroadcastRecipientService({ sendingPorts: { instagram: port } });

    await runFirstPiece({ recipientService, broadcastPublicId: broadcast.public_id });

    expect(await recipientsOf(broadcast.id)).toEqual(
      new Map([
        [inRun, 'skipped · in_automation'],
        [free, 'waiting · -'],
      ]),
    );
    expect(await readBroadcast(broadcast.id)).toMatchObject({ matched: 2, skipped: 1 });
  });
});
