import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_GRAPH_BASE_URL } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  buildLaneHarness,
  type LaneHarness,
  type LaneHarnessAccount,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { InstagramFastLaneRules } from '@/domains/app/sub-domains/instagram-sending/instagram-fast-lane.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type MessageRow = Awaited<ReturnType<typeof insertInstagramOutgoingMessage>>;

/** One connected account of the organization with its lanes, its automation and its fast lane. */
interface SendingAccount {
  account: LaneHarnessAccount;
  automationId: number;
  harness: LaneHarness;
}

/**
 * The follow ask's profile button through the real send core (fix-profile-button-link-2026-12-01-ccyq
 * ROUTE rows R2 and R5 — AC-11, AC-12, AC-13; decisions F-D1, F-D11): the button opens
 * `https://www.instagram.com/<username>` of the account that sends it — its stored Instagram
 * username, as stored, never its display name `@<username>`. Meta via nock only.
 */
describe('the follow ask profile button (database)', () => {
  let organization: { id: number; public_id: string };

  async function sendingAccount(): Promise<SendingAccount> {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: {
        follow: {
          on: true,
          versions: [
            {
              text: 'Follow us first, {name}',
              profile_button_title: 'Our profile',
              following_button_title: "I'm following",
            },
          ],
        },
        messages: [{ kind: 'text', text: 'Here it is', wait_minutes: 0 }],
      },
    });
    const harness = buildLaneHarness({
      organization,
      account,
      laneRules: (messageService) => ({
        fast: new InstagramFastLaneRules({
          messageService,
          composeService: new InstagramSendComposeService({ translate: (key) => `t:${key}` }),
        }),
      }),
    });
    return { account, automationId: automation.id, harness };
  }

  /** Sets the account's display name and stored Instagram username as the test needs them. */
  async function nameAccount({
    sending,
    displayName,
    username,
  }: {
    sending: SendingAccount;
    displayName: string;
    username: string;
  }): Promise<void> {
    await operatorQuery`
      UPDATE app.channel_accounts SET display_name = ${displayName}
      WHERE id = ${sending.account.channel_account_id}`;
    await operatorQuery`
      UPDATE app.instagram_accounts SET username = ${username}
      WHERE channel_account_id = ${sending.account.channel_account_id}`;
  }

  /** A run waiting at the follow step and its follow ask, waiting in the fast lane. */
  async function waitingFollowAsk(sending: SendingAccount): Promise<MessageRow> {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: sending.account.id,
      full_name: 'Riya',
      username: 'riya.k',
      last_direct_message_received_at: new Date(),
    });
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: sending.automationId,
      contactId: contact.id,
      isOpenKeyLeftOut: true,
      trigger_type: 'dm_keyword',
      trigger_occurred_at: new Date(),
      status: 'running',
      current_step: 'follow_check',
      waiting_for: null,
      waiting_since_at: null,
    });
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: sending.account.channel_account_id,
      message_type: 'follow_request',
      message_number: null,
      version_number: 1,
      lane: 'fast',
      channel: 'direct',
      is_counted_as_direct_message: true,
      status: 'waiting',
      reason: null,
      not_before: new Date(Date.now() - 1_000),
      trigger_occurred_at: new Date(),
    });
  }

  /**
   * Meta's `/messages` for the account, answered once; the body sent is kept. nock runs a body
   * matcher even for a request to another path, so a test keeps one account's send pending at a
   * time.
   */
  function metaSend(sending: SendingAccount, bodies: unknown[]) {
    return nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/1784${sending.account.channel_account_id}/messages`, (body) => {
        bodies.push(body);
        return true;
      })
      .query(true)
      .reply(200, { message_id: `mid.follow.${sending.account.channel_account_id}` });
  }

  /** The profile button's URL of the one follow ask Meta was sent. */
  function profileUrlOf(body: unknown): string | undefined {
    return (
      body as { message?: { attachment?: { payload?: { buttons?: Array<{ url?: string }> } } } }
    ).message?.attachment?.payload?.buttons?.[0]?.url;
  }

  async function messageOf(publicId: string) {
    return (await readInstagramOutgoingMessages(organization.id)).find(
      (row) => row.public_id === publicId,
    )!;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    nock.cleanAll();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('AC-11: display name `@shop.account`, username `shop.account` — the button opens instagram.com/shop.account, never instagram.com/@…', async () => {
    const sending = await sendingAccount();
    await nameAccount({ sending, displayName: '@shop.account', username: 'shop.account' });
    const bodies: unknown[] = [];
    const meta = metaSend(sending, bodies);
    const followAsk = await waitingFollowAsk(sending);
    await sending.harness.fast(followAsk);
    expect(meta.isDone()).toBe(true);
    expect(bodies[0]).toMatchObject({
      message: {
        attachment: {
          type: 'template',
          payload: {
            template_type: 'button',
            text: 'Follow us first, Riya',
            buttons: [
              {
                type: 'web_url',
                title: 'Our profile',
                url: 'https://www.instagram.com/shop.account',
              },
              { type: 'postback', title: "I'm following" },
            ],
          },
        },
      },
    });
    expect(await messageOf(followAsk.public_id)).toMatchObject({ status: 'sent' });
  });

  it('AC-12: after the stored username changes (the daily refresh or a reconnect), the next follow ask opens the new one', async () => {
    const sending = await sendingAccount();
    await nameAccount({ sending, displayName: '@acme.old', username: 'acme.old' });
    const bodies: unknown[] = [];
    metaSend(sending, bodies);
    await sending.harness.fast(await waitingFollowAsk(sending));
    await nameAccount({ sending, displayName: '@acme.new', username: 'acme.new' });
    metaSend(sending, bodies);
    await sending.harness.fast(await waitingFollowAsk(sending));
    expect(bodies.map(profileUrlOf)).toEqual([
      'https://www.instagram.com/acme.old',
      'https://www.instagram.com/acme.new',
    ]);
  });

  it("AC-13: two connected accounts in one organization — each follow ask opens its own sending account's profile", async () => {
    const first = await sendingAccount();
    const second = await sendingAccount();
    await nameAccount({ sending: first, displayName: '@first.label', username: 'first.shop' });
    await nameAccount({ sending: second, displayName: '@second.label', username: 'second.shop' });
    const firstBodies: unknown[] = [];
    const secondBodies: unknown[] = [];
    const secondMeta = metaSend(second, secondBodies);
    await second.harness.fast(await waitingFollowAsk(second));
    expect(secondMeta.isDone()).toBe(true);
    const firstMeta = metaSend(first, firstBodies);
    await first.harness.fast(await waitingFollowAsk(first));
    expect(firstMeta.isDone()).toBe(true);
    expect(firstBodies.map(profileUrlOf)).toEqual(['https://www.instagram.com/first.shop']);
    expect(secondBodies.map(profileUrlOf)).toEqual(['https://www.instagram.com/second.shop']);
  });
});
