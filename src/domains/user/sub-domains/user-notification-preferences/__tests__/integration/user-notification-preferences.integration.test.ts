import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

describe('User Notification Preferences Sub-Domain — Integration', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const { app: testApplication } = await createTestApp();
    app = testApplication;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  /** One kind × channel of a preferences response. */
  function channelOf(body: unknown, kind: string, channel: string) {
    const data = (
      body as { data: { kinds: Array<{ kind: string; channels: Array<{ channel: string }> }> } }
    ).data;
    const channels = data.kinds.find((entry) => entry.kind === kind)?.channels ?? [];
    return channels.find((entry) => entry.channel === channel);
  }

  describe('PUT /api/v1/users/me/notification-preferences (route 136)', () => {
    it('returns 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        payload: { kinds: [] },
      });
      expect(response.statusCode).toBe(401);
    });

    it.each([
      ['an unknown field', { unknown_field: true }],
      ['an empty list', { kinds: [] }],
      ['the SMS channel', { kinds: [{ kind: 'billing', channel: 'SMS', is_enabled: true }] }],
      ['an unknown kind', { kinds: [{ kind: 'security', channel: 'EMAIL', is_enabled: false }] }],
      [
        'a repeated kind × channel',
        {
          kinds: [
            { kind: 'team_change', channel: 'EMAIL', is_enabled: true },
            { kind: 'team_change', channel: 'EMAIL', is_enabled: false },
          ],
        },
      ],
    ])('returns 400 (never 500) for %s', async (_label, payload) => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await injectAuthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        token,
        payload,
      });
      expect(response.statusCode, response.body).toBe(400);
    });

    it('returns 422 notification_preference_locked for billing email off (AC-14.6)', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await injectAuthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        token,
        payload: { kinds: [{ kind: 'billing', channel: 'EMAIL', is_enabled: false }] },
      });
      expect(response.statusCode, response.body).toBe(422);
      expect((response.json() as { error: { reason: string } }).error.reason).toBe(
        'notification_preference_locked',
      );
    });

    it.each(['IN_APP', 'WEB_PUSH'] as const)(
      'returns 422 notification_channel_not_offered for %s on (the eight kinds are email only — NT2)',
      async (channel) => {
        const user = await createTestUser();
        const token = await generateTestToken({ userId: user.public_id });
        const response = await injectAuthenticated(app, {
          method: 'PUT',
          url: testApiPath('/users/me/notification-preferences'),
          token,
          payload: {
            kinds: [{ kind: 'instagram_conversation_new_message', channel, is_enabled: true }],
          },
        });
        expect(response.statusCode, response.body).toBe(422);
        expect((response.json() as { error: { reason: string } }).error.reason).toBe(
          'notification_channel_not_offered',
        );
      },
    );

    it('accepts a not-offered channel set off and writes nothing for it (NT2)', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await injectAuthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        token,
        payload: { kinds: [{ kind: 'team_change', channel: 'IN_APP', is_enabled: false }] },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(channelOf(response.json(), 'team_change', 'IN_APP')).toEqual({
        channel: 'IN_APP',
        is_enabled: false,
        is_default: true,
        is_locked: false,
        is_offered: false,
      });
    });

    it('saves one kind × channel for every type of the kind and answers the whole object', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const response = await injectAuthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        token,
        payload: {
          kinds: [{ kind: 'broadcast_or_past_comments_done', channel: 'EMAIL', is_enabled: false }],
        },
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(channelOf(response.json(), 'broadcast_or_past_comments_done', 'EMAIL')).toEqual({
        channel: 'EMAIL',
        is_enabled: false,
        is_default: false,
        is_locked: false,
        is_offered: true,
      });
      // The others keep their defaults (only the items sent change).
      expect(channelOf(response.json(), 'contact_details_left', 'EMAIL')).toMatchObject({
        is_enabled: true,
        is_default: true,
      });
    });
  });

  describe('GET /api/v1/users/me/notification-preferences (route 135)', () => {
    it('returns 401 without authentication', async () => {
      const response = await injectUnauthenticated(app, {
        method: 'GET',
        url: testApiPath('/users/me/notification-preferences'),
      });
      expect(response.statusCode).toBe(401);
    });

    it('answers the eight kinds with their defaults before any choice: email on, in-app and push off and not offered (NT1, NT3, NT4)', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });

      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/users/me/notification-preferences'),
        token,
      });

      expect(response.statusCode, response.body).toBe(200);
      const body = response.json() as { data: { kinds: unknown[] } };
      expect(body.data.kinds).toHaveLength(8);
      expect(channelOf(body, 'direct_message_limit', 'EMAIL')).toBeUndefined();
      expect(channelOf(body, 'contact_details_left', 'EMAIL')).toMatchObject({
        is_enabled: true,
        is_offered: true,
      });
      expect(channelOf(body, 'broadcast_or_past_comments_done', 'EMAIL')).toMatchObject({
        is_enabled: true,
      });
      expect(channelOf(body, 'instagram_conversation_new_message', 'EMAIL')).toMatchObject({
        is_enabled: true,
      });
      expect(channelOf(body, 'automation_problem', 'IN_APP')).toMatchObject({
        is_enabled: false,
        is_offered: false,
      });
      expect(channelOf(body, 'weekly_summary', 'WEB_PUSH')).toMatchObject({
        is_enabled: false,
        is_offered: false,
      });
      expect(channelOf(body, 'billing', 'EMAIL')).toMatchObject({
        is_enabled: true,
        is_locked: true,
      });
    });

    it('reads back the choice written by PUT', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });

      const put = await injectAuthenticated(app, {
        method: 'PUT',
        url: testApiPath('/users/me/notification-preferences'),
        token,
        payload: {
          kinds: [{ kind: 'weekly_summary', channel: 'EMAIL', is_enabled: false }],
        },
      });
      expect(put.statusCode, put.body).toBe(200);

      const read = await injectAuthenticated(app, {
        method: 'GET',
        url: testApiPath('/users/me/notification-preferences'),
        token,
      });
      expect(read.statusCode, read.body).toBe(200);
      expect(channelOf(read.json(), 'weekly_summary', 'EMAIL')).toMatchObject({
        is_enabled: false,
        is_default: false,
      });
    });

    it('accepts and ignores the retired direct_message_limit for one release: 200, nothing stored for it (change-flowdm-no-limits D32, RC-36)', async () => {
      const user = await createTestUser();
      const token = await generateTestToken({ userId: user.public_id });
      const save = (kinds: Array<{ kind: string; channel: string; is_enabled: boolean }>) =>
        injectAuthenticated(app, {
          method: 'PUT',
          url: testApiPath('/users/me/notification-preferences'),
          token,
          payload: { kinds },
        });

      const alone = await save([
        { kind: 'direct_message_limit', channel: 'IN_APP', is_enabled: false },
      ]);
      expect(alone.statusCode, alone.body).toBe(200);
      const mixed = await save([
        { kind: 'direct_message_limit', channel: 'EMAIL', is_enabled: false },
        { kind: 'weekly_summary', channel: 'EMAIL', is_enabled: false },
      ]);
      expect(mixed.statusCode, mixed.body).toBe(200);
      const body = mixed.json() as { data: { kinds: Array<{ kind: string }> } };
      expect(body.data.kinds).toHaveLength(8);
      expect(body.data.kinds.map((entry) => entry.kind)).not.toContain('direct_message_limit');
      expect(channelOf(body, 'weekly_summary', 'EMAIL')).toMatchObject({
        is_enabled: false,
        is_default: false,
      });
      const stored = await operatorQuery<{ notification_type: string }[]>`
        SELECT notification_type FROM auth.user_notification_preferences WHERE user_id = ${user.id}`;
      expect(stored.map((row) => row.notification_type)).toEqual(['report.weekly_summary']);
    });
  });
});
