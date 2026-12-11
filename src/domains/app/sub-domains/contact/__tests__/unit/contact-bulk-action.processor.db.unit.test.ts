import { and, eq, sql } from 'drizzle-orm';
import { foldPendingTagCountDeltas } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Pieces of 2 instead of 500 (a delete's 100), so a handful of contacts spans several pieces (WC-36).
vi.mock('@/domains/app/sub-domains/contact/contact.constants.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CONTACT_BULK_ACTION_PIECE_SIZE: 2,
  CONTACT_BULK_DELETE_PIECE_SIZE: 2,
}));

import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import type { ContactFilterBody } from '@/domains/app/sub-domains/contact/contact.dto.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import { CONTACT_BULK_ACTION_MATCH_MAX_COUNT } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type {
  ContactBulkActionJobInput,
  ContactBulkActionOutput,
  ContactPauseStepInput,
  ContactTagChangeEvent,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  type ContactBulkActionTaskInput,
  contactBulkActionJobId,
  contactBulkActionTaskInputSchema,
} from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import { runContactBulkActionPiece } from '@/domains/app/sub-domains/contact/workers/contact-bulk-action.processor.js';
import {
  eraseContactRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getPostgresErrorCode } from '@/shared/utils/infrastructure/postgres-error.util.js';

/**
 * The bulk contact change (routes-final § 3.A CT7, CTC7; WC-36, P66 — ROUTE row R46): the
 * `contact-bulk-action` task works the selection in pieces, one commit each, chaining the next
 * piece; each contact changes as on route 20 (the tag count, one tag event, the pause steps) and a
 * re-run writes nothing twice. The stored filter is route 21's wire filter, re-read strictly in
 * each piece and built by the one condition language (feat-audience CB1, CBC1–CBC3): a piece acts on
 * exactly the filtered set, and a filter that no longer reads ends the row `failed`, touching nobody.
 * The `delete` kind (feat-audience CB5, CBC4, CBC5) chains its pieces — named ids included — and
 * erases exactly the ids its row snapshotted at the click, never re-running the filter (AU-D34).
 * Every statement runs in the job's organization scope, so the suite also holds under
 * `pnpm test:rls-role`.
 */
