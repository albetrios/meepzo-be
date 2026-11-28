import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { InstagramCommentRepository } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import type { InstagramCommentAnsweredFilter } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.constants.js';
import { instagram_comments } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationCommentLog } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator connection as a repository's handle (RLS bypassed — the table's own checks). */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/** The constraint a refused statement named, or `null` when it was not refused. */
async function constraintRefusing(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    return getPostgresConstraintName(error) ?? 'unknown';
  }
}

/**
 * `app.instagram_comments` (feat-instagram-engage routes-final § 1.3, ROUTE row R1) against the
 * database: the month part a row lands in, once per Meta comment id, the checks, the contact
 * erase, and FORCE RLS with the retention arm.
 */
describe('app.instagram_comments (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  let instagramAccountId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: owner.id })).id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
  });

  /** One comment row's values, any column overridden. */
  function values(overrides: Partial<typeof instagram_comments.$inferInsert> = {}) {
    return {
      public_id: generatePublicId('instagramComment'),
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      instagram_media_id: '17900000000000001',
      instagram_comment_id: '17800000000000001',
      contact_id: contactId,
      commenter_username: 'pune.bakes',
      commenter_instagram_user_id: '17841400000000001',
      text: 'Price?',
      commented_at: new Date(),
      ...overrides,
    };
  }

  it('lands in its month part, never the DEFAULT part', async () => {
    await getOperatorDatabase().insert(instagram_comments).values(values());
    const [row] = await operatorQuery<Array<{ part: string }>>`
      SELECT tableoid::regclass::text AS part FROM app.instagram_comments`;
    expect(row?.part).toMatch(/^app\.instagram_comments_p\d{6}$/);
  });

  it('stores a Meta comment once per account (the intake’s insert-once)', async () => {
    const repository = new InstagramCommentRepository(operatorHandle());
    expect(await repository.insertOnce(values())).toBe(true);
    expect(await repository.insertOnce(values())).toBe(false);
    const [count] = await operatorQuery<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM app.instagram_comments`;
    expect(count?.count).toBe(1);
  });

  it('refuses a bad Meta id, an unknown reply state, a hidden flag without its time, too long a text', async () => {
    const database = getOperatorDatabase();
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_comments).values(values({ instagram_comment_id: 'abc' })),
      ),
    ).toBe('chk_instagram_comments_ids');
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_comments).values(values({ reply_state: 'automation' })),
      ),
    ).toBe('chk_instagram_comments_reply_state');
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_comments).values(values({ is_hidden: true })),
      ),
    ).toBe('chk_instagram_comments_hidden');
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_comments).values(values({ text: 'x'.repeat(2201) })),
      ),
    ).toBe('chk_instagram_comments_text');
    expect(
      await constraintRefusing(() =>
        database.insert(instagram_comments).values(values({ reply_state: 'team' })),
      ),
    ).toBe('chk_instagram_comments_replied');
  });

  it('empties her text and name on the contact erase, keeping the row', async () => {
    await getOperatorDatabase().insert(instagram_comments).values(values());
    const erased = await new InstagramCommentRepository(operatorHandle()).eraseContactComments({
      organizationId,
      contactId,
    });
    expect(erased).toBe(1);
    const [row] = await operatorQuery<
      Array<{
        text: string | null;
        commenter_username: string | null;
        commenter_instagram_user_id: string | null;
      }>
    >`SELECT text, commenter_username, commenter_instagram_user_id FROM app.instagram_comments`;
    expect(row).toEqual({
      text: null,
      commenter_username: null,
      commenter_instagram_user_id: null,
    });
  });

  it("reads an automation's sent public reply from the comment log, never stored on the row (K1)", async () => {
    const commentedAt = new Date('2026-11-28T09:00:00.000Z');
    await getOperatorDatabase()
      .insert(instagram_comments)
      .values([
        values({ instagram_comment_id: '17800000000000001', commented_at: commentedAt }),
        values({ instagram_comment_id: '17800000000000002', commented_at: commentedAt }),
        values({
          instagram_comment_id: '17800000000000003',
          commented_at: commentedAt,
          reply_state: 'team',
          replied_at: commentedAt,
        }),
      ]);
    const automation = await insertAutomation({ organizationId, instagramAccountId });
    const repliedAt = new Date('2026-11-28T09:01:00.000Z');
    for (const instagramCommentId of ['17800000000000001', '17800000000000003']) {
      await insertAutomationCommentLog({
        organizationId,
        automationId: automation.id,
        contactId,
        instagram_media_id: '17900000000000001',
        instagram_comment_id: instagramCommentId,
        public_reply_status: 'sent',
        public_reply_text: 'Sent you a DM!',
        public_reply_at: repliedAt,
      });
    }
    const repository = new InstagramCommentRepository(operatorHandle());
    const listed = async (answered: InstagramCommentAnsweredFilter) =>
      (
        await repository.list({
          organizationId,
          channelAccountId,
          instagramMediaId: undefined,
          answered,
          limit: 10,
          after: undefined,
        })
      ).items.map((item) => [item.instagram_comment_id, item.automation_reply?.text ?? null]);

    expect(await listed('automation')).toEqual([['17800000000000001', 'Sent you a DM!']]);
    expect(await listed('none')).toEqual([['17800000000000002', null]]);
    // The team wins over an automation (IC2).
    expect(await listed('team')).toEqual([['17800000000000003', 'Sent you a DM!']]);
    expect(await listed('any')).toHaveLength(3);
    const [stored] = await operatorQuery<Array<{ reply_state: string }>>`
      SELECT reply_state FROM app.instagram_comments WHERE instagram_comment_id = '17800000000000001'`;
    expect(stored?.reply_state).toBe('none');
  });

  it('is FORCE RLS with the retention arm in USING only', async () => {
    const [table] = await operatorQuery<Array<{ relforcerowsecurity: boolean }>>`
      SELECT relforcerowsecurity FROM pg_class WHERE oid = 'app.instagram_comments'::regclass`;
    expect(table?.relforcerowsecurity).toBe(true);
    const [policy] = await operatorQuery<Array<{ qual: string; with_check: string }>>`
      SELECT qual, with_check FROM pg_policies
      WHERE schemaname = 'app' AND tablename = 'instagram_comments'`;
    expect(policy?.qual).toContain('app.global_retention_cleanup');
    expect(policy?.with_check).not.toContain('app.global_retention_cleanup');
  });
});
