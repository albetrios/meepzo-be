import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';

// Pieces of 2 instead of 500 (a delete's 100), so a handful of contacts spans several pieces (WC-36).
vi.mock('@/domains/app/sub-domains/contact/contact.constants.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CONTACT_BULK_ACTION_PIECE_SIZE: 2,
  CONTACT_BULK_DELETE_PIECE_SIZE: 2,
}));

import { env } from '@/shared/config/env.config.js';
import { CONTACT_BULK_DELETE_START_DEADLINE_SECONDS } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { organizations } from '@/domains/tenancy/sub-domains/organization/organization.schema.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import type { ContactFilterBody } from '@/domains/app/sub-domains/contact/contact.dto.js';
import type {
  ContactBulkActionJobInput,
  ContactBulkActionResumeInput,
  ContactTagChangeEvent,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { createWorkerContactBulkActionRepository } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.repository.js';
import { runOrganizationScopedWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  type ContactBulkActionTaskInput,
  contactBulkActionCursorJobId,
  contactBulkActionTaskInputSchema,
} from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import { runContactBulkActionPiece } from '@/domains/app/sub-domains/contact/workers/contact-bulk-action.processor.js';
import { runContactBulkActionResumeDuty } from '@/domains/app/sub-domains/contact/workers/contact-bulk-action-resume.processor.js';
import {
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getPostgresErrorCode } from '@/shared/utils/infrastructure/postgres-error.util.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The bulk action row and its resume (fix-dm-engine-hardening R11, routes-final § 4 CT1–CT2,
 * WC-12; AC-8): route 21 writes the row in its commit, each piece commits its contacts and the
 * row's cursor together, a piece that fails mid-way leaves the cursor where the last commit put it,
 * and the resume duty re-enqueues a stalled action from that cursor — the organization resolved
 * first (K12). A bulk delete always writes its row, holding its snapshot, whatever the flag
 * (feat-audience AU-D34). Every write runs in the job's organization scope, so the suite also holds
 * under `pnpm test:rls-role`.
 */
