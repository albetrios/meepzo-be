import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { segments } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
import { instagram_attachments } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.schema.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { contact_tag_events } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.schema.js';
import { instagram_send_stops } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.schema.js';
import { message_month_counts } from '@/domains/app/sub-domains/instagram-sending/message-month-count.schema.js';
import { instagram_send_day_counts } from '@/domains/app/sub-domains/instagram-sending/instagram-send-day-count.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  insertTestInstagramWebhookEvent,
  readTestInstagramWebhookEvent,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/__tests__/factories/instagram-webhook-event.factory.js';
import { runAppTableCleanUpJob } from '@/domains/app/workers/app-table-clean-up.processor.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { env } from '@/shared/config/env.config.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The hourly batch clean-up of the plain app tables against the database (feat-instagram-dm-sending
 * WC-53, WC-54, WC-62; routes-final § 7 BCC3, § 7.C BCC9; P75, P92): deleted broadcasts and
 * segments 90 days after their delete (a broadcast with its recipients; a segment only once no
 * live broadcast points at it), recipients and ended stops after 90 days, tag events after 8 days,
 * month counts after 13 months, send day counts after 7 days (fix-loose-ends R1); contacts never by age (AC-18.4); each table's oldest-row gauge;
 * a second run changes nothing (BCC3, BCC9). Runs under the retention context. fix-dm-engine-hardening
 * R16: with `SCALED_SWEEPS_ENABLED` on (the harness) the recipients leave by part instead (WC-18);
 * whatever the flags, held echoes go after 15 minutes, finished bulk actions and decided token checks
 * after 90 days (WC-23, AW3), and expired masked webhook payloads are cleared (WC-17) — each only once
 * expired.
 */

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

