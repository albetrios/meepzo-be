import { and, eq } from 'drizzle-orm';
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
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import type { ContactFilterBody } from '@/domains/app/sub-domains/contact/contact.dto.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import type {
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
 * erases each contact created by the click.
 * Every statement runs in the job's organization scope, so the suite also holds under
 * `pnpm test:rls-role`.
 */
describe('contact-bulk-action task (database, AC-5.6)', () => {
  let organization: { id: number; public_id: string; type: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let service: ContactService;
  let events: ContactTagChangeEvent[];
  let pauses: ContactPauseStepInput[];

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    events = [];
    pauses = [];
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
      resolveUserInternalIdByPublicId: async () => owner.id,
    } as unknown as OrganizationService;
    service = new ContactService(
      new ContactRepository(),
      organizationService,
      [],
      async () => null,
      {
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
