import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { nextInstagramObjectId } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { getEnv } from '@/shared/config/env.config.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectRoute } from '@/tests/helpers/test-http-inject.helper.js';
import { InstagramCommentFlow } from './instagram-comment-flow.helper.js';

/** Meta's delivery route (route 61). */
const INSTAGRAM_WEBHOOK_PATH = testApiPath(
  '/app/social/channel-connections/meta/webhooks/instagram',
);

/** The temporary constraint that makes Postgres itself refuse one event key (P-D12). */
const REFUSING_CONSTRAINT = 'chk_test_instagram_webhook_events_refused_key';

/**
 * Flow: an entry the database refuses (fix-webhook-poison-entry, AC-6, the step-8 replay, P-D12).
 * A signed delivery of two entries goes through route 61 and the real database, with a temporary
 * `CHECK` constraint that makes Postgres refuse one entry's event (SQLSTATE 23514). Then the
 * account's real intake job runs. The refused entry is given up: Meta gets `200` on the first
 * delivery and on its redelivery, the other comment reaches the comment inbox, and the refused one
 * is stored nowhere. Before the fix, both deliveries answered `422` (the error handler's answer for
 * a check violation), never `200`, so Meta delivered them again and again.
 */
describe('Flow — an entry the database refuses is given up, the delivery answers 200 (e2e)', () => {
  let app: FastifyInstance;
  let flow: InstagramCommentFlow;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    await initializeI18nextForBackgroundWork();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    flow = await InstagramCommentFlow.open(app);
  });

  /** One delivery of two entries for the connected account, one comment each, signed as Meta does. */
  function signedDelivery({
    goodCommentId,
    refusedCommentId,
    postId,
  }: {
    goodCommentId: string;
    refusedCommentId: string;
    postId: string;
  }): { rawBody: string; signature: string } {
    const person = flow.instagram.person('riya');
    const entry = (commentId: string) => ({
      id: flow.account.instagramUserId,
      time: Math.floor(Date.now() / 1000),
      changes: [
        {
          field: 'comments',
          value: {
            id: commentId,
            from: { id: person.instagramUserId, username: person.username },
            media: { id: postId, media_product_type: 'FEED' },
            text: 'Price please?',
          },
        },
      ],
    });
    const rawBody = JSON.stringify({
      object: 'instagram',
      entry: [entry(goodCommentId), entry(refusedCommentId)],
    });
    const signature = createHmac('sha256', getEnv().META_APP_SECRET ?? '')
      .update(rawBody)
      .digest('hex');
    return { rawBody, signature };
  }

  function deliver({ rawBody, signature }: { rawBody: string; signature: string }) {
    return injectRoute(app, {
      method: 'POST',
      url: INSTAGRAM_WEBHOOK_PATH,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': `sha256=${signature}` },
      payload: Buffer.from(rawBody),
    });
  }

  it('Postgres refuses one entry (23514): 200 on the delivery and its redelivery, the other comment reaches the inbox, the refused one is stored nowhere', async () => {
    const goodCommentId = nextInstagramObjectId();
    const refusedCommentId = nextInstagramObjectId();
    const body = signedDelivery({
      goodCommentId,
      refusedCommentId,
      postId: nextInstagramObjectId(),
    });
    await operatorQuery.unsafe(
      `ALTER TABLE app.instagram_webhook_events ADD CONSTRAINT ${REFUSING_CONSTRAINT} CHECK (event_key <> 'comment:${refusedCommentId}')`,
    );
    try {
      const first = await deliver(body);
      const again = await deliver(body);

      expect(first.statusCode, first.body).toBe(200);
      expect(again.statusCode, again.body).toBe(200);
    } finally {
      await operatorQuery.unsafe(
        `ALTER TABLE app.instagram_webhook_events DROP CONSTRAINT IF EXISTS ${REFUSING_CONSTRAINT}`,
      );
    }

    await flow.processEvents();

    const events = await operatorQuery<Array<{ event_key: string; processed: boolean }>>`
      SELECT event_key, processed_at IS NOT NULL AS processed
      FROM app.instagram_webhook_events
      WHERE organization_id = ${flow.team.organization.id}
      ORDER BY created_at, id`;
    expect(events).toEqual([{ event_key: `comment:${goodCommentId}`, processed: true }]);
    const inbox = await operatorQuery<Array<{ instagram_comment_id: string }>>`
      SELECT instagram_comment_id FROM app.instagram_comments
      WHERE organization_id = ${flow.team.organization.id}`;
    expect(inbox.map((row) => row.instagram_comment_id)).toEqual([goodCommentId]);
  });
});
