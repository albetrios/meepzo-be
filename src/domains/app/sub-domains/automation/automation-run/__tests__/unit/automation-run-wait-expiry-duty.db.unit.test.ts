import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import { env } from '@/shared/config/env.config.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import {
  type ContactFixtureRow,
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { runAutomationRunWaitExpiryDuty } from '@/domains/app/sub-domains/automation/automation-run/workers/automation-run-wait-expiry.processor.js';
import {
  insertAutomationRun,
  nextInstagramObjectId,
  readOpenRunKeys,
  readRunEventTrail,
  readRunRow,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { RecordingSendingPort } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { instagramInboundBacklogPort } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const DAY = 24 * 60 * 60 * 1000;

/**
 * The 7-day expiry on the repair duty and the one end path (fix-dm-engine-hardening R13, AU1–AU4,
 * WC-13, F4, F31) against the real tables: the every-minute duty drains every run past its 7 days by
 * the database's clock, across organizations and beyond one 500-row piece, each through `endRun`
 * (status, event, open key, end hook, waiting messages); an answer of hers that happened before the
 * deadline but still waits in intake holds the expiry; intake ends a stale run first and takes her
 * message as new; the bulk end paths fire the end hook; nothing else may write a run's end.
 */
describe('the 7-day expiry duty and endRun (database)', () => {
  const savedScaledSweeps = env.SCALED_SWEEPS_ENABLED;
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };
  let port: RecordingSendingPort;
  let hookCalls: Array<{ contactId: number; channelAccountId: number }>;
  let service: AutomationRunService;

  afterAll(() => {
    env.SCALED_SWEEPS_ENABLED = savedScaledSweeps;
  });

  beforeEach(async () => {
    env.SCALED_SWEEPS_ENABLED = true;
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    port = new RecordingSendingPort();
    hookCalls = [];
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
    service = new AutomationRunService({
      channelAccountService: { readAutomationRunAccount: async () => runAccount() },
      contactService: new ContactService(
        new ContactRepository(),
        {} as OrganizationService,
        [],
        async () => null,
      ),
      planAccessService: { getPlanAccess: (async () => ({ features: null })) as never },
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: port },
      runEndedHook: async ({ contactId, channelAccountId }) => {
        hookCalls.push({ contactId, channelAccountId });
        return 0;
      },
      inboundBacklogPorts: { instagram: instagramInboundBacklogPort },
    });
  });

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  /** One round of the duty with an unlimited budget. */
  function runDuty() {
    const context: RepairDutyContext = { now: new Date(), isBudgetSpent: () => false };
    return runAutomationRunWaitExpiryDuty({
      context,
      runService: service,
      runInDatabaseSlot: (callback) => callback(),
    });
  }

  async function liveAutomation(keywords: string[] = ['guide']) {
    return insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      trigger_type: 'dm_keyword',
      keywords,
      steps: {
        hello: {
          on: true,
          versions: [{ text: 'Hey!', buttons: [{ title: 'Next', action: 'next' }] }],
        },
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Here it is' }],
      },
    } as Parameters<typeof insertAutomation>[0]);
  }

  async function waitingRun({
    automationId,
    waitingSince,
    contact,
  }: {
    automationId: number;
    waitingSince: Date;
    contact?: ContactFixtureRow;
  }) {
    const owner =
      contact ??
      (await insertContact({ organizationId: organization.id, instagramAccountId: account.id }));
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId,
      contactId: owner.id,
      current_step: 'keyword_match',
      waiting_for: 'opening_message_button',
      waiting_since_at: waitingSince,
    });
    return { run, contact: owner };
  }

  /** Her message event in Instagram's intake, still waiting, that happened at `occurredAt`. */
  async function waitingMessageEvent({
    contact,
    occurredAt,
    status = 'received',
  }: {
    contact: ContactFixtureRow;
    occurredAt: Date;
    status?: 'received' | 'processed';
  }) {
    await operatorQuery`
      INSERT INTO app.instagram_webhook_events
        (public_id, organization_id, channel_account_id, instagram_user_id,
         contact_instagram_user_id, event_kind, event_key, status, payload, occurred_at,
         processed_at)
      VALUES (${`iwe_${nextInstagramObjectId().slice(-21).padStart(21, '0')}`}, ${organization.id},
              ${account.channel_account_id}, ${`1784${account.channel_account_id}`},
              ${contact.instagram_user_id}, 'message', ${`message:m_${nextInstagramObjectId()}`},
              ${status}, ${status === 'received' ? '{}' : null}::jsonb, ${occurredAt},
              ${status === 'received' ? null : new Date()})`;
  }

  it('ends every run past its 7 days by the database clock through endRun — key, event, messages and hook — and leaves the young', async () => {
    const automation = await liveAutomation();
    const expired = await waitingRun({
      automationId: automation.id,
      waitingSince: new Date(Date.now() - 8 * DAY),
    });
    const young = await waitingRun({
      automationId: automation.id,
      waitingSince: new Date(Date.now() - 6 * DAY),
    });

    await expect(runDuty()).resolves.toEqual({ done: 1, backlog: 0 });

    expect(await readRunRow(expired.run.id)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'wait_expired',
      waiting_for: null,
    });
    expect(await readRunEventTrail(expired.run.id)).toEqual(['status_changed:cancelled']);
    expect(await readOpenRunKeys(organization.id)).toEqual([
      `${automation.id}:${young.contact.id}:${young.run.id}`,
    ]);
    expect(
      port.cancelled.map((selection) => [selection.by, selection.id, selection.reason]),
    ).toEqual([['run', expired.run.id, 'wait_expired']]);
    expect(hookCalls).toEqual([
      { contactId: expired.contact.id, channelAccountId: account.channel_account_id },
    ]);
    expect(await readRunRow(young.run.id)).toMatchObject({ status: 'waiting' });
    // A second round finds nothing due.
    await expect(runDuty()).resolves.toEqual({ done: 0, backlog: 0 });
  });

  it('drains more than one 500-run piece in one round, oldest wait first', async () => {
    const automation = await liveAutomation();
    const contacts = await operatorQuery<Array<{ id: number }>>`
      INSERT INTO app.contacts
        (public_id, organization_id, channel_account_id, instagram_user_id, username, first_seen_at)
      SELECT 'con_' || lpad(series::text, 21, '0'), ${organization.id}, ${account.channel_account_id},
             (9100000000000 + series)::text, 'drain.' || series, now()
        FROM generate_series(1, 620) AS series
      RETURNING id`;
    await operatorQuery`
      WITH inserted AS (
        INSERT INTO app.automation_runs
          (public_id, organization_id, automation_id, contact_id, trigger_type, trigger_occurred_at,
           once_key, status, current_step, waiting_for, waiting_since_at, last_instagram_event_key)
        SELECT 'run_' || lpad(contact.id::text, 21, '0'), ${organization.id}, ${automation.id},
               contact.id, 'dm_keyword', now(), 'dm:drain', 'waiting', 'keyword_match',
               'opening_message_button', now() - interval '8 days' - contact.id * interval '1 second',
               'message:drain-' || contact.id
          FROM app.contacts AS contact
         WHERE contact.id = ANY(${contacts.map((contact) => Number(contact.id))}::bigint[])
        RETURNING id, started_at, automation_id, contact_id)
      INSERT INTO app.automation_run_open_keys
        (organization_id, automation_id, contact_id, automation_run_id, automation_run_started_at)
      SELECT ${organization.id}, automation_id, contact_id, id, started_at FROM inserted`;

    await expect(runDuty()).resolves.toEqual({ done: 620, backlog: 0 });
    const statuses = new Set((await readRunRows(organization.id)).map((run) => run.status));
    expect([...statuses]).toEqual(['cancelled']);
    expect(await readOpenRunKeys(organization.id)).toEqual([]);
  });

  it('honours a late answer: her message from before the deadline still waiting in intake holds the expiry', async () => {
    const automation = await liveAutomation();
    const waitingSince = new Date(Date.now() - 8 * DAY);
    const held = await waitingRun({ automationId: automation.id, waitingSince });
    await waitingMessageEvent({
      contact: held.contact,
      occurredAt: new Date(waitingSince.getTime() + 6 * DAY),
    });
    // An event after the deadline answers nothing in time — it does not hold her run.
    const notHeld = await waitingRun({ automationId: automation.id, waitingSince });
    await waitingMessageEvent({
      contact: notHeld.contact,
      occurredAt: new Date(waitingSince.getTime() + 7 * DAY + 60_000),
    });
    // A processed event no longer waits.
    const processed = await waitingRun({ automationId: automation.id, waitingSince });
    await waitingMessageEvent({
      contact: processed.contact,
      occurredAt: new Date(waitingSince.getTime() + DAY),
      status: 'processed',
    });

    await expect(runDuty()).resolves.toEqual({ done: 2, backlog: 0 });
    expect(await readRunRow(held.run.id)).toMatchObject({ status: 'waiting' });
    expect(await readRunRow(notHeld.run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
    expect(await readRunRow(processed.run.id)).toMatchObject({ cancel_reason: 'wait_expired' });
  });

  it('does nothing while SCALED_SWEEPS_ENABLED is off (the hourly job runs instead)', async () => {
    env.SCALED_SWEEPS_ENABLED = false;
    const automation = await liveAutomation();
    const expired = await waitingRun({
      automationId: automation.id,
      waitingSince: new Date(Date.now() - 8 * DAY),
    });
    await expect(runDuty()).resolves.toEqual({ done: 0, backlog: 0 });
    expect(await readRunRow(expired.run.id)).toMatchObject({ status: 'waiting' });
  });

  describe('the expiry on read (AU4)', () => {
    async function directMessage({
      contact,
      text,
      occurredAt,
    }: {
      contact: ContactFixtureRow;
      text: string;
      occurredAt: Date;
    }) {
      const eventId = `m_${nextInstagramObjectId()}`;
      return service.handleDirectMessage({
        scope: scope(),
        channelAccountPublicId: account.public_id,
        contact,
        event: { eventKey: `message:${eventId}`, eventId, occurredAt, isLastAttempt: false },
        kind: 'message',
        text,
        quickReplyPayload: null,
        attachmentEmail: null,
      });
    }

    it('ends her stale run first and frees its key, so her keyword starts a new run', async () => {
      const automation = await liveAutomation();
      const stale = await waitingRun({
        automationId: automation.id,
        waitingSince: new Date(Date.now() - 8 * DAY),
      });
      const result = await directMessage({
        contact: stale.contact,
        text: 'guide',
        occurredAt: new Date(),
      });
      expect(result.outcome).toBe('run_started');
      expect(await readRunRow(stale.run.id)).toMatchObject({
        status: 'cancelled',
        cancel_reason: 'wait_expired',
      });
      const runs = await readRunRows(organization.id);
      expect(runs).toHaveLength(2);
      expect(await readOpenRunKeys(organization.id)).toHaveLength(1);
    });

    it('takes a message that happened before the deadline as her answer (processed late)', async () => {
      const automation = await liveAutomation();
      const waitingSince = new Date(Date.now() - 8 * DAY);
      const stale = await waitingRun({ automationId: automation.id, waitingSince });
      const result = await directMessage({
        contact: stale.contact,
        text: 'yes please',
        occurredAt: new Date(waitingSince.getTime() + 2 * DAY),
      });
      expect(result.outcome).toBe('run_continued');
      expect(await readRunRow(stale.run.id)).not.toMatchObject({ status: 'cancelled' });
    });

    it('resumes the stale run as before while SCALED_SWEEPS_ENABLED is off', async () => {
      env.SCALED_SWEEPS_ENABLED = false;
      const automation = await liveAutomation();
      const stale = await waitingRun({
        automationId: automation.id,
        waitingSince: new Date(Date.now() - 8 * DAY),
      });
      const result = await directMessage({
        contact: stale.contact,
        text: 'guide',
        occurredAt: new Date(),
      });
      expect(result.outcome).toBe('run_continued');
    });
  });

  describe('the one end path (AU1)', () => {
    it('fires the end hook of the automation delete once per contact (F31), and not with the flag off', async () => {
      const automation = await liveAutomation();
      const first = await waitingRun({ automationId: automation.id, waitingSince: new Date() });
      const second = await waitingRun({ automationId: automation.id, waitingSince: new Date() });
      const cancelled = await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          service.cancelAutomationOpenRuns({
            organizationId: organization.id,
            automationId: automation.id,
            databaseHandle,
          }),
      });
      expect(cancelled).toBe(2);
      expect(hookCalls.map((call) => call.contactId).sort()).toEqual(
        [first.contact.id, second.contact.id].sort(),
      );
      expect(await readOpenRunKeys(organization.id)).toEqual([]);

      env.SCALED_SWEEPS_ENABLED = false;
      hookCalls = [];
      const other = await liveAutomation(['other']);
      await waitingRun({ automationId: other.id, waitingSince: new Date() });
      await withAppDatabaseContext({
        scope: scope(),
        callback: (databaseHandle) =>
          service.cancelAutomationOpenRuns({
            organizationId: organization.id,
            automationId: other.id,
            databaseHandle,
          }),
      });
      expect(hookCalls).toEqual([]);
    });

    it('refuses an ended status through the plain run update', async () => {
      const automation = await liveAutomation();
      const { run } = await waitingRun({ automationId: automation.id, waitingSince: new Date() });
      await expect(
        withAppDatabaseContext({
          scope: scope(),
          callback: () =>
            new AutomationRunRepository().update({
              organizationId: organization.id,
              runId: run.id,
              runStartedAt: run.started_at,
              changes: { status: 'cancelled', cancel_reason: 'replaced' },
            }),
        }),
      ).rejects.toThrow(/endRun/);
      expect(await readRunRow(run.id)).toMatchObject({ status: 'waiting' });
    });
  });
});
