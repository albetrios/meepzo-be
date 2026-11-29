import nock from 'nock';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import { env } from '@/shared/config/env.config.js';
import {
  META_GRAPH_BASE_URL,
  META_GRAPH_VERSION,
  sendInstagramMessage,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  type InstagramOutgoingMessageFixtureRow,
  insertInstagramOutgoingMessage,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import type { InstagramOutgoingMessageService } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.service.js';
import type { InstagramOutgoingMessageRow } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.js';
import { fingerprintInstagramPayload } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import type {
  InstagramSendCall,
  InstagramSendLaneRules,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

/** The organization a sending chaos test sends for. */
export interface ChaosSendingOrganization {
  id: number;
  public_id: string;
}

/** One Instagram account of a sending chaos test: its live automation and its four lanes. */
export interface ChaosSendingAccount {
  account: Awaited<ReturnType<typeof insertInstagramAccount>>;
  automationId: number;
  /** The account's Instagram id as the lane harness's send access gives it (Meta's path). */
  instagramUserId: string;
}

/** One waiting direct message of a sending chaos test, with her and her run. */
export interface ChaosWaitingDirectMessage {
  contact: Awaited<ReturnType<typeof insertContact>>;
  message: InstagramOutgoingMessageFixtureRow;
  /** The text the slow lane's rules send her (unique per message, so each has its own fingerprint). */
  text: string;
}

/**
 * Turns on the DM engine hardening steps the sending chaos tests prove (fix-dm-engine-hardening D9,
 * D13, AC-5): `SEND_FENCE_ENABLED` (the claim fence, Meta's id first, the drain, the three duplicate
 * nets), `FAIR_SENDING_ENABLED` (gate 1 as a semaphore, the per-class Meta circuits) and
 * `BILLING_PERIOD_COUNTERS_ENABLED` — as `src/tests/setup.ts` runs the main suite. Answers the
 * function that puts the earlier values back.
 *
 * @remarks
 * The chaos bootstrap leaves these flags to the env file, so each sending chaos file sets them on
 * the parsed `env` itself and restores them in `afterAll`.
 */
export function turnOnSendingHardeningFlagsForChaos(): () => void {
  const before = {
    SEND_FENCE_ENABLED: env.SEND_FENCE_ENABLED,
    FAIR_SENDING_ENABLED: env.FAIR_SENDING_ENABLED,
    BILLING_PERIOD_COUNTERS_ENABLED: env.BILLING_PERIOD_COUNTERS_ENABLED,
  };
  env.SEND_FENCE_ENABLED = true;
  env.FAIR_SENDING_ENABLED = true;
  env.BILLING_PERIOD_COUNTERS_ENABLED = true;
  return () => {
    env.SEND_FENCE_ENABLED = before.SEND_FENCE_ENABLED;
    env.FAIR_SENDING_ENABLED = before.FAIR_SENDING_ENABLED;
    env.BILLING_PERIOD_COUNTERS_ENABLED = before.BILLING_PERIOD_COUNTERS_ENABLED;
  };
}

/** Inserts one connected Instagram account with its four lanes and one live automation. */
export async function insertChaosSendingAccount(
  organization: ChaosSendingOrganization,
): Promise<ChaosSendingAccount> {
  const account = await insertInstagramAccount({ organizationId: organization.id });
  await insertLanes({
    organizationId: organization.id,
    channelAccountId: account.channel_account_id,
  });
  const automation = await insertAutomation({
    organizationId: organization.id,
    channelAccountId: account.channel_account_id,
    status: 'live',
  });
  return {
    account,
    automationId: automation.id,
    instagramUserId: `1784${String(account.channel_account_id)}`,
  };
}

/**
 * Inserts her (inside her 24-hour window), her run of the account's automation and one counted
 * opening DM waiting in the slow lane — the message a lane turn sends.
 */
export async function insertChaosWaitingDirectMessage({
  organization,
  sendingAccount,
}: {
  organization: ChaosSendingOrganization;
  sendingAccount: ChaosSendingAccount;
}): Promise<ChaosWaitingDirectMessage> {
  const contact = await insertContact({
    organizationId: organization.id,
    instagramAccountId: sendingAccount.account.id,
    last_direct_message_received_at: new Date(),
  });
  const run = await insertAutomationRun({
    organizationId: organization.id,
    automationId: sendingAccount.automationId,
    contactId: contact.id,
  });
  const message = await insertInstagramOutgoingMessage({
    run,
    channelAccountId: sendingAccount.account.channel_account_id,
    message_type: 'opening_message',
    message_number: null,
    lane: 'slow',
    channel: 'private_reply',
    is_counted_as_direct_message: true,
    status: 'waiting',
    reason: null,
  });
  return { contact, message, text: chaosDirectMessageText(message.public_id) };
}

/** The text the slow lane's rules send for one message — its own, so its fingerprint is its own. */
export function chaosDirectMessageText(messagePublicId: string): string {
  return `Chaos DM ${messagePublicId}`;
}

/** Her Instagram id, read as the operator (the compose runs before the claim, outside a slot). */
async function readContactInstagramUserId(contactId: number): Promise<string> {
  const [row] = await operatorQuery<{ instagram_user_id: string }[]>`
    SELECT instagram_user_id FROM app.contacts WHERE id = ${contactId}`;
  if (row === undefined) throw new Error('chaos sending fixture: contact not found');
  return row.instagram_user_id;
}

/**
 * The slow lane's rules of a sending chaos test (as the fence test's plug): the account's oldest
 * waiting slow message, composed as one DM to her through the real Meta client — so the gates, the
 * claim, the call, the saves, the nets and the repair are the real ones, and only Meta is faked.
 * `onCompose` runs inside the compose (before the claim), `beforeCall` inside the call (started work).
 */
export function chaosSlowLaneRules({
  organization,
  onCompose,
  beforeCall,
  hourLimit = 600,
}: {
  organization: ChaosSendingOrganization;
  onCompose?: ((message: InstagramOutgoingMessageRow) => Promise<void>) | undefined;
  beforeCall?: ((message: InstagramOutgoingMessageRow) => Promise<void>) | undefined;
  /** The account's hour limit (gate 1 and gate 2 of the slow group). */
  hourLimit?: number;
}): InstagramSendLaneRules {
  return {
    readLimits: async () => ({ hourLimit, personHourLimit: null }),
    pickNextMessage: async ({ target }) => {
      const [next] = await operatorQuery<{ public_id: string; automation_run_started_at: Date }[]>`
        SELECT public_id, automation_run_started_at FROM app.instagram_outgoing_messages
        WHERE channel_account_id = ${target.channelAccountId} AND lane = 'slow' AND status = 'waiting'
        ORDER BY id LIMIT 1`;
      return next === undefined
        ? { key: null, nextRunAt: null, waitReason: null }
        : {
            key: {
              organizationId: organization.id,
              publicId: next.public_id,
              automationRunStartedAt: next.automation_run_started_at,
            },
          };
    },
    composeMessage: async ({ message }) => {
      await onCompose?.(message);
      const recipientInstagramUserId = await readContactInstagramUserId(message.contact_id);
      const text = chaosDirectMessageText(message.public_id);
      const call: InstagramSendCall = async ({ access, recordUsage }) => {
        await beforeCall?.(message);
        const sent = await sendInstagramMessage({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramUserId: access.instagramUserId,
          recipient: { id: recipientInstagramUserId },
          message: { text },
          requestId: 'chaos-send',
          recordUsage,
        });
        return { instagramMessageId: sent.messageId };
      };
      return {
        kind: 'send',
        uploadPublicId: null,
        call,
        payloadFingerprint: fingerprintInstagramPayload({
          recipientInstagramUserId,
          text,
          attachmentType: null,
        }),
      };
    },
  };
}

/** What a faked Meta send endpoint saw: every call, in order. */
export interface ChaosMetaSendLog {
  /** How many calls reached Meta for the account (a second call for one message is a duplicate DM). */
  count(): number;
  /** Meta's message id of each call, in order. */
  messageIds: string[];
}

/**
 * Fakes Meta's send endpoint of one account (`POST /<version>/<ig id>/messages`) for the whole
 * test: every call is answered `200` with a fresh message id and counted — a duplicate DM shows as a
 * second call, never as a nock "no match". `beforeAnswer` runs when the call has reached Meta and
 * before Meta answers (a test cuts Postgres there, or holds the answer).
 */
export function fakeChaosMetaSends({
  instagramUserId,
  beforeAnswer,
}: {
  instagramUserId: string;
  beforeAnswer?: (callNumber: number) => Promise<void>;
}): ChaosMetaSendLog {
  const messageIds: string[] = [];
  nock(META_GRAPH_BASE_URL)
    .persist()
    .post(`/${META_GRAPH_VERSION}/${instagramUserId}/messages`)
    .query(true)
    // nock 15 awaits a reply function's promise (an async function answering `[status, body]`).
    .reply(async () => {
      const callNumber = messageIds.length + 1;
      const messageId = `mid.chaos.${instagramUserId}.${String(callNumber)}`;
      messageIds.push(messageId);
      await beforeAnswer?.(callNumber);
      return [200, { recipient_id: '1', message_id: messageId }];
    });
  return { count: () => messageIds.length, messageIds };
}

/** Meta's echo of one delivered DM (the `message_echoes` webhook) as intake hands it to net 2. */
export function deliverChaosEcho({
  scope,
  messageService,
  organization,
  sendingAccount,
  directMessage,
  providerMessageId,
}: {
  /** The organization's job scope (minted by the test, as intake's job does). */
  scope: OrganizationPrincipalDatabaseScope;
  messageService: Pick<InstagramOutgoingMessageService, 'matchEchoedMessage'>;
  organization: ChaosSendingOrganization;
  sendingAccount: ChaosSendingAccount;
  directMessage: ChaosWaitingDirectMessage;
  providerMessageId: string;
}) {
  return messageService.matchEchoedMessage({
    scope,
    organizationId: organization.id,
    channelAccountId: sendingAccount.account.channel_account_id,
    contactInstagramUserId: directMessage.contact.instagram_user_id!,
    instagramMessageId: providerMessageId,
    withinMinutes: 10,
    echoText: directMessage.text,
    echoAttachmentType: null,
  });
}

/** The organization's counted DMs over every period (a DM counted twice shows here). */
export async function readChaosMonthUsed(organizationId: number): Promise<number> {
  const [row] = await operatorQuery<{ used: number }[]>`
    SELECT COALESCE(sum(count), 0)::int AS used FROM app.message_month_counts
    WHERE organization_id = ${organizationId}`;
  return Number(row?.used ?? 0);
}

/**
 * Retries `probe` until it answers (a dependency coming back after its Toxiproxy listener was
 * re-enabled: the pools and the Redis client reconnect on their own), at most `timeoutMilliseconds`.
 */
export async function waitUntilChaosDependencyAnswers({
  probe,
  timeoutMilliseconds = 20_000,
}: {
  probe: () => Promise<unknown>;
  timeoutMilliseconds?: number;
}): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await probe();
      return;
    } catch (error) {
      lastError = error;
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 200);
      });
    }
  }
  throw new Error(`chaos dependency did not answer in time: ${String(lastError)}`);
}

/** Waits until `condition` holds (polled every 200 ms), at most `timeoutMilliseconds`. */
export async function waitUntilChaosCondition({
  condition,
  timeoutMilliseconds = 30_000,
}: {
  condition: () => Promise<boolean>;
  timeoutMilliseconds?: number;
}): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 200);
    });
  }
  throw new Error('chaos condition not reached in time');
}
