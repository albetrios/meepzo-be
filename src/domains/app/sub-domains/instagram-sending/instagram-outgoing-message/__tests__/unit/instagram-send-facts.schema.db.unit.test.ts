import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const FINGERPRINT = 'a'.repeat(64);

function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as T[];
}

describe('the send facts tables (fix-dm-engine-hardening R7, routes-final § 6.A.3)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    const contact = await insertContact({ organizationId, instagramAccountId: account.id });
    contactId = contact.id;
  });

  const holdEcho = (providerMessageId: string, payloadFingerprint = FINGERPRINT) =>
    getOperatorDatabase().execute(sql`
      INSERT INTO app.instagram_unmatched_echoes
        (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint)
      VALUES (${organizationId}, ${channelAccountId}, ${contactId}, ${providerMessageId}, ${payloadFingerprint})`);

  it('holds an echo once per Meta id and account', async () => {
    await holdEcho('mid.one');
    await expect(holdEcho('mid.one')).rejects.toThrow();
    await holdEcho('mid.two');
    const held = rowsOf<{ held: number }>(
      await getOperatorDatabase().execute(
        sql`SELECT count(*)::int AS held FROM app.instagram_unmatched_echoes WHERE organization_id = ${organizationId}`,
      ),
    );
    expect(held[0]?.held).toBe(2);
  });

  it('refuses a fingerprint that is not SHA-256 hex', async () => {
    await expect(holdEcho('mid.bad', 'not-a-hash')).rejects.toThrow();
  });

  it("erases a person's held echoes with the person", async () => {
    await holdEcho('mid.erased');
    await getOperatorDatabase().execute(sql`DELETE FROM app.contacts WHERE id = ${contactId}`);
    const held = rowsOf<{ held: number }>(
      await getOperatorDatabase().execute(
        sql`SELECT count(*)::int AS held FROM app.instagram_unmatched_echoes WHERE contact_id = ${contactId}`,
      ),
    );
    expect(held[0]?.held).toBe(0);
  });

  it("an attempt carries Meta's id only for a call that began", async () => {
    const insertAttempt = (callStartedAt: Date | null) =>
      getOperatorDatabase().execute(sql`
        INSERT INTO app.instagram_send_attempts
          (organization_id, channel_account_id, instagram_message_id, contact_id, lane, count_group,
           call_started_at, provider_message_id, payload_fingerprint)
        VALUES (${organizationId}, ${channelAccountId}, 1, ${contactId}, 'fast', 'fast',
                ${callStartedAt}, 'mid.fact', ${FINGERPRINT})`);
    await expect(insertAttempt(null)).rejects.toThrow();
    await expect(insertAttempt(new Date())).resolves.toBeDefined();
  });

  it('starts every message with no connection failures', async () => {
    const column = rowsOf<{ column_default: string; is_nullable: string }>(
      await getOperatorDatabase().execute(sql`
        SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'instagram_outgoing_messages'
          AND column_name = 'connection_failures'`),
    );
    expect(column[0]).toEqual({ column_default: '0', is_nullable: 'NO' });
  });
});
