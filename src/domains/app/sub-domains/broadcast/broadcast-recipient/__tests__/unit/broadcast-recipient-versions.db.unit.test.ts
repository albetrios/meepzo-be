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
import type { AutomationMessage } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { BroadcastRecipientService } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.service.js';
import type { ChannelAccountEntitlementService } from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  entitlementSnapshotOf,
  planFeaturesWithSwitches,
} from '@/domains/app/__tests__/factories/entitlement.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * A broadcast recipient's version draw and the `replied` move-on against the database
 * (feat-automation-messages ASC7, ASC8 — AS7, AS9, M-D21; acceptance A-2): one draw per recipient
 * when she is made, only when a message has two or more versions and the plan has
 * `message_versions`; every message sends that version (a message with fewer sends version 1),
 * with that version's files; a `no_reply` message skipped `replied` saves the next message like
 * `sent`, and message 1 skipped `replied` counts in `skipped`. A recording port stands in for the
 * channel; every unit runs in the organization's own job scope.
 */

const HOUR = 60 * 60 * 1000;

/** A port that records every save; every message waits. */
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

/** The plan read with the `message_versions` switch on or off. */
function entitlementServiceWith(isMessageVersionsOn: boolean): ChannelAccountEntitlementService {
  return {
    resolve: async () =>
      entitlementSnapshotOf({
        features: planFeaturesWithSwitches({ message_versions: isMessageVersionsOn }),
      }),
  };
}

const IMAGE_ONE = generatePublicId('upload');
const IMAGE_TWO = generatePublicId('upload');

/** Message 1 with two image versions, message 2 with one body, message 3 with three texts. */
const VERSIONED_MESSAGES: AutomationMessage[] = [
  {
    kind: 'image',
    wait_minutes: 0,
    versions: [{ upload_id: IMAGE_ONE }, { upload_id: IMAGE_TWO }],
  } as AutomationMessage,
  { kind: 'text', wait_minutes: 5, text: 'One body' },
  {
    kind: 'text',
    wait_minutes: 5,
    versions: [{ text: 'A' }, { text: 'B' }, { text: 'C' }],
  } as AutomationMessage,
];

