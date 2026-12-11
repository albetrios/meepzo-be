import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import type { InstagramOutgoingMessageRow } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The "no reply" skip of a broadcast message at compose (feat-automation-messages AS6, ASC4, ASC8,
 * M-D9): a broadcast's message 2 with `condition: no_reply` is skipped `replied` when her last DM,
 * story reply or tap is newer than its waiting row, and composed to send when she stayed silent.
 * The waiting row is built in memory — compose reads the broadcast, her and the account.
 */
describe('InstagramSendComposeService — a broadcast message skipped replied (database)', () => {
  let organization: { id: number; public_id: string };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  /** A sending broadcast whose message 2 is `no_reply`, and her waiting message 2 saved at `savedAt`. */
  async function waitingNoReplyBroadcastMessage({
    lastDirectMessageReceivedAt,
    savedAt,
  }: {
    lastDirectMessageReceivedAt: Date | null;
    savedAt: Date;
  }): Promise<InstagramOutgoingMessageRow> {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const [broadcast] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: 'sending',
        mode: 'now',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        messages: [
          { kind: 'text', wait_minutes: 0, text: 'Here it is' },
          { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
        ],
        started_at: new Date(),
      })
      .returning();
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      username: 'riya.k',
      last_direct_message_received_at: lastDirectMessageReceivedAt,
    });
    return {
      id: 1,
      public_id: generatePublicId('instagramMessage'),
      organization_id: organization.id,
      channel_account_id: account.channel_account_id,
      broadcast_id: broadcast!.id,
      contact_id: contact.id,
      message_type: 'broadcast',
      message_number: 2,
      message_kind: 'text',
      version_number: null,
      wording_number: null,
      created_at: savedAt,
    } as unknown as InstagramOutgoingMessageRow;
  }

  function compose(message: InstagramOutgoingMessageRow) {
    return new InstagramSendComposeService({
      translate: (key) => `t:${key}`,
    }).composeBroadcastMessage({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      message,
    });
  }

  it('skips it `replied` when her DM or tap came after the waiting row', async () => {
    const savedAt = new Date(Date.now() - 60_000);
    const message = await waitingNoReplyBroadcastMessage({
      savedAt,
      lastDirectMessageReceivedAt: new Date(savedAt.getTime() + 1_000),
    });
    expect(await compose(message)).toEqual({ kind: 'skip', reason: 'replied' });
  });

  it('composes it to send when she stayed silent since the row', async () => {
    const savedAt = new Date(Date.now() - 60_000);
    const message = await waitingNoReplyBroadcastMessage({
      savedAt,
      lastDirectMessageReceivedAt: new Date(savedAt.getTime() - 1_000),
    });
    expect(await compose(message)).toMatchObject({ kind: 'send' });
  });
});
