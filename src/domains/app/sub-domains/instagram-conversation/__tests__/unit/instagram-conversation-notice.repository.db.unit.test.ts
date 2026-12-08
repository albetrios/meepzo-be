import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import { InstagramConversationNoticeRepository } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.repository.js';
import { instagramConversationClosingWindowLookback } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-notice.service.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const NOW = new Date('2026-11-27T12:00:00.000Z');

/** Her last DM this long before {@link NOW}. */
function minutesAgo(minutes: number): Date {
  return new Date(NOW.getTime() - minutes * 60_000);
}

/** A window start whose end is `minutesLeft` after {@link NOW}. */
function windowWithMinutesLeft(minutesLeft: number): Date {
  return new Date(NOW.getTime() - CONTACT_CHAT_WINDOW_MS + minutesLeft * 60_000);
}

/** An ad-started window whose end is `minutesLeft` after {@link NOW}. */
function adWindowWithMinutesLeft(minutesLeft: number): Date {
  return new Date(NOW.getTime() - CONTACT_AD_CHAT_WINDOW_MS + minutesLeft * 60_000);
}

/**
 * The team inbox's notice reads (feat-instagram-inbox CV10, ROUTE row R12) against the database: the
 * new-message subject (holder only while active, the contact's username), the window-closing list
 * (held, waiting on the team, under two hours left, not yet ended) and the organizations' pre-filter.
 */
describe('InstagramConversationNoticeRepository (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;
  let holderUserId: number;
  let holderMembershipId: number;
  const repository = () =>
    new InstagramConversationNoticeRepository(
      getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
    );

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    const holder = await createTestUser();
    holderUserId = holder.id;
    const role = await createRoleWithPermissions({ organizationId, permissionCodes: [] });
    holderMembershipId = (
      await createMembership({ userId: holder.id, organizationId, roleId: role.id })
    ).id;
  });

  async function heldConversation({
    windowStart,
    adStartedAt,
    username = 'mia',
    state = 'waiting_on_us',
  }: {
    windowStart: Date;
    adStartedAt?: Date;
    username?: string | null;
    state?: 'waiting_on_us' | 'waiting_on_contact';
  }) {
    const contact = await insertContact({
      organizationId,
      instagramAccountId,
      username,
      last_direct_message_received_at: windowStart,
    });
    if (adStartedAt !== undefined) {
      await operatorQuery`UPDATE app.contact_activities SET ad_conversation_started_at = ${adStartedAt}
        WHERE contact_id = ${contact.id}`;
    }
    return insertInstagramConversation({
      organizationId,
      channelAccountId,
      contactId: contact.id,
      state,
      taken_by: 'team_member',
      taken_by_membership_id: holderMembershipId,
      taken_at: windowStart,
      last_message_at: windowStart,
    });
  }

  it('reads the new-message subject: the holder while active, the username, never the text', async () => {
    const conversation = await heldConversation({ windowStart: minutesAgo(5) });
    await expect(
      repository().findSubject({ organizationId, conversationId: conversation.id }),
    ).resolves.toEqual({
      public_id: conversation.public_id,
      holder_user_id: holderUserId,
      contact_username: 'mia',
    });
  });

  it('names no holder once her membership is no longer active', async () => {
    const conversation = await heldConversation({ windowStart: minutesAgo(5) });
    await operatorQuery`
      UPDATE tenancy.memberships SET status = 'suspended' WHERE id = ${holderMembershipId}`;
    const subject = await repository().findSubject({
      organizationId,
      conversationId: conversation.id,
    });
    expect(subject?.holder_user_id).toBeNull();
  });

  it('lists only held conversations waiting on the team with under two hours left (AC-5.2)', async () => {
    const closing = await heldConversation({ windowStart: windowWithMinutesLeft(90) });
    await heldConversation({ windowStart: windowWithMinutesLeft(180), username: 'far' });
    await heldConversation({ windowStart: windowWithMinutesLeft(-5), username: 'ended' });
    await heldConversation({
      windowStart: windowWithMinutesLeft(30),
      username: 'answered',
      state: 'waiting_on_contact',
    });
    const rows = await repository().listClosingWindows({
      organizationPublicId,
      at: NOW,
      limit: 50,
    });
    expect(rows.map((row) => row.public_id)).toEqual([closing.public_id]);
    expect(rows[0]).toMatchObject({ holder_user_id: holderUserId, contact_username: 'mia' });
  });

  it('lists an ad window ending within two hours, not a 24-hour end the ad window outlasts (L-D5)', async () => {
    const adClosing = await heldConversation({
      windowStart: minutesAgo(72 * 60),
      adStartedAt: adWindowWithMinutesLeft(90),
    });
    await heldConversation({
      windowStart: windowWithMinutesLeft(30),
      adStartedAt: minutesAgo(24 * 60),
      username: 'ad-open',
    });
    await heldConversation({
      windowStart: minutesAgo(72 * 60),
      adStartedAt: adWindowWithMinutesLeft(-5),
      username: 'ad-ended',
    });
    const rows = await repository().listClosingWindows({
      organizationPublicId,
      at: NOW,
      limit: 50,
    });
    expect(rows.map((row) => row.public_id)).toEqual([adClosing.public_id]);
    expect(rows[0]?.ad_conversation_started_at?.toISOString()).toBe(
      adWindowWithMinutesLeft(90).toISOString(),
    );
  });

  it('pre-filters the organizations by the conversation alone (a superset of the closing windows)', async () => {
    await heldConversation({ windowStart: windowWithMinutesLeft(90) });
    const startedAfter = instagramConversationClosingWindowLookback(NOW);
    await expect(
      repository().listOrganizationsWithClosingWindows({ startedAfter }),
    ).resolves.toEqual([organizationPublicId]);
    await expect(
      repository().listOrganizationsWithClosingWindows({ startedAfter: minutesAgo(-60) }),
    ).resolves.toEqual([]);
  });

  it('finds an organization whose only closing window is an ad window (L-D7)', async () => {
    // The conversation's newest message is the ad-started one, five days old.
    await heldConversation({
      windowStart: minutesAgo(5 * 24 * 60),
      adStartedAt: adWindowWithMinutesLeft(90),
    });
    await expect(
      repository().listOrganizationsWithClosingWindows({
        startedAfter: instagramConversationClosingWindowLookback(NOW),
      }),
    ).resolves.toEqual([organizationPublicId]);
  });
});
