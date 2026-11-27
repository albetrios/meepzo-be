import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { META_GRAPH_BASE_URL } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { readInstagramMessages } from '@/domains/app/sub-domains/instagram-sending/instagram-message/__tests__/factories/instagram-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  buildLaneHarness,
  type LaneHarness,
  type LaneHarnessAccount,
} from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { InstagramFastLaneRules } from '@/domains/app/sub-domains/instagram-sending/instagram-fast-lane.service.js';
import { InstagramCanaryService } from '@/domains/app/sub-domains/instagram-sending/instagram-canary.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

const mocks = vi.hoisted(() => ({ recordInstagramCanaryPass: vi.fn() }));

vi.mock('@/infrastructure/observability/metrics/prometheus-metrics.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordInstagramCanaryPass: mocks.recordInstagramCanaryPass,
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MINUTE = 60_000;

/**
 * One synthetic canary pass end to end (fix-dm-engine-hardening R8b, D36; WC-2): the pass's
 * synthetic DM starts a run of the canary automation in the real engine, its message is saved by
 * Instagram's real port and sent by the real send core and fast lane — through the dry-run sender,
 * so it lands `sent` with a `mid.canary.` id and Meta (nock) sees nothing — and the next pass
 * finds it and sets the gauge. The same message of an organization that is not the canary calls Meta.
 */
describe('InstagramCanaryService (database, real engine and send core)', () => {
  const saved = {
    isOn: env.BACKLOG_ALERTS_ENABLED,
    organization: env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID,
  };
  let organization: { id: number; public_id: string };
  let account: LaneHarnessAccount;
  let instagramUserId: string;
  let harness: LaneHarness;
  let canary: InstagramCanaryService;

  beforeEach(async () => {
    vi.clearAllMocks();
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      username: 'canary.contact',
      last_direct_message_received_at: null,
    });
    instagramUserId = contact.instagram_user_id as string;
    // The canary automation: a DM keyword `canary`, one text message, no hello and no button.
    await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      trigger_type: 'dm_keyword',
      keywords: ['canary'],
      steps: {
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Canary check' }],
      },
    } as Parameters<typeof insertAutomation>[0]);
    const contactService = new ContactService(
      new ContactRepository(),
      {} as OrganizationService,
      [],
      async () => null,
    );
    let engine: AutomationRunService | null = null;
    harness = buildLaneHarness({
      organization,
      account,
      laneRules: (messageService) => ({
        fast: new InstagramFastLaneRules({
          messageService,
          composeService: new InstagramSendComposeService({ translate: (key) => key }),
        }),
      }),
      messageServiceOptions: {
        // The run moves on with its message's result, in the result's commit (AU35).
        recordRunMessageResult: async (input) => {
          await engine?.recordMessageResult(input);
        },
      },
    });
    const runAccount = (): AutomationRunChannelAccount => ({
      organizationId: organization.id,
      id: account.channel_account_id,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: true,
      is_once_per_person_per_post_enabled: false,
    });
    engine = new AutomationRunService({
      channelAccountService: { readAutomationRunAccount: async () => runAccount() },
      contactService,
      planAccessService: {
        getPlanAccess: (async () => ({ features: null })) as never,
      },
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: harness.messageService },
    });
    canary = new InstagramCanaryService({
      organizationService: {
        findOrganizationByPublicId: async (publicId) =>
          publicId === organization.public_id ? ({ id: organization.id } as never) : null,
      },
      contactService,
      automationRunService: engine,
      jobScopeFor: (organizationPublicId) => PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
    });
    env.BACKLOG_ALERTS_ENABLED = true;
    env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = organization.public_id;
  });

  afterEach(() => {
    env.BACKLOG_ALERTS_ENABLED = saved.isOn;
    env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = saved.organization;
    nock.cleanAll();
  });

  /** Meta's send endpoint for the account, answering a real id. */
  function metaSend() {
    return nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/1784${account.channel_account_id}/messages`)
      .query(true)
      .reply(200, { recipient_id: instagramUserId, message_id: 'mid.real-meta' });
  }

  /** The pass's one waiting message, due now, worked by its fast ticket. */
  async function sendWaitingMessage() {
    const [message] = await readInstagramMessages(organization.id);
    expect(message).toMatchObject({ status: 'waiting', lane: 'fast', channel: 'direct' });
    // The fast ticket is delayed by the answer's 0.5–2 s; the test does not wait for it.
    await operatorQuery`
      UPDATE app.instagram_messages SET not_before = now() - interval '1 second'
      WHERE organization_id = ${organization.id}`;
    await harness.fast(message!);
    return message!;
  }

  it('sends the canary message through claim → send → save with a synthetic id and no Meta call, then passes', async () => {
    const meta = metaSend();
    const first = await canary.runCanaryPass();
    expect(first).toMatchObject({
      outcome: 'not_passed',
      sendCheck: 'none',
      nextRun: 'run_started',
    });
    expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();

    const message = await sendWaitingMessage();
    const [sent] = await readInstagramMessages(organization.id);
    expect(sent).toMatchObject({ public_id: message.public_id, status: 'sent' });
    expect(sent!.instagram_message_id).toMatch(/^mid\.canary\./);
    const attempts = await operatorQuery<Array<{ provider_message_id: string | null }>>`
      SELECT provider_message_id FROM app.instagram_send_attempts
      WHERE organization_id = ${organization.id}`;
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.provider_message_id).toBe(sent!.instagram_message_id);
    expect(meta.isDone()).toBe(false);
    // The run ended with its message, so the next synthetic DM starts a new one.
    const runs = await operatorQuery<Array<{ status: string }>>`
      SELECT status FROM app.automation_runs WHERE organization_id = ${organization.id}`;
    expect(runs.map((run) => run.status)).toEqual(['completed']);

    const later = new Date(Date.now() + 10 * MINUTE);
    const second = await canary.runCanaryPass({ now: later });
    expect(second).toEqual({
      outcome: 'passed',
      sendCheck: 'passed',
      expiryCheck: 'deferred',
      nextRun: 'run_started',
    });
    expect(mocks.recordInstagramCanaryPass).toHaveBeenCalledWith({
      nowMilliseconds: later.getTime(),
    });
  });

  it('sets no gauge while the previous canary message has not landed', async () => {
    await canary.runCanaryPass();
    const second = await canary.runCanaryPass({ now: new Date(Date.now() + 10 * MINUTE) });
    expect(second).toMatchObject({ outcome: 'not_passed', sendCheck: 'failed' });
    expect(mocks.recordInstagramCanaryPass).not.toHaveBeenCalled();
  });

  it('calls Meta for the same message once its organization is not the canary', async () => {
    const meta = metaSend();
    await canary.runCanaryPass();
    env.INSTAGRAM_CANARY_ORGANIZATION_PUBLIC_ID = 'org_aaaaaaaaaaaaaaaaaaaaa';
    await sendWaitingMessage();
    const [sent] = await readInstagramMessages(organization.id);
    expect(sent).toMatchObject({ status: 'sent', instagram_message_id: 'mid.real-meta' });
    expect(meta.isDone()).toBe(true);
  });

  it('does nothing while BACKLOG_ALERTS_ENABLED is off', async () => {
    env.BACKLOG_ALERTS_ENABLED = false;
    await expect(canary.runCanaryPass()).resolves.toEqual({
      outcome: 'skipped',
      reason: 'switched_off',
    });
    expect(await readInstagramMessages(organization.id)).toHaveLength(0);
  });
});
