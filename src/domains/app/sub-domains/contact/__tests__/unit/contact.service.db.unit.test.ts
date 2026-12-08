import { sql } from 'drizzle-orm';
import { foldPendingTagCountDeltas } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { addAnalyticsDayCounts } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.service.js';
import { CONTACT_INTERACTION_KIND } from '@/domains/app/sub-domains/contact/contact.constants.js';
import type {
  ContactErasureStep,
  ContactTagEventRecorder,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import {
  insertContact,
  insertInstagramAccount,
  readAccountContactRows,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, waitForLockWait } from '@/tests/helpers/operator-database.js';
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
  let service: ContactService;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    erasureSteps = [];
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
