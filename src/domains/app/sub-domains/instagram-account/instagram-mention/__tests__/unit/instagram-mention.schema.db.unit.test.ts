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
 * no text without a read, the text cap, her contact kept (RESTRICT) and her contact erase.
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

  it('stores a mention once whatever its time — a repeat delivery with another event time stores nothing', async () => {
    const repository = new InstagramMentionRepository(operatorHandle());
    const values = {
      organization_id: organizationId,
      channel_account_id: channelAccountId,
      source: 'comment',
      instagram_media_id: '17900000000000001',
      instagram_comment_id: '17800000000000001',
    } as const;
    const first = await repository.insertOnce({
      ...values,
      public_id: generatePublicId('instagramMention'),
      mentioned_at: mentionedAt,
    });
    const repeat = await repository.insertOnce({
      ...values,
      public_id: generatePublicId('instagramMention'),
      mentioned_at: new Date(mentionedAt.getTime() + 60_000),
    });
    expect(first?.public_id).toMatch(/^igmn_/);
    expect(repeat).toBeNull();
    // The same media's caption mention is another mention.
    const caption = await repository.insertOnce({
      ...values,
      source: 'caption',
      instagram_comment_id: null,
      public_id: generatePublicId('instagramMention'),
      mentioned_at: mentionedAt,
    });
    expect(caption?.source).toBe('caption');
    const rows = await operatorQuery<Array<{ count: string }>>`
      SELECT count(*)::text AS count FROM app.instagram_mentions`;
    expect(rows).toEqual([{ count: '2' }]);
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
    expect(
      await constraintRefusing(() => insertMention({ is_text_read: true, text: 'x'.repeat(2201) })),
    ).toBe('chk_instagram_mentions_text');
  });

  it('refuses to remove a contact a mention names (RESTRICT — contacts are erased in place, CT7)', async () => {
    await insertMention({ contact_id: contactId });
    await operatorQuery`DELETE FROM app.contact_activities WHERE contact_id = ${contactId}`;
    expect(
      await constraintRefusing(
        () => operatorQuery`DELETE FROM app.contacts WHERE id = ${contactId}`,
      ),
    ).toBe('instagram_mentions_contact_fk');
  });

  it("empties her text, name and post link on the contact erase — before she was a contact too — keeping the rows and another person's (IM5)", async () => {
    await operatorQuery`UPDATE app.contacts SET username = 'her.name' WHERE id = ${contactId}`;
    await insertMention({
      contact_id: contactId,
      is_text_read: true,
      text: 'Look @shop',
      mentioned_by_username: 'her.name',
      mentioned_by_instagram_user_id: '17841400000000001',
      permalink: 'https://www.instagram.com/p/her-post/',
    });
    // Stored before she was a contact: no contact link, her username.
    await insertMention({
      instagram_media_id: '17900000000000002',
      is_text_read: true,
      text: 'Earlier @shop',
      mentioned_by_username: 'her.name',
      permalink: 'https://www.instagram.com/p/her-earlier-post/',
    });
    await insertMention({
      instagram_media_id: '17900000000000003',
      is_text_read: true,
      text: 'Someone else',
      mentioned_by_username: 'someone.else',
    });
    const erased = await new InstagramMentionRepository(operatorHandle()).eraseContactMentions({
      organizationId,
      contactId,
    });
    expect(erased).toBe(2);
    const rows = await operatorQuery<
      Array<{
        text: string | null;
        mentioned_by_username: string | null;
        mentioned_by_instagram_user_id: string | null;
        permalink: string | null;
      }>
    >`SELECT text, mentioned_by_username, mentioned_by_instagram_user_id, permalink
      FROM app.instagram_mentions ORDER BY instagram_media_id`;
    const emptied = {
      text: null,
      mentioned_by_username: null,
      mentioned_by_instagram_user_id: null,
      permalink: null,
    };
    expect(rows).toEqual([
      emptied,
      emptied,
      {
        text: 'Someone else',
        mentioned_by_username: 'someone.else',
        mentioned_by_instagram_user_id: null,
        permalink: null,
      },
    ]);
  });
});