describe('runAppTableCleanUpJob (database)', () => {
  let now: Date;
  let organizationId: number;
  let channelAccountId: number;
  let contactId: number;

  function daysBefore(days: number): Date {
    return new Date(now.getTime() - days * DAY_MILLISECONDS);
  }

  /** The 1st of the month `months` back (UTC), `YYYY-MM-DD`. */
  function monthStartBefore(months: number): string {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
    return month.toISOString().slice(0, 10);
  }

  async function insertSegment(deletedAt: Date | null): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(segments)
      .values({
        public_id: generatePublicId('segment'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        name: 'Leads',
        conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: ['lead'] }] },
        created_at: daysBefore(200),
        updated_at: daysBefore(200),
        deleted_at: deletedAt,
      })
      .returning({ id: segments.id });
    return row!.id;
  }

  async function insertBroadcast({
    deletedAt,
    segmentId = null,
  }: {
    deletedAt: Date | null;
    segmentId?: number | null;
  }): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        name: 'Drop',
        status: 'draft',
        mode: 'now',
        segment_id: segmentId,
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        created_at: daysBefore(200),
        updated_at: daysBefore(200),
        deleted_at: deletedAt,
      })
      .returning({ id: broadcasts.id });
    return row!.id;
  }

  async function insertRecipient({
    broadcastId,
    createdAt,
  }: {
    broadcastId: number;
    createdAt: Date;
  }): Promise<number> {
    const contact = await insertContact({ organizationId, instagramAccountId });
    const [row] = await getOperatorDatabase()
      .insert(broadcast_recipients)
      .values({
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        broadcast_id: broadcastId,
        contact_id: contact.id,
        // The week split key (BC3): the broadcast's start, or its creation when never started.
        broadcast_started_at: sql`(SELECT COALESCE(started_at, created_at) FROM app.broadcasts WHERE id = ${broadcastId})`,
        created_at: createdAt,
        updated_at: createdAt,
      })
      .returning({ id: broadcast_recipients.id });
    return row!.id;
  }

  async function insertStop({
    startedAt,
    isEnded,
  }: {
    startedAt: Date;
    isEnded: boolean;
  }): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(instagram_send_stops)
      .values({
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        lane: 'slow',
        reason: 'too_fast',
        started_at: startedAt,
        ...(isEnded ? { ended_at: new Date(startedAt.getTime() + 60_000), ended_by: 'time' } : {}),
      })
      .returning({ id: instagram_send_stops.id });
    return row!.id;
  }

  async function insertTagEvent(createdAt: Date): Promise<number> {
    const [row] = await getOperatorDatabase()
      .insert(contact_tag_events)
      .values({
        organization_id: organizationId,
        channel_account_id: channelAccountId,
        contact_id: contactId,
        tag: 'lead',
        kind: 'added',
        source: 'owner',
        created_at: createdAt,
      })
      .returning({ id: contact_tag_events.id });
    return row!.id;
  }

  let instagramAccountId: number;
  const savedScaledSweeps = env.SCALED_SWEEPS_ENABLED;
  const savedResumeSweeps = env.RESUME_SWEEPS_ENABLED;

  afterEach(() => {
    env.SCALED_SWEEPS_ENABLED = savedScaledSweeps;
    env.RESUME_SWEEPS_ENABLED = savedResumeSweeps;
  });

  beforeEach(async () => {
    await cleanupDatabase();
    now = new Date();
    const organization = await createTestOrganization({
      ownerUserId: (await createTestUser({ email: 'app-table-clean-up@example.com' })).id,
    });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    contactId = (
      await insertContact({ organizationId, instagramAccountId, created_at: daysBefore(400) })
    ).id;
  });

  async function idsOf(table: typeof broadcasts | typeof segments): Promise<number[]> {
    const rows = await getOperatorDatabase()
      .select({ id: table.id })
      .from(table)
      .where(eq(table.organization_id, organizationId))
      .orderBy(asc(table.id));
    return rows.map((row) => row.id);
  }

  it('purges deleted broadcasts and segments after 90 days — a broadcast with its recipients, a segment only once no live broadcast points at it (AC-9.13, AC-18.9)', async () => {
    await insertSegment(daysBefore(91));
    const segmentOfLiveBroadcast = await insertSegment(daysBefore(91));
    const segmentOfPurgedBroadcast = await insertSegment(daysBefore(91));
    const youngSegment = await insertSegment(daysBefore(80));
    const liveSegment = await insertSegment(null);
    const purgedBroadcast = await insertBroadcast({
      deletedAt: daysBefore(91),
      segmentId: segmentOfPurgedBroadcast,
    });
    const youngBroadcast = await insertBroadcast({ deletedAt: daysBefore(80) });
    const liveBroadcast = await insertBroadcast({
      deletedAt: null,
      segmentId: segmentOfLiveBroadcast,
    });
    const recipientOfPurged = await insertRecipient({
      broadcastId: purgedBroadcast,
      createdAt: daysBefore(10),
    });

    const reports = await runAppTableCleanUpJob({ now });

    const deletedBy = Object.fromEntries(
      reports.map((report) => [report.table, report.deletedCount]),
    );
    expect(deletedBy).toMatchObject({ 'app.broadcasts': 1, 'app.segments': 2 });
    expect(await idsOf(broadcasts)).toEqual([youngBroadcast, liveBroadcast]);
    expect(await idsOf(segments)).toEqual([segmentOfLiveBroadcast, youngSegment, liveSegment]);
    const recipients = await getOperatorDatabase()
      .select({ id: broadcast_recipients.id })
      .from(broadcast_recipients)
      .where(eq(broadcast_recipients.id, recipientOfPurged));
    expect(recipients).toEqual([]);
    // A segment a live broadcast points at is not due yet, so it does not count as behind.
    const segmentReport = reports.find((report) => report.table === 'app.segments');
    expect(segmentReport?.oldestOverdueSeconds).toBe(0);
  });

  it('deletes ended stops after 90 days, tag events after 8 days, month counts after 13 months and send day counts after 7 days; leaves recipients to the partition upkeep; keeps contacts whatever their age (AC-18.4, AC-18.7, WC-18)', async () => {
    const liveBroadcast = await insertBroadcast({ deletedAt: null });
    const oldRecipient = await insertRecipient({
      broadcastId: liveBroadcast,
      createdAt: daysBefore(91),
    });
    const newRecipient = await insertRecipient({
      broadcastId: liveBroadcast,
      createdAt: daysBefore(89),
    });
    const oldEndedStop = await insertStop({ startedAt: daysBefore(91), isEnded: true });
    const oldOpenStop = await insertStop({ startedAt: daysBefore(91), isEnded: false });
    const newEndedStop = await insertStop({ startedAt: daysBefore(10), isEnded: true });
    const oldTagEvent = await insertTagEvent(daysBefore(9));
    const newTagEvent = await insertTagEvent(daysBefore(7));
    await getOperatorDatabase()
      .insert(message_month_counts)
      .values([
        { organization_id: organizationId, period_start: monthStartBefore(14), slot: 0, count: 3 },
        { organization_id: organizationId, period_start: monthStartBefore(14), slot: 1, count: 4 },
        { organization_id: organizationId, period_start: monthStartBefore(12), slot: 0, count: 5 },
      ]);
    await getOperatorDatabase()
      .insert(instagram_send_day_counts)
      .values([
        {
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          day_date: daysBefore(8).toISOString().slice(0, 10),
          sent_count: 2,
        },
        {
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          day_date: daysBefore(6).toISOString().slice(0, 10),
          sent_count: 1,
        },
      ]);

    const reports = await runAppTableCleanUpJob({ now });

    expect(
      reports.map(({ table, deletedCount, stoppedBy, oldestOverdueSeconds }) => ({
        table,
        deletedCount,
        stoppedBy,
        oldestOverdueSeconds,
      })),
    ).toEqual([
      { table: 'app.broadcasts', deletedCount: 0, stoppedBy: 'done', oldestOverdueSeconds: 0 },
      { table: 'app.segments', deletedCount: 0, stoppedBy: 'done', oldestOverdueSeconds: 0 },
      {
        table: 'app.instagram_send_stops',
        deletedCount: 1,
        stoppedBy: 'done',
        oldestOverdueSeconds: 0,
      },
      {
        table: 'app.contact_tag_events',
        deletedCount: 1,
        stoppedBy: 'done',
        oldestOverdueSeconds: 0,
      },
      {
        table: 'app.message_month_counts',
        deletedCount: 2,
        stoppedBy: 'done',
        oldestOverdueSeconds: 0,
      },
      {
        table: 'app.instagram_send_day_counts',
        deletedCount: 1,
        stoppedBy: 'done',
        oldestOverdueSeconds: 0,
      },
      // fix-dm-engine-hardening WC-17: the masked webhook payloads — none expired here (the
      // hygiene suite clears one).
      {
        table: 'app.instagram_webhook_events',
        deletedCount: 0,
        stoppedBy: 'done',
        oldestOverdueSeconds: 0,
      },
      // fix-dm-engine-hardening WC-23, feat-automation-health HP11 and feat-audience WC-7: none of
      // these tables holds a row here.
      ...[
        'app.health_problems',
        'app.instagram_unmatched_echoes',
        'app.contact_bulk_actions',
        'app.channel_connection_checks',
        'app.contact_exports',
      ].map((table) => ({ table, deletedCount: 0, stoppedBy: 'done', oldestOverdueSeconds: 0 })),
    ]);
    const database = getOperatorDatabase();
    const recipientIds = (
      await database
        .select({ id: broadcast_recipients.id })
        .from(broadcast_recipients)
        .orderBy(asc(broadcast_recipients.id))
    ).map((row) => row.id);
    // WC-18: the recipients leave by part (the partition upkeep drops a whole week), never here.
    expect(recipientIds).toEqual([oldRecipient, newRecipient]);
    const stopIds = (
      await database
        .select({ id: instagram_send_stops.id })
        .from(instagram_send_stops)
        .orderBy(asc(instagram_send_stops.id))
    ).map((row) => row.id);
    expect(stopIds).toEqual([oldOpenStop, newEndedStop]);
    expect(stopIds).not.toContain(oldEndedStop);
    const tagEventIds = (
      await database.select({ id: contact_tag_events.id }).from(contact_tag_events)
    ).map((row) => row.id);
    expect(tagEventIds).toEqual([newTagEvent]);
    expect(tagEventIds).not.toContain(oldTagEvent);
    const months = await database
      .select({ monthStart: message_month_counts.period_start })
      .from(message_month_counts);
    expect(months).toEqual([{ monthStart: monthStartBefore(12) }]);
    const days = await database
      .select({ day: instagram_send_day_counts.day_date })
      .from(instagram_send_day_counts);
    expect(days).toEqual([{ day: daysBefore(6).toISOString().slice(0, 10) }]);
    // A contact made 400 days ago is never removed by age.
    const contactRows = await database
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.id, contactId));
    expect(contactRows).toEqual([{ id: contactId }]);

    const again = await runAppTableCleanUpJob({ now });
    expect(again.every((report) => report.deletedCount === 0)).toBe(true);
  });

  it('deletes the file links a deleted automation alone names a day before its purge is due, unless a live automation of the account uses the file (WC-47, 6.C.10)', async () => {
    const onlyDueSoon = generatePublicId('upload');
    const shared = generatePublicId('upload');
    const ofYoungDelete = generatePublicId('upload');
    const unrelated = generatePublicId('upload');
    const imageSteps = (uploadIds: string[]) => ({
      messages: uploadIds.map((uploadId) => ({ kind: 'image', upload_id: uploadId })),
    });
    // Deleted 179.5 days ago: its purge is due in half a day, so its links go now.
    await insertAutomation({
      organizationId,
      channelAccountId,
      deleted_at: daysBefore(179.5),
      delete_reason: 'not_needed',
      steps: imageSteps([onlyDueSoon, shared]) as never,
    });
    await insertAutomation({
      organizationId,
      channelAccountId,
      deleted_at: daysBefore(100),
      delete_reason: 'not_needed',
      steps: imageSteps([ofYoungDelete]) as never,
    });
    await insertAutomation({
      organizationId,
      channelAccountId,
      steps: imageSteps([shared]) as never,
    });
    await getOperatorDatabase()
      .insert(instagram_attachments)
      .values(
        [onlyDueSoon, shared, ofYoungDelete, unrelated].map((uploadPublicId) => ({
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          upload_public_id: uploadPublicId,
          attachment_id: `meta-${uploadPublicId}`,
        })),
      );

    await runAppTableCleanUpJob({ now });

    const left = await getOperatorDatabase()
      .select({ uploadPublicId: instagram_attachments.upload_public_id })
      .from(instagram_attachments)
      .where(eq(instagram_attachments.organization_id, organizationId));
    expect(left.map((row) => row.uploadPublicId).sort()).toEqual(
      [shared, ofYoungDelete, unrelated].sort(),
    );
  });
  it('with SCALED_SWEEPS_ENABLED off, still deletes recipients made more than 90 days ago by batch, and still clears expired masked webhook payloads (WC-53, WC-17)', async () => {
    env.SCALED_SWEEPS_ENABLED = false;
    const liveBroadcast = await insertBroadcast({ deletedAt: null });
    const oldRecipient = await insertRecipient({
      broadcastId: liveBroadcast,
      createdAt: daysBefore(91),
    });
    const newRecipient = await insertRecipient({
      broadcastId: liveBroadcast,
      createdAt: daysBefore(89),
    });
    // A done event whose masked payload was kept while the flag was on, its 72 h now over.
    const [accountRow] = await operatorQuery<{ instagram_user_id: string }[]>`
      SELECT instagram_user_id FROM app.instagram_accounts WHERE id = ${instagramAccountId}`;
    const maskedEvent = await insertTestInstagramWebhookEvent({
      organizationId,
      account: { id: instagramAccountId, instagramUserId: accountRow!.instagram_user_id },
      status: 'processed',
    });
    await operatorQuery`
      UPDATE app.instagram_webhook_events
         SET payload = '{"field":"comments","value":{"text":"Price pl…"}}'::jsonb,
             payload_expires_at = now() - interval '1 minute'
       WHERE id = ${maskedEvent.id}`;

    const reports = await runAppTableCleanUpJob({ now });

    expect(reports.map((report) => report.table)).toContain('app.broadcast_recipients');
    // Payloads masked while the flag was on still expire after it is turned off.
    expect(reports.map((report) => report.table)).toContain('app.instagram_webhook_events');
    expect(reports.find((report) => report.table === 'app.broadcast_recipients')).toMatchObject({
      deletedCount: 1,
      stoppedBy: 'done',
    });
    const recipientIds = (
      await getOperatorDatabase()
        .select({ id: broadcast_recipients.id })
        .from(broadcast_recipients)
        .orderBy(asc(broadcast_recipients.id))
    ).map((row) => row.id);
    expect(recipientIds).toEqual([newRecipient]);
    expect(recipientIds).not.toContain(oldRecipient);
    expect(reports.find((report) => report.table === 'app.instagram_webhook_events')).toMatchObject(
      { deletedCount: 1, stoppedBy: 'done' },
    );
    expect(await readTestInstagramWebhookEvent(maskedEvent.id)).toMatchObject({
      status: 'processed',
      payload: null,
      payload_expires_at: null,
    });
  });

  it('removes only the expired rows of the new tables: held echoes after 15 minutes, finished bulk actions 90 days after finishing, decided token checks 90 days after they were asked for (WC-23, AW3, D23)', async () => {
    const minutesBefore = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
    const fingerprint = 'a'.repeat(64);
    const insertEcho = async (receivedAt: Date, providerMessageId: string) => {
      const [row] = await operatorQuery<{ id: number }[]>`
        INSERT INTO app.instagram_unmatched_echoes
          (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint, received_at)
        VALUES (${organizationId}, ${channelAccountId}, ${contactId}, ${providerMessageId}, ${fingerprint}, ${receivedAt})
        RETURNING id::int AS id`;
      return row!.id;
    };
    const oldEcho = await insertEcho(minutesBefore(16), 'mid.old');
    const youngEcho = await insertEcho(minutesBefore(14), 'mid.young');

    const insertBulkAction = async (token: string, finishedAt: Date | null) => {
      const [row] = await operatorQuery<{ id: number }[]>`
        INSERT INTO app.contact_bulk_actions
          (organization_id, channel_account_id, token, action, selection, status, started_at, last_piece_at, finished_at)
        VALUES (${organizationId}, ${channelAccountId}, ${token}, 'pause_automations', '{}'::jsonb,
          ${finishedAt === null ? 'running' : 'done'}, ${daysBefore(200)}, ${daysBefore(200)}, ${finishedAt})
        RETURNING id::int AS id`;
      return row!.id;
    };
    const oldBulkAction = await insertBulkAction('oldaction1', daysBefore(91));
    const youngBulkAction = await insertBulkAction('youngaction1', daysBefore(89));
    const runningBulkAction = await insertBulkAction('runningaction1', null);

    const [account] = await operatorQuery<{ channel_connection_id: number }[]>`
      SELECT channel_connection_id::int AS channel_connection_id FROM app.channel_accounts
       WHERE id = ${channelAccountId}`;
    const insertCheck = async (requestedAt: Date, result: string) => {
      const [row] = await operatorQuery<{ id: number }[]>`
        INSERT INTO app.channel_connection_checks
          (organization_id, channel_connection_id, reason, result, requested_at, checked_at)
        VALUES (${organizationId}, ${account!.channel_connection_id}, 'deauthorize', ${result},
          ${requestedAt}, ${result === 'pending' ? null : requestedAt})
        RETURNING id::int AS id`;
      return row!.id;
    };
    const oldCheck = await insertCheck(daysBefore(91), 'valid');
    const youngCheck = await insertCheck(daysBefore(89), 'invalid');
    const oldPendingCheck = await insertCheck(daysBefore(95), 'pending');

    const reports = await runAppTableCleanUpJob({ now });

    const deletedBy = Object.fromEntries(
      reports.map((report) => [report.table, report.deletedCount]),
    );
    expect(deletedBy).toMatchObject({
      'app.instagram_unmatched_echoes': 1,
      'app.contact_bulk_actions': 1,
      'app.channel_connection_checks': 1,
    });
    const idsLeft = async (table: string) =>
      (
        await operatorQuery.unsafe<{ id: number }[]>(
          `SELECT id::int AS id FROM ${table} WHERE organization_id = $1 ORDER BY id`,
          [organizationId],
        )
      ).map((row) => row.id);
    expect(await idsLeft('app.instagram_unmatched_echoes')).toEqual([youngEcho]);
    expect(await idsLeft('app.instagram_unmatched_echoes')).not.toContain(oldEcho);
    expect(await idsLeft('app.contact_bulk_actions')).toEqual([youngBulkAction, runningBulkAction]);
    expect(await idsLeft('app.contact_bulk_actions')).not.toContain(oldBulkAction);
    // A check still pending is never removed: the paced duty has yet to ask Meta.
    expect(await idsLeft('app.channel_connection_checks')).toEqual([youngCheck, oldPendingCheck]);
    expect(await idsLeft('app.channel_connection_checks')).not.toContain(oldCheck);

    // With RESUME_SWEEPS_ENABLED (and SCALED_SWEEPS_ENABLED) off the clean-up still empties the
    // three tables: rows written while a flag was on expire after it is turned off.
    env.RESUME_SWEEPS_ENABLED = false;
    env.SCALED_SWEEPS_ENABLED = false;
    const off = await runAppTableCleanUpJob({
      now: new Date(now.getTime() + 365 * DAY_MILLISECONDS),
    });
    const offDeletedBy = Object.fromEntries(
      off.map((report) => [report.table, report.deletedCount]),
    );
    expect(offDeletedBy).toMatchObject({
      'app.instagram_unmatched_echoes': 1,
      'app.contact_bulk_actions': 1,
      'app.channel_connection_checks': 1,
    });
    expect(await idsLeft('app.instagram_unmatched_echoes')).toEqual([]);
    expect(await idsLeft('app.contact_bulk_actions')).toEqual([runningBulkAction]);
    // A pending check is still never removed, however old.
    expect(await idsLeft('app.channel_connection_checks')).toEqual([oldPendingCheck]);
  });

  it('deletes each contact export past expires_at — its file first, then its row, whatever its status; keeps an unexpired one, and a row whose file delete failed (feat-audience CE7, WC-7)', async () => {
    const hour = 60 * 60 * 1000;
    const insertExport = async ({
      status,
      expiresAt,
    }: {
      status: 'pending' | 'completed' | 'failed';
      expiresAt: Date;
    }): Promise<{ id: number; s3Key: string }> => {
      const publicId = generatePublicId('contactExport');
      const s3Key = `contact-export/org_test/${publicId}.csv`;
      const [row] = await getOperatorDatabase()
        .insert(contact_exports)
        .values({
          public_id: publicId,
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          selection: { contactPublicIds: null, filter: null },
          status,
          attempt_count: 1,
          s3_key: s3Key,
          expires_at: expiresAt,
          created_at: new Date(expiresAt.getTime() - 24 * hour),
          ...(status === 'completed'
            ? { completed_at: now, file_name: 'contacts-x.csv', row_count: 1, byte_size: 10 }
            : {}),
          ...(status === 'failed' ? { failed_at: now, error_code: 'build_failed' as const } : {}),
        })
        .returning({ id: contact_exports.id });
      return { id: row!.id, s3Key };
    };
    const expiredCompleted = await insertExport({
      status: 'completed',
      expiresAt: new Date(now.getTime() - hour),
    });
    const expiredFailed = await insertExport({
      status: 'failed',
      expiresAt: new Date(now.getTime() - 2 * hour),
    });
    const expiredFileKept = await insertExport({
      status: 'pending',
      expiresAt: new Date(now.getTime() - 3 * hour),
    });
    const unexpired = await insertExport({
      status: 'completed',
      expiresAt: new Date(now.getTime() + hour),
    });
    const objectStorage = createObjectStoragePortMock({
      deleteObject: vi.fn(async (key: string) =>
        key === expiredFileKept.s3Key
          ? { kind: 'failed' as const, circuitOpen: false }
          : { kind: 'deleted' as const },
      ),
    });

    const reports = await runAppTableCleanUpJob({ now, objectStorage });

    const exportReport = reports.find((report) => report.table === 'app.contact_exports');
    expect(exportReport).toMatchObject({ deletedCount: 2, blockedCount: 1 });
    expect(objectStorage.deleteObject.mock.calls.map(([key]) => key).sort()).toEqual(
      [expiredCompleted.s3Key, expiredFailed.s3Key, expiredFileKept.s3Key].sort(),
    );
    const left = await getOperatorDatabase()
      .select({ id: contact_exports.id })
      .from(contact_exports)
      .where(eq(contact_exports.organization_id, organizationId))
      .orderBy(asc(contact_exports.id));
    expect(left.map((row) => row.id)).toEqual([expiredFileKept.id, unexpired.id]);
    // The kept row is still past its time: the gauge says how far behind the clean-up is.
    expect(exportReport?.oldestOverdueSeconds).toBeGreaterThanOrEqual(3 * 60 * 60 - 5);
  });
});
