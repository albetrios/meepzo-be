import { randomUUID } from 'node:crypto';
import { foldPendingTagCountDeltas } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { Queue } from 'bullmq';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { env } from '@/shared/config/env.config.js';
import {
  getBullMQConnectionOptions,
  getBullMQKeyPrefix,
} from '@/infrastructure/queue/connection.js';
import { INSTAGRAM_DATABASE_TASKS_QUEUE_NAME } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-database-tasks.queue.js';
import { CONTACT_BULK_ACTION_JOB_NAME } from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';
import type { InstagramSendTicketContext } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { contact_tag_events } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.schema.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  injectAuthenticated,
  type InjectHttpResult,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  createPersonalOrganizationWithInstagramCodes,
  endPaidPlanWithoutPaying,
  readStagedAuditRows,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import {
  CONTACT_BULK_ACTIONS_PATH,
  CONTACT_BULK_DELETIONS_PATH,
  CONTACT_TAGS_PATH,
  CONTACTS_PATH,
  contactPath,
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  automationActionPath,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  readRunRow,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramConversation,
  insertInstagramConversationMessage,
  readMembership,
} from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { captureLogLines } from '@/domains/app/__tests__/e2e/instagram-retention-erasure.helper.js';
import { createInstagramContactProfileReadTaskHandler } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-contact-profile-read.processor.js';
import {
  insertContactProperty,
  insertContactPropertyValue,
  readValuesOfContact,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';

/**
 * Routes 18–23 of the contacts (routes-final § 3.A, ROUTE R10; launch R8) over HTTP: the list of one
 * account with every filter, every sort in both directions across pages, the search (≥ 3
 * characters), paging and the estimated total; open one; the owner's note, tags and pause; the bulk
 * action's validation; the tag list with counts; the erase clearing every personal column, its
 * audit entry and a repeat; team-only (3.5), the Viewer and Editor gates (AC-5.11), the erase open
 * on a read-only plan (D27) and another organization's contacts (K1). The database, auth,
 * permissions and audit are real.
 */
describe('Contact routes (list, open, update, bulk, tags, erase)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: { id: number; public_id: string; channel_account_id: number };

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
  });

  /** A contact of the team's account. */
  function contactOfTeam(
    overrides: Partial<
      Omit<ContactFixtureRow, 'id' | 'organization_id' | 'instagram_account_id'>
    > = {},
  ): Promise<ContactFixtureRow> {
    return insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      ...overrides,
    });
  }

  /** Route 18 — of the team's account unless `accountPublicId` names another (`null`: none). */
  function list({
    token = team.ownerToken,
    query = '',
    accountPublicId = account.public_id,
  }: {
    token?: string;
    query?: string;
    accountPublicId?: string | null;
  } = {}): Promise<InjectHttpResult> {
    const parts = [
      accountPublicId === null ? '' : `channel_account_id=${accountPublicId}`,
      query,
    ].filter((part) => part !== '');
    return injectAuthenticated(app, {
      method: 'GET',
      url: parts.length === 0 ? CONTACTS_PATH : `${CONTACTS_PATH}?${parts.join('&')}`,
      token,
    });
  }

  function erase({
    contactPublicId,
    token = team.ownerToken,
  }: {
    contactPublicId: string;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { method: 'DELETE', url: contactPath(contactPublicId), token });
  }

  type ListBody = {
    data: Array<Record<string, unknown> & { id: string }>;
    meta: {
      pagination: {
        per_page: number;
        next: string | null;
        has_more: boolean;
        estimated_total?: number;
      };
    };
  };

  function bodyOf(response: InjectHttpResult): ListBody {
    return response.json() as ListBody;
  }

  /** The contact public ids `query` lists (one page of 100). */
  async function listedIds(
    query = '',
    token = team.ownerToken,
    accountPublicId: string = account.public_id,
  ): Promise<string[]> {
    const response = await list({
      token,
      accountPublicId,
      query: query === '' ? 'limit=100' : `${query}&limit=100`,
    });
    expect(response.statusCode).toBe(200);
    return bodyOf(response).data.map((contact) => contact.id);
  }

  /** Every page of `query`, `limit` at a time, as one list of public ids. */
  async function pagedIds(query: string, limit: number): Promise<string[]> {
    const ids: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const cursor: string = after === null ? '' : `&after=${encodeURIComponent(after)}`;
      const response = await list({ query: `${query}&limit=${limit}${cursor}` });
      expect(response.statusCode).toBe(200);
      const body = bodyOf(response);
      ids.push(...body.data.map((contact) => contact.id));
      if (!body.meta.pagination.has_more) return ids;
      after = body.meta.pagination.next;
    }
    throw new Error('paging did not end');
  }

  function errorOf(response: InjectHttpResult): {
    code?: string;
    reason?: string;
    errors?: Array<{ field: string }>;
  } {
    return (response.json() as { error: Record<string, never> }).error;
  }

  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * MILLISECONDS_PER_DAY);

  describe('GET /app/contacts (route 18)', () => {
    it('lists each live contact with its account and every field, newest last message first (AC-4.1)', async () => {
      const older = await contactOfTeam({
        username: 'jordan.lee',
        full_name: 'Jordan Lee',
        email: 'jordan.lee@example.com',
        email_collected_at: day(1),
        phone: '+15550100123',
        phone_collected_at: day(1),
        is_following_account: true,
        follow_checked_at: day(1),
        tags: ['vip'],
        first_seen_at: day(5),
        last_message_received_at: day(2),
      });
      const newer = await contactOfTeam({
        username: 'sam.rivera',
        last_message_received_at: day(1),
      });

      const response = await list();

      expect(response.statusCode).toBe(200);
      const body = bodyOf(response);
      expect(body.data.map((contact) => contact.id)).toEqual([newer.public_id, older.public_id]);
      expect(body.data[1]).toMatchObject({
        id: older.public_id,
        channel_account_id: account.public_id,
        channel: 'instagram',
        instagram_user_id: older.instagram_user_id,
        username: 'jordan.lee',
        full_name: 'Jordan Lee',
        email: 'jordan.lee@example.com',
        phone: '+15550100123',
        is_following_account: true,
        tags: ['vip'],
        is_opted_out: false,
        is_automations_paused: false,
        came_in_via: null,
        first_automation_id: null,
        first_message_at: null,
        last_comment_at: null,
        comment_count: 0,
        first_seen_at: older.first_seen_at.toISOString(),
        last_message_received_at: older.last_message_received_at.toISOString(),
      });
      expect(body.data[1]).not.toHaveProperty('deleted_at');
      expect(body.data[1]).not.toHaveProperty('note');
      expect(body.data[1]).not.toHaveProperty('organization_id');
      expect(body.meta.pagination).toMatchObject({ per_page: 25, has_more: false, next: null });
      expect(body.meta.pagination.estimated_total).toBe(2);
    });

    it('shows an Editor the emails and phones (AC-4.15) and an Admin the same list', async () => {
      const contact = await contactOfTeam({
        email: 'member.view@example.com',
        email_collected_at: day(1),
        phone: '+919825012345',
        phone_collected_at: day(1),
      });

      for (const token of [team.editorToken, team.adminToken]) {
        const response = await list({ token });
        expect(response.statusCode).toBe(200);
        expect(bodyOf(response).data).toEqual([
          expect.objectContaining({
            id: contact.public_id,
            email: 'member.view@example.com',
            phone: '+919825012345',
          }),
        ]);
      }
    });

    it("never lists an erased contact or another organization's contacts (K1, CT9)", async () => {
      const live = await contactOfTeam();
      await contactOfTeam({
        instagram_user_id: null,
        deleted_at: new Date(),
      });
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await insertContact({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
      });

      expect(await listedIds()).toEqual([live.public_id]);
      expect(await listedIds('', otherTeam.ownerToken, otherAccount.public_id)).toEqual([
        foreign.public_id,
      ]);
    });

    it('refuses a list without the account, or with a malformed one (CT2, AC-5.1)', async () => {
      for (const accountPublicId of [null, 'cha_short']) {
        const response = await list({ accountPublicId });
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).errors?.map((item) => item.field)).toContain(
          'querystring.channel_account_id',
        );
      }
    });

    it('answers 404 team_organization_required on a personal organization (CT3)', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [APP_PERMISSIONS.CONTACT_READ],
      });

      const response = await list({ token: personal.token });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('team_organization_required');
    });

    describe('filters (CT12)', () => {
      it('is_opted_out, is_automations_paused, came_in_via and first_automation_id', async () => {
        const automation = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
        });
        const optedOut = await contactOfTeam({ opted_out_at: day(1) });
        const paused = await contactOfTeam({ automations_off_at: day(1) });
        const cameIn = await contactOfTeam({
          first_automation_id: automation.id,
          came_in_via: 'dm_keyword',
        });

        expect(await listedIds('is_opted_out=true')).toEqual([optedOut.public_id]);
        expect(await listedIds('is_automations_paused=true')).toEqual([paused.public_id]);
        expect((await listedIds('is_automations_paused=false')).sort()).toEqual(
          [optedOut.public_id, cameIn.public_id].sort(),
        );
        expect(await listedIds('came_in_via=comment,dm_keyword')).toEqual([cameIn.public_id]);
        expect(await listedIds(`first_automation_id=${automation.public_id}`)).toEqual([
          cameIn.public_id,
        ]);
        expect(await listedIds(`first_automation_id=${generatePublicId('automation')}`)).toEqual(
          [],
        );
        const shown = bodyOf(await list({ query: 'came_in_via=dm_keyword' })).data[0];
        expect(shown).toMatchObject({
          came_in_via: 'dm_keyword',
          first_automation_id: automation.public_id,
        });
      });

      it('tags: the contact holds every one given, exact text', async () => {
        const both = await contactOfTeam({ tags: ['vip', 'giveaway', 'catalog'] });
        await contactOfTeam({ tags: ['vip'] });
        await contactOfTeam({ tags: ['VIP', 'giveaway'] });

        expect(await listedIds('tags=vip,giveaway')).toEqual([both.public_id]);
        expect(await listedIds('tags=vip')).toHaveLength(2);
      });

      it('tags_match: all (the default — today), any or none of the tags (feat-audience CT5, AC-9)', async () => {
        const both = await contactOfTeam({ tags: ['vip', 'giveaway'] });
        const vipOnly = await contactOfTeam({ tags: ['vip'] });
        const other = await contactOfTeam({ tags: ['catalog'] });
        const untagged = await contactOfTeam({ tags: [] });
        const sorted = (...rows: ContactFixtureRow[]) => rows.map((row) => row.public_id).sort();

        expect(await listedIds('tags=vip,giveaway')).toEqual([both.public_id]);
        expect(await listedIds('tags=vip,giveaway&tags_match=all')).toEqual([both.public_id]);
        expect((await listedIds('tags=vip,giveaway&tags_match=any')).sort()).toEqual(
          sorted(both, vipOnly),
        );
        expect((await listedIds('tags=vip,giveaway&tags_match=none')).sort()).toEqual(
          sorted(other, untagged),
        );
        // The flat mode and the `tags` condition are one builder: the same set, AND-ed.
        const anyCondition = `conditions=${encodeURIComponent(
          JSON.stringify({
            op: 'and',
            items: [{ field: 'tags', match: 'any', values: ['vip', 'giveaway'] }],
          }),
        )}`;
        expect((await listedIds(anyCondition)).sort()).toEqual(sorted(both, vipOnly));
        expect(await listedIds(`tags=giveaway&tags_match=none&${anyCondition}`)).toEqual([
          vipOnly.public_id,
        ]);
      });

      it('followers_min / followers_max: inclusive; an unknown follower count never matches (feat-audience CT6, AC-8)', async () => {
        const few = await contactOfTeam({ followers_count: 50 });
        const edge = await contactOfTeam({ followers_count: 100 });
        const many = await contactOfTeam({ followers_count: 5000 });
        const unknown = await contactOfTeam({ followers_count: null });
        const sorted = (...rows: ContactFixtureRow[]) => rows.map((row) => row.public_id).sort();

        expect((await listedIds('followers_min=100')).sort()).toEqual(sorted(edge, many));
        expect((await listedIds('followers_max=100')).sort()).toEqual(sorted(few, edge));
        expect(await listedIds('followers_min=100&followers_max=100')).toEqual([edge.public_id]);
        expect((await listedIds('followers_min=0')).sort()).toEqual(sorted(few, edge, many));
        expect((await listedIds('followers_max=2147483647')).sort()).toEqual(
          sorted(few, edge, many),
        );
        expect(await listedIds()).toContain(unknown.public_id);
        // The flat range and the `followers` condition are one builder: the same set, AND-ed.
        const followersCondition = (range: Record<string, number>) =>
          `conditions=${encodeURIComponent(
            JSON.stringify({ op: 'and', items: [{ field: 'followers', ...range }] }),
          )}`;
        expect((await listedIds(followersCondition({ min: 100 }))).sort()).toEqual(
          sorted(edge, many),
        );
        expect(await listedIds(`followers_max=100&${followersCondition({ min: 100 })}`)).toEqual([
          edge.public_id,
        ]);
      });

      it('starts again at the first page when a cursor is reused under another tag mode or follower range (CT14)', async () => {
        await contactOfTeam({
          tags: ['vip'],
          followers_count: 10,
          last_message_received_at: day(1),
        });
        const second = await contactOfTeam({
          tags: ['vip'],
          followers_count: 20,
          last_message_received_at: day(2),
        });
        const first = bodyOf(await list({ query: 'tags=vip&limit=1' }));
        const after = encodeURIComponent(first.meta.pagination.next as string);
        expect(bodyOf(await list({ query: `tags=vip&limit=1&after=${after}` })).data[0]?.id).toBe(
          second.public_id,
        );
        expect(
          bodyOf(await list({ query: `tags=vip&tags_match=any&limit=1&after=${after}` })).data[0]
            ?.id,
        ).toBe(first.data[0]?.id);
        expect(
          bodyOf(await list({ query: `tags=vip&followers_min=0&limit=1&after=${after}` })).data[0]
            ?.id,
        ).toBe(first.data[0]?.id);
      });

      it('refuses tags_match without tags in a bulk filter too — one filter schema (feat-audience CT5)', async () => {
        const response = await injectAuthenticated(app, {
          method: 'POST',
          url: CONTACT_BULK_ACTIONS_PATH,
          token: team.ownerToken,
          payload: {
            channel_account_id: account.public_id,
            action: 'add_tag',
            tag: 'vip',
            filter: { tags_match: 'any', followers_min: 10 },
          },
          headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
        });
        expect(response.statusCode, response.body).toBe(400);
        expect(errorOf(response).errors?.some((item) => item.field.startsWith('body.filter'))).toBe(
          true,
        );
      });

      it('has_email and has_phone, both ways', async () => {
        const withEmail = await contactOfTeam({
          email: 'has.email@example.com',
          email_collected_at: day(1),
          last_message_received_at: day(2),
        });
        const withPhone = await contactOfTeam({
          phone: '+15550100999',
          phone_collected_at: day(1),
          last_message_received_at: day(1),
        });

        expect(await listedIds('has_email=true')).toEqual([withEmail.public_id]);
        expect(await listedIds('has_email=false')).toEqual([withPhone.public_id]);
        expect(await listedIds('has_phone=true')).toEqual([withPhone.public_id]);
        expect(await listedIds('has_phone=false')).toEqual([withEmail.public_id]);
      });

      it('is_following_account: a never-checked contact matches neither value', async () => {
        const following = await contactOfTeam({
          is_following_account: true,
          follow_checked_at: day(1),
        });
        const notFollowing = await contactOfTeam({
          is_following_account: false,
          follow_checked_at: day(1),
        });
        const neverChecked = await contactOfTeam();

        expect(await listedIds('is_following_account=true')).toEqual([following.public_id]);
        expect(await listedIds('is_following_account=false')).toEqual([notFollowing.public_id]);
        expect(await listedIds()).toContain(neverChecked.public_id);
      });

      it.each([false, true])(
        'is_following_account: the contacts the profile read checked — true and false listed, a later "not said" keeps the answer (fix-instagram-automation-test-run CT1, CT2; hardening flags on: %s)',
        async (isOn) => {
          await withHardeningFlags({
            isOn,
            run: async () => {
              const following = await contactOfTeam();
              const notFollowing = await contactOfTeam();
              const neverChecked = await contactOfTeam();
              const answers = new Map<string, boolean | null>([
                [following.instagram_user_id!, true],
                [notFollowing.instagram_user_id!, false],
                [neverChecked.instagram_user_id!, null],
              ]);
              // The profile read's task, its Meta read faked with each person's follow answer.
              const handler = createInstagramContactProfileReadTaskHandler({
                services: {
                  instagramAccountService: {
                    findWebhookProcessingAccount: async () =>
                      ({
                        encryptedAccessToken: 'encrypted-token',
                        instagramAccount: { organizationId: team.organization.id },
                      }) as never,
                  },
                  contactService: app.appDomain.contactService,
                },
                readProfile: async ({ instagramScopedUserId }) => ({
                  name: null,
                  username: null,
                  profilePictureUrl: null,
                  followerCount: null,
                  isUserFollowingBusiness: answers.get(instagramScopedUserId) ?? null,
                  isBusinessFollowingUser: null,
                }),
              });
              const context: InstagramSendTicketContext = {
                jobId: 'profile-read',
                runInDatabaseSlot: (callback) => callback(),
                returnTicket: async () => {
                  throw new Error('not returned');
                },
              };
              const readProfileOf = (contact: ContactFixtureRow) =>
                handler.run({
                  organizationPublicId: team.organization.public_id,
                  taskInput: {
                    channelAccountPublicId: account.public_id,
                    contactPublicId: contact.public_id,
                  },
                  context,
                });
              for (const contact of [following, notFollowing, neverChecked]) {
                await readProfileOf(contact);
              }

              expect(await readContactRow(following.id)).toMatchObject({
                is_following_account: true,
                follow_checked_at: expect.any(Date),
              });
              expect(await readContactRow(notFollowing.id)).toMatchObject({
                is_following_account: false,
                follow_checked_at: expect.any(Date),
              });
              expect(await readContactRow(neverChecked.id)).toMatchObject({
                is_following_account: null,
                follow_checked_at: null,
              });
              expect(await listedIds('is_following_account=true')).toEqual([following.public_id]);
              expect(await listedIds('is_following_account=false')).toEqual([
                notFollowing.public_id,
              ]);

              // A later read where Meta said nothing leaves the known answer and its time.
              const checkedAt = (await readContactRow(following.id))?.follow_checked_at;
              answers.set(following.instagram_user_id!, null);
              await readProfileOf(following);
              expect(await readContactRow(following.id)).toMatchObject({
                is_following_account: true,
                follow_checked_at: checkedAt,
              });
              expect(await listedIds('is_following_account=true')).toEqual([following.public_id]);
            },
          });
        },
      );

      it('is_followed_by_account: the profile read stores it — true and false listed, a never-read contact matches neither, a later "not said" keeps the answer; the Contact field on the list and the detail (feat-audience CT11)', async () => {
        const followed = await contactOfTeam();
        const notFollowed = await contactOfTeam();
        const neverRead = await contactOfTeam();
        const answers = new Map<string, boolean | null>([
          [followed.instagram_user_id!, true],
          [notFollowed.instagram_user_id!, false],
          [neverRead.instagram_user_id!, null],
        ]);
        // The profile read's task, its Meta read faked with whether the account follows each one.
        const handler = createInstagramContactProfileReadTaskHandler({
          services: {
            instagramAccountService: {
              findWebhookProcessingAccount: async () =>
                ({
                  encryptedAccessToken: 'encrypted-token',
                  instagramAccount: { organizationId: team.organization.id },
                }) as never,
            },
            contactService: app.appDomain.contactService,
          },
          readProfile: async ({ instagramScopedUserId }) => ({
            name: null,
            username: null,
            profilePictureUrl: null,
            followerCount: null,
            isUserFollowingBusiness: null,
            isBusinessFollowingUser: answers.get(instagramScopedUserId) ?? null,
          }),
        });
        const context: InstagramSendTicketContext = {
          jobId: 'profile-read',
          runInDatabaseSlot: (callback) => callback(),
          returnTicket: async () => {
            throw new Error('not returned');
          },
        };
        const readProfileOf = (contact: ContactFixtureRow) =>
          handler.run({
            organizationPublicId: team.organization.public_id,
            taskInput: {
              channelAccountPublicId: account.public_id,
              contactPublicId: contact.public_id,
            },
            context,
          });
        for (const contact of [followed, notFollowed, neverRead]) {
          await readProfileOf(contact);
        }

        expect((await readContactRow(followed.id))?.is_followed_by_account).toBe(true);
        expect((await readContactRow(notFollowed.id))?.is_followed_by_account).toBe(false);
        expect((await readContactRow(neverRead.id))?.is_followed_by_account).toBeNull();
        expect(await listedIds('is_followed_by_account=true')).toEqual([followed.public_id]);
        expect(await listedIds('is_followed_by_account=false')).toEqual([notFollowed.public_id]);
        expect(await listedIds()).toContain(neverRead.public_id);

        // The Contact field: true, false or null (never read) — on the list item and the detail.
        const listed = bodyOf(await list({ query: 'limit=100' })).data;
        expect(
          Object.fromEntries(listed.map((contact) => [contact.id, contact.is_followed_by_account])),
        ).toEqual({
          [followed.public_id]: true,
          [notFollowed.public_id]: false,
          [neverRead.public_id]: null,
        });
        const detail = await injectAuthenticated(app, {
          method: 'GET',
          url: contactPath(notFollowed.public_id),
          token: team.ownerToken,
        });
        expect(detail.statusCode, detail.body).toBe(200);
        expect((detail.json() as { data: Record<string, unknown> }).data).toHaveProperty(
          'is_followed_by_account',
          false,
        );

        // A later read where Meta said nothing about it leaves the known answer.
        answers.set(followed.instagram_user_id!, null);
        await readProfileOf(followed);
        expect((await readContactRow(followed.id))?.is_followed_by_account).toBe(true);
        expect(await listedIds('is_followed_by_account=true')).toEqual([followed.public_id]);
      });

      it('is_in_automation: an open run of any automation (true) or none (false); current_automation names the newest open run (feat-audience CT7, CT8)', async () => {
        const priceReply = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          name: 'Price reply',
        });
        const giveaway = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
          name: 'Spring giveaway',
        });
        const inFlow = await contactOfTeam({ last_message_received_at: day(1) });
        const finished = await contactOfTeam({ last_message_received_at: day(2) });
        const never = await contactOfTeam({ last_message_received_at: day(3) });
        // In two flows: the older run of Price reply, the newer of Spring giveaway (both open).
        const twoDaysAgo = day(2);
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: priceReply.id,
          contactId: inFlow.id,
          started_at: twoDaysAgo,
          trigger_occurred_at: twoDaysAgo,
        });
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: giveaway.id,
          contactId: inFlow.id,
        });
        // A run that ended is not a flow she is in.
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: priceReply.id,
          contactId: finished.id,
          status: 'completed',
          current_step: 'messages',
          waiting_for: null,
          waiting_since_at: null,
          completed_at: new Date(),
        });

        expect(await listedIds('is_in_automation=true')).toEqual([inFlow.public_id]);
        expect(await listedIds('is_in_automation=false')).toEqual([
          finished.public_id,
          never.public_id,
        ]);
        expect(
          bodyOf(await list()).data.map((contact) => [contact.id, contact.current_automation]),
        ).toEqual([
          [inFlow.public_id, { id: giveaway.public_id, name: 'Spring giveaway' }],
          [finished.public_id, null],
          [never.public_id, null],
        ]);
      });

      describe('chat filters — is_unread, assignee, is_window_open (feat-audience CT4, CT9)', () => {
        let mine: ContactFixtureRow;
        let editors: ContactFixtureRow;
        let untaken: ContactFixtureRow;
        let appHeld: ContactFixtureRow;
        let neverWrote: ContactFixtureRow;

        beforeEach(async () => {
          const organizationId = team.organization.id;
          const ownerMembership = await readMembership({ organizationId, userId: team.owner.id });
          const editorMembership = await readMembership({ organizationId, userId: team.editor.id });
          const conversationOf = (
            contact: ContactFixtureRow,
            overrides: Omit<
              Parameters<typeof insertInstagramConversation>[0],
              'organizationId' | 'channelAccountId' | 'contactId'
            >,
          ) =>
            insertInstagramConversation({
              organizationId,
              channelAccountId: account.channel_account_id,
              contactId: contact.id,
              ...overrides,
            });
          // Mine: two unread, taken by the owner; she wrote an hour ago (the 24-hour window).
          mine = await contactOfTeam({
            last_message_received_at: day(1),
            last_direct_message_received_at: new Date(Date.now() - 60 * 60 * 1000),
          });
          await conversationOf(mine, {
            unread_count: 2,
            taken_by: 'team_member',
            taken_by_membership_id: ownerMembership.id,
            taken_at: new Date(),
          });
          // The Editor's: all read, taken by the Editor; she wrote three days ago but started from
          // an ad two days ago (the 7-day ad window).
          editors = await contactOfTeam({
            last_message_received_at: day(2),
            last_direct_message_received_at: day(3),
          });
          await operatorQuery`UPDATE app.contact_activities SET ad_conversation_started_at = ${day(2)}
            WHERE contact_id = ${editors.id}`;
          await conversationOf(editors, {
            unread_count: 0,
            taken_by: 'team_member',
            taken_by_membership_id: editorMembership.id,
            taken_at: new Date(),
          });
          // Untaken: one unread, nobody took it; she wrote two days ago (closed).
          untaken = await contactOfTeam({
            last_message_received_at: day(3),
            last_direct_message_received_at: day(2),
          });
          await conversationOf(untaken, { unread_count: 1 });
          // Held by the Instagram app: all read; she wrote 25 hours ago (closed).
          appHeld = await contactOfTeam({
            last_message_received_at: day(4),
            last_direct_message_received_at: new Date(Date.now() - 25 * 60 * 60 * 1000),
          });
          await conversationOf(appHeld, {
            unread_count: 0,
            taken_by: 'instagram_app',
            taken_at: new Date(),
          });
          // Never wrote: a commenter with no conversation and no chat window.
          neverWrote = await contactOfTeam({ last_message_received_at: day(5) });
        });

        const publicIds = (...rows: ContactFixtureRow[]) => rows.map((row) => row.public_id);

        it('is_unread: unread messages (true); none unread or no conversation (false)', async () => {
          expect(await listedIds('is_unread=true')).toEqual(publicIds(mine, untaken));
          expect(await listedIds('is_unread=false')).toEqual(
            publicIds(editors, appHeld, neverWrote),
          );
        });

        it("assignee=me lists the caller's taken conversations; none includes no conversation", async () => {
          expect(await listedIds('assignee=me')).toEqual(publicIds(mine));
          expect(await listedIds('assignee=me', team.editorToken)).toEqual(publicIds(editors));
          expect(await listedIds('assignee=me', team.viewerToken)).toEqual([]);
          // Nobody took it, or no conversation — the Instagram app holding it is not none.
          expect(await listedIds('assignee=none')).toEqual(publicIds(untaken, neverWrote));
          expect(await listedIds('assignee=none&is_unread=true')).toEqual(publicIds(untaken));
        });

        it('assignee=me gives an API key an empty page; the key lists the rest as a member does', async () => {
          // Minting a key needs a recent strong step-up (change-sign-in): the owner's session holds one.
          const steppedUpOwnerToken = await generateTestToken({
            userId: team.owner.public_id,
            organizationPublicId: team.organization.public_id,
            stepUp: true,
          });
          const minted = await injectAuthenticated(app, {
            method: 'POST',
            url: testApiPath('/tenancy/organization/api-keys'),
            token: steppedUpOwnerToken,
            payload: { name: 'contact-reader', scopes: [APP_PERMISSIONS.CONTACT_READ] },
          });
          expect(minted.statusCode, minted.body).toBe(200);
          const rawKey = (minted.json() as { data: { raw_key: string } }).data.raw_key;
          const listWithKey = (query: string) =>
            app.inject({
              method: 'GET',
              url: `${CONTACTS_PATH}?channel_account_id=${account.public_id}&${query}`,
              headers: { 'x-api-key': rawKey },
            });

          const mineForKey = await listWithKey('assignee=me');
          expect(mineForKey.statusCode, mineForKey.body).toBe(200);
          expect((mineForKey.json() as ListBody).data).toEqual([]);
          const noneForKey = await listWithKey('assignee=none');
          expect(noneForKey.statusCode).toBe(200);
          expect((noneForKey.json() as ListBody).data.map((contact) => contact.id)).toEqual(
            publicIds(untaken, neverWrote),
          );
        });

        it('is_window_open: the 24-hour and the 7-day ad window (true); closed or never wrote (false)', async () => {
          expect(await listedIds('is_window_open=true')).toEqual(publicIds(mine, editors));
          expect(await listedIds('is_window_open=false')).toEqual(
            publicIds(untaken, appHeld, neverWrote),
          );
          expect(await listedIds('is_window_open=false&is_unread=false')).toEqual(
            publicIds(appHeld, neverWrote),
          );
        });

        it('starts again at the first page when a cursor is reused under another chat filter (CT14)', async () => {
          const first = await list({ query: 'assignee=none&limit=1' });
          const after = bodyOf(first).meta.pagination.next;
          expect(after).not.toBeNull();
          const reused = await list({
            query: `assignee=me&limit=1&after=${encodeURIComponent(after ?? '')}`,
          });
          expect(reused.statusCode).toBe(200);
          expect(bodyOf(reused).data.map((contact) => contact.id)).toEqual(publicIds(mine));
        });
      });

      it('first_seen_from is inclusive and first_seen_to exclusive', async () => {
        const boundary = new Date('2026-11-10T00:00:00.000Z');
        const atStart = await contactOfTeam({ first_seen_at: boundary });
        const before = await contactOfTeam({
          first_seen_at: new Date('2026-11-09T23:59:59.000Z'),
        });
        const atEnd = await contactOfTeam({ first_seen_at: new Date('2026-11-12T00:00:00.000Z') });

        const inRange = await listedIds(
          'first_seen_from=2026-11-10T00:00:00Z&first_seen_to=2026-11-12T00:00:00Z',
        );
        expect(inRange).toEqual([atStart.public_id]);
        expect(await listedIds('first_seen_to=2026-11-10T00:00:00Z')).toEqual([before.public_id]);
        expect(await listedIds('first_seen_from=2026-11-12T00:00:00Z')).toEqual([atEnd.public_id]);
      });

      it('channel_account_id: one account each — the same person is a contact per account (AC-4.7)', async () => {
        const instagramUserId = '17841499900000001';
        const first = await contactOfTeam({ instagram_user_id: instagramUserId });
        const secondAccount = await insertInstagramAccount({
          organizationId: team.organization.id,
          connectionStatus: 'revoked',
        });
        const second = await insertContact({
          organizationId: team.organization.id,
          instagramAccountId: secondAccount.id,
          instagram_user_id: instagramUserId,
        });

        expect(await listedIds()).toEqual([first.public_id]);
        expect(await listedIds('', team.ownerToken, secondAccount.public_id)).toEqual([
          second.public_id,
        ]);
        const listed = bodyOf(await list({ accountPublicId: secondAccount.public_id }));
        expect(listed.data[0]?.channel_account_id).toBe(secondAccount.public_id);
      });

      it("gives an empty page for an unknown or another organization's account", async () => {
        await contactOfTeam();
        const otherTeam = await createInstagramTeam();
        const otherAccount = await insertInstagramAccount({
          organizationId: otherTeam.organization.id,
        });

        expect(await listedIds('', team.ownerToken, generatePublicId('channelAccount'))).toEqual(
          [],
        );
        expect(await listedIds('', team.ownerToken, otherAccount.public_id)).toEqual([]);
      });
    });

    describe('search q (CT12, S6)', () => {
      it('finds every word anywhere in username, full name, email or phone, in any case (AC-5.2)', async () => {
        const jordan = await contactOfTeam({
          username: 'jordan.lee',
          full_name: 'Jordan Lee',
          email: 'jl.orders@example.com',
          email_collected_at: day(1),
          phone: '+15550100123',
          phone_collected_at: day(1),
        });
        const sam = await contactOfTeam({ username: 'sam_rivera', full_name: 'Sam Rivera' });

        expect(await listedIds('q=JORDAN')).toEqual([jordan.public_id]);
        expect(await listedIds('q=lee%20jordan')).toEqual([jordan.public_id]);
        expect(await listedIds('q=orders@example')).toEqual([jordan.public_id]);
        expect(await listedIds('q=rivera')).toEqual([sam.public_id]);
        expect(await listedIds('q=jordan%20rivera')).toEqual([]);
        expect(await listedIds('q=50%25_off')).toEqual([]);
        expect(await listedIds('q=0100123')).toEqual([jordan.public_id]);
      });

      it('refuses a search under 3 characters (S6, AC-5.2)', async () => {
        const response = await list({ query: 'q=jo' });
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).errors?.map((item) => item.field)).toContain('querystring.q');
      });
    });

    describe('sorts across pages, both directions (CT6, CQ2, AC-4.5)', () => {
      it('last_message_received_at: newest first by default, oldest first with order=asc', async () => {
        const rows = [];
        for (let index = 0; index < 5; index += 1) {
          rows.push(await contactOfTeam({ last_message_received_at: day(10 - index) }));
        }
        const oldestFirst = rows.map((row) => row.public_id);

        expect(await pagedIds('sort=last_message_received_at', 2)).toEqual(
          [...oldestFirst].reverse(),
        );
        expect(await pagedIds('order=desc', 2)).toEqual([...oldestFirst].reverse());
        expect(await pagedIds('sort=last_message_received_at&order=asc', 2)).toEqual(oldestFirst);
      });

      it('first_seen_at: newest first by default, oldest first with order=asc; ties by id', async () => {
        const tie = day(3);
        const rows = [
          await contactOfTeam({ first_seen_at: day(9) }),
          await contactOfTeam({ first_seen_at: tie }),
          await contactOfTeam({ first_seen_at: tie }),
          await contactOfTeam({ first_seen_at: day(1) }),
        ];
        const [oldest, tiedFirst, tiedSecond, newest] = rows.map((row) => row.public_id);

        expect(await pagedIds('sort=first_seen_at', 1)).toEqual([
          newest,
          tiedSecond,
          tiedFirst,
          oldest,
        ]);
        expect(await pagedIds('sort=first_seen_at&order=asc', 1)).toEqual([
          oldest,
          tiedFirst,
          tiedSecond,
          newest,
        ]);
      });

      it('username: A→Z by default and Z→A, contacts without a username last either way', async () => {
        const zed = await contactOfTeam({ username: 'zed.shop' });
        const withoutFirst = await contactOfTeam({ username: null });
        const amy = await contactOfTeam({ username: 'amy.k' });
        const withoutSecond = await contactOfTeam({ username: null });
        const mia = await contactOfTeam({ username: 'mia_r' });

        const ascending = [amy, mia, zed, withoutFirst, withoutSecond].map((row) => row.public_id);
        const descending = [zed, mia, amy, withoutFirst, withoutSecond].map((row) => row.public_id);
        for (const limit of [1, 2, 3]) {
          expect(await pagedIds('sort=username', limit)).toEqual(ascending);
          expect(await pagedIds('sort=username&order=desc', limit)).toEqual(descending);
        }
      });
    });

    describe('paging (K2, AC-4.6)', () => {
      it('carries the estimated total on the first page only and continues from the cursor', async () => {
        for (let index = 0; index < 3; index += 1) {
          await contactOfTeam({ last_message_received_at: day(index + 1) });
        }

        const first = bodyOf(await list({ query: 'limit=2' }));
        expect(first.data).toHaveLength(2);
        expect(first.meta.pagination).toMatchObject({ per_page: 2, has_more: true });
        expect(first.meta.pagination.estimated_total).toBe(3);

        const second = bodyOf(
          await list({
            query: `limit=2&after=${encodeURIComponent(first.meta.pagination.next as string)}`,
          }),
        );
        expect(second.data).toHaveLength(1);
        expect(second.meta.pagination.has_more).toBe(false);
        expect(second.meta.pagination.estimated_total).toBeUndefined();
      });

      it('restarts at the first page when a cursor is reused under another filter (sec-U12)', async () => {
        for (let index = 0; index < 3; index += 1) {
          await contactOfTeam({ tags: ['vip'], last_message_received_at: day(index + 1) });
        }
        const first = bodyOf(await list({ query: 'limit=1' }));
        const reused = bodyOf(
          await list({
            query: `limit=1&tags=vip&after=${encodeURIComponent(first.meta.pagination.next as string)}`,
          }),
        );
        expect(reused.data[0]?.id).toBe(first.data[0]?.id);
      });
    });

    describe('conditions — the one condition language (feat-audience CT1–CT3, CT13, CT14)', () => {
      /** `conditions=` with the tree as URL-encoded JSON. */
      const conditionsQuery = (tree: unknown): string =>
        `conditions=${encodeURIComponent(typeof tree === 'string' ? tree : JSON.stringify(tree))}`;
      /** A one-condition `and` tree. */
      const only = (condition: Record<string, unknown>) => ({ op: 'and', items: [condition] });

      let avery: ContactFixtureRow;
      let blake: ContactFixtureRow;
      let carmen: ContactFixtureRow;
      let automationPublicId: string;

      beforeEach(async () => {
        const automation = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
        });
        automationPublicId = automation.public_id;
        // Avery: vip, an email, came in by a comment to the automation, active, three comments,
        // a story reply yesterday, never broadcast to, a run of the automation.
        avery = await contactOfTeam({
          username: 'avery',
          tags: ['vip'],
          email: 'avery@example.com',
          email_collected_at: new Date(),
          came_in_via: 'comment',
          first_automation_id: automation.id,
          last_message_received_at: new Date(Date.now() - 60 * 60 * 1000),
          comment_count: 3,
          last_story_activity_at: day(1),
        });
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: automation.id,
          contactId: avery.id,
          status: 'completed',
          current_step: 'messages',
          waiting_for: null,
          waiting_since_at: null,
          completed_at: new Date(),
        });
        // Blake: a buyer through the "spring" ref link, quiet for ten days, a broadcast 3 days ago.
        blake = await contactOfTeam({
          username: 'blake',
          tags: ['buyer'],
          came_in_via: 'ref_link',
          came_in_ref: 'spring',
          last_message_received_at: day(10),
          last_broadcast_at: day(3),
        });
        // Carmen: vip, opted out and paused, a broadcast an hour ago — a segment leaves her out,
        // the contact list never does (AU-D7).
        carmen = await contactOfTeam({
          username: 'carmen',
          tags: ['vip'],
          opted_out_at: new Date(),
          automations_off_at: new Date(),
          last_message_received_at: day(20),
          last_broadcast_at: new Date(Date.now() - 60 * 60 * 1000),
        });
      });

      it("matches each of today's segment fields (AC-1)", async () => {
        const cases: Array<[Record<string, unknown>, ContactFixtureRow[]]> = [
          [{ field: 'tags', match: 'any', values: ['vip'] }, [avery, carmen]],
          [{ field: 'automation', automation_id: automationPublicId, state: 'started' }, [avery]],
          [{ field: 'came_in', via: 'ref', value: 'spring' }, [blake]],
          [{ field: 'commented', post: 'any', at_least: 2 }, [avery]],
          [{ field: 'active', last_message_within_days: 5 }, [avery]],
          [{ field: 'details', has: 'email' }, [avery]],
          [{ field: 'story_activity', days: 7 }, [avery]],
          [{ field: 'no_broadcast', days: 2 }, [avery, blake]],
        ];
        for (const [condition, expected] of cases) {
          expect(
            (await listedIds(conditionsQuery(only(condition)))).sort(),
            condition.field as string,
          ).toEqual(expected.map((contact) => contact.public_id).sort());
        }
      });

      it('in_automation: holds an open run, AND-ed with the flat twin and filters (feat-audience R2, AC-7)', async () => {
        const giveaway = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: account.id,
        });
        // Blake is waiting in a run; Avery's run has ended.
        await insertAutomationRun({
          organizationId: team.organization.id,
          automationId: giveaway.id,
          contactId: blake.id,
        });
        const inFlow = conditionsQuery(only({ field: 'in_automation', value: true }));
        const notInFlow = conditionsQuery(only({ field: 'in_automation', value: false }));

        expect(await listedIds(inFlow)).toEqual([blake.public_id]);
        expect((await listedIds(notInFlow)).sort()).toEqual(
          [avery.public_id, carmen.public_id].sort(),
        );
        expect(await listedIds(`is_in_automation=true&${inFlow}`)).toEqual([blake.public_id]);
        expect(await listedIds(`is_in_automation=false&${inFlow}`)).toEqual([]);
        expect(await listedIds(`tags=vip&${inFlow}`)).toEqual([]);
      });

      it('has_unread and window_open: her conversation and her chat window, AND-ed with their flat twins (feat-audience R3, CT9)', async () => {
        // Avery: three unread, wrote an hour ago. Blake: all read, started from an ad two days ago.
        // Carmen: no conversation, never wrote.
        await insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: avery.id,
          unread_count: 3,
        });
        await insertInstagramConversation({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          contactId: blake.id,
          unread_count: 0,
        });
        await operatorQuery`UPDATE app.contact_activities
          SET last_direct_message_received_at = ${new Date(Date.now() - 60 * 60 * 1000)}
          WHERE contact_id = ${avery.id}`;
        await operatorQuery`UPDATE app.contact_activities SET ad_conversation_started_at = ${day(2)}
          WHERE contact_id = ${blake.id}`;
        const sorted = (...rows: ContactFixtureRow[]) => rows.map((row) => row.public_id).sort();
        const cases: Array<[Record<string, unknown>, ContactFixtureRow[]]> = [
          [{ field: 'has_unread', value: true }, [avery]],
          [{ field: 'has_unread', value: false }, [blake, carmen]],
          [{ field: 'window_open', value: true }, [avery, blake]],
          [{ field: 'window_open', value: false }, [carmen]],
        ];
        for (const [condition, expected] of cases) {
          expect(
            (await listedIds(conditionsQuery(only(condition)))).sort(),
            `${String(condition.field)} ${String(condition.value)}`,
          ).toEqual(sorted(...expected));
        }
        const both = conditionsQuery({
          op: 'and',
          items: [
            { field: 'has_unread', value: false },
            { field: 'window_open', value: true },
          ],
        });
        expect(await listedIds(both)).toEqual([blake.public_id]);
        expect(await listedIds(`is_unread=true&${both}`)).toEqual([]);
        expect(await listedIds(`is_window_open=true&is_unread=false&tags=buyer`)).toEqual([
          blake.public_id,
        ]);
      });

      it('refuses assignee as a condition field — it is list-only (feat-audience BS3, AU-D8)', async () => {
        const response = await list({
          query: conditionsQuery(only({ field: 'assignee', value: 'me' })),
        });
        expect(response.statusCode).toBe(400);
        expect(
          errorOf(response).errors?.some((item) =>
            item.field.startsWith('querystring.conditions.items.0'),
          ),
        ).toBe(true);
      });

      it('ANDs the tree with the flat filters', async () => {
        const vip = conditionsQuery(only({ field: 'tags', match: 'any', values: ['vip'] }));
        expect(await listedIds(`has_email=true&${vip}`)).toEqual([avery.public_id]);
        expect(await listedIds(`is_opted_out=true&${vip}`)).toEqual([carmen.public_id]);
        expect(await listedIds(`tags=buyer&${vip}`)).toEqual([]);
      });

      it('still lists opted-out and paused contacts — no audience exclusions (AU-D7)', async () => {
        const listed = await listedIds(
          conditionsQuery(only({ field: 'automations_paused', value: true })),
        );
        expect(listed).toEqual([carmen.public_id]);
      });

      it('carries the first-page total over an activity-row condition (CT13)', async () => {
        const quiet = conditionsQuery(only({ field: 'no_broadcast', days: 2 }));
        const first = bodyOf(await list({ query: `limit=1&${quiet}` }));
        expect(first.data).toHaveLength(1);
        expect(first.meta.pagination.estimated_total).toBe(2);
      });

      it('restarts at the first page when a cursor is reused under other conditions (CT14)', async () => {
        const quiet = only({ field: 'no_broadcast', days: 2 });
        const first = bodyOf(await list({ query: `limit=1&${conditionsQuery(quiet)}` }));
        expect(first.data[0]?.id).toBe(avery.public_id);
        // The same set, other text: the cursor of the first tree does not carry over.
        const regrouped = conditionsQuery({ op: 'or', items: [quiet] });
        const reused = bodyOf(
          await list({
            query: `limit=1&${regrouped}&after=${encodeURIComponent(first.meta.pagination.next as string)}`,
          }),
        );
        expect(reused.data[0]?.id).toBe(avery.public_id);
      });

      it.each([
        ['under 2 characters', 'x', 'querystring.conditions'],
        ['over 4,000 characters', 'x'.repeat(4001), 'querystring.conditions'],
        ['not JSON', '{"op":', 'querystring.conditions'],
        [
          'an unknown key on the tree',
          { op: 'and', items: [{ field: 'has_email', value: true }], extra: 1 },
          'querystring.conditions',
        ],
        [
          'an unknown field',
          only({ field: 'zodiac', sign: 'leo' }),
          'querystring.conditions.items.0',
        ],
        [
          'an unknown key on a condition',
          only({ field: 'has_email', value: true, extra: 1 }),
          'querystring.conditions.items.0',
        ],
        [
          'a third level',
          { op: 'and', items: [{ op: 'or', items: [only({ field: 'has_email', value: true })] }] },
          'querystring.conditions.items.0',
        ],
        [
          '21 conditions',
          { op: 'and', items: Array(21).fill({ field: 'has_email', value: true }) },
          'querystring.conditions.items',
        ],
        [
          'an in_automation value that is not a boolean',
          only({ field: 'in_automation', value: 'yes' }),
          'querystring.conditions.items.0',
        ],
        [
          'first_seen from not before to',
          only({ field: 'first_seen', from: '2026-11-12T00:00:00Z', to: '2026-11-10T00:00:00Z' }),
          'querystring.conditions.items.0.from',
        ],
        [
          'followers without min or max',
          only({ field: 'followers' }),
          'querystring.conditions.items.0',
        ],
        [
          'followers min above max',
          only({ field: 'followers', min: 101, max: 100 }),
          'querystring.conditions.items.0.min',
        ],
      ])('refuses %s with 400 naming %s', async (_label, tree, field) => {
        const response = await list({ query: conditionsQuery(tree) });
        expect(response.statusCode, response.body).toBe(400);
        expect(errorOf(response).errors?.map((item) => item.field)).toContain(field);
      });

      it("refuses an automation that is not this account's with 400 at querystring.conditions", async () => {
        const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
        const foreign = await insertAutomation({
          organizationId: team.organization.id,
          instagramAccountId: otherAccount.id,
        });
        const response = await list({
          query: conditionsQuery(
            only({ field: 'automation', automation_id: foreign.public_id, state: 'ran' }),
          ),
        });
        expect(response.statusCode, response.body).toBe(400);
        expect(errorOf(response).errors?.map((item) => item.field)).toEqual([
          'querystring.conditions',
        ]);
      });

      it('counts a bulk action with filter.conditions as the list totals it; a bad tree is a 400 at body.filter.conditions (CB1)', async () => {
        const tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
          connection: getBullMQConnectionOptions(),
          prefix: getBullMQKeyPrefix(),
        });
        try {
          await tasks.obliterate({ force: true });
          const conditions = JSON.stringify(only({ field: 'no_broadcast', days: 2 }));
          const listed = bodyOf(
            await list({ query: `limit=1&conditions=${encodeURIComponent(conditions)}` }),
          );

          const started = await injectAuthenticated(app, {
            method: 'POST',
            url: CONTACT_BULK_ACTIONS_PATH,
            token: team.ownerToken,
            payload: {
              channel_account_id: account.public_id,
              action: 'add_tag',
              tag: 'quiet',
              filter: { conditions },
            },
            headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
          });
          expect(started.statusCode, started.body).toBe(200);
          expect(dataOf(started)).toMatchObject({
            matched_count: listed.meta.pagination.estimated_total,
          });

          const refused = await injectAuthenticated(app, {
            method: 'POST',
            url: CONTACT_BULK_ACTIONS_PATH,
            token: team.ownerToken,
            payload: {
              channel_account_id: account.public_id,
              action: 'add_tag',
              tag: 'quiet',
              filter: { conditions: '{"op":' },
            },
            headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
          });
          expect(refused.statusCode, refused.body).toBe(400);
          expect(errorOf(refused).errors?.map((item) => item.field)).toEqual([
            'body.filter.conditions',
          ]);
        } finally {
          await tasks.obliterate({ force: true });
          await tasks.close();
        }
      });
    });

    describe('custom properties — properties on the list and the property condition (feat-audience CT15, § 1.B.10, R7)', () => {
      const conditionsQuery = (tree: unknown): string =>
        `conditions=${encodeURIComponent(JSON.stringify(tree))}`;

      it('carries each contact her set values by key — {} for none — and filters by a property condition of each type', async () => {
        const property = async (
          key: string,
          propertyType: 'text' | 'number' | 'yes_no' | 'date' | 'one_of',
          createdAt: Date,
        ) =>
          insertContactProperty({
            organizationId: team.organization.id,
            channelAccountId: account.channel_account_id,
            key,
            label: key,
            propertyType,
            createdAt,
          });
        const color = await property('color', 'text', day(5));
        const size = await property('shoe_size', 'number', day(4));
        const vip = await property('vip', 'yes_no', day(3));
        const birthday = await property('birthday', 'date', day(2));
        const plan = await property('plan', 'one_of', day(1));
        const avery = await contactOfTeam({ username: 'avery' });
        const blake = await contactOfTeam({ username: 'blake' });
        const casey = await contactOfTeam({ username: 'casey' });
        const set = (
          contactId: number,
          entries: Array<[typeof color, string | number | boolean]>,
        ) =>
          Promise.all(
            entries.map(([target, value]) =>
              insertContactPropertyValue({
                organizationId: team.organization.id,
                contactId,
                property: target,
                value,
              }),
            ),
          );
        await set(avery.id, [
          [color, 'Red'],
          [size, 42.5],
          [vip, true],
          [birthday, '1994-05-17'],
          [plan, 'gold'],
        ]);
        await set(blake.id, [
          [size, 38],
          [vip, false],
        ]);

        const listed = bodyOf(await list({ query: 'limit=100' })).data;
        const propertiesOf = Object.fromEntries(
          listed.map((contact) => [contact.id, contact.properties]),
        );
        expect(propertiesOf[avery.public_id]).toEqual({
          color: 'Red',
          shoe_size: 42.5,
          vip: true,
          birthday: '1994-05-17',
          plan: 'gold',
        });
        expect(propertiesOf[blake.public_id]).toEqual({ shoe_size: 38, vip: false });
        expect(propertiesOf[casey.public_id]).toEqual({});

        const only = (property: typeof color, condition: Record<string, unknown>) => ({
          op: 'and',
          items: [{ field: 'property', property_id: property.public_id, ...condition }],
        });
        const sorted = (ids: string[]) => [...ids].sort();
        expect(
          await listedIds(conditionsQuery(only(color, { operator: 'contains', value: 'RE' }))),
        ).toEqual([avery.public_id]);
        expect(
          sorted(await listedIds(conditionsQuery(only(size, { operator: 'at_least', value: 38 })))),
        ).toEqual(sorted([avery.public_id, blake.public_id]));
        expect(
          sorted(await listedIds(conditionsQuery(only(vip, { operator: 'is_not_set' })))),
        ).toEqual([casey.public_id]);
        expect(
          await listedIds(
            conditionsQuery(
              only(birthday, { operator: 'between', from: '1990-01-01', to: '1999-12-31' }),
            ),
          ),
        ).toEqual([avery.public_id]);
        expect(
          sorted(
            await listedIds(
              conditionsQuery(only(plan, { operator: 'is_none_of', values: ['gold'] })),
            ),
          ),
        ).toEqual(sorted([blake.public_id, casey.public_id]));
      });

      it("refuses a property of another account, an operator its type does not take and an unknown option with 400 at the condition's key", async () => {
        const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
        const foreign = await insertContactProperty({
          organizationId: team.organization.id,
          channelAccountId: otherAccount.channel_account_id,
        });
        const plan = await insertContactProperty({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          propertyType: 'one_of',
        });
        for (const [condition, field] of [
          [
            { property_id: foreign.public_id, operator: 'is_set' },
            'querystring.conditions.items.0.property_id',
          ],
          [
            { property_id: plan.public_id, operator: 'contains', value: 'gold' },
            'querystring.conditions.items.0.operator',
          ],
          [
            { property_id: plan.public_id, operator: 'is_any_of', values: ['platinum'] },
            'querystring.conditions.items.0.values.0',
          ],
        ] as const) {
          const response = await list({
            query: conditionsQuery({ op: 'and', items: [{ field: 'property', ...condition }] }),
          });
          expect(response.statusCode, response.body).toBe(400);
          expect(errorOf(response).errors?.map((item) => item.field)).toEqual([field]);
        }
      });
    });

    describe('400 on a bad query (2.9)', () => {
      it.each([
        ['limit=0', 'limit'],
        ['limit=101', 'limit'],
        ['sort=email', 'sort'],
        ['order=up', 'order'],
        ['has_email=yes', 'has_email'],
        ['is_following_account=maybe', 'is_following_account'],
        ['first_seen_from=2026-11-10', 'first_seen_from'],
        ['came_in_via=carrier_pigeon', 'came_in_via'],
        ['is_opted_out=maybe', 'is_opted_out'],
        ['is_in_automation=yes', 'is_in_automation'],
        ['is_unread=yes', 'is_unread'],
        ['is_window_open=1', 'is_window_open'],
        ['is_followed_by_account=null', 'is_followed_by_account'],
        ['assignee=someone', 'assignee'],
        ['automation_id=con_k7x9m2pqr4w8n1v3a1b2c', 'automation_id'],
        ['tags=a,b,c,d,e,f,g,h,i,j,k', 'tags'],
        [
          'first_seen_from=2026-11-12T00:00:00Z&first_seen_to=2026-11-10T00:00:00Z',
          'first_seen_from',
        ],
        // feat-audience CT5, CT6: a mode without tags, an unknown mode, a range out of 0–2,147,483,647
        // or not a whole number, and a minimum above the maximum.
        ['tags_match=any', 'tags_match'],
        ['tags=vip&tags_match=some', 'tags_match'],
        ['followers_min=-1', 'followers_min'],
        ['followers_min=', 'followers_min'],
        ['followers_min=many', 'followers_min'],
        ['followers_max=1.5', 'followers_max'],
        ['followers_max=2147483648', 'followers_max'],
        ['followers_min=101&followers_max=100', 'followers_min'],
      ])('refuses %s naming querystring.%s', async (query, field) => {
        const response = await list({ query });
        expect(response.statusCode).toBe(400);
        // Fastify's schema validation names a query parameter `querystring.<name>`.
        expect(errorOf(response).errors?.map((item) => item.field)).toContain(
          `querystring.${field}`,
        );
      });

      // The drop's `search` is `q` (CT4). The automation filter (CT5) is covered with the runs it
      // reads, in automation-run.integration.test.ts.
      it.each([
        ['search=jordan', 'search'],
        [`instagram_account_id=${generatePublicId('channelAccount')}`, 'instagram_account_id'],
      ])('refuses the unknown parameter %s', async (query, field) => {
        const response = await list({ query });
        expect(response.statusCode).toBe(400);
        expect(errorOf(response).errors?.map((item) => item.field)).toContain(
          `querystring.${field}`,
        );
      });
    });
  });

  describe('DELETE /app/contacts/{contact_id} (route 23)', () => {
    it('erases every personal column, keeps the row, writes the audit entry and never lists it again (AC-4.10, AC-4.14)', async () => {
      const contact = await contactOfTeam({
        username: 'jordan.lee',
        full_name: 'Jordan Lee',
        profile_picture_url: 'https://scontent.cdninstagram.com/v/jordan.jpg',
        followers_count: 812,
        is_following_account: true,
        follow_checked_at: day(1),
        is_followed_by_account: true,
        email: 'jordan.lee@example.com',
        email_collected_at: day(1),
        phone: '+15550100123',
        phone_collected_at: day(1),
        tags: ['vip', 'giveaway'],
        note: 'Asked about sizes',
        opted_out_at: day(1),
        automations_off_at: day(1),
        automations_off_by_user_id: team.owner.id,
        came_in_ref: 'SPRING',
        last_direct_message_received_at: day(1),
        last_message_sent_at: day(1),
        last_comment_at: day(1),
        comment_count: 4,
      });

      const response = await erase({ contactPublicId: contact.public_id });

      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
      const row = await readContactRow(contact.id);
      expect(row).toMatchObject({
        public_id: contact.public_id,
        channel_account_id: account.channel_account_id,
        instagram_user_id: null,
        username: null,
        full_name: null,
        profile_picture_url: null,
        followers_count: null,
        is_following_account: null,
        follow_checked_at: null,
        is_followed_by_account: null,
        email: null,
        email_collected_at: null,
        phone: null,
        phone_collected_at: null,
        tags: [],
        note: null,
        opted_out_at: null,
        automations_off_at: null,
        automations_off_by_user_id: null,
        came_in_ref: null,
        // Her activity row is deleted with the erase (CT11, S5).
        last_message_received_at: null,
        last_comment_at: null,
        comment_count: null,
      });
      expect(row?.deleted_at).toBeInstanceOf(Date);
      expect(await listedIds()).toEqual([]);

      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact.delete',
      });
      expect(audit).toEqual([
        {
          severity: 'WARNING',
          resource_type: 'contact',
          metadata: { contact_public_id: contact.public_id },
        },
      ]);
      expect(JSON.stringify(audit)).not.toContain('jordan');
    });

    it('deletes her custom property values with the erase (feat-audience CT12, CP12)', async () => {
      const contact = await contactOfTeam();
      const vip = await insertContactProperty({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        propertyType: 'yes_no',
      });
      await insertContactPropertyValue({
        organizationId: team.organization.id,
        contactId: contact.id,
        property: vip,
        value: true,
      });

      expect((await erase({ contactPublicId: contact.public_id })).statusCode).toBe(204);

      expect(
        await readValuesOfContact({ organizationId: team.organization.id, contactId: contact.id }),
      ).toEqual([]);
    });

    it('lets an Admin erase too', async () => {
      const contact = await contactOfTeam();
      expect(
        (await erase({ contactPublicId: contact.public_id, token: team.adminToken })).statusCode,
      ).toBe(204);
    });

    it('refuses an Editor with 403 missing_permission and erases nothing (AC-4.12, D23)', async () => {
      const contact = await contactOfTeam({ username: 'still.here' });

      const response = await erase({ contactPublicId: contact.public_id, token: team.editorToken });

      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
      expect((await readContactRow(contact.id))?.username).toBe('still.here');
    });

    it("answers 404 contact_not_found on a repeat, an unknown id and another organization's contact (AC-4.11)", async () => {
      const contact = await contactOfTeam();
      expect((await erase({ contactPublicId: contact.public_id })).statusCode).toBe(204);

      const repeat = await erase({ contactPublicId: contact.public_id });
      expect(repeat.statusCode).toBe(404);
      expect(errorOf(repeat).reason).toBe('contact_not_found');

      const unknown = await erase({ contactPublicId: generatePublicId('contact') });
      expect(unknown.statusCode).toBe(404);
      expect(errorOf(unknown).reason).toBe('contact_not_found');

      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await insertContact({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
        username: 'foreign.contact',
      });
      const crossOrganization = await erase({ contactPublicId: foreign.public_id });
      expect(crossOrganization.statusCode).toBe(404);
      expect(errorOf(crossOrganization).reason).toBe('contact_not_found');
      expect((await readContactRow(foreign.id))?.username).toBe('foreign.contact');
    });

    it('answers 400 contact_id on a malformed id', async () => {
      const response = await erase({ contactPublicId: 'not-a-public-id' });

      expect(response.statusCode).toBe(400);
      expect(errorOf(response).errors?.map((item) => item.field)).toContain('contact_id');
    });

    it('answers 422 on a personal organization (CT3)', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [APP_PERMISSIONS.CONTACT_DELETE],
      });

      const response = await erase({
        contactPublicId: generatePublicId('contact'),
        token: personal.token,
      });

      expect(response.statusCode).toBe(422);
      expect(errorOf(response).code).toBe('unprocessable_entity');
    });
  });

  /** One owner change (route 20). */
  function update({
    contactPublicId,
    payload,
    token = team.ownerToken,
  }: {
    contactPublicId: string;
    payload: unknown;
    token?: string;
  }): Promise<InjectHttpResult> {
    return injectAuthenticated(app, {
      method: 'PATCH',
      url: contactPath(contactPublicId),
      token,
      payload,
    });
  }

  /** Route 22 of the team's account unless another is named. */
  async function tagList({
    accountPublicId = account.public_id,
    token = team.ownerToken,
  }: {
    accountPublicId?: string | null;
    token?: string;
  } = {}): Promise<InjectHttpResult> {
    // The counts move through deltas folded every minute (fix-dm-engine-hardening R5): fold first.
    await foldPendingTagCountDeltas(team.organization.id);
    return injectAuthenticated(app, {
      method: 'GET',
      url:
        accountPublicId === null
          ? CONTACT_TAGS_PATH
          : `${CONTACT_TAGS_PATH}?channel_account_id=${accountPublicId}`,
      token,
    });
  }

  function dataOf(response: InjectHttpResult): Record<string, unknown> {
    return (response.json() as { data: Record<string, unknown> }).data;
  }

  /** The tag list's `{ tag, contact_count }` per entry (its tag-row fields are A4 R5's suite). */
  function tagCountsOf(response: InjectHttpResult): Array<{ tag: string; contact_count: number }> {
    return (response.json() as { data: Array<{ tag: string; contact_count: number }> }).data.map(
      (entry) => ({ tag: entry.tag, contact_count: entry.contact_count }),
    );
  }

  describe('GET /app/contacts/{contact_id} (route 19)', () => {
    it('opens one contact with her note, pause, first automation, open runs and current automation (AC-5.3, feat-audience CT8)', async () => {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const contact = await contactOfTeam({
        username: 'jordan.lee',
        email: 'jordan+shop@example.com',
        email_collected_at: day(1),
        phone: '+15550100123',
        phone_collected_at: day(1),
        tags: ['vip'],
        note: 'Asked about sizes',
        automations_off_at: day(1),
        automations_off_by_user_id: team.owner.id,
        first_automation_id: automation.id,
        came_in_via: 'comment',
        last_opening_message_at: day(1),
      });
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });

      for (const token of [team.ownerToken, team.viewerToken]) {
        const response = await injectAuthenticated(app, {
          method: 'GET',
          url: contactPath(contact.public_id),
          token,
        });
        expect(response.statusCode).toBe(200);
        expect(dataOf(response)).toMatchObject({
          id: contact.public_id,
          email: 'jordan+shop@example.com',
          phone: '+15550100123',
          tags: ['vip'],
          note: 'Asked about sizes',
          is_opted_out: false,
          is_automations_paused: true,
          automations_paused_by_user_id: team.owner.public_id,
          first_automation: { id: automation.public_id, name: automation.name },
          came_in_via: 'comment',
          open_run_count: 1,
          current_automation: { id: automation.public_id, name: automation.name },
          instagram_conversation: null,
        });
      }
    });

    it('shows current_automation null without an open run — an ended run does not count (feat-audience CT8)', async () => {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const contact = await contactOfTeam();
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
        status: 'completed',
        current_step: 'messages',
        waiting_for: null,
        waiting_since_at: null,
        completed_at: new Date(),
      });

      const response = await injectAuthenticated(app, {
        method: 'GET',
        url: contactPath(contact.public_id),
        token: team.ownerToken,
      });

      expect(response.statusCode).toBe(200);
      expect(dataOf(response)).toMatchObject({ open_run_count: 0, current_automation: null });
    });

    it('carries counts on the detail and the PATCH answer: messages sent to her, comments = comment_count, every stored run (feat-audience CT10, AC-13)', async () => {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const contact = await contactOfTeam({ comment_count: 4 });
      // Two runs — one open, one completed: both triggered.
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });
      await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
        status: 'completed',
        current_step: 'messages',
        waiting_for: null,
        waiting_since_at: null,
        completed_at: new Date(),
      });
      // Two automation messages sent to her; her own message is not one.
      const conversation = await insertInstagramConversation({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        contactId: contact.id,
      });
      for (const senderType of ['automation', 'automation', 'contact'] as const) {
        await insertInstagramConversationMessage({ conversation, sentAt: new Date(), senderType });
      }
      // Nothing yet: zeros, never null.
      const quiet = await contactOfTeam();

      const opened = await injectAuthenticated(app, {
        method: 'GET',
        url: contactPath(contact.public_id),
        token: team.viewerToken,
      });
      expect(opened.statusCode).toBe(200);
      expect(dataOf(opened)).toMatchObject({
        comment_count: 4,
        open_run_count: 1,
        counts: { messages_sent: 2, comments: 4, automations_triggered: 2, link_clicks: 0 },
      });

      const updated = await update({
        contactPublicId: contact.public_id,
        payload: { note: 'Asked about sizes' },
      });
      expect(updated.statusCode).toBe(200);
      expect(dataOf(updated).counts).toEqual({
        messages_sent: 2,
        comments: 4,
        automations_triggered: 2,
        link_clicks: 0,
      });

      const quietOpened = await injectAuthenticated(app, {
        method: 'GET',
        url: contactPath(quiet.public_id),
        token: team.ownerToken,
      });
      expect(dataOf(quietOpened).counts).toEqual({
        messages_sent: 0,
        comments: 0,
        automations_triggered: 0,
        link_clicks: 0,
      });
      // The list carries link clicks only — the engagement counts stay on the detail and the PATCH answer (CT10, BT3).
      expect(bodyOf(await list()).data[0]?.counts).toEqual({ link_clicks: 0 });
    });

    it('carries her custom property values by key on the detail, {} for none (feat-audience CT15)', async () => {
      const contact = await contactOfTeam();
      const bare = await contactOfTeam();
      const size = await insertContactProperty({
        organizationId: team.organization.id,
        channelAccountId: account.channel_account_id,
        key: 'shoe_size',
        propertyType: 'number',
      });
      await insertContactPropertyValue({
        organizationId: team.organization.id,
        contactId: contact.id,
        property: size,
        value: 41,
      });

      const opened = await injectAuthenticated(app, {
        method: 'GET',
        url: contactPath(contact.public_id),
        token: team.viewerToken,
      });
      expect(opened.statusCode).toBe(200);
      expect(dataOf(opened).properties).toEqual({ shoe_size: 41 });
      const openedBare = await injectAuthenticated(app, {
        method: 'GET',
        url: contactPath(bare.public_id),
        token: team.viewerToken,
      });
      expect(dataOf(openedBare).properties).toEqual({});
    });

    it("answers 404 contact_not_found for another organization's or an erased contact", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await insertContact({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
      });
      const erased = await contactOfTeam();
      await erase({ contactPublicId: erased.public_id });

      for (const contactPublicId of [foreign.public_id, erased.public_id]) {
        const response = await injectAuthenticated(app, {
          method: 'GET',
          url: contactPath(contactPublicId),
          token: team.ownerToken,
        });
        expect(response.statusCode).toBe(404);
        expect(errorOf(response).reason).toBe('contact_not_found');
      }
    });
  });

  describe('PATCH /app/contacts/{contact_id} (route 20)', () => {
    it('sets and clears the note, sends nothing, and audits field names only (AC-5.4, AC-5.14)', async () => {
      const contact = await contactOfTeam();

      const saved = await update({
        contactPublicId: contact.public_id,
        payload: { note: 'Prefers size M' },
      });
      expect(saved.statusCode).toBe(200);
      expect(dataOf(saved).note).toBe('Prefers size M');

      const cleared = await update({ contactPublicId: contact.public_id, payload: { note: null } });
      expect(dataOf(cleared).note).toBeNull();

      const audit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact.update',
      });
      expect(audit).toHaveLength(2);
      expect(audit[0]).toMatchObject({
        severity: 'INFO',
        resource_type: 'contact',
        metadata: { contact_public_id: contact.public_id, changed_fields: ['note'] },
      });
      expect(JSON.stringify(audit)).not.toContain('size M');
    });

    it('refuses a note over 2,000 characters, an empty body and a tag in both lists with 400', async () => {
      const contact = await contactOfTeam();
      for (const payload of [
        { note: 'x'.repeat(2001) },
        {},
        { add_tags: ['vip'], remove_tags: ['vip'] },
        { opted_out: false },
      ]) {
        const response = await update({ contactPublicId: contact.public_id, payload });
        expect(response.statusCode).toBe(400);
      }
    });

    it('adds and removes tags, and the tag list counts them at once (CT5, S7)', async () => {
      const jordan = await contactOfTeam({ tags: ['lead'] });
      const avery = await contactOfTeam();

      await update({
        contactPublicId: jordan.public_id,
        payload: { add_tags: ['vip', 'spring,sale'], remove_tags: ['lead'] },
      });
      const second = await update({
        contactPublicId: avery.public_id,
        payload: { add_tags: ['vip'] },
      });

      expect(dataOf(second).tags).toEqual(['vip']);
      expect((await readContactRow(jordan.id))?.tags).toEqual(['vip', 'spring sale']);
      const tags = await tagList();
      expect(tags.statusCode).toBe(200);
      expect(tagCountsOf(tags)).toEqual([
        { tag: 'vip', contact_count: 2 },
        { tag: 'spring sale', contact_count: 1 },
      ]);
    });

    it('writes one tag event per change in the commit, and the erase deletes them (AC-5.5, CT16, CT11)', async () => {
      const contact = await contactOfTeam({ tags: ['lead'] });
      const tagEvents = () =>
        getOperatorDatabase()
          .select({
            tag: contact_tag_events.tag,
            kind: contact_tag_events.kind,
            source: contact_tag_events.source,
            chain_number: contact_tag_events.chain_number,
          })
          .from(contact_tag_events)
          .where(eq(contact_tag_events.contact_id, contact.id))
          .orderBy(asc(contact_tag_events.id));

      const response = await update({
        contactPublicId: contact.public_id,
        payload: { add_tags: ['vip'], remove_tags: ['lead'] },
      });
      const refused = await update({
        contactPublicId: contact.public_id,
        payload: {
          add_tags: ['late'],
          expected_updated_at: '2000-01-01T00:00:00.000Z',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(refused.statusCode).toBe(409);
      // Exactly one event per change; the refused change rolled back and wrote none.
      expect(await tagEvents()).toEqual([
        { tag: 'vip', kind: 'added', source: 'owner', chain_number: 0 },
        { tag: 'lead', kind: 'removed', source: 'owner', chain_number: 0 },
      ]);
      expect((await erase({ contactPublicId: contact.public_id })).statusCode).toBe(204);
      expect(await tagEvents()).toEqual([]);
    });

    describe('properties (feat-audience CT16, CP6, CTC15)', () => {
      /** One property of the team's account. */
      function propertyOfTeam(
        key: string,
        propertyType: 'text' | 'number' | 'yes_no' | 'date' | 'one_of',
      ) {
        return insertContactProperty({
          organizationId: team.organization.id,
          channelAccountId: account.channel_account_id,
          key,
          label: key,
          propertyType,
        });
      }

      it('sets a value of every type, clears with null, answers them on the detail and audits the field name only', async () => {
        await propertyOfTeam('color', 'text');
        await propertyOfTeam('shoe_size', 'number');
        await propertyOfTeam('vip', 'yes_no');
        await propertyOfTeam('birthday', 'date');
        await propertyOfTeam('plan', 'one_of');
        const contact = await contactOfTeam();

        const saved = await update({
          contactPublicId: contact.public_id,
          payload: {
            properties: {
              color: '  Red  ',
              shoe_size: 42.25,
              vip: true,
              birthday: '1994-05-17',
              plan: 'gold',
            },
          },
        });
        expect(saved.statusCode, saved.body).toBe(200);
        expect(dataOf(saved).properties).toEqual({
          color: 'Red',
          shoe_size: 42.25,
          vip: true,
          birthday: '1994-05-17',
          plan: 'gold',
        });
        // A value change bumps her updated_at, so expected_updated_at guards the values too.
        expect(new Date(String(dataOf(saved).updated_at)).getTime()).toBeGreaterThan(
          contact.updated_at.getTime(),
        );

        const cleared = await update({
          contactPublicId: contact.public_id,
          payload: { properties: { color: null, plan: null, vip: false } },
        });
        expect(cleared.statusCode, cleared.body).toBe(200);
        expect(dataOf(cleared).properties).toEqual({
          shoe_size: 42.25,
          vip: false,
          birthday: '1994-05-17',
        });

        const audit = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact.update',
        });
        expect(audit).toHaveLength(2);
        expect(audit[0]?.metadata).toMatchObject({ changed_fields: ['properties'] });
        expect(JSON.stringify(audit)).not.toContain('1994-05-17');
      });

      it('changes nothing when every value sent is the stored one', async () => {
        await propertyOfTeam('shoe_size', 'number');
        const contact = await contactOfTeam();
        await update({
          contactPublicId: contact.public_id,
          payload: { properties: { shoe_size: 40 } },
        });
        const repeat = await update({
          contactPublicId: contact.public_id,
          payload: { properties: { shoe_size: 40 } },
        });
        expect(repeat.statusCode).toBe(200);
        const audit = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact.update',
        });
        expect(audit).toHaveLength(1);
      });

      // `constructor` fits the key pattern and every plain object inherits one: her stored values
      // are read without a prototype, so clearing it when she holds none is no change (AU-D36).
      it('changes nothing when clearing constructor, a key she holds no value for', async () => {
        await propertyOfTeam('shoe_size', 'number');
        await propertyOfTeam('constructor', 'text');
        const contact = await contactOfTeam();
        // Another stored value, so her values are read into an object at all.
        const saved = await update({
          contactPublicId: contact.public_id,
          payload: { properties: { shoe_size: 40 } },
        });
        expect(saved.statusCode, saved.body).toBe(200);

        const cleared = await update({
          contactPublicId: contact.public_id,
          payload: { properties: { constructor: null } },
        });

        expect(cleared.statusCode, cleared.body).toBe(200);
        expect(dataOf(cleared).properties).toEqual({ shoe_size: 40 });
        expect(dataOf(cleared).updated_at).toBe(dataOf(saved).updated_at);
        const audit = await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact.update',
        });
        expect(audit).toHaveLength(1);
      });

      it('refuses a key her account does not have with 422 contact_property_not_found, naming each key', async () => {
        const otherAccount = await insertInstagramAccount({ organizationId: team.organization.id });
        await insertContactProperty({
          organizationId: team.organization.id,
          channelAccountId: otherAccount.channel_account_id,
          key: 'elsewhere',
        });
        await propertyOfTeam('shoe_size', 'number');
        const contact = await contactOfTeam();

        const response = await update({
          contactPublicId: contact.public_id,
          payload: { properties: { shoe_size: 40, elsewhere: 'x', nope: 1 } },
        });

        expect(response.statusCode).toBe(422);
        expect(errorOf(response).reason).toBe('contact_property_not_found');
        expect(
          errorOf(response)
            .errors?.map((item) => item.field)
            .sort(),
        ).toEqual(['body.properties.elsewhere', 'body.properties.nope']);
        expect(
          await readValuesOfContact({
            organizationId: team.organization.id,
            contactId: contact.id,
          }),
        ).toEqual([]);
      });

      it('refuses every value that does not fit its definition with 422 contact_property_value_invalid, writing none', async () => {
        await propertyOfTeam('color', 'text');
        await propertyOfTeam('shoe_size', 'number');
        await propertyOfTeam('vip', 'yes_no');
        await propertyOfTeam('birthday', 'date');
        await propertyOfTeam('plan', 'one_of');
        const contact = await contactOfTeam();

        const response = await update({
          contactPublicId: contact.public_id,
          payload: {
            properties: {
              color: 'x'.repeat(501),
              shoe_size: 1.23456,
              vip: 'yes',
              birthday: '2026-02-30',
              plan: 'platinum',
            },
          },
        });

        expect(response.statusCode).toBe(422);
        expect(errorOf(response).reason).toBe('contact_property_value_invalid');
        expect(
          errorOf(response)
            .errors?.map((item) => item.field)
            .sort(),
        ).toEqual([
          'body.properties.birthday',
          'body.properties.color',
          'body.properties.plan',
          'body.properties.shoe_size',
          'body.properties.vip',
        ]);
        expect(
          await readValuesOfContact({
            organizationId: team.organization.id,
            contactId: contact.id,
          }),
        ).toEqual([]);
      });

      it('refuses an empty properties object and more than 20 keys with 400', async () => {
        const contact = await contactOfTeam();
        const tooMany = Object.fromEntries(
          Array.from({ length: 21 }, (_, index) => [`field_${index}`, 1]),
        );
        for (const properties of [{}, tooMany]) {
          const response = await update({
            contactPublicId: contact.public_id,
            payload: { properties },
          });
          expect(response.statusCode).toBe(400);
        }
      });
    });

    it('refuses a 51st tag with 422 contact_tag_limit', async () => {
      const contact = await contactOfTeam({
        tags: Array.from({ length: 50 }, (_, index) => `tag${index}`),
      });

      const response = await update({
        contactPublicId: contact.public_id,
        payload: { add_tags: ['one-more'] },
      });

      expect(response.statusCode).toBe(422);
      expect(errorOf(response).reason).toBe('contact_tag_limit');
    });

    it('answers 409 record_changed for an older expected_updated_at', async () => {
      const contact = await contactOfTeam();

      const response = await update({
        contactPublicId: contact.public_id,
        payload: {
          note: 'late',
          expected_updated_at: new Date(contact.updated_at.getTime() - 60_000).toISOString(),
        },
      });

      expect(response.statusCode).toBe(409);
      expect(errorOf(response).reason).toBe('record_changed');
    });

    it('a pause cancels her open runs (contact_excluded); switching it off restarts nothing (AC-5.8, AC-5.9)', async () => {
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      const contact = await contactOfTeam();
      const run = await insertAutomationRun({
        organizationId: team.organization.id,
        automationId: automation.id,
        contactId: contact.id,
      });

      const paused = await update({
        contactPublicId: contact.public_id,
        payload: { is_automations_paused: true },
        token: team.editorToken,
      });

      expect(paused.statusCode).toBe(200);
      expect(dataOf(paused)).toMatchObject({
        is_automations_paused: true,
        automations_paused_by_user_id: team.editor.public_id,
        open_run_count: 0,
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'contact_excluded',
      });
      const pauseAudit = await readStagedAuditRows({
        organizationPublicId: team.organization.public_id,
        action: 'app.contact.automations_pause',
      });
      expect(pauseAudit).toEqual([
        {
          severity: 'WARNING',
          resource_type: 'contact',
          metadata: { contact_public_id: contact.public_id },
        },
      ]);

      const resumed = await update({
        contactPublicId: contact.public_id,
        payload: { is_automations_paused: false },
      });
      expect(dataOf(resumed)).toMatchObject({
        is_automations_paused: false,
        automations_paused_by_user_id: null,
      });
      expect((await readRunRow(run.id))?.status).toBe('cancelled');
      expect(
        await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact.automations_resume',
        }),
      ).toHaveLength(1);
    });

    it("answers 404 contact_not_found for another organization's contact and changes nothing (K1)", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await insertContact({
        organizationId: otherTeam.organization.id,
        instagramAccountId: otherAccount.id,
      });

      const response = await update({ contactPublicId: foreign.public_id, payload: { note: 'x' } });

      expect(response.statusCode).toBe(404);
      expect(errorOf(response).reason).toBe('contact_not_found');
      expect((await readContactRow(foreign.id))?.note).toBeNull();
    });

    it('refuses a Viewer with 403 missing_permission (AC-5.11)', async () => {
      const contact = await contactOfTeam();

      const response = await update({
        contactPublicId: contact.public_id,
        payload: { note: 'hi' },
        token: team.viewerToken,
      });

      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
    });

    it('answers 422 on a personal organization', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [APP_PERMISSIONS.CONTACT_UPDATE],
      });

      const response = await update({
        contactPublicId: generatePublicId('contact'),
        payload: { note: 'hi' },
        token: personal.token,
      });

      expect(response.statusCode).toBe(422);
    });
  });

  describe('POST /app/contacts/bulk-actions (route 21)', () => {
    function bulk({
      payload,
      token = team.ownerToken,
      idempotencyKey = `bulk-${randomUUID()}`,
    }: {
      payload: Record<string, unknown>;
      token?: string;
      idempotencyKey?: string | null;
    }): Promise<InjectHttpResult> {
      return injectAuthenticated(app, {
        method: 'POST',
        url: CONTACT_BULK_ACTIONS_PATH,
        token,
        payload: { channel_account_id: account.public_id, ...payload },
        headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
      });
    }

    const ids = (count: number) =>
      Array.from({ length: count }, (_, index) => `con_${String(index).padStart(21, '0')}`);

    it('refuses more than 500 ids, neither selection, or both, with 400 (AC-5.6)', async () => {
      for (const payload of [
        { action: 'add_tag', tag: 'vip', contact_ids: ids(501) },
        { action: 'add_tag', tag: 'vip' },
        { action: 'add_tag', tag: 'vip', contact_ids: ids(1), filter: {} },
        { action: 'pause_automations', tag: 'vip', contact_ids: ids(1) },
      ]) {
        expect((await bulk({ payload })).statusCode).toBe(400);
      }
    });

    it('needs X-Idempotency-Key (it starts background work)', async () => {
      const response = await bulk({
        payload: { action: 'add_tag', tag: 'vip', contact_ids: ids(1) },
        idempotencyKey: null,
      });
      expect(response.statusCode).toBe(422);
    });

    it("answers 404 channel_account_not_found for another organization's account", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });

      const response = await bulk({
        payload: {
          channel_account_id: otherAccount.public_id,
          action: 'add_tag',
          tag: 'vip',
          contact_ids: ids(1),
        },
      });

      expect(response.statusCode, response.body).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('counts a good selection, answers at once and queues the bulk job, which changes the contacts (AC-5.6, R46)', async () => {
      const tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
        connection: getBullMQConnectionOptions(),
        prefix: getBullMQKeyPrefix(),
      });
      try {
        await tasks.obliterate({ force: true });
        const vip = await contactOfTeam({ tags: ['vip'] });
        const other = await contactOfTeam({ tags: ['other'] });

        const response = await bulk({
          payload: { action: 'pause_automations', filter: { tags: 'vip' } },
        });

        expect(response.statusCode).toBe(200);
        expect(dataOf(response)).toEqual({
          action: 'pause_automations',
          matched_count: 1,
          is_queued: true,
        });
        // Nothing changed yet: the job does it (WC-36).
        expect((await readContactRow(vip.id))?.automations_off_at).toBeNull();
        const [job] = await tasks.getJobs(['waiting', 'prioritized']);
        expect(job?.name).toBe(CONTACT_BULK_ACTION_JOB_NAME);
        expect(job?.data).toMatchObject({
          organizationPublicId: team.organization.public_id,
          taskInput: {
            pieceNumber: 1,
            channelAccountPublicId: account.public_id,
            action: 'pause_automations',
            contactPublicIds: null,
            // Route 21's filter as sent: stored and queued verbatim (feat-audience CB1).
            filter: { tags: 'vip' },
            afterContactPublicId: null,
          },
        });

        // The worker's handler, as the database-heavy task worker runs it.
        const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_BULK_ACTION_JOB_NAME];
        const context: InstagramSendTicketContext = {
          jobId: String(job?.id),
          runInDatabaseSlot: (callback) => callback(),
          returnTicket: async () => {
            throw new Error('not returned');
          },
        };
        await handler?.run({
          organizationPublicId: team.organization.public_id,
          taskInput: handler.inputSchema.parse(job?.data.taskInput),
          context,
        });
        expect((await readContactRow(vip.id))?.automations_off_at).toBeInstanceOf(Date);
        expect((await readContactRow(other.id))?.automations_off_at).toBeNull();
      } finally {
        await tasks.obliterate({ force: true });
        await tasks.close();
      }
    });

    it("acts on the actor's own set for filter.assignee=me, read again in the piece (feat-audience CB2)", async () => {
      const tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
        connection: getBullMQConnectionOptions(),
        prefix: getBullMQKeyPrefix(),
      });
      try {
        await tasks.obliterate({ force: true });
        const organizationId = team.organization.id;
        const takenBy = async (userId: number) => {
          const contact = await contactOfTeam();
          await insertInstagramConversation({
            organizationId,
            channelAccountId: account.channel_account_id,
            contactId: contact.id,
            taken_by: 'team_member',
            taken_by_membership_id: (await readMembership({ organizationId, userId })).id,
            taken_at: new Date(),
          });
          return contact;
        };
        const ownersContact = await takenBy(team.owner.id);
        const editorsContact = await takenBy(team.editor.id);

        const response = await bulk({
          payload: { action: 'add_tag', tag: 'mine', filter: { assignee: 'me' } },
          token: team.editorToken,
        });
        expect(response.statusCode, response.body).toBe(200);
        expect(dataOf(response)).toEqual({ action: 'add_tag', matched_count: 1, is_queued: true });

        const [job] = await tasks.getJobs(['waiting', 'prioritized']);
        expect(job?.data).toMatchObject({
          taskInput: { filter: { assignee: 'me' }, actorUserPublicId: team.editor.public_id },
        });
        const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_BULK_ACTION_JOB_NAME];
        const context: InstagramSendTicketContext = {
          jobId: String(job?.id),
          runInDatabaseSlot: (callback) => callback(),
          returnTicket: async () => {
            throw new Error('not returned');
          },
        };
        await handler?.run({
          organizationPublicId: team.organization.public_id,
          taskInput: handler.inputSchema.parse(job?.data.taskInput),
          context,
        });
        expect((await readContactRow(editorsContact.id))?.tags).toEqual(['mine']);
        expect((await readContactRow(ownersContact.id))?.tags).toEqual([]);
      } finally {
        await tasks.obliterate({ force: true });
        await tasks.close();
      }
    });

    it('refuses a Viewer with 403 missing_permission (AC-5.11)', async () => {
      const response = await bulk({
        payload: { action: 'add_tag', tag: 'vip', contact_ids: ids(1) },
        token: team.viewerToken,
      });
      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
    });

    it('keeps its four actions: delete is a 400 at action, the tag action answers as before (feat-audience CB7, RC-12)', async () => {
      const tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
        connection: getBullMQConnectionOptions(),
        prefix: getBullMQKeyPrefix(),
      });
      try {
        await tasks.obliterate({ force: true });
        const contact = await contactOfTeam();

        const refused = await bulk({
          payload: { action: 'delete', contact_ids: [contact.public_id] },
        });
        expect(refused.statusCode, refused.body).toBe(400);
        // Fastify's schema validation names a body field `body.<name>`.
        expect(errorOf(refused).errors?.map((item) => item.field)).toContain('body.action');
        expect((await readContactRow(contact.id))?.deleted_at).toBeNull();

        const tagged = await bulk({
          payload: { action: 'add_tag', tag: 'vip', contact_ids: [contact.public_id] },
        });
        expect(tagged.statusCode, tagged.body).toBe(200);
        expect(dataOf(tagged)).toEqual({ action: 'add_tag', matched_count: 1, is_queued: true });
      } finally {
        await tasks.obliterate({ force: true });
        await tasks.close();
      }
    });
  });

  describe('POST /app/contacts/bulk-deletions (feat-audience RC-6, CB3–CB9)', () => {
    let tasks: Queue;

    beforeEach(async () => {
      tasks = new Queue(INSTAGRAM_DATABASE_TASKS_QUEUE_NAME, {
        connection: getBullMQConnectionOptions(),
        prefix: getBullMQKeyPrefix(),
      });
      await tasks.obliterate({ force: true });
    });

    afterEach(async () => {
      await tasks.obliterate({ force: true });
      await tasks.close();
    });

    function bulkDelete({
      payload,
      token = team.ownerToken,
      idempotencyKey = `bulk-delete-${randomUUID()}`,
    }: {
      payload: Record<string, unknown>;
      token?: string;
      idempotencyKey?: string | null;
    }): Promise<InjectHttpResult> {
      return injectAuthenticated(app, {
        method: 'POST',
        url: CONTACT_BULK_DELETIONS_PATH,
        token,
        payload: { channel_account_id: account.public_id, ...payload },
        headers: idempotencyKey === null ? {} : { 'x-idempotency-key': idempotencyKey },
      });
    }

    const ids = (count: number) =>
      Array.from({ length: count }, (_, index) => `con_${String(index).padStart(21, '0')}`);

    /** Runs every queued piece with the worker's handler, as the database-heavy task worker does. */
    async function runQueuedPieces(): Promise<void> {
      const handler = app.appDomain.instagramSendWork.taskHandlers[CONTACT_BULK_ACTION_JOB_NAME];
      for (let round = 0; round < 10; round += 1) {
        const jobs = await tasks.getJobs(['waiting', 'prioritized']);
        if (jobs.length === 0) return;
        for (const job of jobs) {
          await job.remove();
          const context: InstagramSendTicketContext = {
            jobId: String(job.id),
            runInDatabaseSlot: (callback) => callback(),
            returnTicket: async () => {
              throw new Error('not returned');
            },
          };
          await handler?.run({
            organizationPublicId: team.organization.public_id,
            taskInput: handler.inputSchema.parse(job.data.taskInput),
            context,
          });
        }
      }
      throw new Error('the bulk delete did not end');
    }

    it.each([
      ['an Owner', () => team.ownerToken],
      ['an Admin', () => team.adminToken],
    ])(
      'lets %s start it: 200 queued, one audit entry, nobody erased yet (CB4, CB9)',
      async (_label, tokenOf) => {
        const contact = await contactOfTeam();

        const response = await bulkDelete({
          payload: { contact_ids: [contact.public_id] },
          token: tokenOf(),
        });

        expect(response.statusCode, response.body).toBe(200);
        expect(dataOf(response)).toEqual({ action: 'delete', matched_count: 1, is_queued: true });
        expect((await readContactRow(contact.id))?.deleted_at).toBeNull();
        expect(
          await readStagedAuditRows({
            organizationPublicId: team.organization.public_id,
            action: 'app.contact.bulk_delete',
          }),
        ).toEqual([
          {
            severity: 'WARNING',
            resource_type: 'contact',
            metadata: {
              channel_account_public_id: account.public_id,
              matched_count: 1,
              selection: 'ids',
            },
          },
        ]);
      },
    );

    it('the ids path: queues a delete job with its click time, which erases the named contacts only', async () => {
      const named = await contactOfTeam({ tags: ['vip'] });
      const kept = await contactOfTeam({ tags: ['vip'] });

      const response = await bulkDelete({ payload: { contact_ids: [named.public_id] } });

      expect(response.statusCode, response.body).toBe(200);
      const [job] = await tasks.getJobs(['waiting', 'prioritized']);
      expect(job?.name).toBe(CONTACT_BULK_ACTION_JOB_NAME);
      expect(job?.data).toMatchObject({
        organizationPublicId: team.organization.public_id,
        taskInput: {
          pieceNumber: 1,
          channelAccountPublicId: account.public_id,
          action: 'delete',
          tag: null,
          contactPublicIds: [named.public_id],
          filter: null,
          afterContactPublicId: null,
        },
      });
      expect(job?.data.taskInput.selectedAt).toEqual(expect.any(String));

      await runQueuedPieces();

      expect(await readContactRow(named.id)).toMatchObject({ instagram_user_id: null, tags: [] });
      expect((await readContactRow(named.id))?.deleted_at).toBeInstanceOf(Date);
      expect(await readContactRow(kept.id)).toMatchObject({ deleted_at: null, tags: ['vip'] });
      expect(await listedIds()).toEqual([kept.public_id]);
    });

    it('the filter path with conditions: counts as the list totals it and erases exactly that set (CB1)', async () => {
      const withEmail = await contactOfTeam({
        tags: ['lead'],
        email: 'avery@example.com',
        email_collected_at: new Date(),
      });
      const withoutEmail = await contactOfTeam({ tags: ['lead'] });
      const conditions = JSON.stringify({
        op: 'and',
        items: [{ field: 'has_email', value: true }],
      });

      const response = await bulkDelete({
        payload: { filter: { tags: 'lead', conditions } },
      });

      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf(response)).toEqual({ action: 'delete', matched_count: 1, is_queued: true });
      expect(
        await readStagedAuditRows({
          organizationPublicId: team.organization.public_id,
          action: 'app.contact.bulk_delete',
        }),
      ).toEqual([
        expect.objectContaining({ metadata: expect.objectContaining({ selection: 'filter' }) }),
      ]);

      await runQueuedPieces();

      expect((await readContactRow(withEmail.id))?.deleted_at).toBeInstanceOf(Date);
      expect(await readContactRow(withoutEmail.id)).toMatchObject({ deleted_at: null });
    });

    it('erases the set fixed by the request: one who stops matching before the pieces run is still erased, one who starts matching is kept (AU-D34)', async () => {
      const leaving = await contactOfTeam({ tags: ['lead'] });
      const staying = await contactOfTeam({ tags: ['lead'] });
      const joining = await contactOfTeam({ tags: ['other'] });

      const response = await bulkDelete({ payload: { filter: { tags: 'lead' } } });

      expect(response.statusCode, response.body).toBe(200);
      expect(dataOf(response)).toEqual({ action: 'delete', matched_count: 2, is_queued: true });
      const [row] = await operatorQuery<Array<{ selected_contact_ids: string[] }>>`
        SELECT selected_contact_ids FROM app.contact_bulk_actions
        WHERE organization_id = ${team.organization.id}`;
      expect(row?.selected_contact_ids.map(Number)).toEqual([leaving.id, staying.id]);
      // Before any piece runs, an automation moves the tag: the filter would now pick other people.
      await operatorQuery`UPDATE app.contacts SET tags = ${['other']} WHERE id = ${leaving.id}`;
      await operatorQuery`UPDATE app.contacts SET tags = ${['lead']} WHERE id = ${joining.id}`;

      await runQueuedPieces();

      expect((await readContactRow(leaving.id))?.deleted_at).toBeInstanceOf(Date);
      expect((await readContactRow(staying.id))?.deleted_at).toBeInstanceOf(Date);
      expect(await readContactRow(joining.id)).toMatchObject({ deleted_at: null, tags: ['lead'] });
      expect(await listedIds()).toEqual([joining.public_id]);
    });

    it('refuses a bad body with 400: more than 500 ids, neither selection, both, a tag or an action, a bad tree', async () => {
      for (const payload of [
        { contact_ids: ids(501) },
        {},
        { contact_ids: ids(1), filter: {} },
        { contact_ids: ids(1), tag: 'vip' },
        { contact_ids: ids(1), action: 'delete' },
        { contact_ids: [ids(1)[0], ids(1)[0]] },
        { filter: { conditions: '{"op":' } },
      ]) {
        const response = await bulkDelete({ payload });
        expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect(
        errorOf(await bulkDelete({ payload: { filter: { conditions: '{"op":' } } })).errors?.map(
          (item) => item.field,
        ),
      ).toEqual(['body.filter.conditions']);
      expect(await tasks.getJobs(['waiting', 'prioritized'])).toEqual([]);
    });

    it.each([
      ['an Editor', () => team.editorToken],
      ['a Viewer', () => team.viewerToken],
    ])('refuses %s with 403 missing_permission (contact:delete)', async (_label, tokenOf) => {
      const contact = await contactOfTeam();

      const response = await bulkDelete({
        payload: { contact_ids: [contact.public_id] },
        token: tokenOf(),
      });

      expect(response.statusCode).toBe(403);
      expect(errorOf(response).reason).toBe('missing_permission');
      expect((await readContactRow(contact.id))?.deleted_at).toBeNull();
    });

    it("answers 404 channel_account_not_found for another organization's account", async () => {
      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });

      const response = await bulkDelete({
        payload: { channel_account_id: otherAccount.public_id, contact_ids: ids(1) },
      });

      expect(response.statusCode, response.body).toBe(404);
      expect(errorOf(response).reason).toBe('channel_account_not_found');
    });

    it('needs X-Idempotency-Key (it starts background work)', async () => {
      const response = await bulkDelete({
        payload: { contact_ids: ids(1) },
        idempotencyKey: null,
      });
      expect(response.statusCode).toBe(422);
    });

    it('answers 422 on a personal organization (CT3)', async () => {
      const personal = await createPersonalOrganizationWithInstagramCodes({
        permissionCodes: [APP_PERMISSIONS.CONTACT_DELETE],
      });

      const response = await bulkDelete({
        payload: { channel_account_id: generatePublicId('channelAccount'), contact_ids: ids(1) },
        token: personal.token,
      });

      expect(response.statusCode).toBe(422);
      expect(errorOf(response).code).toBe('unprocessable_entity');
    });
  });

  describe('GET /app/contact-tags (route 22)', () => {
    it("refuses a list without the account with 400, and another organization's with 404 (AC-5.7)", async () => {
      const missing = await tagList({ accountPublicId: null });
      expect(missing.statusCode).toBe(400);

      const otherTeam = await createInstagramTeam();
      const otherAccount = await insertInstagramAccount({
        organizationId: otherTeam.organization.id,
      });
      const foreign = await tagList({ accountPublicId: otherAccount.public_id });
      expect(foreign.statusCode).toBe(404);
      expect(errorOf(foreign).reason).toBe('channel_account_not_found');
    });

    it("drops an erased contact's tags from the counts", async () => {
      const contact = await contactOfTeam();
      await update({ contactPublicId: contact.public_id, payload: { add_tags: ['vip'] } });
      expect(tagCountsOf(await tagList({ token: team.viewerToken }))).toEqual([
        { tag: 'vip', contact_count: 1 },
      ]);

      await erase({ contactPublicId: contact.public_id });

      expect(dataOf(await tagList())).toEqual([]);
    });

    it.each([false, true])(
      'shows a new tag and a removal at once, before any fold (fix-instagram-automation-test-run CT3, RC-7; hardening flags on: %s)',
      async (isOn) => {
        await withHardeningFlags({
          isOn,
          run: async () => {
            const jordan = await contactOfTeam();
            const avery = await contactOfTeam();
            // The read with no fold first: the counts must already be current.
            const tagsNow = async () =>
              tagCountsOf(
                await injectAuthenticated(app, {
                  method: 'GET',
                  url: `${CONTACT_TAGS_PATH}?channel_account_id=${account.public_id}`,
                  token: team.viewerToken,
                }),
              );

            await update({ contactPublicId: jordan.public_id, payload: { add_tags: ['vip'] } });
            await update({
              contactPublicId: avery.public_id,
              payload: { add_tags: ['vip', 'brand-new'] },
            });
            expect(await tagsNow()).toEqual([
              { tag: 'vip', contact_count: 2 },
              { tag: 'brand-new', contact_count: 1 },
            ]);

            await update({ contactPublicId: avery.public_id, payload: { remove_tags: ['vip'] } });
            expect(await tagsNow()).toEqual([
              { tag: 'brand-new', contact_count: 1 },
              { tag: 'vip', contact_count: 1 },
            ]);

            // The fold changes nothing the route shows.
            await foldPendingTagCountDeltas(team.organization.id);
            expect(await tagsNow()).toEqual([
              { tag: 'brand-new', contact_count: 1 },
              { tag: 'vip', contact_count: 1 },
            ]);
          },
        });
      },
    );
  });

  describe('a read-only plan (D27, AC-4.16)', () => {
    const enforced = env.LAPSED_PLAN_READ_ONLY_ENABLED;

    afterEach(() => {
      env.LAPSED_PLAN_READ_ONLY_ENABLED = enforced;
    });

    it('leaves the contact delete open — a team can still honour an erase request', async () => {
      const contact = await contactOfTeam({
        username: 'jordan.lee',
        email: 'jordan.lee@example.com',
        email_collected_at: day(1),
      });
      const automation = await insertAutomation({
        organizationId: team.organization.id,
        instagramAccountId: account.id,
      });
      await endPaidPlanWithoutPaying(team.organization.id);
      env.LAPSED_PLAN_READ_ONLY_ENABLED = true;

      const response = await erase({ contactPublicId: contact.public_id });

      expect(response.statusCode).toBe(204);
      const row = await readContactRow(contact.id);
      expect(row).toMatchObject({ username: null, email: null, instagram_user_id: null });
      expect(row?.deleted_at).toBeInstanceOf(Date);
      expect(await listedIds()).toEqual([]);

      // The plan is read-only all along: an automation's go-live is refused (only go-live, P10).
      const refused = await injectAuthenticated(app, {
        method: 'POST',
        url: automationActionPath({ automationPublicId: automation.public_id, action: 'go-live' }),
        token: team.ownerToken,
      });
      expect(refused.statusCode).toBe(403);
      expect(errorOf(refused).reason).toBe('organization_read_only');
    });
  });

  describe('audit entries and log lines of routes 20–23 (AC-5.14, CT4, CT10)', () => {
    /** Her personal values — none may reach an audit entry or a log line. */
    const jordanEmail = 'jordan.private+orders@example.com';
    const jordanPhone = '+15550109876';

    it('a tag change leaves one app.contact.update entry with the field name only; a pause and a resume one each', async () => {
      const contact = await contactOfTeam({
        email: jordanEmail,
        email_collected_at: day(1),
        phone: jordanPhone,
        phone_collected_at: day(1),
      });

      for (const payload of [
        { add_tags: ['vip'] },
        { is_automations_paused: true },
        { is_automations_paused: false },
      ]) {
        const response = await update({ contactPublicId: contact.public_id, payload });
        expect(response.statusCode, response.body).toBe(200);
      }

      const organizationPublicId = team.organization.public_id;
      const updates = await readStagedAuditRows({
        organizationPublicId,
        action: 'app.contact.update',
      });
      expect(updates).toEqual([
        {
          severity: 'INFO',
          resource_type: 'contact',
          metadata: { contact_public_id: contact.public_id, changed_fields: ['tags'] },
        },
      ]);
      const pauses = await readStagedAuditRows({
        organizationPublicId,
        action: 'app.contact.automations_pause',
      });
      const resumes = await readStagedAuditRows({
        organizationPublicId,
        action: 'app.contact.automations_resume',
      });
      for (const entries of [pauses, resumes]) {
        expect(entries).toEqual([
          {
            severity: 'WARNING',
            resource_type: 'contact',
            metadata: { contact_public_id: contact.public_id },
          },
        ]);
      }
      const written = JSON.stringify([updates, pauses, resumes]);
      for (const value of [jordanEmail, jordanPhone, 'vip']) {
        expect(written).not.toContain(value);
      }
    });

    it('no log line of routes 20–23 holds her email or phone — a success, a refusal, the bulk action and the erase', async () => {
      const contact = await contactOfTeam({
        username: 'jordan.lee',
        email: jordanEmail,
        email_collected_at: day(1),
        phone: jordanPhone,
        phone_collected_at: day(1),
      });

      const captured = captureLogLines(app);
      const statuses: number[] = [];
      try {
        // Route 20: a note quoting her email and phone, a refused body quoting them, a pause.
        for (const payload of [
          { note: `Reach her at ${jordanEmail} or ${jordanPhone}`, add_tags: ['vip'] },
          { note: jordanEmail, opted_out: false },
          { is_automations_paused: true },
        ]) {
          statuses.push((await update({ contactPublicId: contact.public_id, payload })).statusCode);
        }
        // Route 21: a search filter holding her email (queued for the bulk job, R46).
        const bulk = await injectAuthenticated(app, {
          method: 'POST',
          url: CONTACT_BULK_ACTIONS_PATH,
          token: team.ownerToken,
          payload: {
            channel_account_id: account.public_id,
            action: 'add_tag',
            tag: 'vip',
            filter: { q: jordanEmail },
          },
          headers: { 'x-idempotency-key': `bulk-${randomUUID()}` },
        });
        statuses.push(bulk.statusCode);
        // Route 22, then route 23.
        statuses.push((await tagList()).statusCode);
        statuses.push((await erase({ contactPublicId: contact.public_id })).statusCode);
      } finally {
        captured.restore();
      }

      expect(statuses).toEqual([200, 400, 200, 200, 200, 204]);
      const written = captured.lines.join('\n');
      // The capture saw every request: one `request.complete` line each, by route pattern.
      const completed = captured.lines
        .map((line) => JSON.parse(line) as { msg?: string; route?: string; statusCode?: number })
        .filter((line) => line.msg === 'request.complete')
        .map((line) => `${line.statusCode} ${line.route?.replace(/^.*\/app\//, '')}`);
      expect(completed).toEqual([
        '200 contacts/:contact_id',
        '400 contacts/:contact_id',
        '200 contacts/:contact_id',
        '200 contacts/bulk-actions',
        '200 contact-tags',
        '204 contacts/:contact_id',
      ]);
      for (const value of [
        jordanEmail,
        encodeURIComponent(jordanEmail),
        jordanPhone,
        jordanPhone.slice(1),
      ]) {
        expect(written).not.toContain(value);
      }
    });
  });
});
