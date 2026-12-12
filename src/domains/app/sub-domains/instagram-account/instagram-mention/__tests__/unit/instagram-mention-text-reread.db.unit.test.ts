import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { env } from '@/shared/config/env.config.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { MetaGraphApiError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import {
  insertContact,
  insertInstagramAccount,
  readAccountContactRows,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { InstagramMentionRepository } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import { instagram_mentions } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.schema.js';
import { InstagramMentionService } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.service.js';
import { InstagramWebhookEventRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { InstagramMentionTextRereadDueRow } from '@/domains/app/sub-domains/instagram-account/instagram-mention/instagram-mention.repository.js';
import {
  createInstagramMentionTextRereadTaskHandler,
  type InstagramMentionTextRereadReaders,
  runInstagramMentionTextRereadDuty,
} from '@/domains/app/sub-domains/instagram-account/instagram-mention/workers/instagram-mention-text-reread.processor.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000 });

const MINUTE = 60_000;
const AUTHOR = '17841400000000555';

/** One read the duty handed on: the due row and its claim's hold end. */
interface HandedRead {
  row: InstagramMentionTextRereadDueRow;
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

/** One organization with a connected account. */
async function insertOrganizationWithAccount() {
  const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  const account = await insertInstagramAccount({ organizationId: organization.id });
  return { organization, account };
}

/**
 * The mention text repair (change-instagram-ux-polish § 3 MN4–MN7, WC-4, ROUTE row R3) against the
 * real table: the two CHECKs; the duty lists every due mention across organizations, claims each once
 * in its organization and hands it its read; the task fills the text and links an existing contact
 * (never creates one, never starts a run), counts and spaces the misses (+2 h, then +24 h after the
 * mention), gives up after the third, moves a usage wait on uncounted, gives up on a refused token or
 * a disconnected account, and writes nothing once the contact erase cleared the due read; the
 * forward migration's back-fill.
 */
describe('the mention text repair (database)', () => {
  const savedSendingEnabled = env.SENDING_ENABLED;
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let usagePercent: number;
  let readers: {
    readMentionedMedia: ReturnType<typeof vi.fn>;
    readMentionedComment: ReturnType<typeof vi.fn>;
  };
  let markAccountBroken: ReturnType<typeof vi.fn>;
  let connectionStatus: 'connected' | 'error' | 'revoked';
  /** `false` — the job's account or organization is no longer live (U-D23). */
  let isAccountLive: boolean;
  const mentionService = new InstagramMentionService(
    new InstagramMentionRepository(),
    {} as never,
    {} as never,
  );

  afterAll(() => {
    env.SENDING_ENABLED = savedSendingEnabled;
  });

  beforeEach(async () => {
    env.SENDING_ENABLED = true;
    await cleanupDatabase();
    ({ organization, account } = await insertOrganizationWithAccount());
    usagePercent = 10;
    connectionStatus = 'connected';
    isAccountLive = true;
    markAccountBroken = vi.fn(async () => true);
    readers = {
      readMentionedMedia: vi.fn(async () => ({
        text: 'Love it @acme.shop',
        username: 'maria.makes',
        timestamp: null,
        permalink: 'https://www.instagram.com/p/MariaPost/',
        mediaType: 'image',
        authorInstagramUserId: AUTHOR,
      })),
      readMentionedComment: vi.fn(),
    };
  });

  /** A mention stored without its text (the intake's read failed) — due now unless given. */
  async function insertUnreadMention({
    organizationId = organization.id,
    channelAccountId = account.channel_account_id,
    mentionedAt = new Date(Date.now() - 15 * MINUTE),
    nextTextReadAt = new Date(Date.now() - MINUTE),
    textRereadCount = 0,
  }: {
    organizationId?: number;
    channelAccountId?: number;
    mentionedAt?: Date;
    nextTextReadAt?: Date | null;
    textRereadCount?: number;
  } = {}) {
    const [row] = await getOperatorDatabase()
      .insert(instagram_mentions)
      .values({
        public_id: generatePublicId('instagramMention'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        source: 'caption',
        instagram_media_id: String(17900000000000000 + Math.floor(Math.random() * 1e9)),
        mentioned_at: mentionedAt,
        is_text_read: false,
        text_reread_count: textRereadCount,
        next_text_read_at: nextTextReadAt,
      })
      .returning();
    if (row === undefined) throw new Error('mention fixture insert returned no row');
    return row;
  }

  async function readMention(id: number) {
    const [row] = await operatorQuery<
      Array<{
        text: string | null;
        is_text_read: boolean;
        text_reread_count: number;
        next_text_read_at: Date | null;
        mentioned_at: Date;
        contact_id: string | null;
        mentioned_by_username: string | null;
        mentioned_by_instagram_user_id: string | null;
      }>
    >`
      SELECT text, is_text_read, text_reread_count, next_text_read_at, mentioned_at, contact_id,
             mentioned_by_username, mentioned_by_instagram_user_id
      FROM app.instagram_mentions WHERE id = ${id}`;
    return row;
  }

  /** One duty round with an unlimited budget; the reads it hands on are recorded, not queued. */
  async function runDuty(): Promise<HandedRead[]> {
    const handed: HandedRead[] = [];
    const context: RepairDutyContext = { now: new Date(), isBudgetSpent: () => false };
    await runInstagramMentionTextRereadDuty({
      context,
      runInDatabaseSlot: (callback) => callback(),
      enqueueRead: async ({ row, heldUntil }) => {
        handed.push({ row, heldUntil });
      },
    });
    return handed;
  }

  /** Runs one handed read as the `instagram-tasks` worker would. */
  async function runTask({ row, heldUntil }: HandedRead): Promise<void> {
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
    } as unknown as OrganizationService;
    const handler = createInstagramMentionTextRereadTaskHandler({
      services: {
        instagramWebhookEventService: new InstagramWebhookEventService(
          new InstagramWebhookEventRepository(),
          organizationService as never,
        ),
        instagramAccountService: {
          findWebhookProcessingAccount: async () =>
            isAccountLive
              ? {
                  instagramAccount: {
                    organizationId: row.organizationId,
                    instagramAccountId: account.id,
                  },
                  channelAccountId: account.channel_account_id,
                  instagramAccountPublicId: row.channelAccountPublicId,
                  connectionStatus,
                  isAutomationEnabled: true,
                  isCollaboratorsAccessGranted: false,
                  encryptedAccessToken:
                    connectionStatus === 'connected' ? 'v1:fake-ciphertext' : null,
                  instagramUserId: '17841400000000001',
                  username: 'acme.shop',
                }
              : null,
        },
        instagramSendAccessService: {
          readSendAccess: async () =>
            ({ isSendable: true, channelConnectionPublicId: 'chc_x' }) as never,
          readUsagePercent: async () => usagePercent,
          buildUsageRecorder: () => undefined,
        },
        channelAccountService: { markAccountBroken } as never,
        contactService: new ContactService(
          new ContactRepository(),
          organizationService,
          [],
          async () => null,
        ),
        instagramMentionService: mentionService,
      },
      readers: readers as unknown as InstagramMentionTextRereadReaders,
    });
    await handler.run({
      organizationPublicId: row.organizationPublicId,
      taskInput: {
        channelAccountPublicId: row.channelAccountPublicId,
        mentionPublicId: row.mentionPublicId,
        textRereadCount: row.textRereadCount,
        heldUntil: heldUntil.toISOString(),
      },
      context: {
        jobId: 'job-reread',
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

  /** The contact row as route 23's erase leaves it: `deleted_at` set, every personal column empty. */
  async function eraseContactRow(contactId: number): Promise<void> {
    await operatorQuery`
      UPDATE app.contacts SET deleted_at = now(), instagram_user_id = NULL, username = NULL,
        full_name = NULL, profile_picture_url = NULL, followers_count = NULL,
        is_following_account = NULL, follow_checked_at = NULL, email = NULL,
        email_collected_at = NULL, phone = NULL, phone_collected_at = NULL, note = NULL,
        opted_out_at = NULL, automations_off_at = NULL, automations_off_by_user_id = NULL,
        came_in_ref = NULL
      WHERE id = ${contactId}`;
  }

  /** An erased contact of the account (`deleted_at` set, as route 23's erase leaves it). */
  async function insertErasedContact() {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    await eraseContactRow(contact.id);
    return contact;
  }

  /** The next read is due `minutes` after the mention — within the minute a duty round may run late. */
  function expectDueAfterMention({
    dueAt,
    mentionedAt,
    minutes,
  }: {
    dueAt: Date | null | undefined;
    mentionedAt: number;
    minutes: number;
  }): void {
    const after = new Date(dueAt as Date).getTime() - mentionedAt;
    expect(after).toBeGreaterThanOrEqual(minutes * MINUTE);
    expect(after).toBeLessThan((minutes + 1) * MINUTE);
  }

  /** Makes the mention due again now (time passes). */
  async function makeDue(id: number): Promise<void> {
    await operatorQuery`
      UPDATE app.instagram_mentions SET next_text_read_at = now() - interval '1 second' WHERE id = ${id}`;
  }

  it('holds the count to 0–3 and never a due read on a read text (the two CHECKs)', async () => {
    const row = await insertUnreadMention();
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.instagram_mentions SET text_reread_count = 4 WHERE id = ${row.id}`,
      ),
    ).toMatch(/text_reread_count/);
    expect(
      await constraintRefusing(
        () =>
          operatorQuery`UPDATE app.instagram_mentions SET is_text_read = true WHERE id = ${row.id}`,
      ),
    ).toMatch(/text_reread_due/);
  });

  it('the duty claims every due mention across organizations once, holds it 15 minutes and hands it its read; not-due, read and other rows are left; off without SENDING_ENABLED', async () => {
    const due = await insertUnreadMention();
    const later = await insertUnreadMention({ nextTextReadAt: new Date(Date.now() + 10 * MINUTE) });
    const other = await insertOrganizationWithAccount();
    const otherDue = await insertUnreadMention({
      organizationId: other.organization.id,
      channelAccountId: other.account.channel_account_id,
    });

    env.SENDING_ENABLED = false;
    expect(await runDuty()).toEqual([]);
    env.SENDING_ENABLED = true;

    const handed = await runDuty();
    expect(handed.map(({ row }) => row.mentionPublicId).sort()).toEqual(
      [due.public_id, otherDue.public_id].sort(),
    );
    const handedDue = handed.find(({ row }) => row.id === due.id);
    expect(handedDue?.row).toMatchObject({
      organizationPublicId: organization.public_id,
      channelAccountPublicId: account.public_id,
      textRereadCount: 0,
    });
    const held = await readMention(due.id);
    expect(new Date(held?.next_text_read_at as Date).getTime()).toBeGreaterThan(
      Date.now() + 14 * MINUTE,
    );
    // The task carries the claim's hold end exactly (millisecond precision in the row).
    expect(handedDue?.heldUntil.getTime()).toBe(
      new Date(held?.next_text_read_at as Date).getTime(),
    );
    expect((await readMention(later.id))?.next_text_read_at).toEqual(later.next_text_read_at);
    // A second round finds nothing: the claim moved them on.
    expect(await runDuty()).toEqual([]);
  });

  it('a read fills the text and links her existing contact by id — no contact created, no run — and nothing is due after it (AC-5.1)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      instagram_user_id: AUTHOR,
    });
    const row = await insertUnreadMention();

    await runRound();

    expect(await readMention(row.id)).toMatchObject({
      text: 'Love it @acme.shop',
      is_text_read: true,
      text_reread_count: 1,
      next_text_read_at: null,
      mentioned_by_username: 'maria.makes',
      mentioned_by_instagram_user_id: AUTHOR,
    });
    expect(Number((await readMention(row.id))?.contact_id)).toBe(contact.id);
    expect(
      await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      }),
    ).toHaveLength(1);
    const runs = await operatorQuery<Array<{ id: string }>>`
      SELECT id FROM app.automation_runs WHERE organization_id = ${organization.id}`;
    expect(runs).toEqual([]);
  });

  it('a re-read naming a writer erased after the mention gives up without storing her text (U-D22)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      instagram_user_id: AUTHOR,
    });
    const row = await insertUnreadMention();
    await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id }),
      callback: () =>
        new InstagramWebhookEventService(
          new InstagramWebhookEventRepository(),
          {} as never,
        ).recordContactErasure({
          organizationId: organization.id,
          contactId: contact.id,
          instagramUserId: AUTHOR,
        }),
    });

    await runRound();

    expect(readers.readMentionedMedia).toHaveBeenCalledTimes(1);
    expect(await readMention(row.id)).toMatchObject({
      text: null,
      is_text_read: false,
      next_text_read_at: null,
      text_reread_count: 0,
      contact_id: null,
      mentioned_by_username: null,
      mentioned_by_instagram_user_id: null,
    });
  });

  it('a mention whose account or organization is no longer live is given up — its next read cleared, no Meta call (U-D23)', async () => {
    const row = await insertUnreadMention();
    const handed = await runDuty();
    isAccountLive = false;
    await operatorQuery`UPDATE tenancy.organizations SET deleted_at = now() WHERE id = ${organization.id}`;

    for (const task of handed) await runTask(task);

    expect(readers.readMentionedMedia).not.toHaveBeenCalled();
    expect(await readMention(row.id)).toMatchObject({
      text: null,
      is_text_read: false,
      next_text_read_at: null,
      text_reread_count: 0,
    });
    // Never listed again.
    expect(await runDuty()).toEqual([]);
  });

  it('a read of a new person creates no contact (MN5)', async () => {
    const row = await insertUnreadMention();
    await runRound();
    expect((await readMention(row.id))?.contact_id).toBeNull();
    expect(
      await readAccountContactRows({
        organizationId: organization.id,
        instagramAccountId: account.id,
      }),
    ).toEqual([]);
  });

  it('three unanswered reads: counted, the next due +2 h then +24 h after the mention, then given up (AC-5.2)', async () => {
    readers.readMentionedMedia.mockRejectedValue(new Error('socket hang up'));
    // Read on time: 15 minutes after the mention (the duty runs every minute).
    const row = await insertUnreadMention();
    const mentionedAt = row.mentioned_at.getTime();

    await runRound();
    let stored = await readMention(row.id);
    expect(stored?.text_reread_count).toBe(1);
    expectDueAfterMention({ dueAt: stored?.next_text_read_at, mentionedAt, minutes: 120 });

    await makeDue(row.id);
    await runRound();
    stored = await readMention(row.id);
    expect(stored?.text_reread_count).toBe(2);
    expectDueAfterMention({ dueAt: stored?.next_text_read_at, mentionedAt, minutes: 1440 });

    await makeDue(row.id);
    await runRound();
    stored = await readMention(row.id);
    expect(stored).toMatchObject({
      text_reread_count: 3,
      next_text_read_at: null,
      is_text_read: false,
    });
    expect(readers.readMentionedMedia).toHaveBeenCalledTimes(3);
    expect(await runDuty()).toEqual([]);
  });

  it('a late read keeps the spacing from now (a back-filled row read days after its mention)', async () => {
    readers.readMentionedMedia.mockRejectedValue(new Error('socket hang up'));
    const row = await insertUnreadMention({
      mentionedAt: new Date(Date.now() - 3 * 24 * 60 * MINUTE),
    });
    await runRound();
    const next = new Date((await readMention(row.id))?.next_text_read_at as Date).getTime();
    expect(next).toBeGreaterThan(Date.now() + 100 * MINUTE);
    expect(next).toBeLessThan(Date.now() + 110 * MINUTE);
  });

  it('Meta usage at 80 % moves the read on 15 minutes without counting it, and makes no call (AC-5.2)', async () => {
    usagePercent = 80;
    const row = await insertUnreadMention();
    await runRound();
    const stored = await readMention(row.id);
    expect(stored?.text_reread_count).toBe(0);
    expect(new Date(stored?.next_text_read_at as Date).getTime()).toBeGreaterThan(
      Date.now() + 14 * MINUTE,
    );
    expect(readers.readMentionedMedia).not.toHaveBeenCalled();
  });

  it('a refused token (190) breaks the account and gives the read up; a disconnected account gives it up with no call', async () => {
    readers.readMentionedMedia.mockRejectedValueOnce(
      new MetaGraphApiError({
        errorClass: 'auth',
        category: 'http_4xx',
        httpStatus: 400,
        details: { code: 190, subcode: null, type: 'OAuthException', fbtraceId: null },
        fallbackMessage: 'refused',
      }),
    );
    const refused = await insertUnreadMention();
    await runRound();
    expect(markAccountBroken).toHaveBeenCalledWith(
      expect.objectContaining({ stopReason: 'login_expired' }),
    );
    expect(await readMention(refused.id)).toMatchObject({
      next_text_read_at: null,
      text_reread_count: 0,
    });

    connectionStatus = 'error';
    const disconnected = await insertUnreadMention();
    await runRound();
    expect(readers.readMentionedMedia).toHaveBeenCalledTimes(1);
    expect((await readMention(disconnected.id))?.next_text_read_at).toBeNull();
  });

  it('the contact erase clears the due read, so a read already handed refills nothing (MN7, AC-5.3)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const row = await insertUnreadMention();
    await operatorQuery`UPDATE app.instagram_mentions SET contact_id = ${contact.id} WHERE id = ${row.id}`;
    const handed = await runDuty();

    await new InstagramMentionRepository(
      getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
    ).eraseContactMentions({ organizationId: organization.id, contactId: contact.id });
    for (const task of handed) await runTask(task);

    expect(readers.readMentionedMedia).not.toHaveBeenCalled();
    expect(await readMention(row.id)).toMatchObject({
      text: null,
      is_text_read: false,
      next_text_read_at: null,
      text_reread_count: 0,
    });
  });

  it("the forward migration's back-fill makes every stored mention without text due now, and leaves read ones (MN6, AC-5.3)", async () => {
    const unread = await insertUnreadMention({ nextTextReadAt: null });
    const [read] = await getOperatorDatabase()
      .insert(instagram_mentions)
      .values({
        public_id: generatePublicId('instagramMention'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        source: 'caption',
        instagram_media_id: '17900000000000777',
        mentioned_at: new Date(Date.now() - 60 * MINUTE),
        is_text_read: true,
        text: 'read',
      })
      .returning();
    const migration = readFileSync(
      join(process.cwd(), 'migrations/20261130035930_app_instagram_mentions_text_reread.sql'),
      'utf8',
    );
    const backFill = migration
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .find((statement) => statement.startsWith('UPDATE app.instagram_mentions'));
    expect(backFill).toBeDefined();
    await getOperatorDatabase().execute(backFill as string);

    expect((await readMention(unread.id))?.next_text_read_at).not.toBeNull();
    expect((await readMention(read?.id as number))?.next_text_read_at).toBeNull();
    expect((await runDuty()).map(({ row }) => row.id)).toEqual([unread.id]);
  });

  it('the back-fill leaves a mention linked to an erased contact — it is never made due (U-D26)', async () => {
    const erased = await insertErasedContact();
    const linked = await insertUnreadMention({ nextTextReadAt: null });
    await operatorQuery`UPDATE app.instagram_mentions SET contact_id = ${erased.id} WHERE id = ${linked.id}`;
    const migration = readFileSync(
      join(process.cwd(), 'migrations/20261130035930_app_instagram_mentions_text_reread.sql'),
      'utf8',
    );
    const backFill = migration
      .split('--> statement-breakpoint')
      .map((statement) => statement.trim())
      .find((statement) => statement.startsWith('UPDATE app.instagram_mentions'));
    await getOperatorDatabase().execute(backFill as string);

    expect((await readMention(linked.id))?.next_text_read_at).toBeNull();
    expect(await runDuty()).toEqual([]);
  });

  it('a due mention linked to an erased contact is given up — no Meta call, its text never filled (U-D26)', async () => {
    const erased = await insertErasedContact();
    const row = await insertUnreadMention();
    await operatorQuery`UPDATE app.instagram_mentions SET contact_id = ${erased.id} WHERE id = ${row.id}`;

    await runRound();

    expect(readers.readMentionedMedia).not.toHaveBeenCalled();
    expect(await readMention(row.id)).toMatchObject({
      text: null,
      is_text_read: false,
      next_text_read_at: null,
      text_reread_count: 0,
    });
    expect(await runDuty()).toEqual([]);
  });

  it('a filling write is refused once the linked contact is erased after the read was handed (U-D26)', async () => {
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const row = await insertUnreadMention();
    await operatorQuery`UPDATE app.instagram_mentions SET contact_id = ${contact.id} WHERE id = ${row.id}`;
    const [handed] = await runDuty();
    if (handed === undefined) throw new Error('read not handed');

    // Erased without the mention erase (the guard alone must hold).
    await eraseContactRow(contact.id);
    const isWritten = await new InstagramMentionRepository(
      getOperatorDatabase() as unknown as RequestScopedPostgresDatabase,
    ).saveTextReread({
      target: {
        organizationId: organization.id,
        mentionId: row.id,
        mentionedAt: row.mentioned_at,
        textRereadCount: 0,
        heldUntil: handed.heldUntil,
      },
      read: {
        text: 'Love it',
        permalink: null,
        mediaType: null,
        mentionedByUsername: null,
        mentionedByInstagramUserId: null,
        contactId: null,
      },
    });

    expect(isWritten).toBe(false);
    expect((await readMention(row.id))?.text).toBeNull();
  });

  it('two tasks for one mention (the first claim’s task late, a later claim made): only the latest claim’s task reads and writes', async () => {
    const row = await insertUnreadMention();
    const [firstClaim] = await runDuty();
    await makeDue(row.id);
    const [laterClaim] = await runDuty();
    if (firstClaim === undefined || laterClaim === undefined) throw new Error('claims missing');
    expect(laterClaim.heldUntil.getTime()).not.toBe(firstClaim.heldUntil.getTime());

    await runTask(firstClaim);
    expect(readers.readMentionedMedia).not.toHaveBeenCalled();
    expect((await readMention(row.id))?.is_text_read).toBe(false);

    await runTask(laterClaim);
    expect(readers.readMentionedMedia).toHaveBeenCalledTimes(1);
    expect(await readMention(row.id)).toMatchObject({ is_text_read: true, text_reread_count: 1 });
  });
});
