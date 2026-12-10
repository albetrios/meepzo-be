import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeWithHardeningFlags } from '@/tests/helpers/hardening-flags.helper.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { automation_counts } from '@/domains/app/sub-domains/automation/automation-count.schema.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import { automation_runs } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import {
  AUTOMATION_HIDE_SKIP_REASONS,
  AUTOMATION_PUBLIC_REPLY_SKIP_REASONS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { InstagramCommentRepository } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.repository.js';
import {
  InstagramCommentService,
  type InstagramCommentServiceDependencies,
} from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.service.js';
import type { AutomationRunEvent } from '@/domains/app/sub-domains/automation/automation-run/automation-run.types.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
  readContactRow,
  updateContactActivity,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type AutomationFixtureRow,
  insertAutomation,
  readAutomationRow,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationRun,
  nextInstagramObjectId,
  readCommentLogRows,
  readOpenRunKeys,
  readRunEventTrail,
  readRunRow,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  RecordingSendingPort,
  reportMessageResult,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import {
  entitlementSnapshotOf,
  planFeaturesWithSwitches,
} from '@/domains/app/__tests__/factories/entitlement.factory.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The run engine against the database, behind a recording sending port (feat-instagram-dm-sending
 * routes-final § 4.B — AUC10, AUC14, AUC15; AC-6.22): it decides and never sends — every step a
 * waiting message through `ChannelSendingPort`, every result back through `recordMessageResult`.
 * Covers a comment's whole run (hello, public reply and hide, the tap, follow, email, the list, tags),
 * the once key, a comment replacing her open run in one commit (P35), `run_in_progress`, an `unknown`
 * result never sent again by itself, a move down skipping email and phone, a closed window, the
 * counts per hello version, the open keys and the month parts. Every unit runs in the organization's
 * own job scope (`pnpm test:rls-role` safe).
 */

const POST = '17900000000000001';

const OTHER_POST = '17900000000000002';

/** A hello with a "sends your next step" button, one text message, the given extras. */
function stepsWith(extra: Partial<AutomationSteps> = {}): AutomationSteps {
  return {
    hello: {
      on: true,
      versions: [{ text: 'Hey! Want the guide?', buttons: [{ title: 'Send it', action: 'next' }] }],
    },
    messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
    ...extra,
  };
}

