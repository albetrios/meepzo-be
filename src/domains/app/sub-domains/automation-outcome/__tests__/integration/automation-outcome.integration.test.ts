import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InjectHttpResult,
  injectAuthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import {
  createInstagramTeam,
  type InstagramTeamFixture,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { connectInstagramAccountsThroughRoutes } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationCommentLog,
  insertAutomationRun,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';

/** The Automation outcomes object as routes 1–2 answer it (routes-final § 1.6). */
interface OutcomesAnswer {
  entries: Array<{
    at: string;
    automation: { id: string; name: string } | null;
    outcome: string;
    reason: string | null;
    source: string;
    run_id: string | null;
    message_type: string | null;
    meta_error: { code: number | null; subcode: number | null } | null;
    retry: { is_possible: boolean; why_not: string | null } | null;
  }>;
  is_truncated: boolean;
  windows: Record<'runs_from' | 'messages_from' | 'events_from' | 'comment_logs_from', string>;
}

let sequence = 0;

/** A fresh Meta id of 17 digits. */
function metaId(prefix: string): string {
  sequence += 1;
  return `${prefix}${`${Date.now()}${sequence}`.slice(-12).padStart(12, '0')}`;
}

/** One connected Instagram account of `team`: its public id, internal ids and a contact on it. */
async function connectAccount({
  app,
  team,
}: {
  app: FastifyInstance;
  team: InstagramTeamFixture;
}): Promise<{
  publicId: string;
  channelAccountId: number;
  contactId: number;
  contactPublicId: string;
}> {
  const instagramUserId = metaId('17845');
  const { pick } = await connectInstagramAccountsThroughRoutes({
    app,
    token: team.ownerToken,
    accounts: [{ id: instagramUserId, username: `shop.${instagramUserId.slice(-6)}` }],
  });
  const [result] = pick.results as Array<{ channel_account: { id: string } | null }>;
  const publicId = result?.channel_account?.id ?? '';
  const [account] = await operatorQuery<Array<{ id: string; channel_account_id: string }>>`
    SELECT ia.id::text, ia.channel_account_id::text FROM app.instagram_accounts ia
    JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
    WHERE ca.public_id = ${publicId}`;
  const contact = await insertContact({
    organizationId: team.organization.id,
    instagramAccountId: Number(account?.id),
    username: 'pune.bakes',
  });
  return {
    publicId,
    channelAccountId: Number(account?.channel_account_id),
    contactId: contact.id,
    contactPublicId: contact.public_id,
  };
}

/**
 * Routes 1–2 (feat-automation-health routes-final § 1.7, ROUTE row R1) over HTTP: one contact's and
 * one comment's outcomes merged newest first — a run, its failed message with Meta's error and the
 * retry hint, a comment log's ignore — with the windows; the automation filter and its 400; another
 * organization's contact, account and comment answer 404 (BOLA).
 */
describe('Automation outcome routes (contact, comment)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;
  let account: Awaited<ReturnType<typeof connectAccount>>;
  let automation: { id: number; public_id: string };
  let commentPublicId: string;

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
    account = await connectAccount({ app, team });
    automation = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channelAccountId,
      status: 'live',
      name: 'Price list',
    });
    const instagramCommentId = metaId('17800');
    commentPublicId = generatePublicId('instagramComment');
    await operatorQuery`
      INSERT INTO app.instagram_comments
        (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
         contact_id, commenter_username, text, commented_at)
      VALUES (${commentPublicId}, ${team.organization.id}, ${account.channelAccountId},
              '17900000000000001', ${instagramCommentId}, ${account.contactId}, 'pune.bakes',
              'Price?', now())`;
    const run = await insertAutomationRun({
      organizationId: team.organization.id,
      automationId: automation.id,
      contactId: account.contactId,
      trigger_type: 'comment',
      trigger_instagram_media_id: '17900000000000001',
      trigger_instagram_comment_id: instagramCommentId,
      started_at: new Date(Date.now() - 60_000),
    });
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channelAccountId,
      status: 'failed',
      reason: 'person_error',
      error_code: 551,
      error_subcode: 1545041,
    });
    await insertAutomationCommentLog({
      organizationId: team.organization.id,
      automationId: automation.id,
      contactId: account.contactId,
      instagram_comment_id: instagramCommentId,
      overall_status: 'ignored',
      ignored_reason: 'already_waiting',
      created_at: new Date(Date.now() - 120_000),
    });
  });

  function contactPath(contactPublicId = account.contactPublicId, query = ''): string {
    return testApiPath(`/app/contacts/${contactPublicId}/automation-outcomes${query}`);
  }

  function commentPath(accountPublicId = account.publicId, comment = commentPublicId): string {
    return testApiPath(
      `/app/social/instagram/accounts/${accountPublicId}/comments/${comment}/automation-outcomes`,
    );
  }

  function get(url: string, token = team.viewerToken): Promise<InjectHttpResult> {
    return injectAuthenticated(app, { method: 'GET', url, token });
  }

  function dataOf(response: InjectHttpResult): OutcomesAnswer {
    return (response.json() as { data: OutcomesAnswer }).data;
  }

  function reasonOf(response: InjectHttpResult): string | undefined {
    return (response.json() as { error: { reason?: string } }).error.reason;
  }

  it("answers a contact's outcomes newest first, with the failure's error, retry hint and the windows", async () => {
    const response = await get(contactPath());

    expect(response.statusCode).toBe(200);
    const data = dataOf(response);
    expect(data.entries.map((entry) => [entry.source, entry.outcome])).toEqual([
      ['message', 'failed'],
      ['run', 'triggered'],
      ['comment_log', 'ignored'],
    ]);
    expect(data.entries[0]).toMatchObject({
      automation: { id: automation.public_id, name: 'Price list' },
      reason: 'person_error',
      message_type: 'message',
      meta_error: { code: 551, subcode: 1545041 },
      retry: { is_possible: false, why_not: 'final_for_person' },
    });
    expect(data.entries[1]).toMatchObject({ meta_error: null, retry: null, reason: null });
    expect(data.is_truncated).toBe(false);
    expect(new Date(data.windows.events_from).getTime()).toBeGreaterThan(
      new Date(data.windows.runs_from).getTime(),
    );
  });

  it('filters by one automation, and refuses an automation_id that is not one (400)', async () => {
    const other = await insertAutomation({
      organizationId: team.organization.id,
      channelAccountId: account.channelAccountId,
      status: 'live',
    });
    const filtered = await get(
      contactPath(account.contactPublicId, `?automation_id=${other.public_id}`),
    );
    expect(filtered.statusCode).toBe(200);
    expect(dataOf(filtered).entries).toEqual([]);

    const bad = await get(contactPath(account.contactPublicId, '?automation_id=not-an-id'));
    expect(bad.statusCode).toBe(400);
  });

  it("answers a comment's outcomes from its runs, their messages and its comment logs", async () => {
    const response = await get(commentPath());

    expect(response.statusCode).toBe(200);
    expect(dataOf(response).entries.map((entry) => [entry.source, entry.outcome])).toEqual([
      ['message', 'failed'],
      ['run', 'triggered'],
      ['comment_log', 'ignored'],
    ]);
  });

  it("answers 404 for another organization's contact, account and comment (BOLA)", async () => {
    const other = await createInstagramTeam();
    const otherAccount = await connectAccount({ app, team: other });
    const theirComment = generatePublicId('instagramComment');
    await operatorQuery`
      INSERT INTO app.instagram_comments
        (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
         contact_id, commenter_username, text, commented_at)
      VALUES (${theirComment}, ${other.organization.id}, ${otherAccount.channelAccountId},
              '17900000000000002', ${metaId('17801')}, ${otherAccount.contactId}, 'their.contact',
              'Hi', now())`;

    const contact = await get(contactPath(), other.ownerToken);
    expect(contact.statusCode).toBe(404);
    expect(reasonOf(contact)).toBe('contact_not_found');

    const comment = await get(commentPath(), other.ownerToken);
    expect(comment.statusCode).toBe(404);
    expect(reasonOf(comment)).toBe('channel_account_not_found');

    const theirsUnderMine = await get(commentPath(account.publicId, theirComment));
    expect(theirsUnderMine.statusCode).toBe(404);
    expect(reasonOf(theirsUnderMine)).toBe('instagram_comment_not_found');
  });

  describe('the trace (feat-never-silent routes 1–2)', () => {
    interface TraceStep {
      step: string;
      state: string;
      reason: string | null;
      fix: string | null;
    }

    function commentTracePath(comment = commentPublicId): string {
      return testApiPath(
        `/app/social/instagram/accounts/${account.publicId}/comments/${comment}/trace`,
      );
    }

    function stepsOf(steps: TraceStep[]): Array<[string, string, string | null]> {
      return steps.map((each) => [each.step, each.state, each.reason]);
    }

    it('traces a held comment: matched and allowed, then stopped at started with its reason (AC-1)', async () => {
      const response = await get(commentTracePath());

      expect(response.statusCode).toBe(200);
      const data = (
        response.json() as {
          data: {
            steps: TraceStep[];
            outcome: string;
            automation: unknown;
            comment: { text: string };
          };
        }
      ).data;
      expect(stepsOf(data.steps).slice(0, 4)).toEqual([
        ['received', 'passed', null],
        ['matched', 'passed', null],
        ['allowed', 'passed', null],
        ['started', 'stopped', 'already_waiting'],
      ]);
      expect(data.outcome).toBe('stopped');
      expect(data.comment.text).toBe('Price?');
      expect(data.automation).toEqual({ id: automation.public_id, name: 'Fixture automation' });
    });

    it('traces a comment no automation matched: stopped at matched, fix check_keywords (AC-1)', async () => {
      const instagramCommentId = metaId('17802');
      const otherComment = generatePublicId('instagramComment');
      await operatorQuery`
        INSERT INTO app.instagram_comments
          (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
           contact_id, commenter_username, text, commented_at)
        VALUES (${otherComment}, ${team.organization.id}, ${account.channelAccountId},
                '17900000000000001', ${instagramCommentId}, ${account.contactId}, 'pune.bakes',
                'hello', now())`;
      await insertAutomationCommentLog({
        organizationId: team.organization.id,
        automationId: null,
        contactId: account.contactId,
        instagram_comment_id: instagramCommentId,
      });

      const response = await get(commentTracePath(otherComment));

      expect(response.statusCode).toBe(200);
      const data = (response.json() as { data: { steps: TraceStep[]; automation: unknown } }).data;
      expect(data.steps[1]).toMatchObject({
        step: 'matched',
        state: 'stopped',
        reason: 'nothing_matched',
        fix: 'check_keywords',
      });
      expect(data.steps.slice(2).every((each) => each.state === 'not_reached')).toBe(true);
      expect(data.automation).toBeNull();
    });

    it("traces a contact's comments without their text, newest first (AC-3)", async () => {
      const response = await get(testApiPath(`/app/contacts/${account.contactPublicId}/trace`));

      expect(response.statusCode).toBe(200);
      const data = (
        response.json() as {
          data: { entries: Array<Record<string, unknown>>; is_truncated: boolean };
        }
      ).data;
      expect(data.entries).toHaveLength(1);
      expect(data.entries[0]).toMatchObject({ kind: 'comment', outcome: 'stopped' });
      expect(JSON.stringify(data.entries)).not.toContain('Price?');
      expect(data.is_truncated).toBe(false);
    });

    it("answers 404 for another organization's contact and comment (BOLA)", async () => {
      const other = await createInstagramTeam();
      const contact = await get(
        testApiPath(`/app/contacts/${account.contactPublicId}/trace`),
        other.ownerToken,
      );
      expect(contact.statusCode).toBe(404);
      expect(reasonOf(contact)).toBe('contact_not_found');
      const comment = await get(commentTracePath(), other.ownerToken);
      expect(comment.statusCode).toBe(404);
      expect(reasonOf(comment)).toBe('channel_account_not_found');
    });
  });
});
