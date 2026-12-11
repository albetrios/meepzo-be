import nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { META_GRAPH_BASE_URL } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertInstagramOutgoingMessage,
  readInstagramOutgoingMessages,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import { buildLaneHarness } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-lane-harness.factory.js';
import type { InstagramAttachmentFilePort } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.types.js';
import { InstagramSendComposeService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-compose.service.js';
import { InstagramFastLaneRules } from '@/domains/app/sub-domains/instagram-sending/instagram-fast-lane.service.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** The presigned GET the fake upload domain hands out for a usable picture. */
const PICTURE_LINK = 'https://files.example/message-media/picture.jpg?X-Amz-Signature=abc';

/**
 * Card pictures through the real send core (feat-automation-messages AS5, ASC4, A-6; M-D11,
 * M-D22): a card's `image_upload_id` goes to Meta as the generic template's `image_url` — the
 * upload's presigned GET read at send time through the upload domain's usable-file read; an upload
 * no longer usable (deleted, or not an image) sends that card without its picture, the rest as
 * saved. Meta via nock only.
 */
describe('card pictures at send time (database)', () => {
  let organization: { id: number; public_id: string };

  /** A fast-lane card message of a live automation, waiting, sent with `filePort`. */
  async function sendCards({
    cards,
    filePort,
  }: {
    cards: Array<{ title: string; image_upload_id?: string }>;
    filePort: InstagramAttachmentFilePort;
  }): Promise<{ body: unknown; status: string }> {
    const account = await insertInstagramAccount({ organizationId: organization.id });
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    const automation = await insertAutomation({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      status: 'live',
      steps: { messages: [{ kind: 'cards', wait_minutes: 0, cards }] },
    });
    const harness = buildLaneHarness({
      organization,
      account,
      laneRules: (messageService) => ({
        fast: new InstagramFastLaneRules({
          messageService,
          composeService: new InstagramSendComposeService({
            translate: (key) => `t:${key}`,
            filePort,
          }),
        }),
      }),
    });
    const contact = await insertContact({
      organizationId: organization.id,
      instagramAccountId: account.id,
      full_name: 'Riya',
      last_direct_message_received_at: new Date(),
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
      waiting_for: null,
      waiting_since_at: null,
    });
    const message = await insertInstagramOutgoingMessage({
      run,
      channelAccountId: account.channel_account_id,
      message_type: 'message',
      message_number: 1,
      message_kind: 'cards',
      version_number: 1,
      lane: 'fast',
      channel: 'direct',
      is_counted_as_direct_message: true,
      status: 'waiting',
      reason: null,
      not_before: new Date(Date.now() - 1_000),
      trigger_occurred_at: new Date(),
    });
    const bodies: unknown[] = [];
    const meta = nock(META_GRAPH_BASE_URL)
      .post(`/v27.0/1784${account.channel_account_id}/messages`, (body) => {
        bodies.push(body);
        return true;
      })
      .query(true)
      .reply(200, { message_id: `mid.cards.${account.channel_account_id}` });
    await harness.fast(message);
    expect(meta.isDone()).toBe(true);
    const row = (await readInstagramOutgoingMessages(organization.id)).find(
      (item) => item.public_id === message.public_id,
    );
    return { body: bodies[0], status: row?.status ?? 'missing' };
  }

  /** The generic template's elements of the one body Meta was sent. */
  function elementsOf(body: unknown): Array<Record<string, unknown>> {
    return (
      body as { message: { attachment: { payload: { elements: Array<Record<string, unknown>> } } } }
    ).message.attachment.payload.elements;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    nock.cleanAll();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
  });

  afterEach(() => {
    nock.cleanAll();
  });

  it('sends a usable picture as the card’s image_url, read through the file port for her organization', async () => {
    const uploadPublicId = generatePublicId('upload');
    const filePort: InstagramAttachmentFilePort = {
      findUsableMessageFile: vi.fn(async ({ uploadPublicId: asked }) => ({
        upload_public_id: asked,
        content_type: 'image/jpeg',
        download_url: PICTURE_LINK,
      })),
    };
    const sent = await sendCards({
      cards: [{ title: 'Spring sale', image_upload_id: uploadPublicId }],
      filePort,
    });
    expect(elementsOf(sent.body)).toEqual([{ title: 'Spring sale', image_url: PICTURE_LINK }]);
    expect(sent.status).toBe('sent');
    expect(filePort.findUsableMessageFile).toHaveBeenCalledWith(
      expect.objectContaining({
        uploadPublicId,
        scope: expect.objectContaining({ organizationPublicId: organization.public_id }),
      }),
    );
  });

  it('sends the card without its picture when the upload is gone or not an image — the other cards as saved', async () => {
    const goneUpload = generatePublicId('upload');
    const pdfUpload = generatePublicId('upload');
    const usableUpload = generatePublicId('upload');
    const filePort: InstagramAttachmentFilePort = {
      findUsableMessageFile: async ({ uploadPublicId }) => {
        if (uploadPublicId === goneUpload) return null;
        return {
          upload_public_id: uploadPublicId,
          content_type: uploadPublicId === pdfUpload ? 'application/pdf' : 'image/png',
          download_url: PICTURE_LINK,
        };
      },
    };
    const sent = await sendCards({
      cards: [
        { title: 'Gone', image_upload_id: goneUpload },
        { title: 'A PDF', image_upload_id: pdfUpload },
        { title: 'Kept', image_upload_id: usableUpload },
      ],
      filePort,
    });
    expect(elementsOf(sent.body)).toEqual([
      { title: 'Gone' },
      { title: 'A PDF' },
      { title: 'Kept', image_url: PICTURE_LINK },
    ]);
    expect(sent.status).toBe('sent');
  });
});
