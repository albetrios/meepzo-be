import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { InstagramAccountService } from '@/domains/app/sub-domains/instagram-account/instagram-account.service.js';
import type { InstagramWebhookProcessingAccount } from '@/domains/app/sub-domains/instagram-account/instagram-account.types.js';
import type { AutomationRunChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import { AutomationCountRepository } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AutomationReplyStateRepository } from '@/domains/app/sub-domains/automation/automation-reply-state.repository.js';
import { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import { InstagramMediaRepository } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { InstagramMediaService } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.service.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import { AutomationRunService } from '@/domains/app/sub-domains/automation/automation-run/automation-run.service.js';
import { RecordingSendingPort } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/recording-sending-port.factory.js';
import { InstagramWebhookEventRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { InstagramWebhookEventService } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.service.js';
import {
  type InstagramWebhookIntakeJobResult,
  processInstagramWebhookIntakeJob,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-intake.processor.js';
import type { InstagramWebhookEventIntakeGroup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.constants.js';
import {
  insertInstagramAccount,
  readAccountContactRows,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type AutomationFixtureOverrides,
  type AutomationFixtureRow,
  createTestAutomationService,
  insertAutomation,
} from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  nextInstagramObjectId,
  readRunRows,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertTestInstagramWebhookEvent,
  readChannelAccountIdOfInstagramAccount,
  readTestInstagramWebhookEvent,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/__tests__/factories/instagram-webhook-event.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';

import { ContactRepository as ContactEraseRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import { InstagramWebhookEventKeyRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event-key.repository.js';
import { runInstagramWebhookEventReplay } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-event-replay.processor.js';
import { clearExpiredInstagramWebhookPayloads } from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-webhook-payload-clean-up.processor.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { createRetentionInstagramWebhookEventRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { entitlementSnapshotOf } from '@/domains/app/__tests__/factories/entitlement.factory.js';
import { createIdleInstagramMediaUsagePort } from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Webhook hygiene end to end against the database (fix-dm-engine-hardening R15, routes-final § 8
 * WH1, WH4–WH7, WH10, WHC8; AC-4), with `SCALED_SWEEPS_ENABLED` on (the test harness): a late event
 * is not a flood; a processed event keeps its masked payload 72 h, is never replayed and loses it
 * after; the operator replay sends back skipped (never `erased` / `unsent`) and failed events only; an unsend in both orders; no recreated contact after an erasure; the midnight
 * dedupe race; the pick-up's indexed scan and the backlog age. Every unit runs in the
 * organization's own scope, so the suite also holds under `pnpm test:rls-role`.
 */

const SENDER = '17841400000000777';
const ACCOUNT_INSTAGRAM_USER_ID = '9000000000000001';

describe('Instagram webhook hygiene (database, the real run engine — fix-dm-engine-hardening R15)', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string };
  let processingAccount: InstagramWebhookProcessingAccount;
  let accountService: {
    findWebhookProcessingAccount: ReturnType<typeof vi.fn>;
    markConnectionBroken: ReturnType<typeof vi.fn>;
  };
  let profileReads: Array<{ contactPublicId: string }>;
  let runAccountRead: ReturnType<typeof vi.fn>;
  let port: RecordingSendingPort;
  let engine: AutomationRunService;
  let services: Parameters<typeof processInstagramWebhookIntakeJob>[0]['services'];

  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    processingAccount = {
      instagramAccount: { organizationId: organization.id, instagramAccountId: account.id },
      channelAccountId: await readChannelAccountIdOfInstagramAccount(account.id),
      instagramAccountPublicId: account.public_id,
      connectionStatus: 'connected',
      isAutomationEnabled: true,
      encryptedAccessToken: 'v1:fake-ciphertext',
      isCollaboratorsAccessGranted: false,
      instagramUserId: '17841400000000001',
      username: 'acme.shop',
    };
    const runAccount: AutomationRunChannelAccount = {
      organizationId: organization.id,
      id: processingAccount.channelAccountId,
      public_id: account.public_id,
      channel: 'instagram',
      connection_status: 'connected',
      is_automation_enabled: true,
      time_zone: 'UTC',
      is_comment_reply_trigger_enabled: true,
      is_once_per_person_per_post_enabled: true,
    };
    runAccountRead = vi.fn(
      async ({ channelAccountPublicId }: { channelAccountPublicId: string }) =>
        channelAccountPublicId === account.public_id ? runAccount : null,
    );
    accountService = {
      findWebhookProcessingAccount: vi.fn(async () => processingAccount),
      markConnectionBroken: vi.fn(async () => null),
    };
    port = new RecordingSendingPort();
    const organizationService = {
      requireOrganizationByPublicId: async () => organization,
    } as unknown as OrganizationService;
    const contactService = new ContactService(
      new ContactRepository(),
      organizationService,
      [],
      async () => null,
    );
    profileReads = [];
    engine = new AutomationRunService({
      channelAccountService: { readAutomationRunAccount: runAccountRead as never },
      contactService,
      entitlementService: { resolve: async () => entitlementSnapshotOf({ features: null }) },
      countService: new AutomationCountService(new AutomationCountRepository()),
      replyStateService: new AutomationReplyStateService(new AutomationReplyStateRepository()),
      sendingPorts: { instagram: port },
    });
    services = {
      instagramAccountService: accountService as unknown as InstagramAccountService,
      instagramWebhookEventService: new InstagramWebhookEventService(
        new InstagramWebhookEventRepository(),
        organizationService,
      ),
      instagramAccountSettingsService: { findSettings: async () => null },
      channelAccountService: { markAccountBroken: async () => true },
      broadcastRecipientService: {
        recordContactReply: async () => 0,
        handleChatOpened: async () => 0,
        findBroadcastTap: async () => null,
        recordBroadcastTap: async () => undefined,
      },
      contactService,
      instagramMediaService: new InstagramMediaService(
        new InstagramMediaRepository(),
        accountService as unknown as InstagramAccountService,
        { markConnectionBroken: async () => false },
        createIdleInstagramMediaUsagePort(),
      ),
      automationService: createTestAutomationService({ organizationService }),
      automationRunService: engine,
      instagramOutgoingMessageService: {
        findOwnSentMessageIds: async () => new Set<string>(),
        matchEchoedMessage: async () => 'none',
        markTappedMessageSent: async () => false,
      },
    };
  });

  function runJob(
    intakeKind: InstagramWebhookEventIntakeGroup = 'messages',
  ): Promise<InstagramWebhookIntakeJobResult> {
    return processInstagramWebhookIntakeJob({
      jobData: {
        organizationPublicId: organization.public_id,
        channelAccountPublicId: processingAccount.instagramAccountPublicId,
        intakeKind,
      },
      services,
      jobId: `job-${intakeKind}`,
      enqueueFollowUp: async () => undefined,
      enqueueProfileRead: async ({ contactPublicId }) => {
        profileReads.push({ contactPublicId });
      },
    });
  }

  function storeEvent({
    eventKind,
    eventKey,
    payload,
    status = 'received',
    skipReason,
    attemptCount,
    receivedAt,
    occurredAt,
  }: {
    eventKind: string;
    eventKey: string;
    payload: Record<string, unknown>;
    status?: string;
    skipReason?: string;
    attemptCount?: number;
    receivedAt?: Date;
    occurredAt?: Date;
  }) {
    return insertTestInstagramWebhookEvent({
      organizationId: organization.id,
      account: { id: account.id, instagramUserId: ACCOUNT_INSTAGRAM_USER_ID },
      eventKind,
      eventKey,
      payload,
      status,
      ...(skipReason === undefined ? {} : { skipReason }),
      ...(attemptCount === undefined ? {} : { attemptCount }),
      ...(receivedAt === undefined ? {} : { receivedAt }),
      ...(occurredAt === undefined ? {} : { occurredAt }),
    });
  }

  function storeDirectMessage(text: string, messageId = `m_${nextInstagramObjectId()}`) {
    return storeEvent({
      eventKind: 'message',
      eventKey: `message:${messageId}`,
      payload: { sender: { id: SENDER }, timestamp: Date.now(), message: { mid: messageId, text } },
    });
  }

  function liveAutomation(overrides: AutomationFixtureOverrides): Promise<AutomationFixtureRow> {
    return insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
      status: 'live',
      ...overrides,
    });
  }

  /** Her DM automation answering `catalog` with one message (the run holds on its result). */
  function catalogAutomation() {
    return liveAutomation({
      trigger_type: 'dm',
      keywords: ['catalog'],
      is_opening_message_enabled: false,
      opening_message: null,
    });
  }

  /** Her unsend of one message (`is_deleted`, WH5) as the receiver stores it. */
  function storeUnsend(messageId: string) {
    return storeEvent({
      eventKind: 'unsend',
      eventKey: `unsend:${messageId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message: { mid: messageId, is_deleted: true },
      },
    });
  }

  /** Her live (not erased) contacts on the account. */
  async function readLiveContacts() {
    const rows = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    return rows.filter((row) => row.instagram_user_id !== null);
  }

  /** The verified organization scope a test's direct writes run in. */
  function organizationScope() {
    return PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organization.public_id });
  }

  it('WH1: a late event is not a flood — only events received up to it count', async () => {
    await catalogAutomation();
    const late = await storeDirectMessage('catalog');
    // 25 of her events saved after the late one (already processed) — a window with no end would
    // count them all and skip it for good.
    for (let index = 0; index < 25; index += 1) {
      await storeEvent({
        eventKind: 'message',
        eventKey: `message:m_after_${index}`,
        payload: {},
        status: 'processed',
        receivedAt: new Date(Date.now() + 1_000 + index),
      });
    }

    await runJob();

    expect(await readTestInstagramWebhookEvent(late.id)).toMatchObject({
      status: 'processed',
      skip_reason: null,
    });
    expect(await readRunRows(organization.id)).toHaveLength(1);
  });

  it('WH4: a processed event keeps its masked payload 72 h, is never replayed, and the clean-up removes it after', async () => {
    await catalogAutomation();
    const stored = await storeDirectMessage(
      'catalog please — mail me at rimeet@gmail.com or call +91 98765 43234 any time',
    );

    await runJob();

    const processed = await readTestInstagramWebhookEvent(stored.id);
    expect(processed?.status).toBe('processed');
    const message = (processed?.payload as { message: { text: string; mid: string } } | undefined)
      ?.message;
    if (message === undefined) throw new Error('the processed event kept no masked payload');
    expect(message.text.length).toBeLessThanOrEqual(40);
    expect(message.text).not.toContain('rimeet@gmail.com');
    expect(message.mid).toMatch(/^m_/);
    const keepHours =
      ((processed?.payload_expires_at?.getTime() ?? 0) - Date.now()) / (60 * 60 * 1000);
    expect(keepHours).toBeGreaterThan(71.9);
    expect(keepHours).toBeLessThanOrEqual(72);

    // The operator replay never sends a processed event back (owner decision: a second pass could
    // send a DM twice); it stays processed with its masked payload for route 62.
    const replay = await runInstagramWebhookEventReplay({
      organizationPublicId: organization.public_id,
      receivedFrom: new Date(Date.now() - 60 * 60_000),
      receivedTo: new Date(Date.now() + 60_000),
    });
    expect(replay).toMatchObject({ listedCount: 0, replayedCount: 0, intakeGroups: [] });
    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'processed',
      payload: processed?.payload,
    });
    expect(await readRunRows(organization.id)).toHaveLength(1);

    // 72 h later: the clean-up clears the payload (the event stays) and the replay finds nothing.
    await operatorQuery`
      UPDATE app.instagram_webhook_events SET payload_expires_at = now() - interval '1 minute'
       WHERE id = ${stored.id}`;
    await expect(clearExpiredInstagramWebhookPayloads({ maxRows: 100 })).resolves.toMatchObject({
      deletedCount: 1,
      hasMore: false,
    });
    expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
      status: 'processed',
      payload: null,
      payload_expires_at: null,
    });
    await expect(
      runInstagramWebhookEventReplay({
        organizationPublicId: organization.public_id,
        receivedFrom: new Date(Date.now() - 60 * 60_000),
        receivedTo: new Date(Date.now() + 60_000),
      }),
    ).resolves.toMatchObject({ listedCount: 0, replayedCount: 0 });
  });

  it('WH4: the operator replay sends back skipped (masked payload kept) and failed events only', async () => {
    await catalogAutomation();
    const processedEvent = await storeDirectMessage('catalog please');
    await runJob();
    expect((await readTestInstagramWebhookEvent(processedEvent.id))?.status).toBe('processed');
    // The switch off: intake skips her next message and keeps its masked payload 72 h.
    processingAccount.isAutomationEnabled = false;
    const skippedEvent = await storeDirectMessage('catalog again please');
    await runJob();
    const skipped = await readTestInstagramWebhookEvent(skippedEvent.id);
    expect(skipped).toMatchObject({ status: 'skipped', skip_reason: 'automation_disabled' });
    expect(skipped?.payload_expires_at).not.toBeNull();
    // A skipped event born without a body (the receiver's own skip) has nothing to replay.
    const bodylessSkip = await storeEvent({
      eventKind: 'comment',
      eventKey: `comment:${nextInstagramObjectId()}`,
      payload: { field: 'comments' },
      status: 'skipped',
      skipReason: 'own_comment',
    });
    // A failed event keeps its body (WH22).
    const failedMessageId = `m_${nextInstagramObjectId()}`;
    const failedEvent = await storeEvent({
      eventKind: 'message',
      eventKey: `message:${failedMessageId}`,
      payload: {
        sender: { id: SENDER },
        timestamp: Date.now(),
        message: { mid: failedMessageId, text: 'catalog' },
      },
      status: 'failed',
    });

    const replay = await runInstagramWebhookEventReplay({
      organizationPublicId: organization.public_id,
      receivedFrom: new Date(Date.now() - 60 * 60_000),
      receivedTo: new Date(Date.now() + 60_000),
    });

    expect(replay).toMatchObject({ listedCount: 2, replayedCount: 2, intakeGroups: ['messages'] });
    expect(await readTestInstagramWebhookEvent(processedEvent.id)).toMatchObject({
      status: 'processed',
    });
    expect(await readTestInstagramWebhookEvent(skippedEvent.id)).toMatchObject({
      status: 'received',
      skip_reason: null,
      processed_at: null,
      attempt_count: 0,
      payload: skipped?.payload,
      payload_expires_at: skipped?.payload_expires_at,
    });
    expect(await readTestInstagramWebhookEvent(failedEvent.id)).toMatchObject({
      status: 'received',
      error_message: null,
      next_attempt_at: null,
      attempt_count: 0,
    });
    expect(await readTestInstagramWebhookEvent(bodylessSkip.id)).toMatchObject({
      status: 'skipped',
      payload: null,
    });
  });

  it('WH4: the operator replay never sends back an event skipped `erased` or `unsent` — those skips are final', async () => {
    const finalSkips: { stored: { id: number }; skipReason: string }[] = [];
    for (const skipReason of ['erased', 'unsent']) {
      const messageId = `m_${nextInstagramObjectId()}`;
      const stored = await storeEvent({
        eventKind: 'message',
        eventKey: `message:${messageId}`,
        payload: {},
        status: 'skipped',
        skipReason,
      });
      // Still holding its masked payload: only the skip reason keeps it out of the replay.
      await operatorQuery`
        UPDATE app.instagram_webhook_events
           SET payload = ${JSON.stringify({ message: { mid: messageId, text: 'catalog' } })}::jsonb,
               payload_expires_at = now() + interval '72 hours'
         WHERE id = ${stored.id}`;
      finalSkips.push({ stored, skipReason });
    }

    const replay = await runInstagramWebhookEventReplay({
      organizationPublicId: organization.public_id,
      receivedFrom: new Date(Date.now() - 60 * 60_000),
      receivedTo: new Date(Date.now() + 60_000),
    });

    expect(replay).toMatchObject({ listedCount: 0, replayedCount: 0, intakeGroups: [] });
    for (const { stored, skipReason } of finalSkips) {
      expect(await readTestInstagramWebhookEvent(stored.id)).toMatchObject({
        status: 'skipped',
        skip_reason: skipReason,
      });
    }
  });

  it('WH5: an unsend after her message ends the run it started (`unsent`) and cancels its waiting reply', async () => {
    await catalogAutomation();
    const messageId = `m_${nextInstagramObjectId()}`;
    await storeDirectMessage('catalog', messageId);
    await runJob();
    expect((await readRunRows(organization.id))[0]?.status).toBe('running');

    const unsend = await storeUnsend(messageId);
    await runJob();

    expect((await readTestInstagramWebhookEvent(unsend.id))?.status).toBe('processed');
    expect((await readRunRows(organization.id))[0]).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'unsent',
    });
    expect(port.cancelled).toContainEqual(expect.objectContaining({ by: 'run', reason: 'unsent' }));
  });

  it('WH5: an unsend that arrives first keeps the later message from starting anything', async () => {
    await catalogAutomation();
    const messageId = `m_${nextInstagramObjectId()}`;
    // The unsend is taken in first: her key is the marker; nothing to end yet.
    const unsend = await storeUnsend(messageId);
    await runJob();
    expect((await readTestInstagramWebhookEvent(unsend.id))?.status).toBe('processed');

    const message = await storeDirectMessage('catalog', messageId);
    // The receiver saves the unsend's key; a stored fixture writes it as the store function does.
    await withAppDatabaseContext({
      scope: organizationScope(),
      callback: () =>
        new InstagramWebhookEventKeyRepository().insertNewKeys({
          organizationId: organization.id,
          channelAccountId: processingAccount.channelAccountId,
          keys: [
            { eventKey: `unsend:${messageId}`, eventDay: new Date().toISOString().slice(0, 10) },
          ],
        }),
    });
    await runJob();

    expect(await readTestInstagramWebhookEvent(message.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'unsent',
    });
    expect(await readRunRows(organization.id)).toEqual([]);
  });

  it('WH6: an event from before her erasure is skipped `erased` and never recreates her; a later one starts her afresh', async () => {
    await catalogAutomation();
    await storeDirectMessage('hello');
    await runJob();
    const [contact] = await readAccountContactRows({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    expect(contact).toBeDefined();
    const beforeErasure = new Date(Date.now() - 60_000);
    await withAppDatabaseContext({
      scope: organizationScope(),
      callback: async () => {
        await (
          services.instagramWebhookEventService as InstagramWebhookEventService
        ).recordContactErasure({
          organizationId: organization.id,
          contactId: Number(contact?.id),
          instagramUserId: SENDER,
        });
        await new ContactEraseRepository().erase({
          organizationId: organization.id,
          contactId: Number(contact?.id),
        });
      },
    });

    const retried = await storeEvent({
      eventKind: 'message',
      eventKey: 'message:m_before_erasure',
      payload: {
        sender: { id: SENDER },
        timestamp: beforeErasure.getTime(),
        message: { mid: 'm_before_erasure', text: 'catalog' },
      },
      occurredAt: beforeErasure,
    });
    await runJob();

    expect(await readTestInstagramWebhookEvent(retried.id)).toMatchObject({
      status: 'skipped',
      skip_reason: 'erased',
    });
    expect(await readLiveContacts()).toHaveLength(0);
    expect(await readRunRows(organization.id)).toEqual([]);

    const afterErasure = new Date(Date.now() + 1_000);
    const fresh = await storeEvent({
      eventKind: 'message',
      eventKey: 'message:m_after_erasure',
      payload: {
        sender: { id: SENDER },
        timestamp: afterErasure.getTime(),
        message: { mid: 'm_after_erasure', text: 'catalog' },
      },
      occurredAt: afterErasure,
    });
    await runJob();
    expect((await readTestInstagramWebhookEvent(fresh.id))?.status).toBe('processed');
    expect(await readLiveContacts()).toHaveLength(1);
  });

  it('WH7: two writers of one key around UTC midnight store it once (the advisory lock)', async () => {
    const eventService = services.instagramWebhookEventService as InstagramWebhookEventService;
    const channelAccount = {
      organizationId: organization.id,
      channelAccountId: processingAccount.channelAccountId,
    };
    const midnight = new Date();
    midnight.setUTCHours(24, 0, 0, 0);
    const event = {
      instagramUserId: ACCOUNT_INSTAGRAM_USER_ID,
      contactInstagramUserId: SENDER,
      eventKind: 'message' as const,
      eventKey: 'message:m_midnight',
      skipReason: null,
      payload: { message: { mid: 'm_midnight' } },
      occurredAt: null,
    };
    const store = (now: Date) =>
      eventService.recordReceivedEvents({
        scope: organizationScope(),
        channelAccount,
        requestId: null,
        events: [event],
        now,
      });

    const [first, second] = await Promise.all([
      store(new Date(midnight.getTime() - 100)),
      store(new Date(midnight.getTime() + 100)),
    ]);

    expect(first.length + second.length).toBe(1);
    const [row] = await operatorQuery<Array<{ count: string }>>`
      SELECT count(*) AS count FROM app.instagram_webhook_event_keys
       WHERE organization_id = ${organization.id} AND event_key = 'message:m_midnight'`;
    expect(Number(row?.count)).toBe(1);
  });

  it('WH10: the pick-up scan finds each group’s oldest waiting event, its age, and the stuck groups', async () => {
    await storeDirectMessage('first', 'm_old');
    await operatorQuery`
      UPDATE app.instagram_webhook_events SET created_at = now() - interval '3 minutes',
             updated_at = now() - interval '3 minutes'
       WHERE organization_id = ${organization.id} AND event_key = 'message:m_old'`;
    await storeDirectMessage('second', 'm_new');

    const scan = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionInstagramWebhookEventRepository(databaseHandle).scanWaitingHeads({
        stuckAfterMinutes: 1,
        leaseMinutes: 5,
        limit: 10,
      }),
    );

    expect(scan.stuck).toEqual([
      expect.objectContaining({
        organizationPublicId: organization.public_id,
        intakeGroup: 'messages',
      }),
    ]);
    expect(scan.oldestWaitingSecondsByGroup.messages).toBeGreaterThanOrEqual(170);
    expect(scan.oldestWaitingSecondsByGroup.comments).toBeUndefined();
  });

  it('WH2: a leased message head does not hide another conversation waiting past a minute from the pick-up', async () => {
    const message = (contactInstagramUserId: string, index: number, minutesAgo: number) =>
      insertTestInstagramWebhookEvent({
        organizationId: organization.id,
        account: { id: account.id, instagramUserId: ACCOUNT_INSTAGRAM_USER_ID },
        eventKind: 'message',
        eventKey: `message:m_pick_up_${index}`,
        payload: { message: { mid: `m_pick_up_${index}` } },
        contactInstagramUserId,
        receivedAt: new Date(Date.now() - minutesAgo * 60_000),
      });
    const herHead = await message('17841400000000101', 1, 3);
    await message('17841400000000101', 2, 2.5);
    await operatorQuery`
      UPDATE app.instagram_webhook_events SET attempt_count = 1, last_attempted_at = now()
       WHERE id = ${herHead.id}`;
    const scan = (isMessagesPerConversation: boolean) =>
      runGlobalRetentionWorkerJob((databaseHandle) =>
        createRetentionInstagramWebhookEventRepository(databaseHandle).scanWaitingHeads({
          stuckAfterMinutes: 1,
          leaseMinutes: 5,
          limit: 10,
          isMessagesPerConversation,
        }),
      );

    // Only her conversation waits — behind her own leased head: nothing to hand back.
    expect((await scan(true)).stuck).toEqual([]);
    await message('17841400000000202', 3, 2);
    // His conversation waits too: handed back per conversation; the account head order hides it.
    expect((await scan(true)).stuck).toEqual([
      expect.objectContaining({
        organizationPublicId: organization.public_id,
        intakeGroup: 'messages',
      }),
    ]);
    expect((await scan(false)).stuck).toEqual([]);
  });
});