describe('BroadcastRecipientService — versions and replied (database)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });
  const inUnit = <T>(callback: (databaseHandle: ChannelPortDatabaseHandle) => Promise<T>) =>
    withAppDatabaseContext({ scope: scope(), callback });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  function lead() {
    return insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      tags: ['lead'],
      last_direct_message_received_at: new Date(Date.now() - HOUR),
    });
  }

  async function insertBroadcast(messages: AutomationMessage[]) {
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
        messages,
        started_at: new Date(),
      })
      .returning();
    return row!;
  }

  async function readRecipient(broadcastId: number, contactId: number) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(broadcast_recipients)
      .where(
        and(
          eq(broadcast_recipients.organization_id, organization.id),
          eq(broadcast_recipients.broadcast_id, broadcastId),
          eq(broadcast_recipients.contact_id, contactId),
        ),
      );
    return row!;
  }

  function build(service: BroadcastRecipientService, broadcastPublicId: string) {
    return inUnit((databaseHandle) =>
      service.buildAudiencePiece({
        scope: scope(),
        databaseHandle,
        broadcastPublicId,
        afterContactPublicId: null,
      }),
    );
  }

  function recordResult({
    service,
    broadcastId,
    contactId,
    messageNumber,
    result,
    reason,
  }: {
    service: BroadcastRecipientService;
    broadcastId: number;
    contactId: number;
    messageNumber: number;
    result: 'sent' | 'skipped';
    reason: string | null;
  }) {
    return inUnit((databaseHandle) =>
      service.recordMessageResult({
        databaseHandle,
        organizationId: organization.id,
        broadcastId,
        contactId,
        messagePublicId: 'igm_000000000000000000001',
        messageNumber,
        result,
        reason,
        occurredAt: new Date(),
      }),
    );
  }

  describe('the version draw (AS9, M-D21)', () => {
    it('draws once per recipient, keeps it on her row and sends it — a message with fewer versions sends 1', async () => {
      const contact = await lead();
      const broadcast = await insertBroadcast(VERSIONED_MESSAGES);
      const { port, saved } = recordingPort();
      const draws: number[] = [];
      const service = new BroadcastRecipientService({
        sendingPorts: { instagram: port },
        entitlementService: entitlementServiceWith(true),
        drawInteger: (maxExclusive) => {
          draws.push(maxExclusive);
          return 2;
        },
      });

      await build(service, broadcast.public_id);
      // One draw over the most versions a message has (3).
      expect(draws).toEqual([3]);
      expect((await readRecipient(broadcast.id, contact.id)).version_number).toBe(3);
      // Message 1 has two versions: 3 is past them → version 1, with version 1's file.
      expect(saved[0]).toMatchObject({
        messageNumber: 1,
        versionNumber: 1,
        content: { stepPath: 'messages.0', uploadPublicIds: [IMAGE_ONE] },
      });

      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: contact.id,
        messageNumber: 1,
        result: 'sent',
        reason: null,
      });
      // Message 2 has one body → version 1.
      expect(saved[1]).toMatchObject({ messageNumber: 2, versionNumber: 1 });
      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: contact.id,
        messageNumber: 2,
        result: 'sent',
        reason: null,
      });
      // Message 3 has three → her drawn version 3.
      expect(saved[2]).toMatchObject({ messageNumber: 3, versionNumber: 3 });
      expect(draws).toEqual([3]);
    });

    it("sends the drawn version's files when the message has that version", async () => {
      const contact = await lead();
      const broadcast = await insertBroadcast(VERSIONED_MESSAGES);
      const { port, saved } = recordingPort();
      const service = new BroadcastRecipientService({
        sendingPorts: { instagram: port },
        entitlementService: entitlementServiceWith(true),
        drawInteger: () => 1,
      });

      await build(service, broadcast.public_id);
      expect((await readRecipient(broadcast.id, contact.id)).version_number).toBe(2);
      expect(saved[0]).toMatchObject({
        versionNumber: 2,
        content: { uploadPublicIds: [IMAGE_TWO] },
      });
    });

    it('draws nothing without the plan switch (version 1) or without a message of two versions', async () => {
      const contact = await lead();
      const versioned = await insertBroadcast(VERSIONED_MESSAGES);
      const plain = await insertBroadcast([{ kind: 'text', wait_minutes: 0, text: 'Hi' }]);
      const { port, saved } = recordingPort();
      const drawInteger = vi.fn(() => 1);
      const service = new BroadcastRecipientService({
        sendingPorts: { instagram: port },
        entitlementService: entitlementServiceWith(false),
        drawInteger,
      });

      await build(service, versioned.public_id);
      expect((await readRecipient(versioned.id, contact.id)).version_number).toBe(1);
      expect(saved[0]).toMatchObject({
        versionNumber: 1,
        content: { uploadPublicIds: [IMAGE_ONE] },
      });

      await build(service, plain.public_id);
      expect((await readRecipient(plain.id, contact.id)).version_number).toBeNull();
      expect(saved[1]).toMatchObject({ versionNumber: null });
      expect(drawInteger).not.toHaveBeenCalled();
    });
  });

  describe('a `replied` result (AS7)', () => {
    it('saves the next message after a message skipped replied, as after sent', async () => {
      const contact = await lead();
      const broadcast = await insertBroadcast([
        { kind: 'text', wait_minutes: 0, text: 'One' },
        { kind: 'text', wait_minutes: 5, text: 'Two', condition: 'no_reply' } as AutomationMessage,
        { kind: 'text', wait_minutes: 5, text: 'Three' },
      ]);
      const { port, saved } = recordingPort();
      const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });

      await build(service, broadcast.public_id);
      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: contact.id,
        messageNumber: 1,
        result: 'sent',
        reason: null,
      });
      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: contact.id,
        messageNumber: 2,
        result: 'skipped',
        reason: 'replied',
      });
      expect(saved.map((input) => input.messageNumber)).toEqual([1, 2, 3]);
      // Her status stays message 1's; the broadcast counts no failure.
      expect(await readRecipient(broadcast.id, contact.id)).toMatchObject({ status: 'sent' });
      const [numbers] = await getOperatorDatabase()
        .select()
        .from(broadcasts)
        .where(eq(broadcasts.id, broadcast.id));
      expect(numbers).toMatchObject({ sent: 1, skipped: 0, failed: 0 });
    });

    it('counts message 1 skipped replied as skipped and still saves message 2; another skip saves nothing', async () => {
      const replied = await lead();
      const closed = await lead();
      const broadcast = await insertBroadcast([
        { kind: 'text', wait_minutes: 0, text: 'One' },
        { kind: 'text', wait_minutes: 5, text: 'Two' },
      ]);
      const { port, saved } = recordingPort();
      const service = new BroadcastRecipientService({ sendingPorts: { instagram: port } });

      await build(service, broadcast.public_id);
      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: replied.id,
        messageNumber: 1,
        result: 'skipped',
        reason: 'replied',
      });
      await recordResult({
        service,
        broadcastId: broadcast.id,
        contactId: closed.id,
        messageNumber: 1,
        result: 'skipped',
        reason: 'window_closed',
      });
      const second = saved.filter((input) => input.messageNumber === 2);
      expect(second.map((input) => input.contactId)).toEqual([replied.id]);
      expect(await readRecipient(broadcast.id, replied.id)).toMatchObject({
        status: 'skipped',
        reason: 'replied',
      });
      const [numbers] = await getOperatorDatabase()
        .select()
        .from(broadcasts)
        .where(eq(broadcasts.id, broadcast.id));
      expect(numbers).toMatchObject({ sent: 0, skipped: 2, failed: 0 });
    });
  });
});
