import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import type { InstagramOutgoingMessageRow } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { createRedisTrackedLinkClickRecordLimiter } from '@/domains/app/sub-domains/tracked-link/tracked-link-click/tracked-link-click-record-limiter.js';
import { tracked_links } from '@/domains/app/sub-domains/tracked-link/tracked-link.schema.js';
import { TrackedLinkRepository } from '@/domains/app/sub-domains/tracked-link/tracked-link.repository.js';
import { TrackedLinkService } from '@/domains/app/sub-domains/tracked-link/tracked-link.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The tracked links made at compose (A4 routes-final § 1, TL4, TL5; ROUTE row R3): a broadcast
 * message with two `https` buttons and a `mailto` one gets one `app.tracked_links` row per `https`
 * slot before its call; composing it again (a retry) keeps the same codes and takes the URL as it
 * is now; with no redirect base URL nothing is written.
 */
describe('InstagramSendComposeService — tracked links at compose (database)', () => {
  let organization: { id: number; public_id: string };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  async function waitingBroadcastMessage(): Promise<InstagramOutgoingMessageRow> {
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
          {
            kind: 'text',
            wait_minutes: 0,
            text: 'Here it is',
            buttons: [
              { title: 'Shop', url: 'https://shop.example/a' },
              { title: 'Mail', url: 'mailto:hello@shop.example' },
              { title: 'Sale', url: 'https://shop.example/sale' },
            ],
          },
        ],
        started_at: new Date(),
      })
      .returning();
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      username: 'riya.k',
    });
    return {
      id: 1,
      public_id: generatePublicId('instagramMessage'),
      organization_id: organization.id,
      channel_account_id: account.channel_account_id,
      broadcast_id: broadcast!.id,
      contact_id: contact.id,
      message_type: 'broadcast',
      message_number: 1,
      message_kind: 'text',
      version_number: null,
      wording_number: null,
      created_at: new Date(),
    } as unknown as InstagramOutgoingMessageRow;
  }

  function compose({
    message,
    tracked,
  }: {
    message: InstagramOutgoingMessageRow;
    tracked: boolean;
  }) {
    const port = new TrackedLinkService(
      new TrackedLinkRepository(),
      createRedisTrackedLinkClickRecordLimiter(),
    );
    return new InstagramSendComposeService({
      translate: (key) => `t:${key}`,
      trackedLinks: tracked ? { port, baseUrl: 'https://l.example.com/' } : undefined,
    }).composeBroadcastMessage({
      scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
      message,
    });
  }

  async function linksOf(message: InstagramOutgoingMessageRow) {
    return getOperatorDatabase()
      .select()
      .from(tracked_links)
      .where(eq(tracked_links.instagram_outgoing_message_public_id, message.public_id))
      .orderBy(tracked_links.slot);
  }

  it('makes one link per https slot, and a retry reuses the same codes with the URL as it is now', async () => {
    const message = await waitingBroadcastMessage();
    expect(await compose({ message, tracked: true })).toMatchObject({ kind: 'send' });
    const first = await linksOf(message);
    expect(first.map((link) => [link.slot, link.target_url])).toEqual([
      ['button_1', 'https://shop.example/a'],
      ['button_3', 'https://shop.example/sale'],
    ]);
    expect(first[0]).toMatchObject({
      organization_id: organization.id,
      broadcast_id: message.broadcast_id,
      automation_id: null,
      automation_run_public_id: null,
      contact_id: message.contact_id,
      first_clicked_at: null,
      counted_click_count: 0,
    });
    expect(first[0]!.code).toMatch(/^[a-z0-9]{12}$/);

    await getOperatorDatabase()
      .update(broadcasts)
      .set({
        messages: [
          {
            kind: 'text',
            wait_minutes: 0,
            text: 'Here it is',
            buttons: [
              { title: 'Shop', url: 'https://shop.example/b' },
              { title: 'Mail', url: 'mailto:hello@shop.example' },
              { title: 'Sale', url: 'https://shop.example/sale' },
            ],
          },
        ],
      })
      .where(eq(broadcasts.id, message.broadcast_id!));
    await compose({ message, tracked: true });
    const second = await linksOf(message);
    expect(second.map((link) => link.code)).toEqual(first.map((link) => link.code));
    expect(second[0]!.target_url).toBe('https://shop.example/b');
  });

  it('writes nothing when no redirect base URL is set', async () => {
    const message = await waitingBroadcastMessage();
    expect(await compose({ message, tracked: false })).toMatchObject({ kind: 'send' });
    expect(await linksOf(message)).toEqual([]);
  });
});