describe('contact-bulk-action task (database, AC-5.6)', () => {
  let organization: { id: number; public_id: string; type: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let service: ContactService;
  let events: ContactTagChangeEvent[];
  let pauses: ContactPauseStepInput[];
  /** The contacts the erasure step ran for, in order — each delete's erase body (AU-D34). */
  let erasedContactIds: number[];
  /** The jobs the bulk start queued (a delete's first piece). */
  let queued: ContactBulkActionJobInput[];

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    events = [];
    pauses = [];
    erasedContactIds = [];
    queued = [];
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
      resolveUserInternalIdByPublicId: async () => owner.id,
    } as unknown as OrganizationService;
    service = new ContactService(
      new ContactRepository(),
      organizationService,
      [
        async (input) => {
          erasedContactIds.push(input.contactId);
        },
      ],
      async () => null,
      {
        bulkActionQueue: {
          enqueueContactBulkAction: async (input) => {
            queued.push(input);
          },
          resumeContactBulkAction: async () => undefined,
        },
        tagEventRecorder: {
          recordContactTagEvents: async ({ events: recorded }) => {
            events.push(...recorded);
          },
        },
        pauseSteps: [
          async (input) => {
            pauses.push(input);
          },
        ],
        audienceFilter: new BroadcastSegmentConditionService(),
      },
    );
  });

  const resumeSweeps = env.RESUME_SWEEPS_ENABLED;
  afterEach(() => {
    env.RESUME_SWEEPS_ENABLED = resumeSweeps;
  });

  const slot = <T>(callback: () => Promise<T>) => callback();

  /** Runs the chain from `first` to its last piece, as the queue would; answers the jobs it added. */
  async function runChain(first: ContactBulkActionTaskInput): Promise<string[]> {
    const jobIds: string[] = [];
    let next: ContactBulkActionTaskInput | null = contactBulkActionTaskInputSchema.parse(first);
    while (next !== null) {
      const current: ContactBulkActionTaskInput = next;
      next = null;
      await runContactBulkActionPiece({
        contactService: service,
        organizationPublicId: organization.public_id,
        taskInput: current,
        runInDatabaseSlot: slot,
        enqueuePiece: async ({ taskInput }) => {
          jobIds.push(contactBulkActionJobId(taskInput));
          next = contactBulkActionTaskInputSchema.parse(JSON.parse(JSON.stringify(taskInput)));
        },
      });
    }
    return jobIds;
  }

  function firstPiece(overrides: Partial<ContactBulkActionTaskInput>): ContactBulkActionTaskInput {
    return {
      bulkActionToken: 'aaaaaaaabbbbbbbb',
      pieceNumber: 1,
      channelAccountPublicId: account.public_id,
      action: 'add_tag',
      tag: 'vip',
      contactPublicIds: null,
      filter: {},
      actorUserPublicId: '',
      afterContactPublicId: null,
      ...overrides,
    };
  }

  async function readTagCount(tag: string): Promise<number | undefined> {
    await foldPendingTagCountDeltas(organization.id);
    const [row] = await getOperatorDatabase()
      .select({ count: contact_tag_counts.contact_count })
      .from(contact_tag_counts)
      .where(
        and(
          eq(contact_tag_counts.organization_id, organization.id),
          eq(contact_tag_counts.channel_account_id, account.channel_account_id),
          eq(contact_tag_counts.tag, tag),
        ),
      );
    return row?.count;
  }

  it('adds a tag to every match of the filter in pieces, chaining each next piece; a re-run writes nothing twice', async () => {
    const leads = await Promise.all(
      Array.from({ length: 5 }, () =>
        insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          tags: ['lead'],
        }),
      ),
    );
    const other = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['other'],
    });

    const jobIds = await runChain(firstPiece({ filter: { tags: 'lead' } }));

    // 5 matches in pieces of 2: pieces 2 and 3 were chained (the third is the short, last one).
    expect(jobIds).toEqual(['contact-bulk-aaaaaaaabbbbbbbb-2', 'contact-bulk-aaaaaaaabbbbbbbb-3']);
    for (const lead of leads) {
      expect((await readContactRow(lead.id))?.tags).toEqual(['lead', 'vip']);
    }
    expect((await readContactRow(other.id))?.tags).toEqual(['other']);
    expect(await readTagCount('vip')).toBe(5);
    expect(events).toHaveLength(5);
    expect(events.every((event) => event.kind === 'added' && event.source === 'owner')).toBe(true);

    // A re-run (a replayed piece or the whole chain again) finds the tag in place.
    await runChain(firstPiece({ filter: { tags: 'lead' } }));
    expect(await readTagCount('vip')).toBe(5);
    expect(events).toHaveLength(5);
  });

  it('pauses the named contacts once, runs the pause steps, and resumes them (one piece for named ids)', async () => {
    const first = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const second = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const third = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const named = [first.public_id, second.public_id, third.public_id];

    const pausedJobs = await runChain(
      firstPiece({ action: 'pause_automations', tag: null, contactPublicIds: named, filter: null }),
    );
    // Named ids are at most 500 — one piece; with pieces of 2 here, the rest waits for the next press.
    expect(pausedJobs).toEqual([]);
    const paused = await Promise.all(
      [first, second, third].map((contact) => readContactRow(contact.id)),
    );
    expect(paused.filter((row) => row?.automations_off_at !== null)).toHaveLength(2);
    expect(pauses).toHaveLength(2);
    expect(pauses.every((input) => input.reason === 'contact_excluded')).toBe(true);

    await runChain(
      firstPiece({ action: 'pause_automations', tag: null, contactPublicIds: named, filter: null }),
    );
    expect(pauses).toHaveLength(2);

    await runChain(
      firstPiece({
        action: 'resume_automations',
        tag: null,
        contactPublicIds: named,
        filter: null,
      }),
    );
    expect((await readContactRow(first.id))?.automations_off_at).toBeNull();
    expect((await readContactRow(first.id))?.automations_off_by_user_id).toBeNull();
  });

  it('removes a tag and moves the count down; an account no longer found is an empty last piece', async () => {
    await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['vip'],
    });
    await getOperatorDatabase().insert(contact_tag_counts).values({
      organization_id: organization.id,
      channel_account_id: account.channel_account_id,
      tag: 'vip',
      contact_count: 1,
    });

    await runChain(firstPiece({ action: 'remove_tag' }));
    expect(await readTagCount('vip')).toBeUndefined();
    expect(events.map((event) => event.kind)).toEqual(['removed']);

    expect(
      await runChain(firstPiece({ channelAccountPublicId: 'cha_zzzzzzzzzzzzzzzzzzzzz' })),
    ).toEqual([]);
  });

  it('acts on exactly the filtered set: the flat filters AND the conditions tree (CB1)', async () => {
    const withEmail = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
      email: 'avery@example.com',
      email_collected_at: new Date(),
    });
    const withoutEmail = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
    });
    const otherWithEmail = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['other'],
      email: 'blake@example.com',
      email_collected_at: new Date(),
    });
    const filter: ContactFilterBody = {
      tags: 'lead',
      conditions: JSON.stringify({ op: 'and', items: [{ field: 'has_email', value: true }] }),
    };

    await runChain(firstPiece({ filter }));

    expect((await readContactRow(withEmail.id))?.tags).toEqual(['lead', 'vip']);
    expect((await readContactRow(withoutEmail.id))?.tags).toEqual(['lead']);
    expect((await readContactRow(otherWithEmail.id))?.tags).toEqual(['other']);
    expect(events).toHaveLength(1);
  });

  describe('the delete kind (feat-audience CB5, CBC4, CBC5)', () => {
    /** A click time after every fixture contact was made, so the whole selection is in it. */
    const afterEveryContact = () => new Date(Date.now() + 60_000).toISOString();

    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

    /** The condition tree "her chat window is open now" — time-relative (feat-audience R3). */
    const windowOpenFilter = (): ContactFilterBody => ({
      conditions: JSON.stringify({ op: 'and', items: [{ field: 'window_open', value: true }] }),
    });

    /** `count` contacts of the account, made one after another so their ids ascend. */
    async function insertContacts(
      count: number,
      overrides: Omit<
        Parameters<typeof insertContact>[0],
        'organizationId' | 'instagramAccountId'
      > = {},
    ) {
      const made = [];
      for (let index = 0; index < count; index += 1) {
        made.push(
          await insertContact({
            organizationId: organization.id,
            instagramAccountId: account.id,
            ...overrides,
          }),
        );
      }
      return made;
    }

    /** A running delete row under `token` holding `contactIds` as its snapshot (as the route writes). */
    async function insertDeletionRow({
      token,
      contactIds,
    }: {
      token: string;
      contactIds: number[] | null;
    }): Promise<void> {
      await getOperatorDatabase()
        .insert(contact_bulk_actions)
        .values({
          organization_id: organization.id,
          channel_account_id: account.channel_account_id,
          token,
          action: 'delete',
          tag: null,
          selection: { contactPublicIds: null, filter: {}, selectedAt: afterEveryContact() },
          selected_contact_ids: contactIds,
          actor_user_public_id: null,
        });
    }

    /** The delete's row as the operator reads it, its snapshot as numbers. */
    async function readDeletionRow() {
      const [row] = await getOperatorDatabase()
        .select()
        .from(contact_bulk_actions)
        .where(
          and(
            eq(contact_bulk_actions.organization_id, organization.id),
            eq(contact_bulk_actions.action, 'delete'),
          ),
        );
      return row === undefined
        ? undefined
        : { ...row, selected_contact_ids: row.selected_contact_ids?.map(Number) ?? null };
    }

    /** Moves her last DM — her chat window opens (within 24 h) or closes (older). */
    async function setLastDirectMessage({
      contactId,
      at,
    }: {
      contactId: number;
      at: Date;
    }): Promise<void> {
      await getOperatorDatabase()
        .update(contact_activities)
        .set({ last_direct_message_received_at: at })
        .where(
          and(
            eq(contact_activities.organization_id, organization.id),
            eq(contact_activities.contact_id, contactId),
          ),
        );
    }

    /** Starts a delete as the bulk-deletions route does; answers the answer and its first piece. */
    async function startDeletion(selection: {
      contactPublicIds: string[] | null;
      filter: ContactFilterBody | null;
    }): Promise<{ output: ContactBulkActionOutput; first: ContactBulkActionTaskInput }> {
      const output = await service.startBulkAction({
        caller: {
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
          userPublicId: '',
        },
        input: {
          channelAccountPublicId: account.public_id,
          action: 'delete',
          tag: null,
          ...selection,
        },
      });
      expect(queued).toHaveLength(1);
      const job = queued[0]!;
      return {
        output,
        first: contactBulkActionTaskInputSchema.parse({
          bulkActionToken: job.bulkActionToken,
          pieceNumber: 1,
          channelAccountPublicId: job.channelAccountPublicId,
          action: job.action,
          tag: job.tag,
          contactPublicIds: job.contactPublicIds,
          filter: job.filter,
          selectedAt: job.selectedAt,
          actorUserPublicId: job.actorUserPublicId,
          afterContactPublicId: null,
        }),
      };
    }

    /** Runs one piece; answers the next piece's input, or `null` after the last. */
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

    it('chains a delete in pieces — named ids included — and erases every contact of the selection', async () => {
      const named = [];
      for (let index = 0; index < 5; index += 1) {
        named.push(
          await insertContact({
            organizationId: organization.id,
            instagramAccountId: account.id,
            tags: ['lead'],
          }),
        );
      }
      const other = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: ['lead'],
      });
      // The row the bulk-deletions route writes: the named contacts as its snapshot (AU-D34).
      await insertDeletionRow({
        token: 'aaaaaaaabbbbbbbb',
        contactIds: named.map((contact) => contact.id),
      });

      const jobIds = await runChain(
        firstPiece({
          action: 'delete',
          tag: null,
          contactPublicIds: named.map((contact) => contact.public_id),
          filter: null,
          selectedAt: afterEveryContact(),
        }),
      );

      // 5 named ids in pieces of 2: unlike the tag and pause actions, a delete chains its ids.
      expect(jobIds).toEqual([
        'contact-bulk-aaaaaaaabbbbbbbb-2',
        'contact-bulk-aaaaaaaabbbbbbbb-3',
      ]);
      for (const contact of named) {
        expect(await readContactRow(contact.id)).toMatchObject({
          instagram_user_id: null,
          tags: [],
        });
        expect((await readContactRow(contact.id))?.deleted_at).toBeInstanceOf(Date);
      }
      expect(await readContactRow(other.id)).toMatchObject({ deleted_at: null, tags: ['lead'] });
      // An erase writes no tag event: the contact and her history go with her.
      expect(events).toEqual([]);
    });

    it('the job schema takes a delete only with no tag and with its click time', () => {
      const deletion = firstPiece({
        action: 'delete',
        tag: null,
        contactPublicIds: [generatePublicId('contact')],
        filter: null,
        selectedAt: '2026-12-09T08:44:08.123456Z',
      });

      expect(contactBulkActionTaskInputSchema.safeParse(deletion).success).toBe(true);
      expect(contactBulkActionTaskInputSchema.safeParse({ ...deletion, tag: 'vip' }).success).toBe(
        false,
      );
      expect(
        contactBulkActionTaskInputSchema.safeParse({ ...deletion, selectedAt: undefined }).success,
      ).toBe(false);
      expect(
        contactBulkActionTaskInputSchema.safeParse({ ...deletion, action: 'erase' }).success,
      ).toBe(false);
      // The tag and pause actions are read as before: no click time needed.
      expect(
        contactBulkActionTaskInputSchema.safeParse({
          ...deletion,
          action: 'add_tag',
          tag: 'vip',
          selectedAt: undefined,
        }).success,
      ).toBe(true);
    });

    it('the table takes a delete row without a tag and refuses one with a tag (the widened CHECKs)', async () => {
      const base = {
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        selection: { contactPublicIds: null, filter: {}, selectedAt: afterEveryContact() },
        actor_user_public_id: null,
      };
      const database = getOperatorDatabase();
      const insertCode = (values: { token: string; tag: string | null }) =>
        database
          .insert(contact_bulk_actions)
          .values({ ...base, action: 'delete', ...values })
          .then(
            () => null,
            (error: unknown) => getPostgresErrorCode(error) ?? 'error',
          );

      expect(await insertCode({ token: 'deleteone1', tag: null })).toBeNull();
      expect(await insertCode({ token: 'deletetwo2', tag: 'vip' })).toBe('23514');
    });

    it('erases exactly its snapshot: one who stops matching mid-chain is still erased once, one who starts matching is not (AU-D34)', async () => {
      const matched = await insertContacts(4, { last_direct_message_received_at: hoursAgo(1) });
      // Never wrote: her window is closed at the click.
      const outsider = (await insertContacts(1))[0]!;

      const { output, first } = await startDeletion({
        contactPublicIds: null,
        filter: windowOpenFilter(),
      });

      expect(output).toEqual({ action: 'delete', matched_count: 4, is_queued: true });
      expect((await readDeletionRow())?.selected_contact_ids).toEqual(
        matched.map((contact) => contact.id),
      );
      // Piece 1 erases the snapshot's first two.
      const second = await runPiece(first);
      expect(erasedContactIds).toEqual([matched[0]!.id, matched[1]!.id]);

      // Mid-chain: the last snapshot contact's window closes; the outsider writes (her window opens);
      // a newcomer arrives with an open window — the filter would now pick the two of them.
      await setLastDirectMessage({ contactId: matched[3]!.id, at: hoursAgo(30) });
      await setLastDirectMessage({ contactId: outsider.id, at: hoursAgo(1) });
      const newcomer = (
        await insertContacts(1, { last_direct_message_received_at: hoursAgo(1) })
      )[0]!;
      let next = second;
      while (next !== null) next = await runPiece(next);

      // Exactly the snapshot, each once, in id order — the filter was never run again.
      expect(erasedContactIds).toEqual(matched.map((contact) => contact.id));
      for (const contact of matched) {
        expect((await readContactRow(contact.id))?.deleted_at).toBeInstanceOf(Date);
      }
      expect(await readContactRow(outsider.id)).toMatchObject({ deleted_at: null });
      expect(await readContactRow(newcomer.id)).toMatchObject({ deleted_at: null });
      // The last piece ends the row done and clears its snapshot in the same statement.
      expect(await readDeletionRow()).toMatchObject({
        status: 'done',
        done_count: 4,
        cursor: matched[3]!.public_id,
        selected_contact_ids: null,
      });
      // A stray piece of the finished chain stops on the status check: nobody erased again.
      const erasedBeforeStray = erasedContactIds.length;
      expect(await runPiece(first)).toBeNull();
      expect(erasedContactIds).toHaveLength(erasedBeforeStray);
    });

    it('skips a snapshot contact someone else erased mid-chain, without error, and erases the rest (AU-D34)', async () => {
      const named = await insertContacts(4, { tags: ['lead'] });
      const { first } = await startDeletion({
        contactPublicIds: named.map((contact) => contact.public_id),
        filter: null,
      });
      const second = await runPiece(first);

      // Between pieces, a single delete (or the purge) erases the third.
      await eraseContactRow({
        organizationPublicId: organization.public_id,
        organizationId: organization.id,
        contactId: named[2]!.id,
      });
      const erasedElsewhere = await readContactRow(named[2]!.id);
      let next = second;
      while (next !== null) next = await runPiece(next);

      expect(erasedContactIds).toEqual([named[0]!.id, named[1]!.id, named[3]!.id]);
      expect(await readContactRow(named[2]!.id)).toEqual(erasedElsewhere);
      expect((await readContactRow(named[3]!.id))?.deleted_at).toBeInstanceOf(Date);
      // Her erase is not counted again; the cursor still moved past her.
      expect(await readDeletionRow()).toMatchObject({
        status: 'done',
        done_count: 3,
        cursor: named[3]!.public_id,
        selected_contact_ids: null,
      });
    });

    it("ends at its snapshot's end: matches that arrive mid-chain add no piece (AU-D34)", async () => {
      const leads = await insertContacts(3, { tags: ['lead'] });
      const { output, first } = await startDeletion({
        contactPublicIds: null,
        filter: { tags: 'lead' },
      });
      expect(output.matched_count).toBe(3);
      const second = await runPiece(first);
      expect(second).not.toBeNull();

      // Three more leads arrive — the filter would now match six.
      const arrivals = await insertContacts(3, { tags: ['lead'] });
      const jobIds = await runChain(second!);

      // The snapshot's third id is a short piece — the last: no piece is chained after it.
      expect(jobIds).toEqual([]);
      expect(erasedContactIds).toEqual(leads.map((contact) => contact.id));
      expect(await readDeletionRow()).toMatchObject({
        status: 'done',
        done_count: 3,
        cursor: leads[2]!.public_id,
      });
      for (const arrival of arrivals) {
        expect(await readContactRow(arrival.id)).toMatchObject({
          deleted_at: null,
          tags: ['lead'],
        });
      }
    });

    it.each([
      ['no row (a delete queued before its row)', null],
      ['a row without a snapshot (one in flight before migration 20261209170000)', 'row'],
    ] as const)(
      'erases nobody and chains nothing for a delete with %s (AU-D34)',
      async (_label, rowKind) => {
        const contact = (await insertContacts(1, { tags: ['lead'] }))[0]!;
        if (rowKind === 'row') {
          await insertDeletionRow({ token: 'aaaaaaaabbbbbbbb', contactIds: null });
        }

        const jobIds = await runChain(
          firstPiece({
            action: 'delete',
            tag: null,
            contactPublicIds: [contact.public_id],
            filter: null,
            selectedAt: afterEveryContact(),
          }),
        );

        expect(jobIds).toEqual([]);
        expect(erasedContactIds).toEqual([]);
        expect(await readContactRow(contact.id)).toMatchObject({
          deleted_at: null,
          tags: ['lead'],
        });
        if (rowKind === 'row') {
          expect(await readDeletionRow()).toMatchObject({ status: 'failed', done_count: 0 });
          expect((await readDeletionRow())?.finished_at).not.toBeNull();
        }
      },
    );

    it('the table keeps a snapshot only on a delete, of at most 100,000 ids (AU-D34)', async () => {
      const database = getOperatorDatabase();
      const insertCode = (values: {
        token: string;
        action: 'delete' | 'add_tag';
        tag: string | null;
        selectedContactIds: number[] | ReturnType<typeof sql>;
      }) =>
        database
          .insert(contact_bulk_actions)
          .values({
            organization_id: organization.id,
            channel_account_id: account.channel_account_id,
            token: values.token,
            action: values.action,
            tag: values.tag,
            selection: { contactPublicIds: null, filter: {} },
            selected_contact_ids: values.selectedContactIds,
            actor_user_public_id: null,
          })
          .then(
            () => null,
            (error: unknown) => getPostgresErrorCode(error) ?? 'error',
          );
      const idsOfCount = (count: number) =>
        sql`array_fill(1::bigint, ARRAY[${sql.raw(String(count))}])`;

      expect(
        await insertCode({
          token: 'snapshotatcap',
          action: 'delete',
          tag: null,
          selectedContactIds: idsOfCount(CONTACT_BULK_ACTION_MATCH_MAX_COUNT),
        }),
      ).toBeNull();
      expect(
        await insertCode({
          token: 'snapshotpastcap',
          action: 'delete',
          tag: null,
          selectedContactIds: idsOfCount(CONTACT_BULK_ACTION_MATCH_MAX_COUNT + 1),
        }),
      ).toBe('23514');
      expect(
        await insertCode({
          token: 'snapshottag',
          action: 'add_tag',
          tag: 'vip',
          selectedContactIds: [1],
        }),
      ).toBe('23514');
    });
  });

  describe('a stored filter that no longer reads (CBC3)', () => {
    const TOKEN = 'ccccccccdddddddd';

    /** The running action row a piece of `filter` works (the flag on, so the piece reads its row). */
    async function insertRunningAction(filter: Record<string, unknown>): Promise<void> {
      env.RESUME_SWEEPS_ENABLED = true;
      await getOperatorDatabase()
        .insert(contact_bulk_actions)
        .values({
          organization_id: organization.id,
          channel_account_id: account.channel_account_id,
          token: TOKEN,
          action: 'add_tag',
          tag: 'vip',
          selection: { contactPublicIds: null, filter: filter as ContactFilterBody },
          actor_user_public_id: null,
        });
    }

    async function readAction() {
      const [row] = await getOperatorDatabase()
        .select()
        .from(contact_bulk_actions)
        .where(eq(contact_bulk_actions.organization_id, organization.id));
      return row;
    }

    it.each([
      ['an unknown key', { tags: 'lead', no_such_filter: true }],
      ['an unknown condition field', { conditions: '{"op":"and","items":[{"field":"nope"}]}' }],
      ['a tree that is not JSON', { conditions: '{"op":' }],
    ])('ends the row failed on %s and touches nobody', async (_label, filter) => {
      const lead = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: ['lead'],
      });
      await insertRunningAction(filter);

      const jobIds = await runChain(firstPiece({ bulkActionToken: TOKEN, filter }));

      expect(jobIds).toEqual([]);
      expect((await readContactRow(lead.id))?.tags).toEqual(['lead']);
      expect(events).toEqual([]);
      expect(await readAction()).toMatchObject({ status: 'failed', done_count: 0 });
      expect((await readAction())?.finished_at).not.toBeNull();
    });

    it.each([
      ['the flat automation_id', (automationId: string) => ({ automation_id: automationId })],
      [
        "the tree's automation",
        (automationId: string) => ({
          conditions: JSON.stringify({
            op: 'and',
            items: [{ field: 'automation', automation_id: automationId, state: 'ran' }],
          }),
        }),
      ],
    ])('ends the row failed when %s is gone, touching nobody', async (_label, filterOf) => {
      const contact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
      });
      const filter = filterOf(generatePublicId('automation'));
      await insertRunningAction(filter);

      const jobIds = await runChain(firstPiece({ bulkActionToken: TOKEN, filter }));

      expect(jobIds).toEqual([]);
      expect((await readContactRow(contact.id))?.tags).toEqual([]);
      expect(events).toEqual([]);
      expect(await readAction()).toMatchObject({ status: 'failed', done_count: 0 });
    });
  });
});
