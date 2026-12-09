import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type {
  ChannelPortDatabaseHandle,
  ChannelSendingPort,
  SaveWaitingMessageInput,
} from '@/domains/app/app.channel-ports.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { BroadcastRepository } from '@/domains/app/sub-domains/broadcast/broadcast.repository.js';
import { BroadcastService } from '@/domains/app/sub-domains/broadcast/broadcast.service.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import { BroadcastSegmentRepository } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_properties } from '@/domains/app/sub-domains/contact/contact-property/contact-property.schema.js';
import { insertContactProperty } from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const { notifyOrganizationKindMock } = vi.hoisted(() => ({
  notifyOrganizationKindMock: vi.fn(async () => ({
    created: 1,
    deduplicated: false,
    recipientCount: 1,
  })),
}));
vi.mock('@/domains/notify/sub-domains/notification/notification-notice.service.js', () => ({
  notifyOrganizationKind: notifyOrganizationKindMock,
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Bug B-08 (fix-broadcast-missing-automation): a broadcast whose copied conditions name an
 * automation that is no longer there (purged after its deletion) must never read it as automation
 * `0` — a `never` condition would then match every contact with an open chat. The audience piece,
 * the "when her chat opens" match and the waiting broadcast's matched count each cancel the
 * broadcast (`cancelled` · `automation_gone`), build and count nothing, and tell the automation
 * editors once (`broadcast.stopped`). Every unit runs in the organization's job scope.
 *
 * A custom property its conditions name that is gone takes the same path (feat-audience AU-D30):
 * `cancelled` · `audience_invalid`, nothing built or counted, one notice naming the property.
 */

const HOUR = 60 * 60 * 1000;

/** A port that records every save; the audience must never reach it here. */
function recordingPort() {
  const saved: SaveWaitingMessageInput[] = [];
  const port: ChannelSendingPort = {
    saveWaitingMessage: async (input) => {
      saved.push(input);
      return {
        messagePublicId: `igm_${String(saved.length).padStart(21, '0')}`,
        status: 'waiting',
      };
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
  return { port, saved };
}

describe('a broadcast whose automation is gone (B-08)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let goneConditions: SegmentConditions;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const inUnit = <T>(callback: (databaseHandle: ChannelPortDatabaseHandle) => Promise<T>) =>
    withAppDatabaseContext({ scope: scope(), callback });

  beforeEach(async () => {
    await cleanupDatabase();
    notifyOrganizationKindMock.mockClear();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    // The automation existed at Send, then was purged for good (180 days after its deletion).
    const automation = await insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    goneConditions = {
      op: 'and',
      items: [{ field: 'automation', automation_id: automation.public_id, state: 'never' }],
    };
    await getOperatorDatabase().delete(automations).where(eq(automations.id, automation.id));
    // Two contacts whose chat is open: today "never ran it" matches both.
    for (let index = 0; index < 2; index += 1) {
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        last_direct_message_received_at: new Date(Date.now() - HOUR),
      });
    }
  });

  async function insertBroadcast(status: 'sending' | 'waiting_for_chats') {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status,
        mode: status === 'sending' ? 'scheduled' : 'when_chat_opens',
        scheduled_at: status === 'sending' ? new Date(Date.now() - HOUR) : null,
        conditions: goneConditions,
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: new Date(),
        ends_at: status === 'waiting_for_chats' ? new Date(Date.now() + 24 * HOUR) : null,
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

  async function countRecipients(broadcastId: number): Promise<number> {
    const rows = await getOperatorDatabase()
      .select({ id: broadcast_recipients.id })
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcastId),
        ),
      );
    return rows.length;
  }

  function expectOneStoppedNotice(broadcastPublicId: string): void {
    expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
    expect(notifyOrganizationKindMock).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'broadcast.stopped',
        dedupeKey: expect.stringContaining(broadcastPublicId),
      }),
    );
  }

  it('a scheduled broadcast started after the purge is cancelled · automation_gone, sends nothing and tells once', async () => {
    const broadcast = await insertBroadcast('sending');
    const { port, saved } = recordingPort();
    const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
    const buildPiece = () =>
      inUnit((databaseHandle) =>
        service.buildAudiencePiece({
          scope: scope(),
          databaseHandle,
          broadcastPublicId: broadcast.public_id,
          afterContactPublicId: null,
        }),
      );

    expect(await buildPiece()).toMatchObject({
      createdCount: 0,
      isLastPiece: true,
      channelAccount: null,
    });
    expect(await readBroadcast(broadcast.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'automation_gone',
      matched: 0,
    });
    expect(await countRecipients(broadcast.id)).toBe(0);
    expect(saved).toHaveLength(0);
    expectOneStoppedNotice(broadcast.public_id);

    // A repeated piece (a stalled job run again) builds nothing and tells nobody again.
    expect(await buildPiece()).toMatchObject({ createdCount: 0, isLastPiece: true });
    expect(await countRecipients(broadcast.id)).toBe(0);
    expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
  });

  it('"when her chat opens" does not add her and cancels the broadcast · automation_gone, telling once', async () => {
    const broadcast = await insertBroadcast('waiting_for_chats');
    const [contact] = await getOperatorDatabase().select().from(contacts).limit(1);
    const { port, saved } = recordingPort();
    const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
    const chatOpened = () =>
      inUnit((databaseHandle) =>
        service.handleChatOpened({
          scope: scope(),
          databaseHandle,
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact!.id,
          isOwnerChatting: false,
        }),
      );

    expect(await chatOpened()).toBe(0);
    expect(await countRecipients(broadcast.id)).toBe(0);
    expect(saved).toHaveLength(0);
    expect(await readBroadcast(broadcast.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'automation_gone',
    });
    expectOneStoppedNotice(broadcast.public_id);

    expect(await chatOpened()).toBe(0);
    expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
  });

  it('a failed notice is logged and never undoes the cancel or the intake around it (pre-merge review)', async () => {
    const broadcast = await insertBroadcast('waiting_for_chats');
    const [contact] = await getOperatorDatabase().select().from(contacts).limit(1);
    const { port } = recordingPort();
    const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
    notifyOrganizationKindMock.mockRejectedValueOnce(new Error('notice down'));

    await expect(
      inUnit((databaseHandle) =>
        service.handleChatOpened({
          scope: scope(),
          databaseHandle,
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact!.id,
          isOwnerChatting: false,
        }),
      ),
    ).resolves.toBe(0);
    expect(await readBroadcast(broadcast.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'automation_gone',
    });
    expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
  });

  it("the waiting broadcast's matched count cancels it · automation_gone instead of answering nothing (P-D13)", async () => {
    const broadcast = await insertBroadcast('waiting_for_chats');
    const organizationService = {
      requireOrganizationByPublicId: async () => ({ id: organization.id }),
    } as unknown as OrganizationService;
    const service = new BroadcastService(
      new BroadcastRepository(),
      new BroadcastSegmentRepository(),
      new BroadcastSegmentConditionService(),
      organizationService,
      async () => {
        throw new Error('not used');
      },
      async () => ({ isAllowed: true as const }),
    );

    expect(
      await service.countWaitingBroadcastMatched({
        scope: scope(),
        broadcastPublicId: broadcast.public_id,
      }),
    ).toBeNull();
    expect(await readBroadcast(broadcast.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'automation_gone',
      matched: 0,
    });
    expectOneStoppedNotice(broadcast.public_id);
  });

  describe('a custom property its conditions name is gone (feat-audience AU-D30)', () => {
    beforeEach(async () => {
      // The property existed at Send, then was deleted (only a race passes RC-5's in-use refusal).
      const property = await insertContactProperty({
        organizationId: organization.id,
        channelAccountId: account.channel_account_id,
      });
      // "Not set" matches both contacts if the gone property were read as no value.
      goneConditions = {
        op: 'and',
        items: [{ field: 'property', property_id: property.public_id, operator: 'is_not_set' }],
      };
      await getOperatorDatabase()
        .delete(contact_properties)
        .where(eq(contact_properties.id, property.id));
    });

    function expectOnePropertyGoneNotice(broadcastPublicId: string): void {
      expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
      expect(notifyOrganizationKindMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'broadcast.stopped',
          copy: expect.objectContaining({ key: 'broadcastStoppedPropertyGone' }),
          data: { reason: 'audience_invalid', broadcast_id: broadcastPublicId },
        }),
      );
    }

    it('the audience piece cancels the broadcast · audience_invalid, sends nothing and tells once', async () => {
      const broadcast = await insertBroadcast('sending');
      const { port, saved } = recordingPort();
      const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });
      const buildPiece = () =>
        inUnit((databaseHandle) =>
          service.buildAudiencePiece({
            scope: scope(),
            databaseHandle,
            broadcastPublicId: broadcast.public_id,
            afterContactPublicId: null,
          }),
        );

      expect(await buildPiece()).toMatchObject({ createdCount: 0, isLastPiece: true });
      expect(await readBroadcast(broadcast.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'audience_invalid',
        matched: 0,
      });
      expect(await countRecipients(broadcast.id)).toBe(0);
      expect(saved).toHaveLength(0);
      expectOnePropertyGoneNotice(broadcast.public_id);

      expect(await buildPiece()).toMatchObject({ createdCount: 0, isLastPiece: true });
      expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
    });

    it('"when her chat opens" does not add her and cancels the broadcast · audience_invalid', async () => {
      const broadcast = await insertBroadcast('waiting_for_chats');
      const [contact] = await getOperatorDatabase().select().from(contacts).limit(1);
      const { port, saved } = recordingPort();
      const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });

      expect(
        await inUnit((databaseHandle) =>
          service.handleChatOpened({
            scope: scope(),
            databaseHandle,
            organizationId: organization.id,
            channelAccountId: account.channel_account_id,
            contactId: contact!.id,
            isOwnerChatting: false,
          }),
        ),
      ).toBe(0);
      expect(await countRecipients(broadcast.id)).toBe(0);
      expect(saved).toHaveLength(0);
      expect(await readBroadcast(broadcast.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'audience_invalid',
      });
      expectOnePropertyGoneNotice(broadcast.public_id);
    });

    it("the waiting broadcast's matched count cancels it · audience_invalid and counts nothing", async () => {
      const broadcast = await insertBroadcast('waiting_for_chats');
      const organizationService = {
        requireOrganizationByPublicId: async () => ({ id: organization.id }),
      } as unknown as OrganizationService;
      const service = new BroadcastService(
        new BroadcastRepository(),
        new BroadcastSegmentRepository(),
        new BroadcastSegmentConditionService(),
        organizationService,
        async () => {
          throw new Error('not used');
        },
        async () => ({ isAllowed: true as const }),
      );

      expect(
        await service.countWaitingBroadcastMatched({
          scope: scope(),
          broadcastPublicId: broadcast.public_id,
        }),
      ).toBeNull();
      expect(await readBroadcast(broadcast.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'audience_invalid',
        matched: 0,
      });
      expectOnePropertyGoneNotice(broadcast.public_id);
    });
  });
});
