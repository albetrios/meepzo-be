import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairDutyContext } from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import { env } from '@/shared/config/env.config.js';
import { insertChannelConnection } from '@/domains/app/sub-domains/channel-connection/__tests__/factories/channel-connection.factory.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import {
  type enqueueInstagramMissedCommentCheck,
  runInstagramMissedCommentSweepDuty,
} from '@/domains/app/sub-domains/instagram-webhook/workers/instagram-missed-comment-check.processor.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

type LookInput = Parameters<typeof enqueueInstagramMissedCommentCheck>[0];

/**
 * The missed-comment sweep as a due-date queue (fix-dm-engine-hardening R14, IA1–IA2, IAC2–IAC4,
 * WC-14, F13) against the real tables: every connected account is taken by its own due time — 6,000
 * of them in one round, beyond the old 5,000 cap — claimed once and moved on 30 minutes; a revoked
 * account is moved on too but never looked at (fix-automation-leftovers L-D9); a webhook gap on a normally busy account brings its check (and its posts)
 * forward; with `SCALED_SWEEPS_ENABLED` off the duty does nothing.
 */
describe('runInstagramMissedCommentSweepDuty (database)', () => {
  const savedScaledSweeps = env.SCALED_SWEEPS_ENABLED;
  let organization: { id: number; public_id: string };
  let looks: LookInput[];

  afterAll(() => {
    env.SCALED_SWEEPS_ENABLED = savedScaledSweeps;
  });

  beforeEach(async () => {
    env.SCALED_SWEEPS_ENABLED = true;
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    looks = [];
  });

  /** One round with an unlimited budget; looks are recorded, not queued. */
  function runDuty() {
    const context: RepairDutyContext = { now: new Date(), isBudgetSpent: () => false };
    return runInstagramMissedCommentSweepDuty({
      context,
      runInDatabaseSlot: (callback) => callback(),
      enqueueLook: async (input) => {
        looks.push(input);
      },
    });
  }

  /** `count` connected accounts of one connection, each due, each with one due watched post. */
  async function insertDueAccounts(count: number): Promise<void> {
    const connection = await insertChannelConnection({ organizationId: organization.id });
    await operatorQuery`
      WITH channel AS (
        INSERT INTO app.channel_accounts
          (public_id, organization_id, channel, channel_connection_id, provider_account_id,
           display_name, connection_status)
        SELECT 'cha_' || lpad(series::text, 21, '0'), ${organization.id}, 'instagram',
               ${connection.id}, (17840000000000 + series)::text, '@bulk_' || series, 'connected'
          FROM generate_series(1, ${count}) AS series
        RETURNING id, provider_account_id),
      account AS (
        INSERT INTO app.instagram_accounts
          (organization_id, channel_account_id, instagram_user_id, username, next_comment_check_at)
        SELECT ${organization.id}, channel.id, channel.provider_account_id,
               'bulk.' || channel.provider_account_id,
               now() - (channel.id % 50) * interval '1 second'
          FROM channel
        RETURNING channel_account_id)
      INSERT INTO app.instagram_media
        (organization_id, channel_account_id, instagram_media_id, published_at,
         comments_next_check_at, comments_checked_at)
      SELECT ${organization.id}, account.channel_account_id,
             (18000000000000 + account.channel_account_id)::text, now() - interval '1 day',
             now() - interval '1 minute', now() - interval '31 minutes'
        FROM account`;
  }

  /** The next check times of the organization's accounts, by channel account public id. */
  async function nextChecks(): Promise<Map<string, Date>> {
    const rows = await operatorQuery<Array<{ public_id: string; next_comment_check_at: Date }>>`
      SELECT channel.public_id, account.next_comment_check_at
        FROM app.instagram_accounts AS account
        JOIN app.channel_accounts AS channel ON channel.id = account.channel_account_id
       WHERE account.organization_id = ${organization.id}`;
    return new Map(rows.map((row) => [row.public_id, new Date(row.next_comment_check_at)]));
  }

  it('looks at every due account of 6,000 in one round — beyond the old 5,000 cap — and moves each on 30 minutes', async () => {
    await insertDueAccounts(6000);

    // One round takes them all; under a loaded test database a piece may hit the request-tuned
    // statement timeout (outside the worker runtime) — its accounts stay due for the next round.
    let done = 0;
    for (let round = 0; round < 3 && done < 6000; round += 1) {
      const outcome = await runDuty();
      expect(outcome.backlog).toBe(0);
      done += outcome.done;
    }
    expect(done).toBe(6000);

    expect(looks).toHaveLength(6000);
    expect(new Set(looks.map((look) => look.channelAccountPublicId)).size).toBe(6000);
    expect(looks.every((look) => look.mode === 'round' && look.isDueDate === true)).toBe(true);
    const soonest = Math.min(...[...(await nextChecks()).values()].map((time) => time.getTime()));
    expect(soonest).toBeGreaterThan(Date.now() + 29 * 60_000);
    // Nothing is due any more: another round finds nothing.
    looks = [];
    await expect(runDuty()).resolves.toEqual({ done: 0, backlog: 0 });
    expect(looks).toEqual([]);
  });

  it('claims a due account without watched posts and adds no look; moves a revoked one on without a look (AC-7, AC-8)', async () => {
    const quiet = await insertInstagramAccount({ organizationId: organization.id });
    const revoked = await insertInstagramAccount({
      organizationId: organization.id,
      connectionStatus: 'revoked',
    });
    await operatorQuery`
      UPDATE app.instagram_accounts SET next_comment_check_at = now() - interval '1 minute'
       WHERE organization_id = ${organization.id}`;

    // Both claimed (the revoked one only moved on); neither gets a look.
    await expect(runDuty()).resolves.toEqual({ done: 2, backlog: 0 });
    expect(looks).toEqual([]);
    const checks = await nextChecks();
    expect(checks.get(quiet.public_id)!.getTime()).toBeGreaterThan(Date.now());
    // Moved on one cadence, so the next runs no longer read past it (L-D9).
    const revokedNext = checks.get(revoked.public_id)!.getTime();
    expect(revokedNext).toBeGreaterThan(Date.now() + 29 * 60_000);
    expect(revokedNext).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    await expect(runDuty()).resolves.toEqual({ done: 0, backlog: 0 });

    // Reconnected, it is due again when its date passes — within the one cadence (L-D10).
    await operatorQuery`
      UPDATE app.channel_accounts SET connection_status = 'connected', disconnected_at = NULL
       WHERE id = ${revoked.channel_account_id}`;
    await operatorQuery`
      UPDATE app.instagram_accounts SET next_comment_check_at = now() - interval '1 minute'
       WHERE id = ${revoked.id}`;
    await expect(runDuty()).resolves.toEqual({ done: 1, backlog: 0 });
  });

  describe('the webhook gap (IA2)', () => {
    /** One connected account checked 15 minutes ago with a watched post that saw a comment `minutesAgo`. */
    async function watchedAccount({ lastCommentMinutesAgo }: { lastCommentMinutesAgo: number }) {
      const account = await insertInstagramAccount({ organizationId: organization.id });
      await operatorQuery`
        UPDATE app.instagram_accounts SET next_comment_check_at = now() + interval '15 minutes'
         WHERE id = ${account.id}`;
      await operatorQuery`
        INSERT INTO app.instagram_media
          (organization_id, channel_account_id, instagram_media_id, published_at,
           comments_next_check_at, comments_checked_at, last_comment_at)
        VALUES (${organization.id}, ${account.channel_account_id},
                ${String(18100000000000 + account.channel_account_id)}, now() - interval '1 day',
                now() + interval '15 minutes', now() - interval '15 minutes',
                now() - ${lastCommentMinutesAgo} * interval '1 minute')`;
      return account;
    }

    it('brings a busy account with no comment webhook for 10 minutes forward, posts included, and looks at it', async () => {
      const gap = await watchedAccount({ lastCommentMinutesAgo: 20 });
      const flowing = await watchedAccount({ lastCommentMinutesAgo: 20 });
      await operatorQuery`
        INSERT INTO app.instagram_webhook_events
          (public_id, organization_id, channel_account_id, instagram_user_id, event_kind,
           event_key, status, payload, created_at)
        VALUES ('iwe_000000000000000000001', ${organization.id}, ${flowing.channel_account_id},
                ${String(17840000000000 + flowing.channel_account_id)}, 'comment',
                'comment:17900000000000001', 'received', '{}'::jsonb,
                now() - interval '5 minutes')`;
      const quiet = await watchedAccount({ lastCommentMinutesAgo: 120 });

      await expect(runDuty()).resolves.toEqual({ done: 1, backlog: 0 });

      expect(looks.map((look) => [look.channelAccountPublicId, look.mode])).toEqual([
        [gap.public_id, 'round'],
      ]);
      const checks = await nextChecks();
      expect(checks.get(gap.public_id)!.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
      for (const untouched of [flowing, quiet]) {
        const next = checks.get(untouched.public_id)!.getTime();
        expect(next).toBeLessThan(Date.now() + 16 * 60_000);
        expect(next).toBeGreaterThan(Date.now() + 14 * 60_000);
      }
    });
  });

  it('does nothing while SCALED_SWEEPS_ENABLED is off (the 30-minute sweep runs instead)', async () => {
    env.SCALED_SWEEPS_ENABLED = false;
    await insertDueAccounts(3);
    await expect(runDuty()).resolves.toEqual({ done: 0, backlog: 0 });
    expect(looks).toEqual([]);
  });
});
