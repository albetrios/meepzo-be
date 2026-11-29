import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { and, eq, sql } from 'drizzle-orm';

// Pieces of 2 instead of 500, so a handful of contacts spans several pieces (WC-40).
vi.mock(
  '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.constants.js',
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    BROADCAST_AUDIENCE_PIECE_SIZE: 2,
  }),
);

import { env } from '@/shared/config/env.config.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import type { ChannelSendingPort } from '@/domains/app/app.channel-ports.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import type { BroadcastAudienceResumeQueuePort } from '@/domains/app/sub-domains/broadcast/broadcast.types.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import {
  type BroadcastAudienceTaskInput,
  broadcastAudienceCursorJobId,
  broadcastAudienceResumeJobKeys,
  broadcastAudienceTaskInputSchema,
} from '@/domains/app/sub-domains/broadcast/broadcast-recipient/queues/broadcast-audience.job.schema.js';
import { runBroadcastAudiencePiece } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/workers/broadcast-audience.processor.js';
import { runBroadcastAudienceResumeDuty } from '@/domains/app/sub-domains/broadcast/workers/broadcast-audience-resume.processor.js';
import { runBroadcastEndDuty } from '@/domains/app/sub-domains/broadcast/workers/broadcast-end.processor.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HOUR = 60 * 60 * 1000;

type ResumeInput = Parameters<BroadcastAudienceResumeQueuePort['resumeBroadcastAudience']>[0];

/**
 * The broadcast as its own outbox (fix-dm-engine-hardening R12, routes-final § 7 BC1, BC2, BC5,
 * WC-11; AC-8): each audience piece commits its recipients with `audience_cursor` /
 * `audience_piece_at`, the resume duty re-enqueues a build that stalled from that cursor (or from
 * the start when the first add was lost — whatever `RESUME_SWEEPS_ENABLED` says,
 * fix-instagram-automation-test-run SN5), a "chat opened" add and the end duty's `done` take
 * turns on the broadcast row, and both duties resolve the organization first. Every unit runs in
 * the organization's job scope, so the suite also holds under `pnpm test:rls-role`.
 */
