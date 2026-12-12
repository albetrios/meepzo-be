import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  InstagramCommentRepository,
  type InstagramCommentReplyCheckDueRow,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import { InstagramCommentService } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import {
  createInstagramCommentReplySettleTaskHandler,
  type InstagramCommentReplySettleReaders,
  runInstagramCommentReplySettleDuty,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/workers/instagram-comment-reply-settle.processor.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const ACCOUNT_INSTAGRAM_USER_ID = '17841400000000001';
const ACCOUNT_USERNAME = 'acme.shop';
const REPLY_TEXT = 'Sent you a DM!';

/** One read the duty handed on: the due row and its claim's hold end. */
interface HandedRead {
  row: InstagramCommentReplyCheckDueRow;
  heldUntil: Date;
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

/** A Meta refusal with a code (and subcode), or an outage, as the client throws it. */
function metaError({
  code,
  subcode = null,
  category = 'http_4xx',
}: {
  code: number | null;
  subcode?: number | null;
  category?: 'http_4xx' | 'http_5xx';
}): MetaGraphApiError {
  return new MetaGraphApiError({
    errorClass: code === 190 ? 'auth' : category === 'http_4xx' ? 'refused' : 'outage',
    category,
    httpStatus: category === 'http_5xx' ? 500 : 400,
    details: { code, subcode, type: 'OAuthException', fbtraceId: null },
    fallbackMessage: 'Instagram failed',
  });
}

/** One organization with a connected account. */
async function insertOrganizationWithAccount() {
  const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  const account = await insertInstagramAccount({ organizationId: organization.id });
  return { organization, account };
}

/**
 * The unconfirmed reply's settle (change-instagram-ux-polish § 4 CM1–CM3, CM6, WC-5, ROUTE row R4)
 * against the real table: the three CHECKs; the duty lists every due comment across organizations,
 * claims each once in its organization (a reply an hour old cleared there) and hands it its read;
 * the task finds the reply (team, Meta's time, its sender — a purged sender null), counts and spaces
 * "not found" (+6, then +15 minutes after the reply), clears after the third (back to `none`, or
 * `team` for a second reply), reads a refusal as not found, puts Meta's outage and the pace's wait
 * off uncounted up to the 1-hour cap, marks a gone comment deleted, breaks the connection on 190,
 * and writes nothing once the contact erase cleared the reply. It never posts anything.
 */
describe('the unconfirmed reply settle (database)', () => {
  const savedSendingEnabled = env.SENDING_ENABLED;
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let replier: { id: number; public_id: string };
  let pace: 'normal' | 'wait';
  let isSendable: boolean;
  let listCommentReplies: ReturnType<typeof vi.fn>;
  let markConnectionBroken: ReturnType<typeof vi.fn>;
  const commentService = new InstagramCommentService({} as never);

  afterAll(() => {
    env.SENDING_ENABLED = savedSendingEnabled;
  });

  beforeEach(async () => {
    env.SENDING_ENABLED = true;
    await cleanupDatabase();
    ({ organization, account } = await insertOrganizationWithAccount());
    replier = await createTestUser();
    pace = 'normal';
    isSendable = true;
    markConnectionBroken = vi.fn(async () => true);
    listCommentReplies = vi.fn(async () => ({ items: [], nextCursor: null }));
  });

  /** A comment with a team reply sent `sentMinutesAgo` minutes ago, its read due now unless given. */
  async function insertUnconfirmedComment({
    organizationId = organization.id,
    channelAccountId = account.channel_account_id,
    sentMinutesAgo = 2,
    replyCheckCount = 0,
    isDue = true,
    isTeamAnswered = false,
    contactId = null,
  }: {
    organizationId?: number;
    channelAccountId?: number;
    sentMinutesAgo?: number;
    replyCheckCount?: number;
    isDue?: boolean;
    isTeamAnswered?: boolean;
    contactId?: number | null;
  } = {}) {
    const publicId = generatePublicId('instagramComment');
    const instagramCommentId = String(17800000000000000 + Math.floor(Math.random() * 1e9));
    await operatorQuery`
      INSERT INTO app.instagram_comments
        (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
         contact_id, text, commented_at, reply_state, replied_at, unconfirmed_reply_text,
         unconfirmed_reply_at, unconfirmed_reply_by_user_id, reply_check_count, reply_check_at)
      VALUES (${publicId}, ${organizationId}, ${channelAccountId}, '17900000000000001',
              ${instagramCommentId}, ${contactId}, 'Price?', now() - interval '1 hour',
              ${isTeamAnswered ? 'team' : 'none'},
              ${isTeamAnswered ? new Date(Date.now() - 30 * MINUTE) : null},
              ${REPLY_TEXT}, now() - make_interval(mins => ${sentMinutesAgo}), ${replier.id},
              ${replyCheckCount},
              ${isDue ? new Date(Date.now() - 1000) : new Date(Date.now() + 10 * MINUTE)})`;
    return { publicId, instagramCommentId };
  }

  async function readComment(publicId: string) {
    const [row] = await operatorQuery<
      Array<{
        reply_state: string;
        replied_at: Date | null;
        replied_by_user_id: string | null;
        unconfirmed_reply_text: string | null;
        unconfirmed_reply_at: Date | null;
        unconfirmed_reply_by_user_id: string | null;
        reply_check_count: number;
        reply_check_at: Date | null;
        deleted_at: Date | null;
      }>
    >`
      SELECT reply_state, replied_at, replied_by_user_id::text, unconfirmed_reply_text,
             unconfirmed_reply_at, unconfirmed_reply_by_user_id::text, reply_check_count,
             reply_check_at, deleted_at
      FROM app.instagram_comments WHERE public_id = ${publicId}`;
    if (row === undefined) throw new Error('comment fixture row missing');
    return row;
  }

  /** One duty round with an unlimited budget; the reads it hands on are recorded, not queued. */
  async function runDuty(): Promise<HandedRead[]> {
    const handed: HandedRead[] = [];
    const context: RepairDutyContext = { now: new Date(), isBudgetSpent: () => false };
    await runInstagramCommentReplySettleDuty({
      context,
      runInDatabaseSlot: (callback) => callback(),
      enqueueSettle: async ({ row, heldUntil }) => {
        handed.push({ row, heldUntil });
      },
    });
    return handed;
  }

  /** Runs one handed read as the `instagram-tasks` worker would. */
  async function runTask({ row, heldUntil }: HandedRead): Promise<void> {
    const handler = createInstagramCommentReplySettleTaskHandler({
      services: {
        instagramAccountService: {
          findWebhookProcessingAccount: async () => ({
            instagramAccount: {
              organizationId: row.organizationId,
              instagramAccountId: account.id,
            },
            channelAccountId: account.channel_account_id,
            instagramAccountPublicId: row.channelAccountPublicId,
            connectionStatus: 'connected',
            isAutomationEnabled: true,
            isCollaboratorsAccessGranted: false,
            encryptedAccessToken: 'v1:fake-ciphertext',
            instagramUserId: ACCOUNT_INSTAGRAM_USER_ID,
            username: ACCOUNT_USERNAME,
          }),
        },
        instagramSendAccessService: {
          readSendAccess: async () =>
            ({
              channelAccount: { organizationId: row.organizationId, channelAccountId: 1 },
              channelAccountPublicId: row.channelAccountPublicId,
              channelConnection: { organizationId: row.organizationId, channelConnectionId: 5 },
              channelConnectionPublicId: 'chc_x',
              clientBusinessId: null,
              instagramUserId: ACCOUNT_INSTAGRAM_USER_ID,
              encryptedAccessToken: 'v1:fake-ciphertext',
              isSendable,
            }) as never,
          readSendPace: async () => ({ pace, waitUntil: null }),
          buildUsageRecorder: () => undefined,
        },
        breakPort: { markConnectionBroken } as never,
        instagramCommentService: commentService,
      },
      readers: { listCommentReplies } as unknown as InstagramCommentReplySettleReaders,
    });
    await handler.run({
      organizationPublicId: row.organizationPublicId,
      taskInput: {
        channelAccountPublicId: row.channelAccountPublicId,
        commentPublicId: row.commentPublicId,
        replyCheckCount: row.replyCheckCount,
        heldUntil: heldUntil.toISOString(),
      },
      context: {
        jobId: 'job-reply-settle',
        runInDatabaseSlot: <T>(callback: () => Promise<T>) => callback(),
      } as never,
    });
  }

  /** The duty's round, then every handed read. */
  async function runRound(): Promise<HandedRead[]> {
    const handed = await runDuty();
    for (const read of handed) await runTask(read);
    return handed;
  }

  /** Makes the comment due again now (time passes). */
  async function makeDue(publicId: string): Promise<void> {
    await operatorQuery`
      UPDATE app.instagram_comments SET reply_check_at = now() - interval '1 second'
      WHERE public_id = ${publicId}`;
  }

  /** Meta's answer listing the account's reply, `minutesAgo` minutes ago. */
  function accountReply({
    minutesAgo = 1,
    text = REPLY_TEXT,
    from = { id: ACCOUNT_INSTAGRAM_USER_ID, username: ACCOUNT_USERNAME } as {
      id?: string;
      username?: string;
    },
  } = {}) {
    return {
      id: '17800000000000999',
      text,
      timestamp: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
      from,
    };
  }

  it('holds the reply, its time and next read together, its length and the count 0–3 (the three CHECKs)', async () => {
    const comment = await insertUnconfirmedComment();
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.instagram_comments SET reply_check_at = NULL WHERE public_id = ${comment.publicId}`,
      ),
    ).toMatch(/chk_instagram_comments_unconfirmed$/);
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.instagram_comments SET unconfirmed_reply_text = ${'x'.repeat(2201)} WHERE public_id = ${comment.publicId}`,
      ),
    ).toMatch(/unconfirmed_text/);
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.instagram_comments SET reply_check_count = 4 WHERE public_id = ${comment.publicId}`,
      ),
    ).toMatch(/reply_check_count/);
  });

  it('the duty claims every due comment across organizations once, holds it 5 minutes and hands it its read; a reply an hour old is cleared, not read; off without SENDING_ENABLED', async () => {
    const due = await insertUnconfirmedComment();
    const later = await insertUnconfirmedComment({ isDue: false });
    const expired = await insertUnconfirmedComment({ sentMinutesAgo: 61, replyCheckCount: 1 });
    const other = await insertOrganizationWithAccount();
    const otherDue = await insertUnconfirmedComment({
      organizationId: other.organization.id,
      channelAccountId: other.account.channel_account_id,
    });

    env.SENDING_ENABLED = false;
    expect(await runDuty()).toEqual([]);
    env.SENDING_ENABLED = true;

    const handed = await runDuty();
    expect(handed.map(({ row }) => row.commentPublicId).sort()).toEqual(
      [due.publicId, otherDue.publicId].sort(),
    );
    const handedDue = handed.find(({ row }) => row.commentPublicId === due.publicId);
    expect(handedDue?.row).toMatchObject({
      organizationPublicId: organization.public_id,
      channelAccountPublicId: account.public_id,
      replyCheckCount: 0,
    });
    const held = await readComment(due.publicId);
    expect(new Date(held?.reply_check_at as Date).getTime()).toBeGreaterThan(
      Date.now() + 4 * MINUTE,
    );
    // The task carries the claim's hold end exactly (millisecond precision in the row).
    expect(handedDue?.heldUntil.getTime()).toBe((held.reply_check_at as Date).getTime());
    expect((await readComment(later.publicId))?.unconfirmed_reply_text).toBe(REPLY_TEXT);
    expect(await readComment(expired.publicId)).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply_text: null,
      unconfirmed_reply_at: null,
      reply_check_at: null,
      reply_check_count: 0,
    });
    // A second round finds nothing: the claim moved them on.
    expect(await runDuty()).toEqual([]);
  });

  it('found → answered by the team with Meta’s time and its sender, the unconfirmed reply cleared; only the account’s reply with the same text counts (AC-6.3)', async () => {
    const comment = await insertUnconfirmedComment();
    const metaTime = new Date(Date.now() - MINUTE);
    listCommentReplies.mockResolvedValueOnce({
      items: [
        accountReply({ text: 'Another answer' }),
        accountReply({ from: { id: '17841400000000777', username: 'someone.else' } }),
        { ...accountReply(), timestamp: metaTime.toISOString(), text: `  ${REPLY_TEXT}  ` },
      ],
      nextCursor: null,
    });

    await runRound();

    expect(listCommentReplies).toHaveBeenCalledWith(
      expect.objectContaining({ instagramCommentId: comment.instagramCommentId }),
    );
    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'team',
      replied_at: metaTime,
      replied_by_user_id: String(replier.id),
      unconfirmed_reply_text: null,
      unconfirmed_reply_at: null,
      unconfirmed_reply_by_user_id: null,
      reply_check_at: null,
      reply_check_count: 0,
    });
  });

  it('finds the reply by the account’s username when Meta names no writer id, on a later page', async () => {
    const comment = await insertUnconfirmedComment();
    listCommentReplies
      .mockResolvedValueOnce({ items: [], nextCursor: 'page-2' })
      .mockResolvedValueOnce({
        items: [{ ...accountReply(), from: undefined, username: ACCOUNT_USERNAME }],
        nextCursor: null,
      });

    await runRound();

    expect(listCommentReplies).toHaveBeenLastCalledWith(
      expect.objectContaining({ after: 'page-2' }),
    );
    expect((await readComment(comment.publicId))?.reply_state).toBe('team');
  });

  it('not found three times → read at +6 and +15 minutes after the reply, then cleared back to none; an old reply of the same text does not count (AC-6.3)', async () => {
    const comment = await insertUnconfirmedComment();
    listCommentReplies.mockResolvedValue({
      items: [accountReply({ minutesAgo: 20 })],
      nextCursor: null,
    });

    await runRound();
    let row = await readComment(comment.publicId);
    expect(row.reply_check_count).toBe(1);
    const sentAt = (row.unconfirmed_reply_at as Date).getTime();
    expect((row.reply_check_at as Date).getTime() - sentAt).toBeGreaterThanOrEqual(6 * MINUTE);
    expect((row.reply_check_at as Date).getTime() - sentAt).toBeLessThan(7 * MINUTE);

    await makeDue(comment.publicId);
    await runRound();
    row = await readComment(comment.publicId);
    expect(row.reply_check_count).toBe(2);
    expect((row.reply_check_at as Date).getTime() - sentAt).toBeGreaterThanOrEqual(15 * MINUTE);

    await makeDue(comment.publicId);
    await runRound();
    expect(listCommentReplies).toHaveBeenCalledTimes(3);
    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'none',
      replied_at: null,
      unconfirmed_reply_text: null,
      reply_check_at: null,
      reply_check_count: 0,
    });
  });

  it('a second reply to a team-answered comment, never posted, settles back to team as it was', async () => {
    const comment = await insertUnconfirmedComment({ replyCheckCount: 2, isTeamAnswered: true });
    const before = await readComment(comment.publicId);

    await runRound();

    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'team',
      replied_at: before?.replied_at,
      replied_by_user_id: null,
      unconfirmed_reply_at: null,
    });
  });

  it('a refused read counts as not found (routes-final CMQ1)', async () => {
    const comment = await insertUnconfirmedComment();
    listCommentReplies.mockRejectedValueOnce(metaError({ code: 10 }));

    await runRound();

    expect((await readComment(comment.publicId))?.reply_check_count).toBe(1);
  });

  it('Meta down or the pace at wait → read again in 5 minutes, not counted; past the 1-hour cap cleared (AC-6.3)', async () => {
    const comment = await insertUnconfirmedComment({ replyCheckCount: 1 });
    listCommentReplies.mockRejectedValueOnce(metaError({ code: null, category: 'http_5xx' }));

    await runRound();
    let row = await readComment(comment.publicId);
    expect(row.reply_check_count).toBe(1);
    expect((row.reply_check_at as Date).getTime()).toBeGreaterThan(Date.now() + 4 * MINUTE);

    pace = 'wait';
    await makeDue(comment.publicId);
    await runRound();
    row = await readComment(comment.publicId);
    expect(listCommentReplies).toHaveBeenCalledTimes(1);
    expect(row.reply_check_count).toBe(1);
    expect(row.unconfirmed_reply_text).toBe(REPLY_TEXT);

    // Sent 58 minutes ago: the next try would land past the hour — settled as not found.
    pace = 'normal';
    await operatorQuery`
      UPDATE app.instagram_comments SET unconfirmed_reply_at = now() - interval '58 minutes'
      WHERE public_id = ${comment.publicId}`;
    await makeDue(comment.publicId);
    listCommentReplies.mockRejectedValueOnce(metaError({ code: null, category: 'http_5xx' }));
    await runRound();
    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply_text: null,
      reply_check_at: null,
    });
  });

  it('the comment gone on Instagram → marked deleted and cleared; Meta’s 190 → the connection breaks and the reply is cleared', async () => {
    const gone = await insertUnconfirmedComment();
    listCommentReplies.mockRejectedValueOnce(metaError({ code: 100, subcode: 33 }));
    await runRound();
    expect(await readComment(gone.publicId)).toMatchObject({
      deleted_at: expect.any(Date),
      unconfirmed_reply_text: null,
      reply_check_at: null,
    });

    const broken = await insertUnconfirmedComment();
    listCommentReplies.mockRejectedValueOnce(metaError({ code: 190 }));
    await runRound();
    expect(markConnectionBroken).toHaveBeenCalledTimes(1);
    expect(await readComment(broken.publicId)).toMatchObject({
      reply_state: 'none',
      deleted_at: null,
      unconfirmed_reply_text: null,
    });
  });

  it('an account that cannot send now reads again in 5 minutes, uncounted, no Meta call; the 1-hour cap clears it if that lasts', async () => {
    const comment = await insertUnconfirmedComment({ replyCheckCount: 1 });
    isSendable = false;

    await runRound();

    expect(listCommentReplies).not.toHaveBeenCalled();
    const row = await readComment(comment.publicId);
    expect(row).toMatchObject({ reply_check_count: 1, unconfirmed_reply_text: REPLY_TEXT });
    expect((row.reply_check_at as Date).getTime()).toBeGreaterThan(Date.now() + 4 * MINUTE);

    // Still not sendable 58 minutes after the reply: the next try lands past the hour — cleared.
    await operatorQuery`
      UPDATE app.instagram_comments SET unconfirmed_reply_at = now() - interval '58 minutes'
      WHERE public_id = ${comment.publicId}`;
    await makeDue(comment.publicId);
    await runRound();
    expect(listCommentReplies).not.toHaveBeenCalled();
    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply_at: null,
      reply_check_at: null,
    });
  });

  it('two tasks for one comment (the first claim’s task late, a later claim made): only the latest claim’s task reads and writes', async () => {
    const comment = await insertUnconfirmedComment();
    const [firstClaim] = await runDuty();
    await makeDue(comment.publicId);
    const [laterClaim] = await runDuty();
    if (firstClaim === undefined || laterClaim === undefined) throw new Error('claims missing');
    expect(laterClaim.heldUntil.getTime()).not.toBe(firstClaim.heldUntil.getTime());

    await runTask(firstClaim);
    expect(listCommentReplies).not.toHaveBeenCalled();
    expect((await readComment(comment.publicId))?.reply_check_count).toBe(0);

    await runTask(laterClaim);
    expect(listCommentReplies).toHaveBeenCalledTimes(1);
    expect((await readComment(comment.publicId))?.reply_check_count).toBe(1);
  });

  it('the contact erase clears the unconfirmed reply, so a read already handed writes nothing (CM6)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const comment = await insertUnconfirmedComment({ contactId: contact.id });
    const handed = await runDuty();

    await new InstagramCommentRepository(
      getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
    ).eraseContactComments({ organizationId: organization.id, contactId: contact.id });
    for (const task of handed) await runTask(task);

    expect(listCommentReplies).not.toHaveBeenCalled();
    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'none',
      unconfirmed_reply_text: null,
      unconfirmed_reply_at: null,
      unconfirmed_reply_by_user_id: null,
      reply_check_at: null,
    });
  });

  it('the user purge empties the sender; a later find settles to team with no replier', async () => {
    const comment = await insertUnconfirmedComment();
    await operatorQuery`DELETE FROM auth.users WHERE id = ${replier.id}`;
    expect((await readComment(comment.publicId))?.unconfirmed_reply_by_user_id).toBeNull();
    listCommentReplies.mockResolvedValueOnce({ items: [accountReply()], nextCursor: null });

    await runRound();

    expect(await readComment(comment.publicId)).toMatchObject({
      reply_state: 'team',
      replied_by_user_id: null,
    });
  });
});
