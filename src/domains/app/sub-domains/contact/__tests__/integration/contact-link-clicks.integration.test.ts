import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CONTACTS_PATH,
  contactPath,
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertTrackedLink,
  insertTrackedLinkClick,
} from '@/domains/app/sub-domains/tracked-link/__tests__/factories/tracked-link.factory.js';
import { TrackedLinkService } from '@/domains/app/sub-domains/tracked-link/tracked-link.service.js';

/** A contact as the list and the detail answer it — only the keys this suite reads. */
interface ContactAnswer {
  id: string;
  counts: {
    link_clicks: number;
    messages_sent?: number;
    comments?: number;
    automations_triggered?: number;
  };
}

/**
 * Routes 18 and 19's `counts.link_clicks` (feat-notifications-links-tags-and-inbox routes-final § 5,
 * BT3, RC-11; acceptance A-3) over HTTP: how many of our tracked links each contact opened — one per
 * sent button; repeat taps and crawler hits never raise it; 0 with no link; read in one batched call
 * for the whole page; another organization's links never counted.
 */
describe('Contact routes — counts.link_clicks', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let avery: ContactFixtureRow;
  let blake: ContactFixtureRow;
  let casey: ContactFixtureRow;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
    const contact = (username: string, lastMessageMinutesAgo: number) =>
      insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        username,
        last_message_received_at: new Date(Date.now() - lastMessageMinutesAgo * 60_000),
      });
    avery = await contact('avery', 1);
    blake = await contact('blake', 2);
    casey = await contact('casey', 3);
    const link = (input: { contactId: number; firstClickedAt?: Date | null; slot?: string }) =>
      insertTrackedLink({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        ...input,
      });
    // Avery opened two buttons; she tapped the first again and a link preview fetched it — still 2.
    const averyFirst = await link({ contactId: avery.id, firstClickedAt: new Date() });
    await insertTrackedLinkClick({
      organizationId: team.organization.id,
      trackedLinkId: averyFirst.id,
    });
    await insertTrackedLinkClick({
      organizationId: team.organization.id,
      trackedLinkId: averyFirst.id,
      client: 'crawler',
    });
    await link({ contactId: avery.id, firstClickedAt: new Date(), slot: 'button_2' });
    // Blake was sent a link and only a crawler opened it — 0.
    const blakeLink = await link({ contactId: blake.id });
    await insertTrackedLinkClick({
      organizationId: team.organization.id,
      trackedLinkId: blakeLink.id,
      client: 'crawler',
    });
    // Casey got no link — 0.
  });

  it('lists every contact with counts.link_clicks, read once for the page (BT3, A-3)', async () => {
    const countSpy = vi.spyOn(TrackedLinkService.prototype, 'countContactLinkClicks');
    const response = await injectAuthenticated(app, {
      method: 'GET',
      url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}`,
      token: team.ownerToken,
    });
    expect(response.statusCode).toBe(200);
    const listed = (response.json() as { data: ContactAnswer[] }).data;
    expect(
      Object.fromEntries(listed.map((contact) => [contact.id, contact.counts.link_clicks])),
    ).toEqual({ [avery.public_id]: 2, [blake.public_id]: 0, [casey.public_id]: 0 });
    // One batched read for the whole page — never one per contact.
    expect(countSpy).toHaveBeenCalledTimes(1);
    expect(countSpy.mock.calls[0]?.[0].contactIds).toHaveLength(3);
  });

  it('opens a contact with counts.link_clicks (BT3)', async () => {
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPath(avery.public_id),
      token: team.ownerToken,
    });
    expect(opened.statusCode).toBe(200);
    expect((opened.json() as { data: ContactAnswer }).data.counts).toEqual({
      messages_sent: 0,
      comments: 0,
      automations_triggered: 0,
      link_clicks: 2,
    });
    const none = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPath(casey.public_id),
      token: team.ownerToken,
    });
    expect((none.json() as { data: ContactAnswer }).data.counts).toEqual({
      messages_sent: 0,
      comments: 0,
      automations_triggered: 0,
      link_clicks: 0,
    });
  });

  it("never counts another organization's links", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const otherContact = await insertContact({
      organizationId: otherTeam.organization.id,
      instagramAccountId: otherAccount.id,
      username: 'other',
    });
    await insertTrackedLink({
      organizationId: otherTeam.organization.id,
      channelAccountId: otherAccount.channel_account_id,
      contactId: otherContact.id,
      firstClickedAt: new Date(),
    });
    const opened = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPath(blake.public_id),
      token: team.ownerToken,
    });
    expect((opened.json() as { data: ContactAnswer }).data.counts).toEqual({
      messages_sent: 0,
      comments: 0,
      automations_triggered: 0,
      link_clicks: 0,
    });
    const theirs = await injectAuthenticated(app, {
      method: 'GET',
      url: contactPath(otherContact.public_id),
      token: otherTeam.ownerToken,
    });
    expect((theirs.json() as { data: ContactAnswer }).data.counts).toEqual({
      messages_sent: 0,
      comments: 0,
      automations_triggered: 0,
      link_clicks: 1,
    });
  });
});
