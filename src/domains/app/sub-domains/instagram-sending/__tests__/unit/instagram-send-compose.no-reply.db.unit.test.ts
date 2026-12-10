import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The "no reply" skip at compose (feat-automation-messages AS6, ASC4, M-D9; acceptance A-4): a run's
 * list message with `condition: no_reply` is skipped `replied` when her last DM, story reply or tap
 * is newer than the waiting row, and composed to send when she stayed silent. The claim's re-check
 * reads the same through {@link InstagramSendComposeService} with the fence on.
 */
describe('InstagramSendComposeService — the no_reply skip (database)', () => {
  let organization: { id: number; public_id: string };

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  /** A running run at message 2 (`no_reply`) and its waiting row saved at `savedAt`. */
  async function waitingNoReplyMessage({
    lastDirectMessageReceivedAt,
    savedAt,
  }: {
    lastDirectMessageReceivedAt: Date | null;
    savedAt: Date;
  }) {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: {
        messages: [
          { kind: 'text', wait_minutes: 0, text: 'Here it is' },
          { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
        ],
      },
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      username: 'riya.k',
      last_direct_message_received_at: lastDirectMessageReceivedAt,
    });
    const run = await insertAutomationRun({
      organizationId: organization.id,
      automationId: automation.id,
      contactId: contact.id,
      isOpenKeyLeftOut: true,
      trigger_type: 'dm_keyword',
      trigger_occurred_at: new Date(),
      status: 'running',
      current_step: 'messages',
      last_message_number: 1,
      waiting_for: null,
      waiting_since_at: null,
    });
    return insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'message',
      message_number: 2,
      version_number: 1,
      lane: 'fast',
      channel: 'direct',
      status: 'waiting',
      reason: null,
      created_at: savedAt,
      not_before: savedAt,
    });
  }

  function compose(message: Awaited<ReturnType<typeof waitingNoReplyMessage>>) {
    return new InstagramSendComposeService({ translate: (key) => `t:${key}` }).composeDirectMessage(
      {
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        message,
      },
    );
  }

  it('skips it `replied` when her DM or tap came after the waiting row', async () => {
    const savedAt = new Date(Date.now() - 60_000);
    const message = await waitingNoReplyMessage({
      savedAt,
      lastDirectMessageReceivedAt: new Date(savedAt.getTime() + 1_000),
    });
    expect(await compose(message)).toEqual({ kind: 'skip', reason: 'replied' });
  });

  it('composes it to send when she stayed silent since the row', async () => {
    const savedAt = new Date(Date.now() - 60_000);
    const message = await waitingNoReplyMessage({
      savedAt,
      lastDirectMessageReceivedAt: new Date(savedAt.getTime() - 1_000),
    });
    expect(await compose(message)).toMatchObject({ kind: 'send' });
  });
});