describe('contact bulk action row and resume (database, AC-8)', () => {
  const enabled = env.RESUME_SWEEPS_ENABLED;
  let owner: { id: number; public_id: string };
  let organization: { id: number; public_id: string; type: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let events: ContactTagChangeEvent[];
  let failOnEventCall: number | null;
  let eventCalls: number;
  /** The contacts the erasure step ran for (a delete's erase body), in order. */
  let erasedContactIds: number[];
  /** The contact whose erasure step throws — a delete piece crashing mid-way. */
  let failOnErasureOf: number | null;
  let queued: ContactBulkActionJobInput[];
  let resumed: ContactBulkActionResumeInput[];
  let service: ContactService;
  let organizationService: OrganizationService;

  const context = (): RepairDutyContext => ({ now: new Date(), isBudgetSpent: () => false });
  const slot = <T>(callback: () => Promise<T>) => callback();
  const queue = {
    enqueueContactBulkAction: async (input: ContactBulkActionJobInput) => {
      queued.push(input);
    },
    resumeContactBulkAction: async (input: ContactBulkActionResumeInput) => {
      resumed.push(input);
    },
  };

  beforeEach(async () => {
    env.RESUME_SWEEPS_ENABLED = true;
    await cleanupDatabase();
    const user = await createTestUser();
    owner = { id: user.id, public_id: user.public_id };
    organization = await createTestOrganization({ ownerUserId: user.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    events = [];
    failOnEventCall = null;
    eventCalls = 0;
    erasedContactIds = [];
    failOnErasureOf = null;
    queued = [];
    resumed = [];
    organizationService = {
      requireOrganizationByPublicId: async () => organization,
      resolveUserInternalIdByPublicId: async () => owner.id,
    } as unknown as OrganizationService;
    service = buildService(queue);
  });

  function buildService(bulkActionQueue: typeof queue): ContactService {
    const erasureSteps = [
      async ({ contactId }: { contactId: number }) => {
        // A crash in the middle of a delete piece: the unit rolls back, cursor included.
        if (contactId === failOnErasureOf) throw new Error('erase crashed mid-way');
        erasedContactIds.push(contactId);
      },
    ];
    return new ContactService(
      new ContactRepository(),
      organizationService,
      erasureSteps,
      async () => null,
      {
        tagEventRecorder: {
          recordContactTagEvents: async ({ events: recorded }) => {
            eventCalls += 1;
            // A crash between the piece's contacts and its commit: the unit rolls back.
            if (eventCalls === failOnEventCall) throw new Error('piece crashed mid-way');
            events.push(...recorded);
          },
        },
        bulkActionQueue,
        audienceFilter: new BroadcastSegmentConditionService(),
      },
    );
  }

  afterEach(() => {
    env.RESUME_SWEEPS_ENABLED = enabled;
  });

  /** Route 21's filter "tagged lead" as sent (the wire shape, stored verbatim — feat-audience CB1). */
  const leadFilter = (): ContactFilterBody => ({ tags: 'lead' });

  const caller = () => ({
    scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
    userPublicId: owner.public_id,
  });

  async function readActions() {
    return getOperatorDatabase()
      .select()
      .from(contact_bulk_actions)
      .where(eq(contact_bulk_actions.organization_id, organization.id));
  }

  async function backdateLastPiece(minutes: number): Promise<void> {
    await getOperatorDatabase().execute(sql`
      UPDATE app.contact_bulk_actions
      SET last_piece_at = now() - make_interval(mins => ${minutes})
      WHERE organization_id = ${organization.id}`);
  }

  /** Moves the action's start back by `seconds` — its last piece with it (none committed yet). */
  async function backdateStart(seconds: number): Promise<void> {
    await getOperatorDatabase().execute(sql`
      UPDATE app.contact_bulk_actions
      SET started_at = now() - make_interval(secs => ${seconds}),
        last_piece_at = now() - make_interval(secs => ${seconds})
      WHERE organization_id = ${organization.id}`);
  }

  /** The first piece's task input from what route 21 queued (as `app.tasks.ts` builds it). */
  function firstPieceOf(input: ContactBulkActionJobInput): ContactBulkActionTaskInput {
    return contactBulkActionTaskInputSchema.parse({
      bulkActionToken: input.bulkActionToken,
      pieceNumber: 1,
      channelAccountPublicId: input.channelAccountPublicId,
      action: input.action,
      tag: input.tag,
      contactPublicIds: input.contactPublicIds,
      filter: input.filter,
      ...(input.selectedAt === undefined ? {} : { selectedAt: input.selectedAt }),
      actorUserPublicId: input.actorUserPublicId,
      afterContactPublicId: null,
    });
  }

  /** Runs one piece; answers the next piece's input (or `null` after the last). */
  async function runPiece(
    taskInput: ContactBulkActionTaskInput,
  ): Promise<ContactBulkActionTaskInput | null> {
    let next: ContactBulkActionTaskInput | null = null;
    await runContactBulkActionPiece({
      contactService: service,
      organizationPublicId: organization.public_id,
      taskInput,
      runInDatabaseSlot: slot,
      enqueuePiece: async ({ taskInput: added }) => {
        next = contactBulkActionTaskInputSchema.parse(JSON.parse(JSON.stringify(added)));
      },
    });
    return next;
  }

  async function startTagAction(): Promise<ContactBulkActionTaskInput> {
    await service.startBulkAction({
      caller: caller(),
      input: {
        channelAccountPublicId: account.public_id,
        action: 'add_tag',
        tag: 'vip',
        contactPublicIds: null,
        filter: leadFilter(),
      },
    });
    expect(queued).toHaveLength(1);
    return firstPieceOf(queued[0]!);
  }

  /** `count` contacts tagged `lead`, made one after another so the array is in id order. */
  async function leads(count: number) {
    const made = [];
    for (let index = 0; index < count; index += 1) {
      made.push(
        await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          tags: ['lead'],
        }),
      );
    }
    return made;
  }

  it('route 21 writes the running row in its commit and queues the first piece under its token (CT1)', async () => {
    await leads(3);

    const first = await startTagAction();

    const [row] = await readActions();
    expect(row).toMatchObject({
      token: first.bulkActionToken,
      action: 'add_tag',
      tag: 'vip',
      status: 'running',
      cursor: null,
      done_count: 0,
      finished_at: null,
      actor_user_public_id: owner.public_id,
    });
    expect(row!.selection).toEqual({
      contactPublicIds: null,
      filter: { tags: 'lead' },
    });
    expect(contactBulkActionCursorJobId(first)).toBe(`contact-bulk-${first.bulkActionToken}-start`);
  });

  it('keeps the row when the first add fails: the route still answers queued (the row is the outbox)', async () => {
    await leads(1);
    service = buildService({
      ...queue,
      enqueueContactBulkAction: async () => {
        throw new Error('redis down');
      },
    });

    const result = await service.startBulkAction({
      caller: caller(),
      input: {
        channelAccountPublicId: account.public_id,
        action: 'add_tag',
        tag: 'vip',
        contactPublicIds: null,
        filter: leadFilter(),
      },
    });

    expect(result).toEqual({ action: 'add_tag', matched_count: 1, is_queued: true });
    expect((await readActions())[0]?.status).toBe('running');
  });

  it('commits each piece with the cursor; a piece that fails mid-way resumes from the committed cursor without redoing done work (AC-8)', async () => {
    const contacts = await leads(5);
    const first = await startTagAction();

    // Piece 1 commits two contacts and the cursor together.
    const second = await runPiece(first);
    let [row] = await readActions();
    expect(row).toMatchObject({ status: 'running', done_count: 2, cursor: contacts[1]!.public_id });
    expect(second?.afterContactPublicId).toBe(contacts[1]!.public_id);

    // Piece 2 crashes before its commit: contacts, events and cursor roll back together.
    failOnEventCall = 2;
    await expect(runPiece(second!)).rejects.toThrow('piece crashed mid-way');
    [row] = await readActions();
    expect(row).toMatchObject({ status: 'running', done_count: 2, cursor: contacts[1]!.public_id });
    expect((await readContactRow(contacts[2]!.id))?.tags).toEqual(['lead']);

    // Not yet stalled: the duty leaves a fresh action alone.
    await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot });
    expect(resumed).toEqual([]);

    // Two minutes later the duty re-enqueues it from the committed cursor.
    await backdateLastPiece(3);
    const outcome = await runContactBulkActionResumeDuty({
      context: context(),
      queue,
      runInDatabaseSlot: slot,
    });
    expect(outcome).toEqual({ done: 1, backlog: 0 });
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({
      organizationPublicId: organization.public_id,
      channelAccountPublicId: account.public_id,
      bulkActionToken: first.bulkActionToken,
      action: 'add_tag',
      tag: 'vip',
      afterContactPublicId: contacts[1]!.public_id,
      actorUserPublicId: owner.public_id,
    });

    // The resumed chain finishes; contacts 1–2 are never written again.
    const eventsBeforeResume = events.length;
    let next: ContactBulkActionTaskInput | null = contactBulkActionTaskInputSchema.parse({
      ...firstPieceOf(resumed[0]!),
      afterContactPublicId: resumed[0]!.afterContactPublicId,
    });
    while (next !== null) next = await runPiece(next);
    const resumedContactIds = events.slice(eventsBeforeResume).map((event) => event.contactId);
    expect(resumedContactIds.sort()).toEqual(
      contacts
        .slice(2)
        .map((contact) => contact.id)
        .sort(),
    );
    [row] = await readActions();
    expect(row).toMatchObject({ status: 'done', done_count: 5, cursor: contacts[4]!.public_id });
    expect(row!.finished_at).not.toBeNull();
    for (const contact of contacts) {
      expect((await readContactRow(contact.id))?.tags).toEqual(['lead', 'vip']);
    }

    // A finished action is never resumed, and a stale job of it changes nothing.
    await backdateLastPiece(10);
    resumed = [];
    await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot });
    expect(resumed).toEqual([]);
    const eventsAfter = events.length;
    expect(await runPiece(first)).toBeNull();
    expect(events.length).toBe(eventsAfter);
  });

  it('reads the cursor from the row: a repeated first piece after the row moved on starts at the row (no redo)', async () => {
    const contacts = await leads(4);
    const first = await startTagAction();
    await runPiece(first);
    const eventsBefore = events.length;

    // The same first job again (a stalled duplicate): it continues at the row's cursor.
    await runPiece(first);

    expect(events.slice(eventsBefore).map((event) => event.contactId)).toEqual([
      contacts[2]!.id,
      contacts[3]!.id,
    ]);
  });

  it('re-queues a stalled running delete with its kind and click time; the resumed chain erases the rest and ends the row done (feat-audience WC-4)', async () => {
    const contacts = await leads(5);
    await service.startBulkAction({
      caller: caller(),
      input: {
        channelAccountPublicId: account.public_id,
        action: 'delete',
        tag: null,
        contactPublicIds: null,
        filter: leadFilter(),
      },
    });
    expect(queued).toHaveLength(1);
    const first = firstPieceOf(queued[0]!);
    const [started] = await readActions();
    expect(started).toMatchObject({ action: 'delete', tag: null, status: 'running' });
    expect(started!.selection).toEqual({
      contactPublicIds: null,
      filter: { tags: 'lead' },
      selectedAt: queued[0]!.selectedAt,
    });

    // Piece 1 erases two contacts and commits the cursor; then the chain stalls.
    await runPiece(first);
    await backdateLastPiece(3);
    const outcome = await runContactBulkActionResumeDuty({
      context: context(),
      queue,
      runInDatabaseSlot: slot,
    });

    expect(outcome).toEqual({ done: 1, backlog: 0 });
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({
      bulkActionToken: first.bulkActionToken,
      action: 'delete',
      tag: null,
      selectedAt: queued[0]!.selectedAt,
      afterContactPublicId: contacts[1]!.public_id,
    });
    let next: ContactBulkActionTaskInput | null = contactBulkActionTaskInputSchema.parse({
      ...firstPieceOf(resumed[0]!),
      afterContactPublicId: resumed[0]!.afterContactPublicId,
    });
    while (next !== null) next = await runPiece(next);
    const [row] = await readActions();
    expect(row).toMatchObject({
      status: 'done',
      done_count: 5,
      cursor: contacts[4]!.public_id,
      selected_contact_ids: null,
    });
    for (const contact of contacts) {
      expect((await readContactRow(contact.id))?.deleted_at).toBeInstanceOf(Date);
    }
  });

  /** Starts a bulk delete of every lead (the route's filter), answering the route's answer. */
  function startLeadDeletion() {
    return service.startBulkAction({
      caller: caller(),
      input: {
        channelAccountPublicId: account.public_id,
        action: 'delete',
        tag: null,
        contactPublicIds: null,
        filter: leadFilter(),
      },
    });
  }

  it('a delete piece that fails mid-way rolls back with its cursor; the resumed chain and a stale retry erase each snapshot contact exactly once (AU-D34)', async () => {
    const contacts = await leads(5);
    await startLeadDeletion();
    const first = firstPieceOf(queued[0]!);
    const second = await runPiece(first);

    // Piece 2 erases contact 3, then crashes on contact 4: both, and the cursor, roll back.
    failOnErasureOf = contacts[3]!.id;
    await expect(runPiece(second!)).rejects.toThrow('erase crashed mid-way');
    failOnErasureOf = null;
    let [row] = await readActions();
    expect(row).toMatchObject({ status: 'running', done_count: 2, cursor: contacts[1]!.public_id });
    expect((await readContactRow(contacts[2]!.id))?.deleted_at).toBeNull();
    const stepsBeforeResume = erasedContactIds.length;

    // The duty re-adds it from the committed cursor; the resumed chain runs to the snapshot's end.
    await backdateLastPiece(3);
    await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot });
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({
      action: 'delete',
      afterContactPublicId: contacts[1]!.public_id,
    });
    let next: ContactBulkActionTaskInput | null = contactBulkActionTaskInputSchema.parse({
      ...firstPieceOf(resumed[0]!),
      afterContactPublicId: resumed[0]!.afterContactPublicId,
    });
    while (next !== null) next = await runPiece(next);
    // The crashed piece's own job, retried late, finds the row done and erases nobody.
    expect(await runPiece(second!)).toBeNull();

    // Neither skipped nor repeated: after the crash, exactly contacts 3–5, once each.
    expect(erasedContactIds.slice(stepsBeforeResume)).toEqual(
      contacts.slice(2).map((contact) => contact.id),
    );
    [row] = await readActions();
    expect(row).toMatchObject({ status: 'done', done_count: 5, cursor: contacts[4]!.public_id });
    for (const contact of contacts) {
      expect((await readContactRow(contact.id))?.deleted_at).toBeInstanceOf(Date);
    }
  });

  it('with RESUME_SWEEPS_ENABLED off a delete still writes its row with its snapshot, and its pieces erase from it (AU-D34)', async () => {
    env.RESUME_SWEEPS_ENABLED = false;
    const contacts = await leads(3);

    const result = await startLeadDeletion();

    expect(result).toEqual({ action: 'delete', matched_count: 3, is_queued: true });
    const [started] = await readActions();
    expect(started).toMatchObject({
      action: 'delete',
      status: 'running',
      token: queued[0]!.bulkActionToken,
    });
    expect(started!.selected_contact_ids?.map(Number)).toEqual(
      contacts.map((contact) => contact.id),
    );
    let next: ContactBulkActionTaskInput | null = firstPieceOf(queued[0]!);
    while (next !== null) next = await runPiece(next);
    expect(erasedContactIds).toEqual(contacts.map((contact) => contact.id));
    const [row] = await readActions();
    expect(row).toMatchObject({ status: 'done', done_count: 3, cursor: contacts[2]!.public_id });
    // The duty stays off with the flag.
    await backdateLastPiece(3);
    expect(
      await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot }),
    ).toEqual({ done: 0, backlog: 0 });
  });

  it('with RESUME_SWEEPS_ENABLED off a delete whose first piece cannot be queued ends its row failed and answers the error — nobody erased (AU-D34)', async () => {
    env.RESUME_SWEEPS_ENABLED = false;
    const contacts = await leads(1);
    service = buildService({
      ...queue,
      enqueueContactBulkAction: async () => {
        throw new Error('redis down');
      },
    });

    await expect(startLeadDeletion()).rejects.toThrow('redis down');

    const [row] = await readActions();
    expect(row).toMatchObject({
      action: 'delete',
      status: 'failed',
      done_count: 0,
      selected_contact_ids: null,
    });
    expect(row!.finished_at).not.toBeNull();
    expect((await readContactRow(contacts[0]!.id))?.deleted_at).toBeNull();
  });

  it('fails a delete that never started once it is past its start deadline: no piece queued, snapshot cleared, nobody erased — and a stray first piece erases nobody (AU-D34)', async () => {
    const contacts = await leads(3);
    await startLeadDeletion();
    // Its first piece was never taken (with the flag off its owner got the error and the failed
    // write failed too): the row is running, no cursor, nothing done.
    await backdateStart(CONTACT_BULK_DELETE_START_DEADLINE_SECONDS + 60);

    const outcome = await runContactBulkActionResumeDuty({
      context: context(),
      queue,
      runInDatabaseSlot: slot,
    });

    expect(outcome).toEqual({ done: 1, backlog: 0 });
    expect(resumed).toEqual([]);
    const [row] = await readActions();
    expect(row).toMatchObject({
      action: 'delete',
      status: 'failed',
      cursor: null,
      done_count: 0,
      selected_contact_ids: null,
    });
    expect(row!.finished_at).not.toBeNull();
    // The first piece's job, run late, finds the row failed and erases nobody.
    expect(await runPiece(firstPieceOf(queued[0]!))).toBeNull();
    expect(erasedContactIds).toEqual([]);
    for (const contact of contacts) {
      expect(await readContactRow(contact.id)).toMatchObject({ deleted_at: null, tags: ['lead'] });
    }
    // A failed row is never listed again.
    await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot });
    expect(resumed).toEqual([]);
  });

  it.each([
    ['never started, younger than its start deadline', 'unstarted'],
    ['started before its start deadline, one piece committed', 'started'],
  ] as const)('still re-queues a stalled delete %s (AU-D34)', async (_label, progress) => {
    const contacts = await leads(3);
    await startLeadDeletion();
    if (progress === 'started') await runPiece(firstPieceOf(queued[0]!));
    // Stalled past the 2-minute cutoff; begun either inside or well past the start deadline.
    await backdateStart(
      progress === 'unstarted' ? 3 * 60 : CONTACT_BULK_DELETE_START_DEADLINE_SECONDS + 60,
    );

    const outcome = await runContactBulkActionResumeDuty({
      context: context(),
      queue,
      runInDatabaseSlot: slot,
    });

    expect(outcome).toEqual({ done: 1, backlog: 0 });
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({
      action: 'delete',
      bulkActionToken: queued[0]!.bulkActionToken,
      afterContactPublicId: progress === 'unstarted' ? null : contacts[1]!.public_id,
    });
    const [row] = await readActions();
    expect(row).toMatchObject({ action: 'delete', status: 'running' });
    expect(row!.selected_contact_ids?.map(Number)).toEqual(contacts.map((contact) => contact.id));
  });

  it('keeps a delete running when its first piece commits before the duty fails it — the fail is guarded on nothing done (AU-D37)', async () => {
    const contacts = await leads(3);
    await startLeadDeletion();
    // The duty listed it as never started past its deadline; its first piece commits before the
    // duty's fail runs (the fail re-checks the row after the piece's lock is released).
    await runPiece(firstPieceOf(queued[0]!));
    await backdateStart(CONTACT_BULK_DELETE_START_DEADLINE_SECONDS + 60);
    const [beforeFail] = await readActions();

    const isFailed = await slot(() =>
      runOrganizationScopedWorkerJob({
        job: { organizationPublicId: organization.public_id },
        processor: (databaseHandle) =>
          createWorkerContactBulkActionRepository(databaseHandle).markFailed({
            organizationId: organization.id,
            bulkActionId: beforeFail!.id,
            requireNeverStarted: true,
          }),
      }),
    );

    expect(isFailed).toBe(false);
    const [row] = await readActions();
    expect(row).toMatchObject({ action: 'delete', status: 'running', finished_at: null });
    expect(row!.done_count).toBeGreaterThan(0);
    expect(row!.selected_contact_ids?.map(Number)).toEqual(contacts.map((contact) => contact.id));
  });

  it('resolves the organization first: a suspended organization’s stalled action is failed, not resumed (K12)', async () => {
    await leads(3);
    await startTagAction();
    await backdateLastPiece(3);
    await getOperatorDatabase()
      .update(organizations)
      .set({ status: 'SUSPENDED' })
      .where(eq(organizations.id, organization.id));

    const outcome = await runContactBulkActionResumeDuty({
      context: context(),
      queue,
      runInDatabaseSlot: slot,
    });

    expect(outcome.done).toBe(1);
    expect(resumed).toEqual([]);
    const [row] = await readActions();
    expect(row?.status).toBe('failed');
    expect(row?.finished_at).not.toBeNull();
  });

  it('with RESUME_SWEEPS_ENABLED off: no row is written and the duty does nothing (today’s behaviour)', async () => {
    env.RESUME_SWEEPS_ENABLED = false;
    await leads(2);

    await service.startBulkAction({
      caller: caller(),
      input: {
        channelAccountPublicId: account.public_id,
        action: 'add_tag',
        tag: 'vip',
        contactPublicIds: null,
        filter: leadFilter(),
      },
    });

    expect(await readActions()).toEqual([]);
    expect(queued[0]?.bulkActionToken).toBeUndefined();
    expect(
      await runContactBulkActionResumeDuty({ context: context(), queue, runInDatabaseSlot: slot }),
    ).toEqual({ done: 0, backlog: 0 });
  });

  it('holds the table’s rules: one row per token, a finished time exactly when not running, a tag only for the tag actions', async () => {
    const base = {
      organization_id: organization.id,
      channel_account_id: account.channel_account_id,
      selection: { contactPublicIds: null, filter: null },
    };
    const database = getOperatorDatabase();
    await database
      .insert(contact_bulk_actions)
      .values({ ...base, token: 'tokenone1', action: 'add_tag', tag: 'vip' });

    const failures = await Promise.all(
      [
        { ...base, token: 'tokenone1', action: 'add_tag' as const, tag: 'vip' },
        { ...base, token: 'tokentwo2', action: 'add_tag' as const, tag: null },
        { ...base, token: 'tokenthree', action: 'pause_automations' as const, tag: 'vip' },
        {
          ...base,
          token: 'tokenfour4',
          action: 'add_tag' as const,
          tag: 'vip',
          status: 'done' as const,
        },
        { ...base, token: 'NOT-A-TOKEN', action: 'add_tag' as const, tag: 'vip' },
      ].map((values) =>
        database
          .insert(contact_bulk_actions)
          .values(values)
          .then(
            () => null,
            (error: unknown) => getPostgresErrorCode(error) ?? 'error',
          ),
      ),
    );

    expect(failures).toEqual(['23505', '23514', '23514', '23514', '23514']);
  });
});
