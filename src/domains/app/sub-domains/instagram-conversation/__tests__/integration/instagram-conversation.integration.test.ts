import { decodeListCursor } from '@/shared/utils/http/pagination.util.js';
import { Queue } from 'bullmq';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  CONTACT_AD_CHAT_WINDOW_MS,
  CONTACT_CHAT_WINDOW_MS,
} from '@/domains/app/sub-domains/contact/contact.constants.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type InstagramConversationFixtureRow,
  insertInstagramConversation,
  insertInstagramConversationMessage,
  readInstagramConversationRow,
  readMembership,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import {
  insertLanes,
  readLaneRows,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  INSTAGRAM_SEND_FAST_QUEUE_NAME,
  enqueueInstagramSendFastMessage,
  instagramSendFastMessageJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import {
  INSTAGRAM_SEND_SLOW_QUEUE_NAME,
  instagramSendLaneTurnJobId,
} from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-slow.queue.js';

const CONVERSATIONS_PATH = testApiPath('/app/social/instagram/conversations');

/** The path of one conversation, or of one of its actions. */
function conversationPath(conversationPublicId: string, action?: string): string {
  return `${CONVERSATIONS_PATH}/${conversationPublicId}${action === undefined ? '' : `/${action}`}`;
}

/** The Instagram conversation object as the routes answer it (2.A.6). */
interface ConversationAnswer {
  id: string;
  contact: { id: string; username: string | null };
  channel_account_id: string;
  state: string;
  taken_by: string | null;
  taken_by_member_id: string | null;
  snoozed_until: string | null;
  unread_count: number;
  last_message: { sender_type: string; kind: string | null; preview: string | null };
  window: { is_open: boolean; ends_at: string | null; kind: string };
  updated_at: string;
}

/**
 * Routes 155–162 of the team inbox (feat-instagram-inbox routes-final § 2.A, ROUTE row R7) over
 * HTTP: the list and its filters, the counts, the changes poll and its cursor, one conversation,
 * the change (state, assignment, snooze, `record_changed`), take / release with their conflicts,
 * mark read, the Viewer's reads and refused writes, the audit entries, team-only, and another
 * organization's conversation (404, unchanged).
 */
describe('Instagram conversation routes (list, counts, changes, open, change, take, release, read)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };
  let conversation: InstagramConversationFixtureRow;
  let contactPublicId: string;
  let contactId: number;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
    account = await insertInstagramAccount({ organizationId: team.organization.id });
    const contact = await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      username: 'jane.doe',
      tags: ['vip'],
      last_direct_message_received_at: new Date(),
    });
    contactPublicId = contact.public_id;
    contactId = contact.id;
    conversation = await insertInstagramConversation({
      organizationId: team.organization.id,
      channelAccountId: account.channel_account_id,
      contactId: contact.id,
      state: 'waiting_on_us',
      unread_count: 2,
      last_message_preview: 'Do you ship to Pune?',
    });
  });

  function dataOf<T>(response: InjectHttpResult): T {
    return (response.json() as { data: T }).data;
  }

  function errorOf(response: InjectHttpResult): { reason?: string; errors?: { field: string }[] } {
    return (response.json() as { error: { reason?: string; errors?: { field: string }[] } }).error;
  }

  function request({
    method,
    url,
    token = team.editorToken,
    payload,
  }: {
    method: 'GET' | 'PATCH' | 'POST' | 'DELETE';
    url: string;
    token?: string;
    payload?: unknown;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method,
      url,
      token,
      ...(payload === undefined ? {} : { payload }),
    });
  }

  describe('reads (155–158)', () => {
    it('lists the conversation with its contact, window and newest message, and filters it', async () => {
      const list = await request({
        method: 'GET',
        url: CONVERSATIONS_PATH,
        token: team.viewerToken,
      });
      expect(list.statusCode).toBe(200);
      const [item] = dataOf<ConversationAnswer[]>(list);
      expect(item).toMatchObject({
        id: conversation.public_id,
        contact: { id: contactPublicId, username: 'jane.doe' },
        channel_account_id: account.public_id,
        state: 'waiting_on_us',
        taken_by: null,
        unread_count: 2,
        last_message: { sender_type: 'contact', preview: 'Do you ship to Pune?' },
        window: { is_open: true, kind: 'standard' },
      });
      const filters: Array<[string, number]> = [
        ['state=closed', 0],
        ['state=waiting_on_us', 1],
        ['assignee=none', 1],
        ['assignee=me', 0],
        ['is_unread=true', 1],
        ['is_unread=false', 0],
        ['is_window_closing=true', 0],
        ['tag=vip', 1],
        ['tag=other', 0],
        ['q=jane', 1],
        ['q=nobody', 0],
        [`channel_account_id=${account.public_id}`, 1],
        ['channel_account_id=cha_000000000000000000000', 0],
      ];
      for (const [query, expected] of filters) {
        const page = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?${query}` });
        expect(page.statusCode, query).toBe(200);
        expect(dataOf<unknown[]>(page), query).toHaveLength(expected);
      }
    });

    it('lists the window closing within 2 hours', async () => {
      await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
        last_direct_message_received_at: new Date(
          Date.now() - CONTACT_CHAT_WINDOW_MS + 60 * 60 * 1000,
        ),
      }).then((closing) =>
        insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: closing.id,
        }),
      );
      const page = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?is_window_closing=true`,
      });
      expect(dataOf<unknown[]>(page)).toHaveLength(1);
    });

    it('lists the ad window closing within 2 hours, not a 24-hour end the ad window outlasts (L-D5)', async () => {
      const hour = 60 * 60 * 1000;
      const conversationWith = async ({
        lastDirectMessageAt,
        adStartedAt,
      }: {
        lastDirectMessageAt: Date;
        adStartedAt: Date;
      }) => {
        const contact = await insertContact({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          last_direct_message_received_at: lastDirectMessageAt,
        });
        await operatorQuery`UPDATE app.contact_activities SET ad_conversation_started_at = ${adStartedAt}
          WHERE contact_id = ${contact.id}`;
        return insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact.id,
        });
      };
      // Her ad window ends in an hour; her last DM is three days old.
      const adClosing = await conversationWith({
        lastDirectMessageAt: new Date(Date.now() - 72 * hour),
        adStartedAt: new Date(Date.now() - CONTACT_AD_CHAT_WINDOW_MS + hour),
      });
      // Her 24-hour window ends in an hour, but her ad window stays open for days.
      await conversationWith({
        lastDirectMessageAt: new Date(Date.now() - CONTACT_CHAT_WINDOW_MS + hour),
        adStartedAt: new Date(Date.now() - 24 * hour),
      });
      const page = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?is_window_closing=true`,
      });
      expect(dataOf<ConversationAnswer[]>(page).map((item) => item.id)).toEqual([
        adClosing.public_id,
      ]);
    });

    it('pages newest message first with a cursor', async () => {
      const older = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const olderConversation = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: older.id,
        last_message_at: new Date(Date.now() - 60_000),
      });
      const first = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?limit=1` });
      expect(dataOf<ConversationAnswer[]>(first).map((item) => item.id)).toEqual([
        conversation.public_id,
      ]);
      const next = (first.json() as { meta: { pagination: { next: string } } }).meta.pagination
        .next;
      const second = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}?limit=1&after=${encodeURIComponent(next)}`,
      });
      expect(dataOf<ConversationAnswer[]>(second).map((item) => item.id)).toEqual([
        olderConversation.public_id,
      ]);
    });

    it('refuses a short q and an unknown parameter with 400', async () => {
      for (const query of ['q=j', 'sort=name']) {
        const page = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}?${query}` });
        expect(page.statusCode, query).toBe(400);
      }
    });

    it('counts unread, mine, unassigned and waiting on us', async () => {
      const counts = await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` });
      expect(counts.statusCode).toBe(200);
      expect(dataOf(counts)).toEqual({ unread: 1, mine: 0, unassigned: 1, waiting_on_us: 1 });
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      expect(dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` }))).toEqual(
        {
          unread: 1,
          mine: 1,
          unassigned: 0,
          waiting_on_us: 1,
        },
      );
      // After a read and a release (AC-1.3): nothing unread, nothing mine, one unassigned.
      await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        payload: {},
      });
      await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
        payload: {},
      });
      expect(
        dataOf(await request({ method: 'GET', url: `${CONVERSATIONS_PATH}/counts` })),
      ).toMatchObject({ unread: 0, mine: 0, unassigned: 1 });
    });

    it('polls changes from a first time, then from next_since — trailing the newest change by the settle horizon — and asks for a reload after 24 hours', async () => {
      const since = new Date(Date.now() - 60_000).toISOString();
      const first = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${since}`,
      });
      expect(first.statusCode).toBe(200);
      const firstBody = first.json() as {
        data: ConversationAnswer[];
        meta: { next_since: string; is_full_reload_needed: boolean };
      };
      expect(firstBody.data.map((item) => item.id)).toEqual([conversation.public_id]);
      expect(firstBody.meta.is_full_reload_needed).toBe(false);
      // next_since trails the newest change by the settle horizon (30 s): a change still committing
      // is read again — inside the window the same conversation comes back and the cursor holds.
      const repeat = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(firstBody.meta.next_since)}`,
      });
      expect(repeat.statusCode, repeat.body).toBe(200);
      const repeatBody = repeat.json() as {
        data: ConversationAnswer[];
        meta: { next_since: string };
      };
      expect(repeatBody.data.map((item) => item.id)).toEqual([conversation.public_id]);
      // The cursor follows the horizon (now − 30 s): it moves forward, never past it — so a
      // change still inside the window is read again (cursors are sealed, compare what they carry).
      const firstAt = Date.parse(decodeListCursor(firstBody.meta.next_since)?.created_at ?? '');
      const repeatAt = Date.parse(decodeListCursor(repeatBody.meta.next_since)?.created_at ?? '');
      expect(repeatAt).toBeGreaterThanOrEqual(firstAt);
      expect(repeatAt).toBeLessThanOrEqual(Date.now() - 29_000);
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
      const changed = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${encodeURIComponent(firstBody.meta.next_since)}`,
      });
      expect(dataOf<ConversationAnswer[]>(changed).map((item) => item.taken_by)).toEqual([
        'team_member',
      ]);
      const stale = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=${new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()}`,
      });
      expect(
        (stale.json() as { meta: { is_full_reload_needed: boolean } }).meta.is_full_reload_needed,
      ).toBe(true);
      expect(dataOf<unknown[]>(stale)).toHaveLength(0);
      const malformed = await request({
        method: 'GET',
        url: `${CONVERSATIONS_PATH}/changes?since=yesterday`,
      });
      expect(malformed.statusCode).toBe(400);
      expect(errorOf(malformed).errors?.[0]?.field).toBe('since');
    });

    it('opens one conversation, and answers 404 instagram_conversation_not_found once its contact is erased', async () => {
      const opened = await request({
        method: 'GET',
        url: conversationPath(conversation.public_id),
      });
      expect(opened.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(opened).id).toBe(conversation.public_id);
      const erased = await request({
        method: 'DELETE',
        url: testApiPath(`/app/contacts/${contactPublicId}`),
        token: team.ownerToken,
      });
      expect(erased.statusCode).toBe(204);
      const gone = await request({ method: 'GET', url: conversationPath(conversation.public_id) });
      expect(gone.statusCode).toBe(404);
      expect(errorOf(gone).reason).toBe('instagram_conversation_not_found');
    });
  });

  describe('writes (159–162)', () => {
    it('changes state, assigns, snoozes and audits the changed fields', async () => {
      const editorMembership = await readMembership({
        organizationId: team.organization.id,
        userId: team.editor.id,
      });
      const snoozedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const changed = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: {
          state: 'closed',
          taken_by_member_id: editorMembership.public_id,
          snoozed_until: snoozedUntil,
        },
      });
      expect(changed.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(changed)).toMatchObject({
        state: 'closed',
        taken_by: 'team_member',
        taken_by_member_id: editorMembership.public_id,
        snoozed_until: snoozedUntil,
      });
      const audits = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.instagram_conversation.update',
      });
      expect(audits[0]?.metadata).toMatchObject({
        instagram_conversation_public_id: conversation.public_id,
        changed_fields: ['state', 'taken_by_member_id', 'snoozed_until'],
      });
      const unassigned = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: { taken_by_member_id: null, snoozed_until: null },
      });
      expect(dataOf<ConversationAnswer>(unassigned)).toMatchObject({
        taken_by: null,
        taken_by_member_id: null,
        snoozed_until: null,
      });
    });

    it('refuses a past snooze, an unknown member, an empty body (400) and a stale expected_updated_at (409)', async () => {
      const refusals: Array<[unknown, number]> = [
        [{ snoozed_until: new Date(Date.now() - 60_000).toISOString() }, 400],
        [{ snoozed_until: new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString() }, 400],
        [{ taken_by_member_id: 'mem_000000000000000000000' }, 400],
        [{}, 400],
        [{ state: 'closed', expected_updated_at: '2020-01-01T00:00:00.000Z' }, 409],
      ];
      for (const [payload, status] of refusals) {
        const response = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload,
        });
        expect(response.statusCode, JSON.stringify(payload)).toBe(status);
      }
      expect((await readInstagramConversationRow(conversation.id))?.state).toBe('waiting_on_us');
    });

    it('closing a taken conversation ends the hold — the automations resume (I-D3, CV4, AC-3.2)', async () => {
      await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });

      const closed = await request({
        method: 'PATCH',
        url: conversationPath(conversation.public_id),
        payload: { state: 'closed' },
      });

      expect(closed.statusCode, closed.body).toBe(200);
      expect(dataOf<ConversationAnswer>(closed)).toMatchObject({
        state: 'closed',
        taken_by: null,
        taken_by_member_id: null,
      });
    });

    it('takes, keeps a repeat unchanged, refuses another member (409) and releases', async () => {
      const taken = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
      });
      expect(taken.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(taken).taken_by).toBe('team_member');
      const again = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
      });
      expect(again.statusCode).toBe(200);
      const stolen = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'take'),
        token: team.adminToken,
      });
      expect(stolen.statusCode).toBe(409);
      expect(errorOf(stolen).reason).toBe('instagram_conversation_taken');
      const takes = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.instagram_conversation.take',
      });
      expect(takes).toHaveLength(1);
      const released = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
        token: team.adminToken,
      });
      expect(released.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(released).taken_by).toBeNull();
      const notTaken = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'release'),
      });
      expect(notTaken.statusCode).toBe(409);
      expect(errorOf(notTaken).reason).toBe('instagram_conversation_not_taken');
    });

    it('takes over a conversation the Instagram app holds', async () => {
      const other = await insertContact({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const held = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: other.id,
        taken_by: 'instagram_app',
        taken_at: new Date(),
      });
      const taken = await request({
        method: 'POST',
        url: conversationPath(held.public_id, 'take'),
      });
      expect(taken.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(taken).taken_by).toBe('team_member');
    });

    it('marks read — all, or up to a message — and answers 404 for another conversation message', async () => {
      const now = Date.now();
      const firstMessage = await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 120_000),
      });
      await insertInstagramConversationMessage({ conversation, sentAt: new Date(now - 60_000) });
      const upTo = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: firstMessage },
      });
      expect(upTo.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(upTo).unread_count).toBe(1);
      const all = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
      });
      expect(dataOf<ConversationAnswer>(all).unread_count).toBe(0);
      const unknown = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        payload: { up_to_message_id: 'igcm_000000000000000000000' },
      });
      expect(unknown.statusCode).toBe(404);
      expect(errorOf(unknown).reason).toBe('instagram_conversation_message_not_found');
    });

    it('marks read up to a message — her reactions after it never count as unread, as at the intake (fix-mark-read-reactions AC-1, AC-2)', async () => {
      const now = Date.now();
      const cut = await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 240_000),
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 180_000),
        kind: 'reaction',
      });
      await insertInstagramConversationMessage({
        conversation,
        sentAt: new Date(now - 120_000),
        kind: 'reaction',
      });
      const reactionsOnly = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: cut },
      });
      expect(reactionsOnly.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(reactionsOnly).unread_count).toBe(0);

      await insertInstagramConversationMessage({ conversation, sentAt: new Date(now - 60_000) });
      const textAndReactions = await request({
        method: 'POST',
        url: conversationPath(conversation.public_id, 'read'),
        token: team.viewerToken,
        payload: { up_to_message_id: cut },
      });
      expect(textAndReactions.statusCode).toBe(200);
      expect(dataOf<ConversationAnswer>(textAndReactions).unread_count).toBe(1);
    });

    it("refuses the Viewer's change, take and release with 403", async () => {
      for (const [method, action, payload] of [
        ['PATCH', undefined, { state: 'closed' }],
        ['POST', 'take', undefined],
        ['POST', 'release', undefined],
      ] as const) {
        const response = await request({
          method,
          url: conversationPath(conversation.public_id, action),
          token: team.viewerToken,
          ...(payload === undefined ? {} : { payload }),
        });
        expect(response.statusCode, `${method} ${action ?? ''}`).toBe(403);
      }
    });
  });

  describeWithHardeningFlags({
    title: 'a release wakes her held DMs (fix-instagram-automation-test-run IA2; RC-4, RC-5)',
    body: () => {
      let fastQueue: Queue;
      let slowQueue: Queue;
      let heldFastJobId: string;

      // biome-ignore lint/suspicious/noDuplicateTestHooks: describeWithHardeningFlags declares this block's own describe; Biome cannot see it.
      beforeEach(async () => {
        fastQueue = new Queue(INSTAGRAM_SEND_FAST_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        slowQueue = new Queue(INSTAGRAM_SEND_SLOW_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        // Her account's lanes (all idle), a fast DM and a slow opening reply of her run, waiting.
        await insertLanes({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
        });
        const automation = await insertAutomation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          status: 'live',
        });
        const run = await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: automation.id,
          contactId,
          isOpenKeyLeftOut: true,
        });
        const fast = await insertInstagramOutgoingMessage({
          run,
          channelAccountId: account.channel_account_id,
          lane: 'fast',
          channel: 'direct',
          status: 'waiting',
          reason: null,
        });
        await insertInstagramOutgoingMessage({
          run: await insertAutomationRun({
            organizationId: team.organization.id,
            automationId: automation.id,
            contactId,
            isOpenKeyLeftOut: true,
          }),
          channelAccountId: account.channel_account_id,
          lane: 'slow',
          channel: 'private_reply',
          message_type: 'opening_message',
          message_number: null,
          status: 'waiting',
          reason: null,
        });
        // The conversation is taken: the fast lane refused her DM `conversation_taken` and held its
        // ticket 5 minutes (the hold's delay).
        await request({ method: 'POST', url: conversationPath(conversation.public_id, 'take') });
        const ticket = {
          organizationPublicId: team.organization.public_id,
          channelAccountPublicId: account.public_id,
          instagramMessagePublicId: fast.public_id,
          automationRunStartedAt: fast.automation_run_started_at.toISOString(),
          tries: 0,
        };
        await enqueueInstagramSendFastMessage({ ...ticket, delayMilliseconds: 5 * 60_000 });
        heldFastJobId = instagramSendFastMessageJobId(ticket);
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('delayed');
      });

      afterEach(async () => {
        // Only this test's own jobs: other suites can leave jobs on the shared test queues.
        await (await fastQueue.getJob(heldFastJobId))?.remove();
        for (const lane of await readLaneRows(account.channel_account_id)) {
          if (lane.lane === 'fast') continue;
          const jobId = instagramSendLaneTurnJobId({
            lane: lane.lane as 'slow' | 'reply' | 'broadcast',
            channelAccountPublicId: account.public_id,
            turnNumber: Number(lane.turn_number),
          });
          await (await slowQueue.getJob(jobId))?.remove();
        }
        await fastQueue.close();
        await slowQueue.close();
      });

      /** Her held fast ticket runs now, and the idle slow lane is due now with its turn ticket. */
      async function expectHeldMessagesWoken(): Promise<void> {
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('waiting');
        const slow = (await readLaneRows(account.channel_account_id)).find(
          (lane) => lane.lane === 'slow',
        );
        expect(slow).toMatchObject({ state: 'ready', turn_number: '1' });
        const slowJobId = instagramSendLaneTurnJobId({
          lane: 'slow',
          channelAccountPublicId: account.public_id,
          turnNumber: 1,
        });
        expect(await slowQueue.getJob(slowJobId)).toBeDefined();
      }

      it('route 161 — the release promotes her held fast DM and tickets the slow lane at once', async () => {
        const released = await request({
          method: 'POST',
          url: conversationPath(conversation.public_id, 'release'),
        });

        expect(released.statusCode, released.body).toBe(200);
        expect(dataOf<ConversationAnswer>(released).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });

      it('route 159 — closing the taken conversation wakes them the same way', async () => {
        const closed = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { state: 'closed' },
        });

        expect(closed.statusCode, closed.body).toBe(200);
        expect(dataOf<ConversationAnswer>(closed).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });

      it('route 159 — unassigning wakes them; a change that keeps the holder does not', async () => {
        const snoozed = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { snoozed_until: new Date(Date.now() + 60 * 60_000).toISOString() },
        });
        expect(snoozed.statusCode, snoozed.body).toBe(200);
        expect(await (await fastQueue.getJob(heldFastJobId))?.getState()).toBe('delayed');

        const unassigned = await request({
          method: 'PATCH',
          url: conversationPath(conversation.public_id),
          payload: { taken_by_member_id: null },
        });

        expect(unassigned.statusCode, unassigned.body).toBe(200);
        expect(dataOf<ConversationAnswer>(unassigned).taken_by).toBeNull();
        await expectHeldMessagesWoken();
      });
    },
  });

  it("answers 404 instagram_conversation_not_found for another organization's conversation and leaves it unchanged", async () => {
    const otherTeam = await createInstagramTeam();
    const otherAccount = await insertInstagramAccount({
      organizationId: otherTeam.organization.id,
    });
    const otherContact = await insertContact({
      organizationId: otherTeam.organization.id,
      instagramAccountId: otherAccount.id,
    });
    const foreign = await insertInstagramConversation({
      organizationId: otherTeam.organization.id,
      channelAccountId: otherAccount.channel_account_id,
      contactId: otherContact.id,
      unread_count: 3,
    });
    const attempts = [
      await request({ method: 'GET', url: conversationPath(foreign.public_id) }),
      await request({
        method: 'PATCH',
        url: conversationPath(foreign.public_id),
        payload: { state: 'closed' },
      }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'take') }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'release') }),
      await request({ method: 'POST', url: conversationPath(foreign.public_id, 'read') }),
    ];
    for (const attempt of attempts) {
      expect(attempt.statusCode).toBe(404);
      expect(errorOf(attempt).reason).toBe('instagram_conversation_not_found');
    }
    expect(await readInstagramConversationRow(foreign.id)).toMatchObject({
      state: 'open',
      taken_by: null,
      unread_count: 3,
    });
  });

  it('is team-only: a personal organization reads 404 team_organization_required and writes 422', async () => {
    const personal = await createPersonalOrganizationWithInstagramCodes({
      permissionCodes: [APP_PERMISSIONS.CONTACT_READ, APP_PERMISSIONS.CONTACT_UPDATE],
    });
    const read = await request({ method: 'GET', url: CONVERSATIONS_PATH, token: personal.token });
    expect(read.statusCode).toBe(404);
    expect(errorOf(read).reason).toBe('team_organization_required');
    const write = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'take'),
      token: personal.token,
    });
    expect(write.statusCode).toBe(422);
    // Mark read (162) is a write too: 422, never the read refusal.
    const markRead = await request({
      method: 'POST',
      url: conversationPath(conversation.public_id, 'read'),
      token: personal.token,
    });
    expect(markRead.statusCode).toBe(422);
  });
});