describe('AutomationRunService (database, recording sending port)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let contact: ContactFixtureRow;
  let port: RecordingSendingPort;
  let accountRules: { isCommentReplyTriggerEnabled: boolean; isOncePerPersonPerPost: boolean };
  let planSwitches: Record<string, boolean> | null;
  let draws: number[];
  let service: AutomationRunService;

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'jordan.lee',
    });
    port = new RecordingSendingPort();
    accountRules = { isCommentReplyTriggerEnabled: true, isOncePerPersonPerPost: true };
    planSwitches = {
      email_ask: true,
      phone_ask: true,
      message_versions: true,
      reply_like_person: true,
    };
    draws = [];
    const runAccount = (): AutomationRunChannelAccount => ({
      organizationId: organization.id,
      id: account.channel_account_id,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: accountRules.isCommentReplyTriggerEnabled,
      is_once_per_person_per_post_enabled: accountRules.isOncePerPersonPerPost,
    });
    service = new AutomationRunService({
      channelAccountService: {
        readAutomationRunAccount: async ({ channelAccountPublicId }) =>
          channelAccountPublicId === account.public_id ? runAccount() : null,
      },
      contactService: new ContactService(
        new ContactRepository(),
        {} as OrganizationService,
        [],
        async () => null,
      ),
      entitlementService: {
        resolve: async () =>
          entitlementSnapshotOf({
            features: planSwitches === null ? null : planFeaturesWithSwitches(planSwitches),
          }),
      },
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: port },
      drawInteger: (maxExclusive) => Math.min(draws.shift() ?? 0, maxExclusive - 1),
      // fix-instagram-automation-test-run AR6: the comment inbox's hide.
      commentHidePorts: {
        instagram: new InstagramCommentService({} as InstagramCommentServiceDependencies),
      },
    });
  });

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  function event(
    eventKey: string,
    eventId = eventKey.split(':')[1] ?? eventKey,
  ): AutomationRunEvent {
    return { eventKey, eventId, occurredAt: new Date(), isLastAttempt: false };
  }

  async function freshContact(): Promise<ContactFixtureRow> {
    const row = await readContactRow(contact.id);
    if (row === undefined) throw new Error('contact vanished');
    return row;
  }

  function liveAutomation(
    overrides: Parameters<typeof insertAutomation>[0] extends infer T
      ? Omit<T, 'organizationId' | 'channelAccountId'>
      : never,
  ): Promise<AutomationFixtureRow> {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: stepsWith(),
      ...overrides,
    });
  }

  async function comment({
    mediaId = POST,
    commentId = nextInstagramObjectId(),
    text = 'guide please',
    parentCommentId = null,
  }: {
    mediaId?: string;
    commentId?: string;
    text?: string;
    parentCommentId?: string | null;
  } = {}) {
    const result = await service.startCommentRun({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`comment:${commentId}`),
      kind: 'comment',
      commentId,
      mediaId,
      parentCommentId,
      text,
      commenterUsername: 'jordan.lee',
    });
    return { result, commentId };
  }

  async function directMessage(
    text: string,
    kind: 'message' | 'story_reply' = 'message',
    storyId?: string,
  ) {
    return service.handleDirectMessage({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`message:m_${nextInstagramObjectId()}`),
      kind,
      text,
      quickReplyPayload: null,
      attachmentEmail: null,
      ...(storyId === undefined ? {} : { storyId }),
    });
  }

  async function tap(runPublicId: string, automationPublicId: string) {
    return service.handleButtonClick({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`postback:p_${nextInstagramObjectId()}`),
      kind: 'postback',
      automationPublicId,
      runPublicId,
    });
  }

  function report(
    step: Parameters<RecordingSendingPort['last']>[0],
    result: 'sent' | 'failed' | 'skipped' | 'unknown',
    reason: string | null = null,
    text?: string | null,
  ) {
    return reportMessageResult({
      service,
      scope: scope(),
      organizationId: organization.id,
      message: port.last(step),
      result,
      reason,
      ...(text === undefined ? {} : { text }),
    });
  }

  async function countsOf(automationId: number) {
    const rows = await getOperatorDatabase()
      .select()
      .from(automation_counts)
      .where(eq(automation_counts.automation_id, automationId));
    const sum = (key: 'runs_started' | 'taps' | 'typed_answers') =>
      rows.reduce((total, row) => total + Number(row[key]), 0);
    const byVersion = (key: 'runs_by_version' | 'taps_by_version' | 'typed_by_version') =>
      rows.reduce<Record<string, number>>((all, row) => {
        for (const [version, value] of Object.entries(row[key])) {
          all[version] = (all[version] ?? 0) + Number(value);
        }
        return all;
      }, {});
    return {
      runsStarted: sum('runs_started'),
      taps: sum('taps'),
      typedAnswers: sum('typed_answers'),
      runsByVersion: byVersion('runs_by_version'),
      tapsByVersion: byVersion('taps_by_version'),
      typedByVersion: byVersion('typed_by_version'),
    };
  }

  it('runs a comment end to end through waiting messages — it never sends (AU24, AU35)', async () => {
    const automation = await liveAutomation({
      keywords: ['guide'],
      is_public_reply_enabled: true,
      public_reply_texts: ['Sent you a DM!'],
      is_hide_comment_after_direct_message_enabled: true,
      steps: stepsWith({
        follow: {
          on: true,
          versions: [
            {
              text: 'Follow first',
              profile_button_title: 'Profile',
              following_button_title: "I'm following",
            },
          ],
        },
        email: { on: true, wordings: ['Your email?', 'Drop your email'] },
        tags: { on: true, list: ['lead'] },
      }),
    });
    const { result, commentId } = await comment();
    expect(result.outcome).toBe('run_started');
    const [run] = await readRunRows(organization.id);
    expect(run).toMatchObject({
      status: 'running',
      current_step: 'comment_reply',
      trigger_type: 'comment',
      once_key: POST,
      version_numbers: { hello: 1, follow: 1 },
    });
    expect(port.steps()).toEqual(['hello']);
    expect(port.last('hello')).toMatchObject({
      answersEventId: commentId,
      content: { stepPath: 'steps.hello.versions.0', uploadPublicIds: [] },
      triggerOccurredAt: expect.any(Date),
      // A comment's opening DM is timed by the box, never her answer's delay (§30.12 rule 3, R44).
      scope: expect.objectContaining({ organizationPublicId: organization.public_id }),
      answerDelay: 'next',
    });
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${run!.id}`,
    ]);
    expect((await freshContact()).first_automation_id).toBe(automation.id);

    // The hello went: public reply and hide after the first DM, then the run waits for her tap.
    await report('hello', 'sent');
    expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'waiting',
      waiting_for: 'opening_message_button',
      direct_message_sent_at: expect.any(Date),
    });
    const [log] = await readCommentLogRows(organization.id);
    expect(log).toMatchObject({
      opening_dm_status: 'sent',
      public_reply_status: 'waiting',
      hide_status: 'waiting',
      automation_run_id: run!.id,
    });

    // Her tap: the follow check (a read), not following → the ask; her "I'm following" tap → read.
    await tap(run!.public_id, automation.public_id);
    expect(port.steps().at(-1)).toBe('follow_check');
    // The first answer to her tap waits its delay (with the PRO extra delay), R44.
    expect(port.last('follow_check')).toMatchObject({ answerDelay: 'answer' });
    await report('follow_check', 'sent', 'not_following');
    expect(port.steps().at(-1)).toBe('follow');
    await report('follow', 'sent');
    expect((await readRunRow(run!.id))?.waiting_for).toBe('follow');
    await tap(run!.public_id, automation.public_id);
    await report('follow_check', 'sent', 'following');

    // Email: a wrong answer asks again with the other wording; a right one moves on. After the
    // check the next step goes at once — the check sent her nothing (§30.2 step 13, R44).
    expect(port.last('email')).toMatchObject({ wordingNumber: 1, answerDelay: 'none' });
    await report('email', 'sent');
    expect((await directMessage('not an email')).outcome).toBe('answer_invalid');
    expect(port.last('email')).toMatchObject({ wordingNumber: 2 });
    await report('email', 'sent');
    expect((await directMessage('jordan@example.com')).outcome).toBe('run_continued');
    expect((await freshContact()).email).toBe('jordan@example.com');

    // The list: message 1, then the tags and `completed`; its open key goes in that commit.
    expect(port.last('messages')).toMatchObject({ messageNumber: 1, messageKind: 'text' });
    await report('messages', 'sent');
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'completed',
      last_message_number: 1,
    });
    expect(await readOpenRunKeys(organization.id)).toEqual([]);
    expect((await freshContact()).tags).toEqual(['lead']);
    expect(await readRunEventTrail(run!.id)).toEqual([
      'status_changed:running',
      'status_changed:waiting',
      'hello_tapped:-',
      'status_changed:running',
      'status_changed:waiting',
      'follow_tapped:-',
      'status_changed:running',
      'status_changed:waiting',
      'status_changed:running',
      'status_changed:waiting',
      'email_received:-',
      'status_changed:running',
      'status_changed:completed',
    ]);
  });

  describe('a tap that overtakes its message’s send result (fix-loose-ends R5, P264)', () => {
    /** A comment run with the follow step whose hello went and was tapped: the first check waits. */
    async function runAtFollowCheck() {
      const automation = await liveAutomation({
        keywords: ['early'],
        steps: stepsWith({
          follow: {
            on: true,
            versions: [
              {
                text: 'Follow first',
                profile_button_title: 'Profile',
                following_button_title: "I'm following",
              },
            ],
          },
        }),
      });
      await comment({ text: 'early please' });
      const [run] = await readRunRows(organization.id);
      await report('hello', 'sent');
      await tap(run!.public_id, automation.public_id);
      expect(port.steps().at(-1)).toBe('follow_check');
      return { automation, run: run! };
    }

    it('keeps an early follow tap and applies it once when the ask’s result lands — no wait', async () => {
      const { automation, run } = await runAtFollowCheck();
      // A tap while the first check is pending: no ask is out, so there is nothing to keep.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'run_not_waiting',
      });
      await report('follow_check', 'sent', 'not_following');
      expect(port.steps().at(-1)).toBe('follow');

      // Her "I'm following" tap overtakes the ask's send result: kept, the run does not move yet.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'tap_kept',
        runPublicIds: [run.public_id],
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'follow_check',
        version_numbers: expect.objectContaining({ follow_asks: 1, follow_tapped_ask: 1 }),
      });
      expect(port.steps().at(-1)).toBe('follow');
      // A second early tap keeps nothing more.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });

      // The late result: the check goes at once, never waiting for a tap she already gave.
      await report('follow', 'sent');
      expect(port.steps().slice(-2)).toEqual(['follow', 'follow_check']);
      expect(await readRunRow(run.id)).toMatchObject({ status: 'running', waiting_for: null });
      const [log] = await readCommentLogRows(organization.id);
      expect(log?.follow_confirmed_at).toEqual(expect.any(Date));

      // A tap while that check is pending is a repeat — kept already.
      expect(await tap(run.public_id, automation.public_id)).toMatchObject({
        outcome: 'ignored',
        ignoredReason: 'tap_already_kept',
      });
      await report('follow_check', 'sent', 'following');
      expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(2);
      expect(
        (await readRunEventTrail(run.id)).filter((entry) => entry === 'follow_tapped:-'),
      ).toHaveLength(1);
    });

    it('a follow ask asked again after her tap waits for a new tap — the old tap is not reused', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'sent');
      expect((await readRunRow(run.id))?.waiting_for).toBe('follow');
      await tap(run.public_id, automation.public_id);
      await report('follow_check', 'sent', 'not_following');
      expect(port.steps().at(-1)).toBe('follow');
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({
        follow_asks: 2,
        follow_tapped_ask: 1,
      });
      await report('follow', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'follow' });
    });

    it('an `unknown` result with a kept tap goes on as `sent` — the tap proves the message arrived', async () => {
      const { automation, run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await tap(run.public_id, automation.public_id);
      await report('follow', 'unknown');
      expect(port.steps().at(-1)).toBe('follow_check');
      expect((await readRunRow(run.id))?.waiting_for).toBeNull();
    });

    it('an early hello tap and an `unknown` hello result: the run goes on from the tap, not waiting for `any`', async () => {
      const automation = await liveAutomation({ keywords: ['hello'] });
      await comment({ text: 'hello there' });
      const [run] = await readRunRows(organization.id);
      expect(await tap(run!.public_id, automation.public_id)).toMatchObject({
        outcome: 'tap_kept',
      });
      await report('hello', 'unknown');
      const moved = await readRunRow(run!.id);
      expect(moved?.waiting_for).not.toBe('any');
      expect(moved?.waiting_for).toBeNull();
      expect(port.steps().some((step) => step.startsWith('messages'))).toBe(true);
    });

    it('without a kept tap an `unknown` result still waits for `any` (D17)', async () => {
      const { run } = await runAtFollowCheck();
      await report('follow_check', 'sent', 'not_following');
      await report('follow', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
    });
  });

  describeWithHardeningFlags({
    title:
      'the follow check’s answer saved on her contact, Meta asked every run (fix-instagram-automation-test-run AR5)',
    body: () => {
      const followStep = {
        follow: {
          on: true,
          versions: [
            {
              text: 'Follow first',
              profile_button_title: 'Profile',
              following_button_title: "I'm following",
            },
          ],
        },
      } satisfies Partial<AutomationSteps>;

      /** A keyword DM run with the follow step, its hello sent and tapped: the follow check waits. */
      async function followCheckOf(keyword: string) {
        const automation = await liveAutomation({
          trigger_type: 'dm_keyword',
          keywords: [keyword],
          steps: stepsWith(followStep),
        });
        expect((await directMessage(keyword)).outcome).toBe('run_started');
        await report('hello', 'sent');
        const run = (await readRunRows(organization.id)).find(
          (row) => row.automation_id === automation.id,
        )!;
        await tap(run.public_id, automation.public_id);
        expect(port.steps().at(-1)).toBe('follow_check');
        return { automation, run };
      }

      function reportFollow(reason: 'following' | 'not_following', occurredAt: Date) {
        return reportMessageResult({
          service,
          scope: scope(),
          organizationId: organization.id,
          message: port.last('follow_check'),
          result: 'sent',
          reason,
          occurredAt,
        });
      }

      it('DK02: not following → following saves false, then true, each with the result’s time', async () => {
        const { automation, run } = await followCheckOf('dk02');
        const firstCheckAt = new Date(Date.now() - 60_000);
        await reportFollow('not_following', firstCheckAt);
        expect(await freshContact()).toMatchObject({
          is_following_account: false,
          follow_checked_at: firstCheckAt,
        });
        expect(port.steps().at(-1)).toBe('follow');

        await report('follow', 'sent');
        await tap(run.public_id, automation.public_id);
        const secondCheckAt = new Date();
        await reportFollow('following', secondCheckAt);
        expect(await freshContact()).toMatchObject({
          is_following_account: true,
          follow_checked_at: secondCheckAt,
        });
        expect(port.steps().at(-1)).toBe('messages#1');
      });

      it('a run for a contact saved following still checks Meta', async () => {
        await followCheckOf('first');
        await reportFollow('following', new Date());
        expect((await freshContact()).is_following_account).toBe(true);

        await followCheckOf('second');
        expect(port.steps().filter((step) => step === 'follow_check')).toHaveLength(2);
      });

      it('a check that could not read the follow saves nothing', async () => {
        await followCheckOf('dk02');
        await report('follow_check', 'failed', 'instagram_api:2/0');
        expect(await freshContact()).toMatchObject({
          is_following_account: null,
          follow_checked_at: null,
        });
      });
    },
  });

  describeWithHardeningFlags({
    title:
      'a public reply’s and a hide’s result whatever the run’s state (fix-instagram-automation-test-run AR1–AR3)',
    body: () => {
      /** A comment run with its public reply and hide waiting after its hello went. */
      async function replyingRun() {
        const automation = await liveAutomation({
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
          is_hide_comment_after_direct_message_enabled: true,
        });
        const { commentId } = await comment();
        await report('hello', 'sent');
        expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
        const [run] = await readRunRows(organization.id);
        return { automation, commentId, run: run! };
      }

      async function onlyLog() {
        const [log] = await readCommentLogRows(organization.id);
        if (log === undefined) throw new Error('no comment log');
        return log;
      }

      it('C03: a reply sent after the run completed fills the text and time; the hide after it is written; the run never moves; the inbox shows the text', async () => {
        const { automation, commentId, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'sent');
        expect((await readRunRow(run.id))?.status).toBe('completed');
        // fix-comment-log-run-cancel AC-10: a completed run leaves its reply and hide waiting to go out.
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'waiting',
          hide_status: 'waiting',
        });
        const trail = await readRunEventTrail(run.id);

        await report('public_reply', 'sent', null, '@jordan.lee Sent you a DM!');
        await report('hide_comment', 'sent');

        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'sent',
          public_reply_text: '@jordan.lee Sent you a DM!',
          public_reply_at: expect.any(Date),
          public_reply_skip_reason: null,
          hide_status: 'sent',
          hidden_at: expect.any(Date),
          hide_skip_reason: null,
        });
        expect(await readRunRow(run.id)).toMatchObject({ status: 'completed' });
        expect(await readRunEventTrail(run.id)).toEqual(trail);

        // The comment inbox's read (route 175, IC2) shows the automation's reply text.
        await getOperatorDatabase().execute(sql`
          INSERT INTO app.instagram_comments
            (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
             contact_id, commenter_username, text, commented_at)
          VALUES (${generatePublicId('instagramComment')}, ${organization.id},
                  ${account.channel_account_id}, ${POST}, ${commentId}, ${contact.id}, 'jordan.lee',
                  'guide please', now())`);
        const page = await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            new InstagramCommentRepository(databaseHandle).list({
              organizationId: organization.id,
              channelAccountId: account.channel_account_id,
              instagramMediaId: undefined,
              answered: 'any',
              limit: 10,
              after: undefined,
            }),
        });
        expect(page.items[0]?.automation_reply).toMatchObject({
          text: '@jordan.lee Sent you a DM!',
        });
      });

      it('AR6: a sent hide marks her stored comment hidden in the result’s commit (an open run, never moved); a skipped or failed one does not', async () => {
        /** Her comment as the inbox stored it (WC-1). */
        async function storeComment(commentId: string): Promise<string> {
          const publicId = generatePublicId('instagramComment');
          await getOperatorDatabase().execute(sql`
            INSERT INTO app.instagram_comments
              (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
               contact_id, commenter_username, text, commented_at)
            VALUES (${publicId}, ${organization.id}, ${account.channel_account_id}, ${POST},
                    ${commentId}, ${contact.id}, 'jordan.lee', 'guide please', now())`);
          return publicId;
        }
        async function hiddenOf(publicId: string) {
          const rows = await getOperatorDatabase().execute<{
            is_hidden: boolean;
            hidden_at: string | null;
          }>(
            sql`SELECT is_hidden, hidden_at FROM app.instagram_comments WHERE public_id = ${publicId}`,
          );
          return rows.rows[0];
        }

        // Open run: the hide is still waiting; a failed hide leaves the comment shown.
        const { commentId, run } = await replyingRun();
        const publicId = await storeComment(commentId);
        await report('hide_comment', 'failed', 'rejected');
        await report('hide_comment', 'skipped', 'deleted_comment');
        expect(await hiddenOf(publicId)).toMatchObject({ is_hidden: false, hidden_at: null });
        expect((await readRunRow(run.id))?.status).toBe('waiting');
        await report('hide_comment', 'sent');
        const hidden = await hiddenOf(publicId);
        expect(hidden?.is_hidden).toBe(true);
        expect(hidden?.hidden_at).not.toBeNull();
        expect((await readRunRow(run.id))?.status).toBe('waiting');
      });

      it('AR6: a hide sent after the run was cancelled still marks the comment hidden', async () => {
        const { commentId, run } = await replyingRun();
        const publicId = generatePublicId('instagramComment');
        await getOperatorDatabase().execute(sql`
          INSERT INTO app.instagram_comments
            (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
             contact_id, commenter_username, text, commented_at)
          VALUES (${publicId}, ${organization.id}, ${account.channel_account_id}, ${POST},
                  ${commentId}, ${contact.id}, 'jordan.lee', 'guide please', now())`);
        await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
        });
        await report('hide_comment', 'sent');
        const rows = await getOperatorDatabase().execute<{ is_hidden: boolean }>(
          sql`SELECT is_hidden FROM app.instagram_comments WHERE public_id = ${publicId}`,
        );
        expect(rows.rows[0]?.is_hidden).toBe(true);
        expect((await readRunRow(run.id))?.status).toBe('cancelled');
        expect(await onlyLog()).toMatchObject({ hide_status: 'sent', hide_skip_reason: null });
      });

      it('a cancelled run: the reply and hide skipped after it ended keep their reasons; the run stays cancelled', async () => {
        const { run } = await replyingRun();
        await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
        });

        await report('public_reply', 'skipped', 'contact_excluded');
        await report('hide_comment', 'skipped', 'contact_excluded');

        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'contact_excluded',
        });
      });

      /** Runs one bulk cancel of the open comment run in the organization's job unit. */
      function cancelBulk(
        cancel: (
          databaseHandle: Parameters<Parameters<typeof withAppDatabaseContext>[0]['callback']>[0],
        ) => Promise<unknown>,
      ) {
        return withAppDatabaseContext({ scope: scope(), callback: cancel });
      }

      it.each([
        ['contact_excluded', 'the owner pauses her (re-test 7a)'],
        ['opted_out', 'she says "stop" (re-test 7c)'],
      ] as const)(
        'fix-comment-log-run-cancel AC-1/AC-2: a cancel with %s (%s) ends the waiting reply and hide with that reason, nothing reported back',
        async (reason, _way) => {
          const { run } = await replyingRun();
          const stepsBefore = port.steps();
          await cancelBulk((databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason,
              databaseHandle,
            }),
          );
          // The cancel alone ends them — no message result is saved or reported.
          expect(port.steps()).toEqual(stepsBefore);
          expect(await onlyLog()).toMatchObject({
            overall_status: 'cancelled',
            waiting_for: null,
            public_reply_status: 'skipped',
            public_reply_skip_reason: reason,
            hide_status: 'skipped',
            hide_skip_reason: reason,
          });
          expect(await readRunRow(run.id)).toMatchObject({
            status: 'cancelled',
            cancel_reason: reason,
          });
        },
      );

      it('fix-comment-log-run-cancel AC-3: her erase ends the waiting reply and hide `contact_deleted`', async () => {
        await replyingRun();
        await cancelBulk(() =>
          service.eraseContactRunCopies({
            organizationId: organization.id,
            contactId: contact.id,
            instagramUserId: contact.instagram_user_id ?? '',
          }),
        );
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_deleted',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_deleted',
        });
      });

      it('fix-comment-log-run-cancel AC-4: the automation delete ends them `automation_deleted`', async () => {
        const { automation } = await replyingRun();
        await cancelBulk((databaseHandle) =>
          service.cancelAutomationOpenRuns({
            scope: scope(),
            organizationId: organization.id,
            automationId: automation.id,
            databaseHandle,
          }),
        );
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'automation_deleted',
          hide_status: 'skipped',
          hide_skip_reason: 'automation_deleted',
        });
      });

      it('fix-comment-log-run-cancel AC-5: the hourly 7-day cancel ends them `expired`, no reason', async () => {
        const { run } = await replyingRun();
        await cancelBulk((databaseHandle) =>
          service.cancelExpiredWaitingRuns({
            scope: scope(),
            databaseHandle,
            organizationId: organization.id,
            runIds: [run.id],
            waitingSinceBefore: new Date(Date.now() + 60_000),
          }),
        );
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'expired',
          public_reply_skip_reason: null,
          hide_status: 'expired',
          hide_skip_reason: null,
        });
      });

      it.each([
        [
          'skipped',
          'duplicate',
          { public_reply_status: 'skipped', public_reply_skip_reason: 'duplicate' },
        ],
        ['failed', 'rejected', { public_reply_status: 'failed', public_reply_skip_reason: null }],
      ] as const)(
        'fix-comment-log-run-cancel AC-9: a reply already %s (%s) and a hide never planned (`off`) are unchanged by a cancel',
        async (result, reason, replyAfter) => {
          await liveAutomation({
            keywords: ['guide'],
            is_public_reply_enabled: true,
            public_reply_texts: ['Sent you a DM!'],
            is_hide_comment_after_direct_message_enabled: false,
          });
          await comment();
          await report('hello', 'sent');
          expect(port.steps()).toEqual(['hello', 'public_reply']);
          await report('public_reply', result, reason);
          await cancelBulk((databaseHandle) =>
            service.cancelContactOpenRuns({
              organizationId: organization.id,
              contactId: contact.id,
              reason: 'contact_excluded',
              databaseHandle,
            }),
          );
          expect(await onlyLog()).toMatchObject({
            overall_status: 'cancelled',
            ...replyAfter,
            hide_status: 'off',
            hide_skip_reason: null,
          });
        },
      );

      it('fix-comment-log-run-cancel AC-12: a cancel of a DM run beside a comment run writes only the comment run’s log', async () => {
        // The DM run first: a keyword while her comment run waits would answer that run instead.
        const dmAutomation = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['dk'] });
        expect((await directMessage('dk')).outcome).toBe('run_started');
        const commentAutomation = await liveAutomation({
          keywords: ['guide'],
          is_public_reply_enabled: true,
          public_reply_texts: ['Sent you a DM!'],
        });
        expect((await comment()).result.outcome).toBe('run_started');
        await report('hello', 'sent'); // the comment run's hello: its public reply now waits
        expect(port.steps().at(-1)).toBe('public_reply');
        const commentRun = (await readRunRows(organization.id)).find(
          (row) => row.automation_id === commentAutomation.id,
        )!;
        expect(
          (await readRunRows(organization.id)).some((row) => row.automation_id === dmAutomation.id),
        ).toBe(true);
        await cancelBulk((databaseHandle) =>
          service.cancelContactOpenRuns({
            organizationId: organization.id,
            contactId: contact.id,
            reason: 'contact_excluded',
            databaseHandle,
          }),
        );
        const runs = await readRunRows(organization.id);
        expect(runs.map((row) => row.status)).toEqual(['cancelled', 'cancelled']);
        const logs = await readCommentLogRows(organization.id);
        expect(logs).toHaveLength(1);
        expect(logs[0]).toMatchObject({
          automation_run_id: commentRun.id,
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
        });
      });

      it('fix-comment-log-run-cancel AC-9/AC-11: a step already ended keeps its result; a late `sent` after the cancel still writes `sent`', async () => {
        await replyingRun();
        await report('public_reply', 'sent', null, '@jordan.lee Sent you a DM!');
        await cancelBulk((databaseHandle) =>
          service.cancelContactOpenRuns({
            organizationId: organization.id,
            contactId: contact.id,
            reason: 'contact_excluded',
            databaseHandle,
          }),
        );
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'sent',
          public_reply_skip_reason: null,
          public_reply_text: '@jordan.lee Sent you a DM!',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });

        // The hide was already in flight: Meta's late `sent` overwrites the cancel's skip (AR1).
        await report('hide_comment', 'sent');
        expect(await onlyLog()).toMatchObject({
          hide_status: 'sent',
          hide_skip_reason: null,
          hidden_at: expect.any(Date),
        });
      });

      /** The comment log of one run (a test with two runs). */
      async function logOfRun(runId: number) {
        const log = (await readCommentLogRows(organization.id)).find(
          (row) => row.automation_run_id === runId,
        );
        if (log === undefined) throw new Error(`no comment log for run ${runId}`);
        return log;
      }

      it('fix-comment-log-run-cancel AC-6: a comment that replaces her open run ends the old run’s waiting reply and hide `replaced`', async () => {
        const { run } = await replyingRun();
        const { result } = await comment({ mediaId: OTHER_POST });
        expect(result.outcome).toBe('run_replaced');
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'replaced' });
        expect(await logOfRun(run.id)).toMatchObject({
          overall_status: 'cancelled',
          waiting_for: null,
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'replaced',
          hide_status: 'skipped',
          hide_skip_reason: 'replaced',
        });
      });

      it('fix-comment-log-run-cancel AC-6: one run’s 7-day expiry ends them `expired`, no reason', async () => {
        const { run } = await replyingRun();
        const expired = await service.expireContactWaitingRuns({
          scope: scope(),
          organizationId: organization.id,
          contactId: contact.id,
          waitLimitMilliseconds: 0,
        });
        expect(expired).toBe(1);
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'expired',
          public_reply_skip_reason: null,
          hide_status: 'expired',
          hide_skip_reason: null,
        });
      });

      it('fix-comment-log-run-cancel AC-6: a DM step skipped `paused_by_owner` cancels the run `contact_excluded` and ends them with it', async () => {
        const { automation, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'skipped', 'paused_by_owner');
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'contact_excluded',
        });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'contact_excluded',
          hide_status: 'skipped',
          hide_skip_reason: 'contact_excluded',
        });
      });

      it('fix-comment-log-run-cancel AC-8: `window_closed` ends the waiting reply with it and leaves the hide (not in its list)', async () => {
        const { automation, run } = await replyingRun();
        await tap(run.public_id, automation.public_id);
        await report('messages', 'skipped', 'window_closed');
        expect(await readRunRow(run.id)).toMatchObject({
          status: 'cancelled',
          cancel_reason: 'window_closed',
        });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          public_reply_status: 'skipped',
          public_reply_skip_reason: 'window_closed',
          hide_status: 'waiting',
          hide_skip_reason: null,
        });
      });

      it('fix-comment-log-run-cancel AC-7: her unsend (`unsent`) leaves a waiting reply and hide as they are (F-D3)', async () => {
        const { commentId, run } = await replyingRun();
        const ended = await withAppDatabaseContext({
          scope: scope(),
          callback: (databaseHandle) =>
            service.endUnsentMessageRuns({
              databaseHandle,
              scope: scope(),
              organizationId: organization.id,
              contactId: contact.id,
              eventKey: `comment:${commentId}`,
            }),
        });
        expect(ended).toBe(1);
        expect(await readRunRow(run.id)).toMatchObject({ cancel_reason: 'unsent' });
        expect(await onlyLog()).toMatchObject({
          overall_status: 'cancelled',
          waiting_for: null,
          public_reply_status: 'waiting',
          public_reply_skip_reason: null,
          hide_status: 'waiting',
          hide_skip_reason: null,
        });
      });

      it('stores every listed skip reason; an expiry is expired; a real failure or an unlisted reason stays failed', async () => {
        await replyingRun();
        for (const reason of AUTOMATION_PUBLIC_REPLY_SKIP_REASONS) {
          await report('public_reply', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            public_reply_status: 'skipped',
            public_reply_skip_reason: reason,
          });
        }
        for (const reason of AUTOMATION_HIDE_SKIP_REASONS) {
          await report('hide_comment', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            hide_status: 'skipped',
            hide_skip_reason: reason,
          });
        }
        for (const reason of ['expired', 'plan_downgrade', 'reply_too_old']) {
          await report('public_reply', 'skipped', reason);
          await report('hide_comment', 'skipped', reason);
          expect(await onlyLog()).toMatchObject({
            public_reply_status: 'expired',
            public_reply_skip_reason: null,
            hide_status: 'expired',
            hide_skip_reason: null,
          });
        }
        await report('public_reply', 'failed', 'rejected');
        await report('hide_comment', 'failed', 'rejected');
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'failed',
          public_reply_skip_reason: null,
          hide_status: 'failed',
          hide_skip_reason: null,
        });
        // A reason outside the step's list (a hide never ends `window_closed`) is a failure.
        await report('hide_comment', 'skipped', 'window_closed');
        await report('public_reply', 'skipped', 'too_fast');
        expect(await onlyLog()).toMatchObject({
          public_reply_status: 'failed',
          public_reply_skip_reason: null,
          hide_status: 'failed',
          hide_skip_reason: null,
        });
      });
    },
  });

  it('counts runs, hello taps and typed answers per hello version in the event commit, and keeps them after the run is gone (AC-6.22)', async () => {
    const automation = await liveAutomation({
      steps: stepsWith({
        hello: {
          on: true,
          versions: [
            { text: 'A', buttons: [{ title: 'Go', action: 'next' }] },
            { text: 'B', buttons: [{ title: 'Go', action: 'next' }] },
          ],
        },
      }),
    });
    draws.push(1);
    await comment();
    const [run] = await readRunRows(organization.id);
    expect(run?.version_numbers).toMatchObject({ hello: 2 });
    await report('hello', 'sent');
    // Her first text while the run waits for the hello's tap is a typed answer.
    await directMessage('yes please');
    await report('messages', 'sent');
    expect(await countsOf(automation.id)).toMatchObject({
      runsStarted: 1,
      typedAnswers: 1,
      taps: 0,
      runsByVersion: { 'hello.2': 1 },
      typedByVersion: { 'hello.2': 1 },
    });
    // A second person taps the button: counted once, as a tap.
    contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'riya',
    });
    draws.push(0);
    await comment();
    const second = (await readRunRows(organization.id)).find(
      (row) => row.contact_id === contact.id,
    );
    await report('hello', 'sent');
    await tap(second!.public_id, automation.public_id);
    await tap(second!.public_id, automation.public_id);
    const counts = await countsOf(automation.id);
    expect(counts).toMatchObject({ runsStarted: 2, taps: 1, tapsByVersion: { 'hello.1': 1 } });
    // The counts have no key to the runs: a part drop (here a delete) leaves them.
    await getOperatorDatabase().execute(
      sql`DELETE FROM app.automation_runs WHERE organization_id = ${organization.id}`,
    );
    expect(await countsOf(automation.id)).toEqual(counts);
  });

  it('draws one version per list message with versions, keeps it on the run and saves it on the row (feat-automation-messages AM7, AS4)', async () => {
    const automation = await liveAutomation({
      steps: stepsWith({
        messages: [
          { kind: 'text', wait_minutes: 0, text: 'Plain' },
          { kind: 'text', wait_minutes: 0, versions: [{ text: 'A' }, { text: 'B' }] },
        ],
      }),
    });
    draws.push(1);
    await comment();
    const [run] = await readRunRows(organization.id);
    // Message 1 has one body: no draw. The hello has one version: no draw.
    expect(run?.version_numbers).toMatchObject({ hello: 1, messages: { '2': 2 } });
    await report('hello', 'sent');
    await tap(run!.public_id, automation.public_id);
    await report('messages', 'sent');
    expect(port.steps()).toContain('messages#2');
    expect(port.last('messages')).toMatchObject({ messageNumber: 2, versionNumber: 2 });
  });

  describe('a no_reply message skipped `replied` moves the run on (feat-automation-messages AS7)', () => {
    /** A comment run whose hello was tapped and whose message 1 went: message 2 (`no_reply`) waits. */
    async function runAtNoReplyMessage(messages: NonNullable<AutomationSteps['messages']>) {
      const automation = await liveAutomation({ steps: stepsWith({ messages }) });
      await comment();
      const [run] = await readRunRows(organization.id);
      await report('hello', 'sent');
      await tap(run!.public_id, automation.public_id);
      await report('messages', 'sent');
      expect(port.last('messages')).toMatchObject({ messageNumber: 2 });
      return run!;
    }

    it('counts the skipped message and saves the next one — the run stays running', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
        { kind: 'text', wait_minutes: 0, text: 'Last one' },
      ]);
      await report('messages', 'skipped', 'replied');
      expect(port.last('messages')).toMatchObject({ messageNumber: 3 });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        last_message_number: 2,
      });
      await report('messages', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'completed',
        last_message_number: 3,
      });
    });

    it('completes the run when the skipped message was the last — never a failure', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
      ]);
      await report('messages', 'skipped', 'replied');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'completed',
        last_message_number: 2,
        cancel_reason: null,
      });
    });

    it('another skip reason still ends the run (AS7 changes only `replied`)', async () => {
      const run = await runAtNoReplyMessage([
        { kind: 'text', wait_minutes: 0, text: 'Here it is' },
        { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
      ]);
      await report('messages', 'skipped', 'window_closed');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'window_closed',
      });
    });
  });
  it.each([
    // `human`: 30 s + the engine's draw (15 of 0–60) = 45 s.
    { wait: 'human' as const, waitMilliseconds: 45_000 },
    { wait: 'slow' as const, waitMilliseconds: 300_000 },
    { wait: 'now' as const, waitMilliseconds: undefined },
    { wait: undefined, waitMilliseconds: undefined },
  ])(
    'saves the hello with its own wait $wait on top of the answer delay (feat-automation-messages AM6, M-D10, A-5)',
    async ({ wait, waitMilliseconds }) => {
      const hello = stepsWith().hello!;
      await liveAutomation({
        steps: stepsWith({ hello: { ...hello, ...(wait === undefined ? {} : { wait }) } }),
      });
      draws.push(15);
      await comment();
      expect(port.steps()).toEqual(['hello']);
      // The channel adds the wait to her answer delay — `notBefore` stays empty, so the account's
      // extra delay still applies on top; `now` or no wait saves the hello as before (K4).
      expect(port.last('hello')).toMatchObject({ notBefore: null });
      expect(port.last('hello').waitMilliseconds).toBe(waitMilliseconds);
    },
  );
  it('a Live comment locks a waiting next_live to its Live in the match unit; a later Live never matches (feat-automation-messages AM9, A-7)', async () => {
    const liveX = '17900000000000101';
    const liveY = '17900000000000102';
    const nextLive = await liveAutomation({
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      target_starts_at: new Date(Date.now() - 60_000),
      next_post_status: 'waiting',
    });
    const liveComment = async (mediaId: string) => {
      const commentId = nextInstagramObjectId();
      return service.startCommentRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(`live_comment:${commentId}`),
        kind: 'live_comment',
        commentId,
        mediaId,
        text: 'link',
        commenterUsername: 'jordan.lee',
      });
    };
    expect((await liveComment(liveX)).outcome).not.toBe('nothing_matched');
    expect(await readAutomationRow(nextLive.public_id)).toMatchObject({
      next_post_status: 'linked',
      target_instagram_media_id: liveX,
    });
    const [run] = await readRunRows(organization.id);
    expect(run?.automation_id).toBe(nextLive.id);
    expect((await liveComment(liveY)).outcome).toBe('nothing_matched');
    expect((await readAutomationRow(nextLive.public_id))?.target_instagram_media_id).toBe(liveX);
  });

  it('the once key: a second comment on the same post is ignored once_per_post, open or done (AU22)', async () => {
    await liveAutomation({ keywords: ['guide'] });
    await comment();
    const { result: whileOpen } = await comment();
    expect(whileOpen.outcome).toBe('comment_logged');
    await report('hello', 'sent');
    const { result: afterDm } = await comment();
    expect(afterDm.outcome).toBe('comment_logged');
    const logs = await readCommentLogRows(organization.id);
    expect(logs.map((log) => log.ignored_reason)).toEqual([null, 'once_per_post', 'once_per_post']);
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  it('a comment on another post replaces her open run in one commit (P35, AU23, AU37)', async () => {
    const automation = await liveAutomation({ keywords: ['guide'] });
    await comment({ mediaId: POST });
    const [first] = await readRunRows(organization.id);
    const { result } = await comment({ mediaId: OTHER_POST });
    expect(result.outcome).toBe('run_replaced');
    const [old, replacement] = await readRunRows(organization.id);
    expect(old).toMatchObject({ id: first!.id, status: 'cancelled', cancel_reason: 'replaced' });
    expect(replacement).toMatchObject({ status: 'running', once_key: OTHER_POST });
    expect(port.skipped).toEqual([
      { organizationId: organization.id, by: 'run', id: first!.id, reason: 'replaced' },
    ]);
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${replacement!.id}`,
    ]);
    expect((await readCommentLogRows(organization.id)).map((log) => log.overall_status)).toEqual([
      'cancelled',
      'started',
    ]);
  });

  it('any other start while her run is open is ignored run_in_progress (AU23)', async () => {
    await liveAutomation({ trigger_type: 'story_reply', keywords: [] });
    expect((await directMessage('love it', 'story_reply', '17910000000000001')).outcome).toBe(
      'run_started',
    );
    expect((await directMessage('and this', 'story_reply', '17910000000000002')).outcome).toBe(
      'ignored',
    );
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  it('an unknown result is never sent again by itself: the run waits for any message of hers (D17, AU25)', async () => {
    await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
    await directMessage('price?');
    const [run] = await readRunRows(organization.id);
    await report('hello', 'unknown');
    expect(await readRunRow(run!.id)).toMatchObject({
      status: 'waiting',
      waiting_for: 'any',
      direct_message_sent_at: expect.any(Date),
    });
    expect(port.steps()).toEqual(['hello']);
    expect((await directMessage('hello?')).outcome).toBe('run_continued');
    expect(port.steps()).toEqual(['hello', 'hello']);
    expect((await readRunRow(run!.id))?.status).toBe('running');
  });

  describe('an email or phone answer that overtakes its question’s send result (fix-early-question-answer)', () => {
    /** A DM run whose first step is the email ask (and, when asked, the phone ask): its result pending. */
    async function runAtEmailQuestion(extra: Partial<AutomationSteps> = {}) {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          email: { on: true, wordings: ['Your email?', 'Drop your email'] },
          ...extra,
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'running', current_step: 'email_collect' });
      expect(port.steps()).toEqual(['email']);
      return run!;
    }

    const emailReceivedCount = async (runId: number) =>
      (await readRunEventTrail(runId)).filter((entry) => entry === 'email_received:-').length;

    it('AC-1: her email between the ask’s send and its saved result is kept, then applied once by the `sent` result', async () => {
      const run = await runAtEmailQuestion();

      // TB-38: her answer is taken in before the ask's `sent` result is saved.
      expect(await directMessage('jordan@example.com')).toMatchObject({
        outcome: 'answer_kept',
        runPublicIds: [run.public_id],
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'email_collect',
        version_numbers: expect.objectContaining({ email_asks: 1, email_answered_ask: 1 }),
      });
      expect((await freshContact()).email).toBe('jordan@example.com');
      expect(await emailReceivedCount(run.id)).toBe(1);

      // A second early message for the same ask keeps nothing more.
      expect((await directMessage('other@example.com')).outcome).not.toBe('answer_kept');
      expect((await freshContact()).email).toBe('jordan@example.com');

      // The late result: the run goes on from her answer — no wait for `email`, no second ask.
      await report('email', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
      });
      expect(port.steps()).toEqual(['email', 'messages#1']);
      // A repeat of the result does nothing more.
      await report('email', 'sent');
      expect(port.steps()).toEqual(['email', 'messages#1']);

      await report('messages', 'sent');
      expect((await readRunRow(run.id))?.status).toBe('completed');
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-1: a retried early answer is `already_handled` — never kept twice', async () => {
      const run = await runAtEmailQuestion();
      const answer = {
        scope: scope(),
        channelAccountPublicId: account.public_id,
        event: event(`message:m_${nextInstagramObjectId()}`),
        kind: 'message' as const,
        text: 'jordan@example.com',
        quickReplyPayload: null,
        attachmentEmail: null,
      };
      expect(
        (await service.handleDirectMessage({ ...answer, contact: await freshContact() })).outcome,
      ).toBe('answer_kept');
      expect(
        (await service.handleDirectMessage({ ...answer, contact: await freshContact() })).outcome,
      ).toBe('already_handled');
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-2: an early phone answer is kept, and an `unknown` ask result goes on as `sent` — her answer proves it arrived', async () => {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          phone: { on: true, wordings: ['Phone?'] },
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      expect(run).toMatchObject({ status: 'running', current_step: 'phone_collect' });

      expect((await directMessage('+14155550123')).outcome).toBe('answer_kept');
      expect((await freshContact()).phone).toBe('+14155550123');

      await report('phone', 'unknown');
      const moved = await readRunRow(run!.id);
      expect(moved?.waiting_for).toBeNull();
      expect(moved?.current_step).toBe('messages');
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect(
        (await readRunEventTrail(run!.id)).filter((entry) => entry === 'phone_received:-'),
      ).toHaveLength(1);
    });

    it('AC-3: invalid early text is not kept — the ask’s result then waits for her email as before', async () => {
      const run = await runAtEmailQuestion();
      expect((await directMessage('ok thanks')).outcome).toBe('nothing_matched');
      expect((await readRunRow(run.id))?.version_numbers).not.toHaveProperty('email_answered_ask');

      await report('email', 'sent');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'email' });
      expect(port.steps()).toEqual(['email']);
      // The waiting path is unchanged.
      expect((await directMessage('jordan@example.com')).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['email', 'messages#1']);
      expect(await emailReceivedCount(run.id)).toBe(1);
    });

    it('AC-3: after a wrong answer the ask goes again — her email before that ask’s result is kept for the new ask', async () => {
      const run = await runAtEmailQuestion();
      await report('email', 'sent');
      expect((await directMessage('not an email')).outcome).toBe('answer_invalid');
      expect(port.steps()).toEqual(['email', 'email']);

      expect((await directMessage('jordan@example.com')).outcome).toBe('answer_kept');
      expect((await readRunRow(run.id))?.version_numbers).toMatchObject({
        email_asks: 2,
        email_answered_ask: 2,
      });
      await report('email', 'sent');
      expect(port.steps()).toEqual(['email', 'email', 'messages#1']);
      expect(await emailReceivedCount(run.id)).toBe(1);
    });
  });

  describe('a late proof after an `unknown` (fix-late-send-proof)', () => {
    it('B1 (AC-1): the last list message proved `sent` late moves the run waiting for `any` on — it completes', async () => {
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({ hello: { on: false, versions: [] } }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('messages', 'unknown');
      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });

      // Its echo (or Meta's id, or her tap) proves it went out: the run hears `sent`.
      await report('messages', 'sent');

      expect(await readRunRow(run!.id)).toMatchObject({
        status: 'completed',
        waiting_for: null,
        last_message_number: 1,
      });
      expect(port.steps()).toEqual(['messages#1']);
    });

    it('B1 (AC-1): a late `failed`, or a `sent` for a step the run does not wait at, leaves it waiting for `any`', async () => {
      await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'unknown');

      await report('hello', 'failed', 'person_error');
      await reportMessageResult({
        service,
        scope: scope(),
        organizationId: organization.id,
        message: { ...port.last('hello'), step: 'messages', messageNumber: 1 },
        result: 'sent',
      });

      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(port.steps()).toEqual(['hello']);
    });

    it('B2 (AC-2): a hello left `unknown`, proved `sent` by her tap and then tapped, is never saved again — the run goes on to message 1', async () => {
      const automation = await liveAutomation({ trigger_type: 'dm_keyword', keywords: ['price'] });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report('hello', 'unknown');

      // Her tap's unit: the tapped hello proved `sent` (told to the run), then the tap itself.
      await report('hello', 'sent');
      expect(await tap(run!.public_id, automation.public_id)).toMatchObject({
        outcome: 'run_continued',
      });

      expect(port.steps().filter((step) => step === 'hello')).toHaveLength(1);
      expect(port.steps().at(-1)).toBe('messages#1');
      expect(await readRunRow(run!.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
      });
    });
  });

  describe('a comment’s first DM proved `sent` late (fix-late-proof-public-reply B8)', () => {
    /** A comment run with its public reply and hide on; its hello is saved and waits for a result. */
    async function replyingCommentRun() {
      const automation = await liveAutomation({
        keywords: ['guide'],
        is_public_reply_enabled: true,
        public_reply_texts: ['Sent you a DM!'],
        is_hide_comment_after_direct_message_enabled: true,
      });
      await comment();
      const [run] = await readRunRows(organization.id);
      return { automation, run: run! };
    }

    /** How many public replies and hides the run saved through the port. */
    function replyAndHideCount() {
      const steps = port.steps();
      return {
        publicReplies: steps.filter((step) => step === 'public_reply').length,
        hides: steps.filter((step) => step === 'hide_comment').length,
      };
    }

    async function onlyLog() {
      const [log] = await readCommentLogRows(organization.id);
      if (log === undefined) throw new Error('no comment log');
      return log;
    }

    it('AC-1: a hello `unknown`, then proved `sent` (Meta’s id, the echo or her tap), makes the public reply and the hide once', async () => {
      const { run } = await replyingCommentRun();
      await report('hello', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(replyAndHideCount()).toEqual({ publicReplies: 0, hides: 0 });
      expect(await onlyLog()).toMatchObject({ public_reply_status: 'off', hide_status: 'off' });

      await report('hello', 'sent');

      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
      expect(await onlyLog()).toMatchObject({
        opening_dm_status: 'sent',
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'waiting',
        waiting_for: 'opening_message_button',
      });
    });

    it('AC-2: a hello `sent` at once makes the public reply and the hide as before', async () => {
      await replyingCommentRun();
      await report('hello', 'sent');

      expect(port.steps()).toEqual(['hello', 'public_reply', 'hide_comment']);
      expect(await onlyLog()).toMatchObject({
        public_reply_status: 'waiting',
        hide_status: 'waiting',
      });
    });

    it('AC-3: a hello `unknown`, then a late `failed`, makes neither — the run still waits for `any`', async () => {
      const { run } = await replyingCommentRun();
      await report('hello', 'unknown');

      await report('hello', 'failed', 'person_error');

      expect(replyAndHideCount()).toEqual({ publicReplies: 0, hides: 0 });
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(await onlyLog()).toMatchObject({ public_reply_status: 'off', hide_status: 'off' });
    });

    it('AC-4: a second proof of the same hello makes no second reply or hide', async () => {
      await replyingCommentRun();
      await report('hello', 'unknown');
      await report('hello', 'sent');

      await report('hello', 'sent');

      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
    });

    it('AC-5: a later DM `unknown`, then proved `sent`, makes no reply or hide — they followed the hello already', async () => {
      const { automation, run } = await replyingCommentRun();
      await report('hello', 'sent');
      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
      await tap(run.public_id, automation.public_id);
      await report('messages', 'unknown');
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });

      await report('messages', 'sent');

      expect(await readRunRow(run.id)).toMatchObject({ status: 'completed' });
      expect(replyAndHideCount()).toEqual({ publicReplies: 1, hides: 1 });
    });
  });

  describe('her answer while the run waits for `any` after an `unknown` question (fix-unknown-question-reask B6)', () => {
    /** A DM run whose first step is the `part` ask, its send ended `unknown`: the run waits for `any`. */
    async function runWaitingAfterUnknownAsk(part: 'email' | 'phone') {
      const question = { on: true, wordings: ['Your answer?', 'Drop your answer'] };
      await liveAutomation({
        trigger_type: 'dm_keyword',
        keywords: ['price'],
        steps: stepsWith({
          hello: { on: false, versions: [] },
          ...(part === 'email' ? { email: question } : { phone: question }),
        }),
      });
      await directMessage('price');
      const [run] = await readRunRows(organization.id);
      await report(part, 'unknown');
      expect(await readRunRow(run!.id)).toMatchObject({ status: 'waiting', waiting_for: 'any' });
      expect(port.steps()).toEqual([part]);
      return run!;
    }

    const receivedCount = async (runId: number, part: 'email' | 'phone') =>
      (await readRunEventTrail(runId)).filter((entry) => entry === `${part}_received:-`).length;

    it('AC-1 (TB-39): her valid phone is taken as the answer — the question is not asked again; its late `sent` changes nothing', async () => {
      const run = await runWaitingAfterUnknownAsk('phone');

      // The question reached her after all: her answer comes before its echo.
      expect(await directMessage('+14155550123')).toMatchObject({
        outcome: 'run_continued',
        runPublicIds: [run.public_id],
      });
      expect((await freshContact()).phone).toBe('+14155550123');
      expect(await receivedCount(run.id, 'phone')).toBe(1);
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'messages',
        waiting_for: null,
        version_numbers: expect.objectContaining({ phone_asks: 1 }),
      });

      // Its echo then proves the question `sent`: the run, already past it, does not move.
      await report('phone', 'sent');
      expect(port.steps()).toEqual(['phone', 'messages#1']);
      expect((await readRunRow(run.id))?.current_step).toBe('messages');

      await report('messages', 'sent');
      expect((await readRunRow(run.id))?.status).toBe('completed');
      expect(await receivedCount(run.id, 'phone')).toBe(1);
    });

    it('AC-1: her valid email is taken the same way', async () => {
      const run = await runWaitingAfterUnknownAsk('email');

      expect((await directMessage('jordan@example.com')).outcome).toBe('run_continued');
      expect((await freshContact()).email).toBe('jordan@example.com');
      expect(await receivedCount(run.id, 'email')).toBe(1);
      expect(port.steps()).toEqual(['email', 'messages#1']);
    });

    it('AC-2: invalid text while waiting for `any` asks the question again, as before (D17)', async () => {
      const run = await runWaitingAfterUnknownAsk('phone');

      expect((await directMessage('what was that?')).outcome).toBe('run_continued');
      expect(port.steps()).toEqual(['phone', 'phone']);
      expect(await readRunRow(run.id)).toMatchObject({
        status: 'running',
        current_step: 'phone_collect',
        version_numbers: expect.objectContaining({ phone_asks: 2 }),
      });
      expect(await receivedCount(run.id, 'phone')).toBe(0);
    });
  });

  it('a move down skips the email and phone asks, and a waiting email run moves on (AU26, D57)', async () => {
    planSwitches = {};
    await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({
        hello: { on: false, versions: [] },
        email: { on: true, wordings: ['Email?'] },
        phone: { on: true, wordings: ['Phone?'] },
      }),
    });
    await directMessage('price');
    expect(port.steps()).toEqual(['messages#1']);
  });

  it('a run waiting for her email when the move down takes effect moves on to its next step at her next message (AC-23.4)', async () => {
    await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({
        hello: { on: false, versions: [] },
        email: { on: true, wordings: ['Email?'] },
      }),
    });
    await directMessage('price');
    expect(port.steps()).toEqual(['email']);
    // The ask is sent: the run now waits for her email.
    await report('email', 'sent');
    const [waiting] = await readRunRows(organization.id);
    expect(waiting).toMatchObject({ waiting_for: 'email' });

    // The move down takes effect: the plan's email ask is off; her next message moves the run on.
    planSwitches = {};
    const answered = await directMessage('hi again');
    expect(answered.outcome).toBe('run_continued');
    expect(port.steps()).toEqual(['email', 'messages#1']);
  });

  it('a list message whose window closed cancels the run window_closed; a failed one fails it (D29)', async () => {
    const automation = await liveAutomation({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      steps: stepsWith({ hello: { on: false, versions: [] } }),
    });
    port.nextSkips.push('window_closed');
    await directMessage('price');
    const [closed] = await readRunRows(organization.id);
    expect(closed).toMatchObject({ status: 'cancelled', cancel_reason: 'window_closed' });
    expect(await readOpenRunKeys(organization.id)).toEqual([]);

    await getOperatorDatabase()
      .update(automation_runs)
      .set({ once_key: 'dm:elsewhere' })
      .where(eq(automation_runs.id, closed!.id));
    await directMessage('price');
    await report('messages', 'failed', 'user_not_found');
    const failed = (await readRunRows(organization.id)).at(-1);
    expect(failed).toMatchObject({ status: 'failed', automation_id: automation.id });
    expect(failed?.error_message).toContain('user_not_found');
  });

  it('a tag start needs her window open and stops at chain 3; its tags go one chain further (D45)', async () => {
    const source = await liveAutomation({
      trigger_type: 'tag_added',
      trigger_tag: 'vip',
      steps: stepsWith({
        hello: { on: false, versions: [] },
        tags: { on: true, list: ['nurtured'] },
      }),
    });
    const tagInput = async (chainNumber: number) => ({
      scope: scope(),
      channelAccountPublicId: account.public_id,
      contact: await freshContact(),
      event: event(`tag:${chainNumber}`),
      change: 'added' as const,
      tag: 'vip',
      tagEventId: 100 + chainNumber,
      chainNumber,
      sourceAutomationId: null,
    });
    expect((await service.startTagRun(await tagInput(0))).outcome).toBe('ignored');
    await updateContactActivity({
      contactId: contact.id,
      values: { last_direct_message_received_at: new Date() },
    });
    expect((await service.startTagRun(await tagInput(3))).outcome).toBe('ignored');
    expect((await service.startTagRun(await tagInput(1))).outcome).toBe('run_started');
    const [run] = await readRunRows(organization.id);
    expect(run).toMatchObject({ once_key: 'tag:vip:101', version_numbers: { tag_chain: 1 } });
    await report('messages', 'sent');
    expect(await readRunRow(run!.id)).toMatchObject({ status: 'completed' });
    expect((await freshContact()).tags).toContain('nurtured');
    expect(source.id).toBe(run!.automation_id);
  });

  it('the pause cancels her open runs and deletes their keys in its commit (AU29, AU37)', async () => {
    const automation = await liveAutomation({ keywords: ['guide'] });
    await comment();
    await withAppDatabaseContext({
      scope: scope(),
      callback: (databaseHandle) =>
        service.cancelContactOpenRuns({
          organizationId: organization.id,
          contactId: contact.id,
          reason: 'contact_excluded',
          databaseHandle,
        }),
    });
    expect(await readRunRows(organization.id)).toMatchObject([
      { status: 'cancelled', cancel_reason: 'contact_excluded', automation_id: automation.id },
    ]);
    expect(await readOpenRunKeys(organization.id)).toEqual([]);
    expect((await readCommentLogRows(organization.id))[0]?.overall_status).toBe('cancelled');
  });

  it('a run event lands in its run’s month part, the run in its own (AU36)', async () => {
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: (await liveAutomation({})).id,
      contactId: contact.id,
      started_at: new Date('2026-10-31T23:59:00Z'),
    });
    await getOperatorDatabase().execute(sql`
      INSERT INTO app.automation_run_events (organization_id, automation_run_id, automation_run_started_at, event_type, status, created_at)
      VALUES (${organization.id}, ${run.id}, ${run.started_at.toISOString()}, 'status_changed', 'waiting', '2026-11-02T00:00:00Z')`);
    const rows = (await getOperatorDatabase().execute(sql`
      SELECT (SELECT tableoid::regclass::text FROM app.automation_runs WHERE id = ${run.id}) AS run_part,
             (SELECT tableoid::regclass::text FROM app.automation_run_events WHERE automation_run_id = ${run.id}) AS event_part`)) as unknown as
      | Array<{ run_part: string; event_part: string }>
      | { rows: Array<{ run_part: string; event_part: string }> };
    const [parts] = Array.isArray(rows) ? rows : rows.rows;
    // October's own part — never the catch-all `default` (a missing month part would hide there).
    expect(parts?.run_part).toMatch(/automation_runs_p202610$/);
    expect(parts?.event_part).toMatch(/automation_run_events_p202610$/);
    expect(parts?.event_part).toBe(
      parts?.run_part.replace('automation_runs', 'automation_run_events'),
    );
  });

  it('one open key per automation and person, whatever month the runs started in (AU37, P100)', async () => {
    const automation = await liveAutomation({});
    const october = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      started_at: new Date('2026-10-31T23:59:59Z'),
    });
    const november = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      started_at: new Date('2026-11-01T00:00:01Z'),
      isOpenKeyLeftOut: true,
    });
    await expect(
      getOperatorDatabase().execute(sql`
        INSERT INTO app.automation_run_open_keys (organization_id, automation_id, contact_id, automation_run_id, automation_run_started_at)
        VALUES (${organization.id}, ${automation.id}, ${contact.id}, ${november.id}, ${november.started_at.toISOString()})`),
    ).rejects.toThrow();
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${contact.id}:${october.id}`,
    ]);
  });

  it('a mention starts one run per mention: a comment mention keeps her comment; a caption mention without her window starts nothing (WC-3, E-D11)', async () => {
    const automation = await liveAutomation({
      trigger_type: 'mention',
      keywords: [],
      mention_sources: ['caption', 'comment'],
    });
    const info = vi.spyOn(logger, 'info');
    const mention = async ({
      source,
      mentionPublicId,
      commentId,
    }: {
      source: 'caption' | 'comment';
      mentionPublicId: string;
      commentId: string | null;
    }) =>
      service.startMentionRun({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact: await freshContact(),
        event: event(
          `mention:${POST}${commentId === null ? '' : `:${commentId}`}`,
          mentionPublicId,
        ),
        source,
        mediaId: POST,
        commentId,
      });

    const caption = await mention({
      source: 'caption',
      mentionPublicId: 'igmn_aaaaaaaaaaaaaaaaaaaaa',
      commentId: null,
    });
    expect(caption.outcome).toBe('ignored');
    expect(await readRunRows(organization.id)).toEqual([]);
    expect(port.saved).toEqual([]);
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'no_message_path' }),
      'app.automation_run.mention_start_skipped',
    );

    const commentId = nextInstagramObjectId();
    const first = await mention({
      source: 'comment',
      mentionPublicId: 'igmn_bbbbbbbbbbbbbbbbbbbbb',
      commentId,
    });
    expect(first.outcome).toBe('run_started');
    const repeat = await mention({
      source: 'comment',
      mentionPublicId: 'igmn_bbbbbbbbbbbbbbbbbbbbb',
      commentId,
    });
    expect(repeat.outcome).not.toBe('run_started');
    const runs = await readRunRows(organization.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      automation_id: automation.id,
      trigger_type: 'mention',
      trigger_instagram_media_id: POST,
      trigger_instagram_comment_id: commentId,
      once_key: 'mention:igmn_bbbbbbbbbbbbbbbbbbbbb',
    });
    expect(port.saved.length).toBeGreaterThan(0);
    info.mockRestore();
  });

  it('two starts racing for one person leave one key and one open run (AU37)', async () => {
    await liveAutomation({ trigger_type: 'story_reply', keywords: [] });
    const results = await Promise.all([
      directMessage('one', 'story_reply', '17910000000000001'),
      directMessage('two', 'story_reply', '17910000000000002'),
    ]);
    expect(results.map((result) => result.outcome).sort()).toEqual(['ignored', 'run_started']);
    expect(await readRunRows(organization.id)).toHaveLength(1);
    expect(await readOpenRunKeys(organization.id)).toHaveLength(1);
  });
});