describe('broadcast audience resume, add / done lock and organization first (database, AC-8)', () => {
  const enabled = env.RESUME_SWEEPS_ENABLED;
  let restoreFlags: () => void = () => undefined;
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let saveCalls: number;
  let failOnSaveCall: number | null;
  let recipientService: BroadcastRecipientService;
  let resumed: ResumeInput[];
  let notices: string[];

  const context = (): RepairDutyContext => ({ now: new Date(), isBudgetSpent: () => false });
  const slot = <T>(callback: () => Promise<T>) => callback();
  const resumeQueue: BroadcastAudienceResumeQueuePort = {
    resumeBroadcastAudience: async (input) => {
      resumed.push(input);
    },
  };

  const port: ChannelSendingPort = {
    saveWaitingMessage: async () => {
      saveCalls += 1;
      // A crash inside the piece, before its commit: the unit rolls back.
      if (saveCalls === failOnSaveCall) throw new Error('piece crashed mid-way');
      return { messagePublicId: generatePublicId('instagramMessage'), status: 'waiting' };
    },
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

  const endServices = () => ({
    recipientService,
    sendingPorts: { instagram: port },
    runInDatabaseSlot: slot,
    notifyDone: async (input: { dedupeKey: string }) => {
      notices.push(input.dedupeKey);
      return { createdCount: 1, failedCount: 0, deduplicated: false, recipientCount: 1 };
    },
  });

  beforeEach(async () => {
    env.RESUME_SWEEPS_ENABLED = true;
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    saveCalls = 0;
    failOnSaveCall = null;
    resumed = [];
    notices = [];
    recipientService = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
  });

  afterEach(() => {
    restoreFlags();
    restoreFlags = () => undefined;
    env.RESUME_SWEEPS_ENABLED = enabled;
  });

  /** `count` open-chat contacts tagged `lead`, one after another so the array is in id order. */
  async function leads(count: number): Promise<ContactFixtureRow[]> {
    const made: ContactFixtureRow[] = [];
    for (let index = 0; index < count; index += 1) {
      made.push(
        await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          tags: ['lead'],
          last_direct_message_received_at: new Date(Date.now() - HOUR),
        }),
      );
    }
    return made;
  }

  async function insertSendingBroadcast(values: Partial<typeof broadcasts.$inferInsert> = {}) {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: 'sending',
        mode: 'now',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: new Date(),
        ...values,
      })
      .returning();
    return row!;
  }

  async function readBroadcast(broadcastId: number) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcastId));
    return row!;
  }

  async function readRecipients(broadcastId: number) {
    return getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcastId),
        ),
      );
  }

  async function backdate({ broadcastId, minutes }: { broadcastId: number; minutes: number }) {
    await getOperatorDatabase().execute(sql`
      UPDATE app.broadcasts
      SET started_at = now() - make_interval(mins => ${minutes}),
          audience_piece_at = CASE WHEN audience_piece_at IS NULL THEN NULL
            ELSE now() - make_interval(mins => ${minutes}) END
      WHERE id = ${broadcastId}`);
  }

  /** Runs one audience piece; answers the next piece's input (or `null` after the last). */
  async function runPiece(
    taskInput: BroadcastAudienceTaskInput,
  ): Promise<BroadcastAudienceTaskInput | null> {
    let next: BroadcastAudienceTaskInput | null = null;
    await runBroadcastAudiencePiece({
      recipientService,
      organizationPublicId: organization.public_id,
      taskInput,
      runInDatabaseSlot: slot,
      wakeSending: async () => undefined,
      enqueuePiece: async ({ taskInput: added }) => {
        next = broadcastAudienceTaskInputSchema.parse(added);
      },
    });
    return next;
  }

  function pieceFrom({
    broadcastPublicId,
    afterContactPublicId,
  }: {
    broadcastPublicId: string;
    afterContactPublicId: string | null;
  }): BroadcastAudienceTaskInput {
    return broadcastAudienceTaskInputSchema.parse({
      broadcastPublicId,
      channelAccountPublicId: account.public_id,
      pieceNumber: 1,
      afterContactPublicId,
    });
  }

  it('commits each piece’s cursor with its recipients; a piece that fails mid-way resumes from the committed cursor without redoing done work (BC1, AC-8)', async () => {
    const contacts = await leads(5);
    const broadcast = await insertSendingBroadcast();
    const first = pieceFrom({ broadcastPublicId: broadcast.public_id, afterContactPublicId: null });

    const second = await runPiece(first);
    let row = await readBroadcast(broadcast.id);
    expect(row.audience_cursor).toBe(contacts[1]!.public_id);
    expect(row.audience_piece_at).toBeInstanceOf(Date);
    expect(row.matched).toBe(2);

    // Piece 2 crashes before its commit: recipients, numbers and cursor roll back together.
    failOnSaveCall = 4;
    await expect(runPiece(second!)).rejects.toThrow('piece crashed mid-way');
    row = await readBroadcast(broadcast.id);
    expect(row.audience_cursor).toBe(contacts[1]!.public_id);
    expect(await readRecipients(broadcast.id)).toHaveLength(2);

    // Fresh: left alone. Two minutes later: resumed from the committed cursor.
    await runBroadcastAudienceResumeDuty({
      context: context(),
      resumeQueue,
      runInDatabaseSlot: slot,
    });
    expect(resumed).toEqual([]);
    await backdate({ broadcastId: broadcast.id, minutes: 3 });
    const outcome = await runBroadcastAudienceResumeDuty({
      context: context(),
      resumeQueue,
      runInDatabaseSlot: slot,
    });
    expect(outcome).toEqual({ done: 1, backlog: 0 });
    expect(resumed).toEqual([
      expect.objectContaining({
        organizationPublicId: organization.public_id,
        broadcastPublicId: broadcast.public_id,
        channelAccountPublicId: account.public_id,
        afterContactPublicId: contacts[1]!.public_id,
      }),
    ]);

    // The resumed chain makes the three missing recipients only: saves 1–2 are never redone.
    failOnSaveCall = null;
    const savesBefore = saveCalls;
    let next: BroadcastAudienceTaskInput | null = pieceFrom({
      broadcastPublicId: broadcast.public_id,
      afterContactPublicId: resumed[0]!.afterContactPublicId,
    });
    while (next !== null) next = await runPiece(next);
    expect(saveCalls - savesBefore).toBe(3);
    row = await readBroadcast(broadcast.id);
    expect(row.matched).toBe(5);
    expect(row.audience_built_at).toBeInstanceOf(Date);
    expect(await readRecipients(broadcast.id)).toHaveLength(5);

    // Built: never resumed again, and a stale job of it changes nothing.
    await backdate({ broadcastId: broadcast.id, minutes: 10 });
    resumed = [];
    await runBroadcastAudienceResumeDuty({
      context: context(),
      resumeQueue,
      runInDatabaseSlot: slot,
    });
    expect(resumed).toEqual([]);
    expect(await runPiece(first)).toBeNull();
    expect((await readBroadcast(broadcast.id)).matched).toBe(5);
  });

  it('resumes a send-now whose first add was lost — from the start, once its start is 2 minutes old (F5)', async () => {
    await leads(1);
    const broadcast = await insertSendingBroadcast();
    await backdate({ broadcastId: broadcast.id, minutes: 3 });

    await runBroadcastAudienceResumeDuty({
      context: context(),
      resumeQueue,
      runInDatabaseSlot: slot,
    });

    expect(resumed).toEqual([
      expect.objectContaining({
        broadcastPublicId: broadcast.public_id,
        afterContactPublicId: null,
      }),
    ]);
  });

  it('keys the jobs by cursor and one resume per broadcast and round', () => {
    const resumedAt = new Date('2026-11-27T10:00:30Z');
    expect(
      broadcastAudienceCursorJobId({ broadcastPublicId: 'brc_x', afterContactPublicId: null }),
    ).toBe('bcaud-brc_x-start');
    expect(
      broadcastAudienceCursorJobId({ broadcastPublicId: 'brc_x', afterContactPublicId: 'con_y' }),
    ).toBe('bcaud-brc_x-con_y');
    expect(broadcastAudienceResumeJobKeys({ broadcastPublicId: 'brc_x', resumedAt })).toEqual({
      jobId: `bcaud-brc_x-resume-${String(Math.floor(resumedAt.getTime() / 60_000))}`,
      deduplicationId: 'bcaud-resume-brc_x',
    });
  });

  it('resolves the organization first: a suspended organization’s stalled broadcast is cancelled, not resumed, and the end duty settles it (BC5, K12)', async () => {
    const [contact] = await leads(1);
    const stalled = await insertSendingBroadcast();
    await backdate({ broadcastId: stalled.id, minutes: 3 });
    await getOperatorDatabase()
      .update(organizations)
      .set({ status: 'SUSPENDED' })
      .where(eq(organizations.id, organization.id));

    await runBroadcastAudienceResumeDuty({
      context: context(),
      resumeQueue,
      runInDatabaseSlot: slot,
    });

    expect(resumed).toEqual([]);
    const row = await readBroadcast(stalled.id);
    expect(row.status).toBe('cancelled');
    expect(row.cancel_reason).toBe('organization_off');

    // The end duty cancels the other active broadcasts too, and settles their waiting recipients.
    const waiting = await insertSendingBroadcast({ audience_built_at: new Date() });
    await getOperatorDatabase()
      .insert(broadcast_recipients)
      .values({
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        broadcast_id: waiting.id,
        contact_id: contact!.id,
        broadcast_started_at: sql`(SELECT COALESCE(started_at, created_at) FROM app.broadcasts WHERE id = ${waiting.id})`,
        status: 'waiting',
      });
    await runBroadcastEndDuty({ context: context(), services: endServices() });
    expect((await readBroadcast(waiting.id)).cancel_reason).toBe('organization_off');
    expect((await readRecipients(waiting.id)).map((recipient) => recipient.status)).toEqual([
      'skipped',
    ]);
    expect(notices).toEqual([]);
  });

  it('never ends a broadcast while someone is being added: the add holds it FOR SHARE, done waits FOR UPDATE and then sees her (BC2)', async () => {
    const [contact] = await leads(1);
    const broadcast = await insertSendingBroadcast({ audience_built_at: new Date() });
    let releaseAdd: () => void = () => undefined;
    const addHeld = new Promise<void>((resolve) => {
      releaseAdd = resolve;
    });
    let signalAdded: () => void = () => undefined;
    const added = new Promise<void>((resolve) => {
      signalAdded = resolve;
    });

    const adding = withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      callback: async (databaseHandle) => {
        const outcome = await recipientService.addChatOpenedRecipient({
          databaseHandle,
          organizationId: organization.id,
          broadcastId: broadcast.id,
          contactId: contact!.id,
        });
        signalAdded();
        await addHeld;
        return outcome;
      },
    });
    await added;

    let isEnded = false;
    const ending = runBroadcastEndDuty({ context: context(), services: endServices() }).then(
      (outcome) => {
        isEnded = true;
        return outcome;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    // `done` waits for the add's commit.
    expect(isEnded).toBe(false);

    releaseAdd();
    expect(await adding).toBe('created');
    await ending;

    expect((await readBroadcast(broadcast.id)).status).toBe('sending');
    expect((await readRecipients(broadcast.id)).map((recipient) => recipient.status)).toEqual([
      'waiting',
    ]);
    expect(notices).toEqual([]);
  });

  it('re-checks the end under the lock: a "when her chat opens" broadcast past its end adds nobody (BC2)', async () => {
    const [contact] = await leads(1);
    const broadcast = await insertSendingBroadcast({
      status: 'waiting_for_chats',
      mode: 'when_chat_opens',
      ends_at: new Date(Date.now() - 1000),
    });

    const outcome = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      callback: (databaseHandle) =>
        recipientService.addChatOpenedRecipient({
          databaseHandle,
          organizationId: organization.id,
          broadcastId: broadcast.id,
          contactId: contact!.id,
        }),
    });

    expect(outcome).toBe('unchanged');
    expect(await readRecipients(broadcast.id)).toEqual([]);
  });

  it.each([false, true])(
    'a lost first add is recovered by the duty after the same wait, the build then runs (every hardening flag on: %s, RESUME_SWEEPS_ENABLED included — SN5, D8)',
    async (isOn) => {
      restoreFlags = setHardeningFlags({ isOn });
      await leads(3);
      // Route 75's quiet add failed: `sending`, no piece, no recipient.
      const broadcast = await insertSendingBroadcast();

      // Fresh: left alone.
      await runBroadcastAudienceResumeDuty({
        context: context(),
        resumeQueue,
        runInDatabaseSlot: slot,
      });
      expect(resumed).toEqual([]);

      await backdate({ broadcastId: broadcast.id, minutes: 3 });
      expect(
        await runBroadcastAudienceResumeDuty({
          context: context(),
          resumeQueue,
          runInDatabaseSlot: slot,
        }),
      ).toEqual({ done: 1, backlog: 0 });
      expect(resumed).toEqual([
        expect.objectContaining({
          organizationPublicId: organization.public_id,
          broadcastPublicId: broadcast.public_id,
          channelAccountPublicId: account.public_id,
          afterContactPublicId: null,
        }),
      ]);

      // The re-added first piece builds the audience.
      let next: BroadcastAudienceTaskInput | null = pieceFrom({
        broadcastPublicId: broadcast.public_id,
        afterContactPublicId: resumed[0]!.afterContactPublicId,
      });
      while (next !== null) next = await runPiece(next);
      expect(await readRecipients(broadcast.id)).toHaveLength(3);
      expect((await readBroadcast(broadcast.id)).audience_built_at).toBeInstanceOf(Date);
    },
  );

  it('with RESUME_SWEEPS_ENABLED off: a suspended organization’s never-started broadcast is left as it is (the cancel stays behind the flag)', async () => {
    env.RESUME_SWEEPS_ENABLED = false;
    await leads(1);
    const broadcast = await insertSendingBroadcast();
    await backdate({ broadcastId: broadcast.id, minutes: 3 });
    await getOperatorDatabase()
      .update(organizations)
      .set({ status: 'SUSPENDED' })
      .where(eq(organizations.id, organization.id));

    expect(
      await runBroadcastAudienceResumeDuty({
        context: context(),
        resumeQueue,
        runInDatabaseSlot: slot,
      }),
    ).toEqual({ done: 0, backlog: 0 });
    expect(resumed).toEqual([]);
    expect((await readBroadcast(broadcast.id)).status).toBe('sending');
  });

  it('with RESUME_SWEEPS_ENABLED off: no cursor is written and a build stalled after its first piece is not resumed (the cursor resume stays behind the flag)', async () => {
    env.RESUME_SWEEPS_ENABLED = false;
    await leads(3);
    const broadcast = await insertSendingBroadcast();

    await runPiece(
      pieceFrom({ broadcastPublicId: broadcast.public_id, afterContactPublicId: null }),
    );
    await backdate({ broadcastId: broadcast.id, minutes: 3 });

    const row = await readBroadcast(broadcast.id);
    expect(row.audience_cursor).toBeNull();
    expect(row.audience_piece_at).toBeNull();
    expect(
      await runBroadcastAudienceResumeDuty({
        context: context(),
        resumeQueue,
        runInDatabaseSlot: slot,
      }),
    ).toEqual({ done: 0, backlog: 0 });
    expect(resumed).toEqual([]);
  });
});
