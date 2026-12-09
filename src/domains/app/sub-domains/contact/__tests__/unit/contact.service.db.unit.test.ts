import { and, eq, sql } from 'drizzle-orm';
import { foldPendingTagCountDeltas } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import { CONTACT_INTERACTION_KIND } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type {
  ContactBulkActionInput,
  ContactBulkActionJobInput,
  ContactBulkActionPieceResult,
  ContactErasureStep,
  ContactProfileInput,
  ContactTagEventRecorder,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  eraseContactRow,
  insertContact,
  insertInstagramAccount,
  readAccountContactRows,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  getPostgresConstraintName,
  getPostgresErrorCode,
} from '@/shared/utils/infrastructure/postgres-error.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, waitForLockWait } from '@/tests/helpers/operator-database.js';
import { withHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The contact service against the database (routes-final § 3.A, 3.A.10; CT5, CT11, CT18; S5, S7): the worker
 * operations on an organization-scoped handle, exactly as event processing and the run engine call
 * them, and the erase with its registered steps in one transaction. Every statement runs inside the
 * organization's own context, so the suite also holds under `pnpm test:rls-role`.
 */

type TestOrganization = { id: number; public_id: string; type: string };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

describe('ContactService (database)', () => {
  let organization: TestOrganization;
  let account: { id: number; public_id: string; channel_account_id: number };
  let erasureSteps: ContactErasureStep[];
  let queued: ContactBulkActionJobInput[];
  let service: ContactService;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    erasureSteps = [];
    queued = [];
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
      resolveUserInternalIdByPublicId: async () => null,
      resolveUserPublicIdsByInternalIds: async () => new Map(),
    } as unknown as OrganizationService;
    service = new ContactService(
      new ContactRepository(),
      organizationService,
      erasureSteps,
      async () => null,
      {
        bulkActionQueue: {
          enqueueContactBulkAction: async (input) => {
            queued.push(input);
          },
          resumeContactBulkAction: async () => undefined,
        },
        audienceFilter: new BroadcastSegmentConditionService(),
      },
    );
  });

  /** Runs `callback` with the organization's job-shaped handle, as a worker job would. */
  function inJob<T>(callback: (databaseHandle: WorkerDatabaseHandle) => Promise<T>): Promise<T> {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback,
    });
  }

  const scope = () => PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id });

  function interact(
    overrides: Partial<{
      channelAccountId: number;
      instagramUserId: string;
      username: string | null;
      occurredAt: Date;
      interactionKind: (typeof CONTACT_INTERACTION_KIND)[keyof typeof CONTACT_INTERACTION_KIND];
    }> = {},
  ) {
    return inJob((databaseHandle) =>
      service.recordContactInteraction({
        databaseHandle,
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
        instagramUserId: '17841455500000001',
        username: 'jordan.lee',
        occurredAt: minutesAgo(10),
        interactionKind: CONTACT_INTERACTION_KIND.COMMENT,
        ...overrides,
      }),
    );
  }

  describe('recordContactInteraction', () => {
    it('creates a contact from its first event: first seen = last message = the event time (CT10)', async () => {
      const occurredAt = minutesAgo(30);

      const { contact, isNewContact } = await interact({ occurredAt });

      expect(isNewContact).toBe(true);
      expect(contact).toMatchObject({
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        channel: 'instagram',
        instagram_user_id: '17841455500000001',
        username: 'jordan.lee',
        tags: [],
        deleted_at: null,
        last_direct_message_received_at: null,
      });
      expect(contact.public_id).toMatch(/^con_[a-z0-9]{21}$/);
      expect(contact.first_seen_at.getTime()).toBe(occurredAt.getTime());
      expect(contact.last_message_received_at.getTime()).toBe(occurredAt.getTime());
    });

    it('touches the live contact on a later event: username kept unless given, times only forward', async () => {
      const firstAt = minutesAgo(30);
      const laterAt = minutesAgo(5);
      const lateArrivalAt = minutesAgo(60);
      const first = await interact({ occurredAt: firstAt });
      const later = await interact({ occurredAt: laterAt, username: null });
      const lateArrival = await interact({
        occurredAt: lateArrivalAt,
        username: 'jordan.renamed',
      });

      expect(later.isNewContact).toBe(false);
      expect(later.contact.id).toBe(first.contact.id);
      expect(later.contact.username).toBe('jordan.lee');
      expect(later.contact.last_message_received_at.getTime()).toBe(laterAt.getTime());
      expect(lateArrival.isNewContact).toBe(false);
      expect(lateArrival.contact.username).toBe('jordan.renamed');
      // An older event never moves the last message back, nor the first-seen time.
      expect(lateArrival.contact.last_message_received_at.getTime()).toBe(laterAt.getTime());
      expect(lateArrival.contact.first_seen_at.getTime()).toBe(firstAt.getTime());
    });

    it('moves last_direct_message_received_at on a DM, story reply or button click — never on a comment', async () => {
      const comment = await interact({ occurredAt: minutesAgo(40) });
      expect(comment.contact.last_direct_message_received_at).toBeNull();

      let lastDirectMessageAt = new Date(0);
      for (const [index, interactionKind] of [
        CONTACT_INTERACTION_KIND.DIRECT_MESSAGE,
        CONTACT_INTERACTION_KIND.STORY_REPLY,
        CONTACT_INTERACTION_KIND.BUTTON_CLICK,
      ].entries()) {
        lastDirectMessageAt = minutesAgo(30 - index * 10);
        const { contact } = await interact({ occurredAt: lastDirectMessageAt, interactionKind });
        expect(contact.last_direct_message_received_at?.getTime()).toBe(
          lastDirectMessageAt.getTime(),
        );
      }
      const laterCommentAt = minutesAgo(1);
      const laterComment = await interact({ occurredAt: laterCommentAt });
      expect(laterComment.contact.last_direct_message_received_at?.getTime()).toBe(
        lastDirectMessageAt.getTime(),
      );
      expect(laterComment.contact.last_message_received_at.getTime()).toBe(
        laterCommentAt.getTime(),
      );
    });

    it('keys a contact per channel account: the same person on two accounts is two contacts (CT18)', async () => {
      const revoked = await insertInstagramAccount({
        organizationId: organization.id,
        connectionStatus: 'revoked',
      });
      const onFirst = await interact();
      const onSecond = await interact({ channelAccountId: revoked.channel_account_id });

      expect(onSecond.isNewContact).toBe(true);
      expect(onSecond.contact.id).not.toBe(onFirst.contact.id);
      expect(
        await readAccountContactRows({
          organizationId: organization.id,
          instagramAccountId: account.id,
        }),
      ).toHaveLength(1);
    });

    it('starts a fresh contact after an erase (CT9, AC-4.13)', async () => {
      const original = await interact();
      await service.deleteContact({ scope: scope(), contactPublicId: original.contact.public_id });

      const fresh = await interact({ occurredAt: minutesAgo(1) });

      expect(fresh.isNewContact).toBe(true);
      expect(fresh.contact.id).not.toBe(original.contact.id);
      expect((await readContactRow(original.contact.id))?.instagram_user_id).toBeNull();
    });

    it('refuses an Instagram user id that is not digits (a caller bug)', async () => {
      await expect(interact({ instagramUserId: 'abc' })).rejects.toThrow(/digits only/);
    });
  });

  it("counts a new contact once on the account's day — the same person again adds nothing (AN1, WC-4)", async () => {
    const countingService = new ContactService(
      new ContactRepository(),
      {
        requireOrganizationByPublicId: async () => organization,
        resolveUserInternalIdByPublicId: async () => null,
        resolveUserPublicIdsByInternalIds: async () => new Map(),
      } as unknown as OrganizationService,
      [],
      async () => null,
      { dayCounts: addAnalyticsDayCounts },
    );
    const record = () =>
      inJob((databaseHandle) =>
        countingService.recordContactInteraction({
          databaseHandle,
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          instagramUserId: '17841455500000077',
          username: 'counted.once',
          occurredAt: minutesAgo(1),
          interactionKind: CONTACT_INTERACTION_KIND.COMMENT,
        }),
      );
    expect((await record()).isNewContact).toBe(true);
    expect((await record()).isNewContact).toBe(false);
    const counted = await getOperatorDatabase().execute(sql`
      SELECT coalesce(sum(new_contacts), 0)::int AS new_contacts
      FROM app.instagram_analytics_day_counts
      WHERE organization_id = ${organization.id} AND channel_account_id = ${account.channel_account_id}`);
    const rows = (
      Array.isArray(counted) ? counted : (counted as { rows: unknown[] }).rows
    ) as Array<{
      new_contacts: number;
    }>;
    expect(rows[0]?.new_contacts).toBe(1);
  });

  describe('the other worker operations (2.10)', () => {
    async function liveContact() {
      return (await interact()).contact;
    }

    it('recordContactProfile sets only the fields given; a follow answer stamps its check time', async () => {
      const contact = await liveContact();
      const checkedAt = minutesAgo(2);

      const updated = await inJob((databaseHandle) =>
        service.recordContactProfile({
          databaseHandle,
          organizationId: organization.id,
          contactId: contact.id,
          profile: {
            username: null,
            fullName: '  Jordan Lee ',
            profilePictureUrl: 'http://insecure.example.com/p.jpg',
            followersCount: 812,
            isFollowingAccount: false,
          },
          checkedAt,
        }),
      );

      expect(updated).toMatchObject({
        username: 'jordan.lee',
        full_name: 'Jordan Lee',
        profile_picture_url: null,
        followers_count: 812,
        is_following_account: false,
      });
      expect(updated?.follow_checked_at?.getTime()).toBe(checkedAt.getTime());
    });

    it('recordContactProfile saves whether the account follows her, and never blanks it when Meta says nothing (feat-audience CT11)', async () => {
      const contact = await liveContact();
      const save = (profile: ContactProfileInput) =>
        inJob((databaseHandle) =>
          service.recordContactProfile({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
            profile,
            checkedAt: minutesAgo(1),
          }),
        );

      // Never read: null, as every contact from before the field.
      expect((await readContactRow(contact.id))?.is_followed_by_account).toBeNull();
      expect((await save({ isFollowedByAccount: true }))?.is_followed_by_account).toBe(true);
      // A later read where Meta said nothing about it — absent, or not a boolean — keeps the answer.
      expect(await save({ followersCount: 90 })).toMatchObject({
        followers_count: 90,
        is_followed_by_account: true,
      });
      expect(
        (await save({ isFollowedByAccount: null as unknown as boolean }))?.is_followed_by_account,
      ).toBe(true);
      expect(
        (await save({ isFollowedByAccount: 'false' as unknown as boolean }))
          ?.is_followed_by_account,
      ).toBe(true);
      // `false` is an answer: it replaces `true`.
      expect((await save({ isFollowedByAccount: false }))?.is_followed_by_account).toBe(false);
      expect((await readContactRow(contact.id))?.is_followed_by_account).toBe(false);
    });

    it('the erase clears is_followed_by_account, and the rebuilt chk_contacts_erased refuses an erased contact that keeps it (feat-audience CT12)', async () => {
      const contact = await liveContact();
      await inJob((databaseHandle) =>
        service.recordContactProfile({
          databaseHandle,
          organizationId: organization.id,
          contactId: contact.id,
          profile: { isFollowedByAccount: true },
          checkedAt: minutesAgo(1),
        }),
      );

      await service.deleteContact({ scope: scope(), contactPublicId: contact.public_id });

      const erased = await readContactRow(contact.id);
      expect(erased?.deleted_at).toBeInstanceOf(Date);
      expect(erased?.is_followed_by_account).toBeNull();
      let error: unknown;
      try {
        await getOperatorDatabase()
          .update(contacts)
          .set({ is_followed_by_account: true })
          .where(eq(contacts.id, contact.id));
      } catch (caught) {
        error = caught;
      }
      expect(getPostgresErrorCode(error)).toBe('23514');
      expect(getPostgresConstraintName(error)).toBe('chk_contacts_erased');
    });

    it('recordContactEmail saves a valid email lower-cased and answers invalid otherwise', async () => {
      const contact = await liveContact();
      const record = (email: string) =>
        inJob((databaseHandle) =>
          service.recordContactEmail({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
            email,
            collectedAt: minutesAgo(1),
          }),
        );

      expect(await record('not an email')).toEqual({ outcome: 'invalid' });
      const saved = await record(' Jordan.Lee@Example.com ');
      expect(saved?.outcome).toBe('saved');
      expect(saved?.outcome === 'saved' && saved.contact.email).toBe('jordan.lee@example.com');
      expect(saved?.outcome === 'saved' && saved.contact.email_collected_at).toBeInstanceOf(Date);
    });

    it('recordContactPhone normalises a valid phone and answers invalid otherwise', async () => {
      const contact = await liveContact();
      const record = (phone: string) =>
        inJob((databaseHandle) =>
          service.recordContactPhone({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
            phone,
            collectedAt: minutesAgo(1),
          }),
        );

      expect(await record('12345')).toEqual({ outcome: 'invalid' });
      const saved = await record('+1 (555) 010-0123');
      expect(saved?.outcome === 'saved' && saved.contact.phone).toBe('+15550100123');
    });

    it('addContactTags appends the new tags in order and stops at 50 without failing', async () => {
      const contact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: Array.from({ length: 48 }, (_, index) => `held${index}`),
      });

      const updated = await inJob((databaseHandle) =>
        service.addContactTags({
          databaseHandle,
          organizationId: organization.id,
          contactId: contact.id,
          tags: ['held0', 'Spring, sale', 'giveaway', 'dropped'],
        }),
      );

      expect(updated?.tags).toHaveLength(50);
      expect(updated?.tags.slice(-2)).toEqual(['Spring  sale', 'giveaway']);
    });

    it("addContactTags waits for the owner's tag change and keeps it — never writes a stale array (B-03)", async () => {
      const contact = await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        tags: ['A'],
      });
      const recordContactTagEvents = vi.fn<ContactTagEventRecorder['recordContactTagEvents']>(
        async () => undefined,
      );
      const taggingService = new ContactService(
        new ContactRepository(),
        {} as OrganizationService,
        [],
        async () => null,
        { tagEventRecorder: { recordContactTagEvents } },
      );
      let allowOwnerCommit: () => void = () => undefined;
      const ownerMayCommit = new Promise<void>((resolve) => {
        allowOwnerCommit = resolve;
      });
      let ownerHoldsLock: () => void = () => undefined;
      const ownerLocked = new Promise<void>((resolve) => {
        ownerHoldsLock = resolve;
      });

      // Route 20's unit: the contact `FOR NO KEY UPDATE`, then `B` added, its commit held.
      const ownerUnit = withAppDatabaseContext({
        scope: scope(),
        callback: async () => {
          const repository = new ContactRepository();
          const locked = await repository.lockLiveByPublicId({
            organizationId: organization.id,
            contactPublicId: contact.public_id,
            strength: 'no key update',
          });
          await repository.updateOwnerFields({
            organizationId: organization.id,
            contactId: contact.id,
            values: { tags: [...(locked?.tags ?? []), 'B'] },
          });
          ownerHoldsLock();
          await ownerMayCommit;
        },
      });
      await Promise.race([ownerLocked, ownerUnit]);

      // The run's tag step meanwhile: it must wait on her row, then see `B`.
      const tagStep = inJob((databaseHandle) =>
        taggingService.addContactTags({
          databaseHandle,
          organizationId: organization.id,
          contactId: contact.id,
          tags: ['C'],
        }),
      );
      try {
        await waitForLockWait({
          tableName: 'contacts',
          failureMessage: "the tag step never waited on the owner's lock",
        });
      } finally {
        // Released on every path, so a failed wait never leaves her row locked for the clean-up.
        allowOwnerCommit();
      }
      await ownerUnit;
      const updated = await tagStep;

      expect(updated?.tags).toEqual(['A', 'B', 'C']);
      expect((await readContactRow(contact.id))?.tags).toEqual(['A', 'B', 'C']);
      const events = recordContactTagEvents.mock.calls.flatMap(([input]) => input.events);
      expect(events.map(({ tag, kind }) => ({ tag, kind }))).toEqual([{ tag: 'C', kind: 'added' }]);
    });

    it('recordContactMessageSent moves last_message_sent_at forward only', async () => {
      const contact = await liveContact();
      const send = (sentAt: Date) =>
        inJob((databaseHandle) =>
          service.recordContactMessageSent({
            databaseHandle,
            organizationId: organization.id,
            contactId: contact.id,
            sentAt,
          }),
        );

      const newer = minutesAgo(1);
      await send(newer);
      const afterOlder = await send(minutesAgo(20));

      expect(afterOlder?.last_message_sent_at?.getTime()).toBe(newer.getTime());
    });

    it('every operation answers null for an erased contact, and changes nothing (CT2, CT9)', async () => {
      const contact = await liveContact();
      await service.deleteContact({ scope: scope(), contactPublicId: contact.public_id });
      const key = { organizationId: organization.id, contactId: contact.id };

      const answers = await inJob(async (databaseHandle) => [
        await service.findLiveContact({ databaseHandle, ...key }),
        await service.lockLiveContact({ databaseHandle, ...key }),
        await service.recordContactProfile({
          databaseHandle,
          ...key,
          profile: { fullName: 'Back Again' },
          checkedAt: new Date(),
        }),
        await service.recordContactEmail({
          databaseHandle,
          ...key,
          email: 'back@example.com',
          collectedAt: new Date(),
        }),
        await service.recordContactPhone({
          databaseHandle,
          ...key,
          phone: '+15550100123',
          collectedAt: new Date(),
        }),
        await service.addContactTags({ databaseHandle, ...key, tags: ['vip'] }),
        await service.recordContactMessageSent({ databaseHandle, ...key, sentAt: new Date() }),
      ]);

      expect(answers).toEqual([null, null, null, null, null, null, null]);
      expect(await readContactRow(contact.id)).toMatchObject({
        full_name: null,
        email: null,
        phone: null,
        tags: [],
      });
    });
  });

  describe('deleteContact (route 10, CT7, CT8)', () => {
    it('runs every registered erasure step with the contact, in order, before anonymising it', async () => {
      const contact = (await interact()).contact;
      const calls: string[] = [];
      erasureSteps.push(
        async (input) => {
          calls.push('first');
          expect(input).toEqual({
            organizationId: organization.id,
            contactId: contact.id,
            instagramUserId: '17841455500000001',
          });
          // The row is still live while the steps run.
          expect((await readContactRow(contact.id))?.deleted_at).toBeNull();
        },
        async () => {
          calls.push('second');
        },
      );

      const result = await service.deleteContact({
        scope: scope(),
        contactPublicId: contact.public_id,
      });

      expect(result).toEqual({ contactPublicId: contact.public_id });
      expect(calls).toEqual(['first', 'second']);
      expect((await readContactRow(contact.id))?.deleted_at).toBeInstanceOf(Date);
    });

    it('rolls the whole erase back when a step fails — the contact stays as it was', async () => {
      const contact = (await interact()).contact;
      const failingStep = vi.fn(async () => {
        throw new Error('step failed');
      });
      erasureSteps.push(failingStep);

      await expect(
        service.deleteContact({ scope: scope(), contactPublicId: contact.public_id }),
      ).rejects.toThrow('step failed');

      expect(await readContactRow(contact.id)).toMatchObject({
        deleted_at: null,
        instagram_user_id: '17841455500000001',
        username: 'jordan.lee',
      });
    });

    it('erases through the one erase body the bulk delete shares (feat-audience CTC16, CB3)', async () => {
      const contact = (await interact()).contact;
      const eraseSpy = vi.spyOn(
        service as unknown as { eraseLockedContact: (input: unknown) => Promise<unknown> },
        'eraseLockedContact',
      );

      await service.deleteContact({ scope: scope(), contactPublicId: contact.public_id });

      expect(eraseSpy).toHaveBeenCalledTimes(1);
      expect(eraseSpy).toHaveBeenCalledWith({
        organizationId: organization.id,
        contact: expect.objectContaining({ id: contact.id }),
      });
    });
  });

  describe("the owner's routes and the activity row (R10, S5, S7)", () => {
    const caller = () => ({ scope: scope(), userPublicId: '' });

    async function tagCounts() {
      await foldPendingTagCountDeltas(organization.id);
      return service.listContactTags({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        limit: 1000,
      });
    }

    it('keeps the account tag counts in the tag commit: route 20, the tag step and the erase', async () => {
      const jordan = (await interact()).contact;
      const avery = (await interact({ instagramUserId: '17841455500000002' })).contact;

      await service.updateContact({
        caller: caller(),
        contactPublicId: jordan.public_id,
        input: {
          note: undefined,
          addTags: ['vip', 'lead'],
          removeTags: [],
          isAutomationsPaused: undefined,
          expectedUpdatedAt: undefined,
        },
      });
      await inJob((databaseHandle) =>
        service.addContactTags({
          databaseHandle,
          organizationId: organization.id,
          contactId: avery.id,
          tags: ['vip'],
        }),
      );
      expect(await tagCounts()).toEqual([
        { tag: 'vip', contact_count: 2 },
        { tag: 'lead', contact_count: 1 },
      ]);

      await service.updateContact({
        caller: caller(),
        contactPublicId: jordan.public_id,
        input: {
          note: undefined,
          addTags: [],
          removeTags: ['lead'],
          isAutomationsPaused: undefined,
          expectedUpdatedAt: undefined,
        },
      });
      await service.deleteContact({ scope: scope(), contactPublicId: avery.public_id });

      expect(await tagCounts()).toEqual([{ tag: 'vip', contact_count: 1 }]);
    });

    it('opens one contact with her note and pause, and the erase clears them with her activity (CT11)', async () => {
      const contact = (await interact()).contact;
      const updated = await service.updateContact({
        caller: caller(),
        contactPublicId: contact.public_id,
        input: {
          note: 'Asked about sizes',
          addTags: [],
          removeTags: [],
          isAutomationsPaused: true,
          expectedUpdatedAt: undefined,
        },
      });
      expect(updated.contact).toMatchObject({
        note: 'Asked about sizes',
        is_automations_paused: true,
        channel_account_id: account.public_id,
        open_run_count: 0,
        first_automation: null,
      });
      expect(updated.changedFields).toEqual(['note', 'is_automations_paused']);
      await inJob((databaseHandle) =>
        service.recordContactOptOut({
          databaseHandle,
          organizationId: organization.id,
          contactId: contact.id,
          optedOutAt: new Date(),
        }),
      );

      await service.deleteContact({ scope: scope(), contactPublicId: contact.public_id });

      expect(await readContactRow(contact.id)).toMatchObject({
        note: null,
        automations_off_at: null,
        opted_out_at: null,
        // The activity row is gone with the erase.
        last_message_received_at: null,
        comment_count: null,
      });
      await expect(
        service.getContact({ scope: scope(), contactPublicId: contact.public_id }),
      ).rejects.toMatchObject({ reason: 'contact_not_found' });
    });

    it('moves the activity times forward only, counts comments and sets the first message once', async () => {
      const contact = (await interact()).contact;
      const key = { organizationId: organization.id, contactId: contact.id };
      const newer = minutesAgo(5);
      const older = minutesAgo(50);

      const final = await inJob(async (databaseHandle) => {
        await service.recordContactComment({ databaseHandle, ...key, occurredAt: newer });
        await service.recordContactComment({ databaseHandle, ...key, occurredAt: older });
        await service.recordContactStoryActivity({ databaseHandle, ...key, occurredAt: newer });
        await service.recordContactFirstMessage({ databaseHandle, ...key, occurredAt: older });
        await service.recordContactFirstMessage({ databaseHandle, ...key, occurredAt: newer });
        await service.recordContactOpeningMessage({ databaseHandle, ...key, sentAt: newer });
        return service.recordContactBroadcastSent({ databaseHandle, ...key, sentAt: newer });
      });

      expect(final?.last_comment_at?.getTime()).toBe(newer.getTime());
      expect(final?.comment_count).toBe(2);
      expect(final?.last_story_activity_at?.getTime()).toBe(newer.getTime());
      expect(final?.first_message_at?.getTime()).toBe(older.getTime());
      expect(final?.last_opening_message_at?.getTime()).toBe(newer.getTime());
      expect(final?.last_broadcast_at?.getTime()).toBe(newer.getTime());
      const sendState = await inJob((databaseHandle) =>
        service.findContactSendState({ databaseHandle, ...key }),
      );
      expect(sendState).toMatchObject({ isErased: false, isOptedOut: false });
    });

    it("a new event does not move updated_at, so the owner's expected_updated_at stays true (S5)", async () => {
      const contact = (await interact()).contact;
      const again = await interact({ occurredAt: minutesAgo(1), username: 'jordan.lee' });

      expect(again.contact.updated_at.getTime()).toBe(contact.updated_at.getTime());
    });
  });

  describe('the bulk delete (feat-audience CB3, CB5, CB6; AU-A20, AU-A21)', () => {
    const countingPeriods = env.BILLING_PERIOD_COUNTERS_ENABLED;
    afterEach(() => {
      env.BILLING_PERIOD_COUNTERS_ENABLED = countingPeriods;
    });

    /** The anonymised fields: an erased contact keeps none of them, whichever delete erased her. */
    const ERASED_FIELDS = [
      'instagram_user_id',
      'username',
      'full_name',
      'profile_picture_url',
      'email',
      'phone',
      'tags',
      'note',
      'opted_out_at',
      'automations_off_at',
      'came_in_ref',
      'last_message_received_at',
    ] as const;

    async function readErasedFields(contactId: number) {
      const row = await readContactRow(contactId);
      return Object.fromEntries(ERASED_FIELDS.map((field) => [field, row?.[field]]));
    }

    /** One contact of the account, made by the fixture (her activity row with her). */
    function insertAccountContact(
      overrides: Omit<
        Parameters<typeof insertContact>[0],
        'organizationId' | 'instagramAccountId'
      > = {},
    ) {
      return insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        ...overrides,
      });
    }

    /** The delete as the route starts it: one queued job carrying the click time. */
    async function startDeletion(
      selection: Pick<ContactBulkActionInput, 'contactPublicIds' | 'filter'>,
    ): Promise<ContactBulkActionJobInput> {
      await service.startBulkAction({
        caller: { scope: scope(), userPublicId: '' },
        input: {
          channelAccountPublicId: account.public_id,
          action: 'delete',
          tag: null,
          ...selection,
        },
      });
      expect(queued).toHaveLength(1);
      return queued[0]!;
    }

    /** Runs the job's pieces from the first to the last, as the chained task would. */
    async function runDeletion(
      job: ContactBulkActionJobInput,
    ): Promise<ContactBulkActionPieceResult[]> {
      const results: ContactBulkActionPieceResult[] = [];
      let afterContactPublicId: string | null = null;
      for (;;) {
        const result = await service.applyBulkActionPiece({
          scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
          input: {
            channelAccountPublicId: job.channelAccountPublicId,
            action: job.action,
            tag: job.tag,
            contactPublicIds: job.contactPublicIds,
            filter: job.filter,
            actorUserPublicId: job.actorUserPublicId,
            afterContactPublicId,
            ...(job.bulkActionToken === undefined ? {} : { bulkActionToken: job.bulkActionToken }),
          },
        });
        results.push(result);
        if (result.isLastPiece) return results;
        afterContactPublicId = result.lastContactPublicId;
      }
    }

    async function readTagCounts(): Promise<Record<string, number>> {
      await foldPendingTagCountDeltas(organization.id);
      const rows = await getOperatorDatabase()
        .select({ tag: contact_tag_counts.tag, count: contact_tag_counts.contact_count })
        .from(contact_tag_counts)
        .where(eq(contact_tag_counts.organization_id, organization.id));
      return Object.fromEntries(rows.map((row) => [row.tag, row.count]));
    }

    it('erases each contact of a piece as the single delete erases one: the steps, the anonymising, the activity row', async () => {
      const single = await insertAccountContact({ username: 'single.one', tags: ['vip'] });
      const bulk = await insertAccountContact({ username: 'bulk.one', tags: ['vip'] });
      const stepInputs: Parameters<ContactErasureStep>[0][] = [];
      erasureSteps.push(async (input) => {
        stepInputs.push(input);
      });
      const eraseSpy = vi.spyOn(
        service as unknown as { eraseLockedContact: (input: unknown) => Promise<unknown> },
        'eraseLockedContact',
      );

      await service.deleteContact({ scope: scope(), contactPublicId: single.public_id });
      const results = await runDeletion(
        await startDeletion({
          contactPublicIds: [bulk.public_id],
          filter: null,
        }),
      );

      expect(results).toEqual([
        { changedCount: 1, lastContactPublicId: bulk.public_id, isLastPiece: true },
      ]);
      expect(eraseSpy).toHaveBeenCalledTimes(2);
      expect(stepInputs).toEqual([
        {
          organizationId: organization.id,
          contactId: single.id,
          instagramUserId: single.instagram_user_id,
        },
        {
          organizationId: organization.id,
          contactId: bulk.id,
          instagramUserId: bulk.instagram_user_id,
        },
      ]);
      expect(await readErasedFields(bulk.id)).toEqual(await readErasedFields(single.id));
      expect(await readErasedFields(bulk.id)).toMatchObject({
        instagram_user_id: null,
        username: null,
        tags: [],
        last_message_received_at: null,
      });
      expect((await readContactRow(bulk.id))?.deleted_at).toBeInstanceOf(Date);
    });

    it.each([
      ['on', true],
      ['off', false],
    ])(
      'lowers the tag counts once per piece by the summed deltas (BILLING_PERIOD_COUNTERS_ENABLED %s)',
      async (_label, isCounting) => {
        env.BILLING_PERIOD_COUNTERS_ENABLED = isCounting;
        const first = await insertAccountContact({ tags: ['vip', 'lead'] });
        const second = await insertAccountContact({ tags: ['vip'] });
        const kept = await insertAccountContact({ tags: ['vip', 'other'] });
        await getOperatorDatabase()
          .insert(contact_tag_counts)
          .values(
            [
              ['vip', 3],
              ['lead', 1],
              ['other', 1],
            ].map(([tag, count]) => ({
              organization_id: organization.id,
              channel_account_id: account.channel_account_id,
              tag: tag as string,
              contact_count: count as number,
            })),
          );

        await runDeletion(
          await startDeletion({
            contactPublicIds: [first.public_id, second.public_id],
            filter: null,
          }),
        );

        if (isCounting) {
          // One delta row per tag for the piece — the held tags summed, never one row per contact.
          const deltas = await getOperatorDatabase()
            .select({ tag: contact_tag_count_deltas.tag, change: contact_tag_count_deltas.change })
            .from(contact_tag_count_deltas)
            .where(
              and(
                eq(contact_tag_count_deltas.organization_id, organization.id),
                eq(contact_tag_count_deltas.channel_account_id, account.channel_account_id),
              ),
            );
          expect(deltas.sort((left, right) => left.tag.localeCompare(right.tag))).toEqual([
            { tag: 'lead', change: -1 },
            { tag: 'vip', change: -2 },
          ]);
        }
        expect(await readTagCounts()).toEqual({ vip: 1, other: 1 });
        expect((await readContactRow(kept.id))?.tags).toEqual(['vip', 'other']);
      },
    );

    it('chains 101 named ids into two pieces of at most 100', async () => {
      const contacts = [];
      for (let index = 0; index < 101; index += 1) contacts.push(await insertAccountContact());

      const results = await runDeletion(
        await startDeletion({
          contactPublicIds: contacts.map((contact) => contact.public_id),
          filter: null,
        }),
      );

      expect(results.map((result) => [result.changedCount, result.isLastPiece])).toEqual([
        [100, false],
        [1, true],
      ]);
      expect(results[0]?.lastContactPublicId).toBe(contacts[99]!.public_id);
      const live = (
        await readAccountContactRows({
          organizationId: organization.id,
          instagramAccountId: account.id,
        })
      ).filter((row) => row.deleted_at === null);
      expect(live).toEqual([]);
    });

    it('keeps a contact created after the click, though the filter matches her (AU-A21)', async () => {
      const before = await insertAccountContact({ tags: ['lead'] });
      const job = await startDeletion({ contactPublicIds: null, filter: { tags: 'lead' } });
      expect(job.selectedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
      const after = await insertAccountContact({ tags: ['lead'] });

      const results = await runDeletion(job);

      expect(results.reduce((sum, result) => sum + result.changedCount, 0)).toBe(1);
      expect((await readContactRow(before.id))?.deleted_at).toBeInstanceOf(Date);
      expect(await readContactRow(after.id)).toMatchObject({ deleted_at: null, tags: ['lead'] });
    });

    it('passes over a contact erased since the click: no step runs for her, nothing counted twice', async () => {
      const erasedMeanwhile = await insertAccountContact({ tags: ['vip'] });
      const live = await insertAccountContact({ tags: ['vip'] });
      const job = await startDeletion({
        contactPublicIds: [erasedMeanwhile.public_id, live.public_id],
        filter: null,
      });
      await eraseContactRow({
        organizationPublicId: organization.public_id,
        organizationId: organization.id,
        contactId: erasedMeanwhile.id,
      });
      const erasedBefore = await readContactRow(erasedMeanwhile.id);
      const stepContactIds: number[] = [];
      erasureSteps.push(async (input) => {
        stepContactIds.push(input.contactId);
      });

      const results = await runDeletion(job);
      // A repeated run (a replayed piece) erases nobody again.
      const repeated = await runDeletion(job);

      expect(results.map((result) => result.changedCount)).toEqual([1]);
      expect(repeated.map((result) => result.changedCount)).toEqual([0]);
      expect(stepContactIds).toEqual([live.id]);
      expect(await readContactRow(erasedMeanwhile.id)).toEqual(erasedBefore);
      expect((await readContactRow(live.id))?.deleted_at).toBeInstanceOf(Date);
    });

    /** The delete's row as the operator reads it, its snapshot as numbers. */
    async function readDeletionRow() {
      const [row] = await getOperatorDatabase()
        .select()
        .from(contact_bulk_actions)
        .where(eq(contact_bulk_actions.organization_id, organization.id));
      return row === undefined
        ? undefined
        : { ...row, selected_contact_ids: row.selected_contact_ids?.map(Number) ?? null };
    }

    it('keeps the matched ids at the click as its snapshot, ascending, and answers their count (AU-D34)', async () => {
      const first = await insertAccountContact({ tags: ['lead'] });
      await insertAccountContact({ tags: ['other'] });
      const second = await insertAccountContact({ tags: ['lead'] });

      const output = await service.startBulkAction({
        caller: { scope: scope(), userPublicId: '' },
        input: {
          channelAccountPublicId: account.public_id,
          action: 'delete',
          tag: null,
          contactPublicIds: null,
          filter: { tags: 'lead' },
        },
      });

      expect(output).toEqual({ action: 'delete', matched_count: 2, is_queued: true });
      expect(await readDeletionRow()).toMatchObject({
        action: 'delete',
        status: 'running',
        token: queued[0]?.bulkActionToken,
        selected_contact_ids: [first.id, second.id],
      });
      // Nobody is erased by the request itself.
      expect((await readContactRow(first.id))?.deleted_at).toBeNull();
    });

    it.each([
      ['on', true],
      ['off', false],
    ])(
      'fails a delete whose row has no snapshot — one in flight before it — and erases nobody (flags %s, AU-D34)',
      async (_label, isOn) => {
        await withHardeningFlags({
          isOn,
          run: async () => {
            const contact = await insertAccountContact({ tags: ['lead'] });
            const job = await startDeletion({ contactPublicIds: null, filter: { tags: 'lead' } });
            // A row written before migration 20261209170000 holds no snapshot.
            await getOperatorDatabase()
              .update(contact_bulk_actions)
              .set({ selected_contact_ids: null })
              .where(eq(contact_bulk_actions.organization_id, organization.id));
            const stepContactIds: number[] = [];
            erasureSteps.push(async (input) => {
              stepContactIds.push(input.contactId);
            });

            const results = await runDeletion(job);

            expect(results).toEqual([
              {
                changedCount: 0,
                lastContactPublicId: null,
                isLastPiece: true,
                isSnapshotMissing: true,
              },
            ]);
            expect(stepContactIds).toEqual([]);
            expect(await readContactRow(contact.id)).toMatchObject({
              deleted_at: null,
              tags: ['lead'],
            });
            const row = await readDeletionRow();
            expect(row).toMatchObject({ status: 'failed', done_count: 0 });
            expect(row?.finished_at).toBeInstanceOf(Date);
          },
        });
      },
    );
  });

  describe('the organization purge', () => {
    it("removes the organization's contacts with it, whatever the account link (CT11)", async () => {
      await interact();
      await interact({ instagramUserId: '17841455500000002' });

      await getOperatorDatabase().execute(
        sql`DELETE FROM tenancy.organizations WHERE id = ${organization.id}`,
      );

      expect(
        await readAccountContactRows({
          organizationId: organization.id,
          instagramAccountId: account.id,
        }),
      ).toEqual([]);
    });
  });
});
