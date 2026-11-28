import { beforeEach, describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { InstagramMentionRepository } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import { instagram_mentions } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repository's handle — the suite reads past RLS. */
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
 * `app.instagram_mentions` (feat-instagram-engage routes-final § 2.3, ROUTE row R2) against the
 * database: the `igmn_` id, the source list and its comment rule, once per mention, Meta's id rule,
 * no text without a read, and her contact link cleared when the contact goes.
 */
describe('app.instagram_mentions (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;
  const mentionedAt = new Date('2026-11-28T09:00:00.000Z');

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
  });

  function insertMention(values: Partial<typeof instagram_mentions.$inferInsert> = {}) {
    return getOperatorDatabase()
      .insert(instagram_mentions)
      .values({
        public_id: generatePublicId('instagramMention'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        source: 'caption',
        instagram_media_id: '17900000000000001',
        mentioned_at: mentionedAt,
        ...values,
      })
      .returning();
  }

  it('stores a caption mention with an igmn_ public id, text unread by default', async () => {
    const [row] = await insertMention();
    expect(row?.public_id).toMatch(/^igmn_[a-z0-9]{21}$/);
    expect(row).toMatchObject({ is_text_read: false, text: null, contact_id: null });
  });

  it('keeps a mention once per media, comment and time (a redelivery stores nothing new)', async () => {
    await insertMention();
    // On a partitioned table Postgres names the month part's copy of `idx_instagram_mentions_once`.
    expect(await constraintRefusing(() => insertMention())).toMatch(
      /^instagram_mentions_p\d{6}_organization_id_channel_account__idx/,
    );
    const [comment] = await insertMention({
      source: 'comment',
      instagram_comment_id: '17800000000000001',
    });
    expect(comment?.source).toBe('comment');
  });

  it('refuses an unknown source, a comment mention without its comment, and a caption with one', async () => {
    expect(await constraintRefusing(() => insertMention({ source: 'story' }))).toBe(
      'chk_instagram_mentions_source',
    );
    expect(await constraintRefusing(() => insertMention({ source: 'comment' }))).toBe(
      'chk_instagram_mentions_comment',
    );
    expect(
      await constraintRefusing(() => insertMention({ instagram_comment_id: '17800000000000002' })),
    ).toBe('chk_instagram_mentions_comment');
  });

  it("refuses a media id that is not Meta's digits, and text without a read", async () => {
    expect(await constraintRefusing(() => insertMention({ instagram_media_id: 'abc' }))).toBe(
      'chk_instagram_mentions_instagram_media_id',
    );
    expect(await constraintRefusing(() => insertMention({ text: 'Love it' }))).toBe(
      'chk_instagram_mentions_text_read',
    );
  });

  it('clears the contact link when her contact row goes, and keeps the mention (ON DELETE SET NULL)', async () => {
    const [row] = await insertMention({ contact_id: contactId });
    await operatorQuery`DELETE FROM app.contact_activities WHERE contact_id = ${contactId}`;
    await operatorQuery`DELETE FROM app.contacts WHERE id = ${contactId}`;
    const rows = await operatorQuery<Array<{ contact_id: string | null }>>`
      SELECT contact_id::text FROM app.instagram_mentions WHERE id = ${row?.id ?? 0}`;
    expect(rows).toEqual([{ contact_id: null }]);
  });

  it("empties her text and name on the contact erase, keeping the row and another person's (IM5)", async () => {
    await insertMention({
      contact_id: contactId,
      is_text_read: true,
      text: 'Look @shop',
      mentioned_by_username: 'her.name',
      mentioned_by_instagram_user_id: '17841400000000001',
    });
    await insertMention({
      instagram_media_id: '17900000000000002',
      is_text_read: true,
      text: 'Someone else',
      mentioned_by_username: 'someone.else',
    });
    const erased = await new InstagramMentionRepository(operatorHandle()).eraseContactMentions({
      organizationId,
      contactId,
    });
    expect(erased).toBe(1);
    const rows = await operatorQuery<
      Array<{
        text: string | null;
        mentioned_by_username: string | null;
        mentioned_by_instagram_user_id: string | null;
      }>
    >`SELECT text, mentioned_by_username, mentioned_by_instagram_user_id
      FROM app.instagram_mentions ORDER BY instagram_media_id`;
    expect(rows).toEqual([
      { text: null, mentioned_by_username: null, mentioned_by_instagram_user_id: null },
      {
        text: 'Someone else',
        mentioned_by_username: 'someone.else',
        mentioned_by_instagram_user_id: null,
      },
    ]);
  });
});
