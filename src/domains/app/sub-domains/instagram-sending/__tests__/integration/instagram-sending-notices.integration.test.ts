import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { seedAllPermissions } from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { readNotificationEmails } from '@/tests/helpers/notification-email.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import {
  type InstagramTeamFixture,
  createInstagramTeam,
} from '@/domains/app/sub-domains/instagram-account/__tests__/factories/instagram-account.factory.js';
import { insertChannelAccount } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { runInstagramOwnerProblemEmailJob } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-owner-problem-email.processor.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MINUTE = 60 * 1000;

/**
 * The app's notices against Postgres (feat-instagram-dm-sending WC-57, UN1, ROUTE row R53 —
 * AC-10.6, AC-14.8, AC-14.9): the owners' problem emails once per kind and account in 6 hours (a
 * stop that ended before its email was due sends none), and the two app reads notify's weekly
 * summary and grouped note take. The month's 80 % and 100 % notices are gone
 * (change-flowdm-no-limits IS4, NT3): the month is counted, never limited.
 */
describe('Instagram sending notices (R53)', () => {
  let app: FastifyInstance;
  let team: InstagramTeamFixture;

  // The weekly summary's month count reads calendar-month count rows; the billing-period count has
  // its own tests (fix-dm-engine-hardening R4).
  const billingPeriodCounters = env.BILLING_PERIOD_COUNTERS_ENABLED;

  beforeAll(async () => {
    env.BILLING_PERIOD_COUNTERS_ENABLED = false;
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
    env.BILLING_PERIOD_COUNTERS_ENABLED = billingPeriodCounters;
  });

  beforeEach(async () => {
    await cleanupDatabase();
    await seedAllPermissions();
    team = await createInstagramTeam();
  });

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: team.organization.public_id });

  async function inboxOf(type: string) {
    return (await readNotificationEmails({ type })).map((email) => {
      const parts = email.dedupeKey.split(':');
      return {
        user_id: email.userId,
        percent: Number(parts.at(-2)),
        problem: parts.at(-3),
        channel_account_id: parts.at(-4),
      };
    });
  }

  const editorIds = () => [team.owner.id, team.editor.id];

  it('owner problem emails: a block is told once to Owner, Admin and Editor; a long stop only after an hour and never after it ended (AC-10.6)', async () => {
    const blocked = await insertChannelAccount({
      organizationId: team.organization.id,
      providerAccountId: '17841499000000102',
      displayName: '@acme.blocked',
    });
    const slow = await insertChannelAccount({
      organizationId: team.organization.id,
      providerAccountId: '17841499000000103',
    });
    const short = await insertChannelAccount({
      organizationId: team.organization.id,
      providerAccountId: '17841499000000104',
    });
    const now = new Date();
    const at = (minutesAgo: number) => new Date(now.getTime() - minutesAgo * MINUTE).toISOString();
    await operatorQuery`
      INSERT INTO app.instagram_send_stops (organization_id, channel_account_id, lane, reason, started_at)
      VALUES (${team.organization.id}, ${blocked.id}, 'slow', 'blocked', ${at(1)}),
             (${team.organization.id}, ${blocked.id}, 'reply', 'blocked', ${at(1)}),
             (${team.organization.id}, ${slow.id}, 'slow', 'too_fast', ${at(30)})`;
    await operatorQuery`
      INSERT INTO app.instagram_send_stops
        (organization_id, channel_account_id, lane, reason, started_at, ended_at, ended_by)
      VALUES (${team.organization.id}, ${short.id}, 'slow', 'too_fast', ${at(70)}, ${at(65)}, 'time')`;

    await runInstagramOwnerProblemEmailJob({ now });
    const rows = await inboxOf('automation.stopped');
    expect(rows.every((row) => row.problem === 'blocked')).toBe(true);
    expect(rows.map((row) => row.user_id)).toEqual(expect.arrayContaining(editorIds()));
    expect(rows.map((row) => row.user_id)).not.toContain(team.viewer.id);
    const told = rows.length;

    // The next minute: nothing again for the block; a second block within 6 hours adds nothing.
    await operatorQuery`
      INSERT INTO app.instagram_send_stops (organization_id, channel_account_id, lane, reason, started_at)
      VALUES (${team.organization.id}, ${blocked.id}, 'fast', 'blocked', ${at(0)})`;
    await runInstagramOwnerProblemEmailJob({ now: new Date(now.getTime() + MINUTE) });
    expect(await inboxOf('automation.stopped')).toHaveLength(told);

    // 31 minutes on, the too-fast stop has lasted an hour: told as a long stop.
    await runInstagramOwnerProblemEmailJob({ now: new Date(now.getTime() + 31 * MINUTE) });
    const later = await inboxOf('automation.stopped');
    expect(later.filter((row) => row.problem === 'long_stop')).toHaveLength(told);
    expect(later.filter((row) => row.channel_account_id === short.public_id)).toHaveLength(0);
  });

  it('the weekly summary and the grouped note read the app through its services (UN1)', async () => {
    const account = await insertInstagramAccount({ organizationId: team.organization.id });
    const now = new Date();
    const since = new Date(now.getTime() - 60 * MINUTE);
    const inWindow = new Date(now.getTime() - 10 * MINUTE);
    await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      first_seen_at: inWindow,
      email: 'a@example.com',
      email_collected_at: inWindow,
    });
    await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      first_seen_at: inWindow,
      phone: '+15550000001',
      phone_collected_at: inWindow,
    });
    await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      first_seen_at: inWindow,
      email: 'c@example.com',
      email_collected_at: inWindow,
      phone: '+15550000002',
      phone_collected_at: inWindow,
    });
    // Before the window: not counted.
    await insertContact({
      organizationId: team.organization.id,
      instagramAccountId: account.id,
      first_seen_at: new Date(now.getTime() - 3 * 60 * MINUTE),
      email: 'old@example.com',
      email_collected_at: new Date(now.getTime() - 2 * 60 * MINUTE),
    });
    const [channelAccount] = await operatorQuery<{ public_id: string }[]>`
      SELECT public_id FROM app.channel_accounts WHERE id = ${account.channel_account_id}`;

    const counted = await app.appDomain.contactService.countContactsWithDetailsLeft({
      scope: scope(),
      channelAccountPublicId: channelAccount!.public_id,
      since,
      until: now,
    });
    expect(counted).toMatchObject({ count: 3 });

    const week = await app.appDomain.channelAccountService.readWeeklySummary({
      scope: scope(),
      since: new Date(now.getTime() - 7 * 24 * 60 * MINUTE),
      until: new Date(now.getTime() + MINUTE),
    });
    expect(week.accounts).toHaveLength(1);
    expect(week.accounts[0]).toMatchObject({
      channelAccountPublicId: channelAccount!.public_id,
      runsStarted: 0,
      newContacts: 4,
      emailsCollected: 3,
      phonesCollected: 2,
      tappedPercent: 0,
      topAutomationName: null,
    });
    expect(week.monthUsed).toBe(0);
  });
});
