import { faker } from '@faker-js/faker';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import type { Logger } from 'pino';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { groupScanRowsByOrganization } from '@/infrastructure/queue/worker-runtime/worker-organization-group.util.js';
import { PROFILES } from '@/scripts/seed/bulk-config.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import { createSeedRegistry } from '@/scripts/seed/seed-registry.js';
import { appSeedModule } from '@/domains/app/seed/index.js';
import { channelConnectionSeedContribution } from '@/domains/app/sub-domains/channel-connection/seed/index.js';
import { channelAccountSweepLoadSeedContribution } from '@/domains/app/sub-domains/channel-account/seed/index.js';
import { instagramAccountSweepLoadSeedContribution } from '@/domains/app/sub-domains/instagram-account/seed/index.js';
import { contactSweepLoadSeedContribution } from '@/domains/app/sub-domains/contact/seed/index.js';
import { automationSweepLoadSeedContribution } from '@/domains/app/sub-domains/automation/seed/index.js';
import { composeContributions } from '@/scripts/seed/seed-contract.js';
import { AUTOMATION_RUN_WAIT_MAX_MILLISECONDS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { BroadcastRecipientRepository } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.repository.js';
import { InstagramMediaRepository } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { InstagramWebhookEventRepository } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/instagram-webhook-event.repository.js';
import { INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorPool, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

vi.setConfig({ testTimeout: 180_000, hookTimeout: 300_000 });

/**
 * The query plans behind fix-dm-engine-hardening R21 (A6 and the R13–R19 build risks), against the
 * test database with representative rows: 200 organizations carrying the sweep load set of the
 * bulk seed (6,000 Instagram accounts, a watched post each, 18,000 contacts with a waiting run each
 * — the rows `pnpm load:sweeps` seeds at ten thousand), one organization's demo broadcast, and a
 * busy account's waiting messages over four daily parts. Every statement planned is the
 * repository's own, captured as the driver sends it inside a rolled-back transaction, then planned
 * with `EXPLAIN (ANALYZE, FORMAT JSON)` in another rolled-back one — the planner's free choice after
 * `ANALYZE`, except D57's, where the parts are tiny and plan methods are switched off only to show an
 * index is usable on each.
 *
 * 1. A6 — the 7-day expiry's due listing reads `waiting_since_at` through
 *    `idx_automation_runs_waiting_since` on every part of `app.automation_runs`.
 * 2. D60 — the per-conversation webhook claim walks the account's waiting messages through the
 *    pending index and probes each row's conversation through
 *    `idx_instagram_webhook_events_waiting_conversation`: no part holding rows is read whole.
 * 3. D57 — a recipient lookup without the split key probes every part of
 *    `app.broadcast_recipients`, each through an index.
 * 4. D53 — the sweep's due-account listing and claim at 6,000 due accounts, through
 *    `idx_instagram_accounts_next_comment_check` and the row key, with their times.
 */

/** One statement as the driver sent it. */
interface SentStatement {
  query: string;
  parameters: unknown[];
}

/** One node of an `EXPLAIN (FORMAT JSON)` plan, with the fields these tests read. */
interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  Filter?: string;
  'Actual Loops'?: number;
  Plans?: PlanNode[];
}

/** A planned statement: its nodes, flattened, and its execution time. */
interface PlannedStatement {
  nodes: PlanNode[];
  executionMilliseconds: number;
}

const ORGANIZATION_COUNT = 200;
const SWEEP_ACCOUNT_COUNT = 6000;

function flattenPlan(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap((child) => flattenPlan(child))];
}

/** The statements `call` sends, run in a transaction that is rolled back. */
async function captureStatements(
  call: (database: RequestScopedPostgresDatabase) => Promise<unknown>,
): Promise<SentStatement[]> {
  const client = await getOperatorPool().connect();
  const statements: SentStatement[] = [];
  try {
    await client.query('BEGIN');
    const capturing = drizzle({
      client: client as unknown as pg.Pool,
      logger: { logQuery: (query, parameters) => statements.push({ query, parameters }) },
    });
    await call(capturing as unknown as RequestScopedPostgresDatabase);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  return statements;
}

/** The statement's executed plan, in a transaction that is rolled back (a claim changes nothing). */
async function planStatement({
  statement,
  disabledPlanMethods = [],
}: {
  statement: SentStatement;
  /**
   * Only to prove an index is USABLE on parts the planner would read whole because they are tiny
   * here (`enable_seqscan`, `enable_bitmapscan` set off for the one statement).
   */
  disabledPlanMethods?: readonly ('enable_seqscan' | 'enable_bitmapscan')[];
}): Promise<PlannedStatement> {
  const client = await getOperatorPool().connect();
  try {
    await client.query('BEGIN');
    for (const method of disabledPlanMethods) await client.query(`SET LOCAL ${method} = off`);
    const { rows } = await client.query<{
      'QUERY PLAN': [{ Plan: PlanNode; 'Execution Time': number }];
    }>(`EXPLAIN (ANALYZE, FORMAT JSON) ${statement.query}`, statement.parameters);
    const [explained] = rows[0]?.['QUERY PLAN'] ?? [];
    if (explained === undefined) throw new Error('EXPLAIN returned no plan');
    return {
      nodes: flattenPlan(explained.Plan),
      executionMilliseconds: explained['Execution Time'],
    };
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** The names of a partitioned table's parts, or of a partitioned index's per-part indexes. */
async function partsOf(parentName: string): Promise<string[]> {
  const rows = await operatorQuery<Array<{ relname: string }>>`
    SELECT child.relname
      FROM pg_inherits
      JOIN pg_class AS child ON child.oid = pg_inherits.inhrelid
     WHERE pg_inherits.inhparent = ${parentName}::regclass
     ORDER BY child.relname`;
  return rows.map((row) => row.relname);
}

/** The plan's nodes that read one of `parts`. */
function scansOf({ plan, parts }: { plan: PlannedStatement; parts: string[] }): PlanNode[] {
  return plan.nodes.filter(
    (node) => node['Relation Name'] !== undefined && parts.includes(node['Relation Name']),
  );
}

/** A seed context over `organizations` with the sweep load set sized `sweepLoadAccounts`. */
function seedContext({
  organizations,
  sweepLoadAccounts,
}: {
  organizations: readonly SeededOrg[];
  sweepLoadAccounts: number;
}): SeedContext {
  const registry = createSeedRegistry();
  for (const organization of organizations) registry.addOrganization(organization);
  return {
    counts: { ...PROFILES.demo, sweepLoadAccounts },
    faker,
    registry,
    logger: { info: vi.fn(), warn: vi.fn() } as unknown as Logger,
  };
}

/** Only the connections and the sweep load set — the demo rows of 200 organizations are not needed. */
const sweepLoadOnly = composeContributions(
  channelConnectionSeedContribution,
  channelAccountSweepLoadSeedContribution,
  instagramAccountSweepLoadSeedContribution,
  contactSweepLoadSeedContribution,
  automationSweepLoadSeedContribution,
);

describe('app query plans (database)', () => {
  let organizations: SeededOrg[];

  beforeAll(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organizations = [];
    for (let index = 0; index < ORGANIZATION_COUNT; index += 1) {
      const organization = await createTestOrganization({ ownerUserId: owner.id });
      organizations.push({
        id: organization.id,
        public_id: organization.public_id,
        ownerUserId: owner.id,
      });
    }
    // The first organization's demo rows (a finished broadcast with its recipients, for D57), then
    // the sweep load set over all of them: 30 accounts an organization.
    await appSeedModule.seedBulk(
      seedContext({ organizations: organizations.slice(0, 1), sweepLoadAccounts: 0 }),
    );
    await sweepLoadOnly.seedBulk(
      seedContext({ organizations, sweepLoadAccounts: SWEEP_ACCOUNT_COUNT }),
    );
    for (const table of [
      'app.automation_runs',
      'app.instagram_accounts',
      'app.channel_accounts',
      'app.instagram_media',
      'app.broadcast_recipients',
      'tenancy.organizations',
    ]) {
      await operatorQuery.unsafe(`ANALYZE ${table}`);
    }
  });

  it('A6: the 7-day expiry reads waiting runs through the waiting_since index on every part', async () => {
    const [listing] = await captureStatements((database) =>
      new AutomationRunRepository(database).listWaitExpiryDue({
        after: null,
        limit: 500,
        waitLimitMilliseconds: AUTOMATION_RUN_WAIT_MAX_MILLISECONDS,
      }),
    );
    if (listing === undefined) throw new Error('the listing sent no statement');
    // Fresh statistics on every part right before the plan is read (P-D9): under a loaded parallel
    // run, autovacuum can rewrite a part's counts between the setup's `ANALYZE` and this plan, and
    // the planner then read that part whole. `ANALYZE` on the partitioned parent recurses into every
    // part, so the plan below is chosen from the rows the setup wrote — the assertion stays strict.
    await operatorQuery.unsafe('ANALYZE app.automation_runs');
    const plan = await planStatement({ statement: listing });
    const parts = await partsOf('app.automation_runs');
    const waitingSinceIndexes = await partsOf('app.idx_automation_runs_waiting_since');
    const scans = scansOf({ plan, parts });

    // The wait start is read in order from the partial index on every part (a Merge Append under
    // the LIMIT) — no part is read whole — and the deadline (`waiting_since_at <= now() - 7 days`)
    // is the scan's index bound, so a round with few runs due stops at the first one not yet due
    // (R21 found it written as a filter, `waiting_since_at + 7 days <= now()`, that read every
    // waiting run's index entry; D61).
    // A part the planner can read in one page may be read whole — that costs nothing and is the
    // cheaper plan for a handful of rows, so a loaded run picks it at random; every part that
    // holds waiting runs across more than one page goes through the index (the R21 failure mode
    // only shows on parts big enough to matter).
    const filledParts = (
      await operatorQuery<Array<{ part: string }>>`
        SELECT DISTINCT runs.tableoid::regclass::text AS part
          FROM app.automation_runs runs
          JOIN pg_class part_class ON part_class.oid = runs.tableoid
         WHERE runs.status = 'waiting' AND part_class.relpages > 1`
    ).map((row) => row.part.replace(/^app\./, ''));
    expect(parts.length).toBeGreaterThanOrEqual(2);
    // At least one part must be big enough to prove the index path.
    expect(filledParts.length).toBeGreaterThan(0);
    expect(new Set(scans.map((node) => node['Relation Name']))).toEqual(new Set(parts));
    for (const scan of scans.filter((node) => filledParts.includes(node['Relation Name'] ?? ''))) {
      expect(scan['Node Type']).toBe('Index Scan');
      expect(waitingSinceIndexes).toContain(scan['Index Name']);
      expect(scan['Index Cond'] ?? '').toContain('waiting_since_at');
    }
  });

  it('D60: the per-conversation claim walks the waiting messages by index, never a whole part', async () => {
    const [organization] = organizations as [SeededOrg];
    const [account] = await operatorQuery<
      Array<{ channel_account_id: string; instagram_user_id: string }>
    >`SELECT channel_account_id, instagram_user_id FROM app.instagram_accounts
       WHERE organization_id = ${organization.id} ORDER BY id LIMIT 1`;
    if (account === undefined) throw new Error('no seeded account');
    // A busy account: 3,000 waiting messages from 300 people over the three whole UTC days before
    // today (three full daily parts — anchored to the day's start, so no part holds only a few of
    // them at any time of day), the oldest conversation's head leased — the walk has to look past it.
    await operatorQuery`
      INSERT INTO app.instagram_webhook_events
        (public_id, organization_id, channel_account_id, instagram_user_id,
         contact_instagram_user_id, event_kind, event_key, status, attempt_count,
         last_attempted_at, payload, created_at, updated_at)
      SELECT 'iwe_' || lpad(n::text, 21, '0'), ${organization.id}, ${account.channel_account_id},
             ${account.instagram_user_id}, '3' || lpad((n % 300)::text, 15, '0'), 'message',
             'message:m_plan_' || n, 'received', CASE WHEN n = 0 THEN 1 ELSE 0 END,
             CASE WHEN n = 0 THEN now() ELSE NULL END,
             jsonb_build_object('message', jsonb_build_object('mid', 'm_plan_' || n)),
             date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '3 days' + n * interval '80 seconds',
             date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' - interval '3 days' + n * interval '80 seconds'
        FROM generate_series(0, 2999) AS n`;
    await operatorQuery.unsafe('ANALYZE app.instagram_webhook_events');
    const [claim] = await captureStatements((database) =>
      new InstagramWebhookEventRepository(database).claimOldestWaitingEvent({
        organizationId: organization.id,
        channelAccountId: Number(account.channel_account_id),
        intakeGroup: 'messages',
        claimOrder: 'conversation_head',
        maxProcessingAttempts: 5,
        claimLeaseMinutes: 5,
        retryAfterMinutes: 60,
      }),
    );
    if (claim === undefined) throw new Error('the claim sent no statement');
    const plan = await planStatement({ statement: claim });
    // The parts this test's own rows fill: an earlier test's few rows from now() sit in today's
    // part, where a sequential scan is the planner's right answer for so small a part.
    const filledParts = (
      await operatorQuery<Array<{ part: string }>>`
        SELECT DISTINCT tableoid::regclass::text AS part FROM app.instagram_webhook_events
         WHERE event_key LIKE 'message:m_plan_%'`
    ).map((row) => row.part.replace(/^app\./, ''));
    const conversationIndexes = await partsOf(
      'app.idx_instagram_webhook_events_waiting_conversation',
    );
    const pendingIndexes = await partsOf('app.idx_instagram_webhook_events_pending');
    const scans = scansOf({ plan, parts: filledParts });
    const walk = scans.filter((node) => pendingIndexes.includes(node['Index Name'] ?? ''));
    const probes = scans.filter((node) => conversationIndexes.includes(node['Index Name'] ?? ''));
    const probeCount = Math.max(0, ...probes.map((node) => node['Actual Loops'] ?? 0));

    expect(filledParts.length).toBeGreaterThanOrEqual(3);
    // The walk goes one day window at a time, oldest first, and stops at the first window with a
    // free head (D61) — every scan is an index scan, never a whole part.
    expect(walk.length + probes.length).toBeGreaterThan(0);
    for (const node of [...walk, ...probes]) expect(node['Node Type']).toBe('Index Scan');
    // As A6: every scan of a part holding rows is an index scan — not only the walk's and the
    // probes' (a Seq Scan names no index, so the two lists above would never see one).
    for (const scan of scans) {
      expect(scan['Node Type'], scan['Relation Name']).toMatch(/^Index (Only )?Scan$/);
    }
    // R21 found the single walk merging every day part: a part whose rows all have an older row of
    // their person elsewhere was walked to its end — about 1,800 probes of these 3,000 for one
    // claim. Windowed, the claim probes only the rows before the first free head: a handful here
    // (the oldest conversation's head leased, the next row free).
    expect(probeCount).toBeLessThanOrEqual(10);
  });

  it('D57: a recipient lookup without the split key probes every part, each through an index', async () => {
    const [recipient] = await operatorQuery<
      Array<{ organization_id: string; broadcast_id: string; contact_id: string }>
    >`SELECT organization_id, broadcast_id, contact_id FROM app.broadcast_recipients LIMIT 1`;
    if (recipient === undefined) throw new Error('the seed wrote no recipient');
    const key = {
      organizationId: Number(recipient.organization_id),
      broadcastId: Number(recipient.broadcast_id),
      contactId: Number(recipient.contact_id),
    };
    const statements = await captureStatements(async (database) => {
      const repository = new BroadcastRecipientRepository(database);
      await repository.find(key);
      await repository.hasWaitingRecipient({
        organizationId: key.organizationId,
        contactId: key.contactId,
      });
    });
    const parts = await partsOf('app.broadcast_recipients');

    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      // The parts are tiny here, so the planner would read them whole; with sequential and bitmap
      // scans off it shows an index is there to probe on every part.
      const plan = await planStatement({
        statement,
        disabledPlanMethods: ['enable_seqscan', 'enable_bitmapscan'],
      });
      const scans = scansOf({ plan, parts });
      // No split key in the lookup, so no part is pruned: every part is planned (about 23 a quarter).
      expect(new Set(scans.map((node) => node['Relation Name']))).toEqual(new Set(parts));
      for (const scan of scans) expect(scan['Node Type']).toBe('Index Scan');
    }
  });

  it('D53: the sweep lists and claims 6,000 due accounts through its due-date index', async () => {
    await operatorQuery`
      UPDATE app.instagram_accounts SET next_comment_check_at = now() - interval '1 minute'`;
    await operatorQuery.unsafe('ANALYZE app.instagram_accounts');
    const [listing] = await captureStatements((database) =>
      new InstagramMediaRepository(database).listCommentChecksDue({ after: null, limit: 500 }),
    );
    if (listing === undefined) throw new Error('the listing sent no statement');
    const listingPlan = await planStatement({ statement: listing });
    const listingScan = listingPlan.nodes.find(
      (node) => node['Relation Name'] === 'instagram_accounts',
    );

    expect(listingScan?.['Node Type']).toBe('Index Scan');
    expect(listingScan?.['Index Name']).toBe('idx_instagram_accounts_next_comment_check');
    expect(listingPlan.executionMilliseconds).toBeLessThan(1000);

    const [organization] = organizations as [SeededOrg];
    const accounts = await operatorQuery<Array<{ id: string }>>`
      SELECT id FROM app.instagram_accounts WHERE organization_id = ${organization.id}
       ORDER BY id`;
    const [claim] = await captureStatements((database) =>
      new InstagramMediaRepository(database).claimCommentChecks({
        organizationId: organization.id,
        accountIds: accounts.map((account) => Number(account.id)),
        cadenceMinutes: INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES,
      }),
    );
    if (claim === undefined) throw new Error('the claim sent no statement');
    const claimPlan = await planStatement({ statement: claim });

    expect(
      claimPlan.nodes.filter(
        (node) =>
          node['Relation Name'] === 'instagram_accounts' && node['Node Type'] === 'Seq Scan',
      ),
    ).toEqual([]);
    expect(claimPlan.executionMilliseconds).toBeLessThan(1000);

    // The whole round's database side, as the duty pages it: every due account listed and claimed,
    // one claim per organization a piece.
    const startedAt = performance.now();
    let after: { dueAt: Date; id: number } | null = null;
    let claimedCount = 0;
    const client = await getOperatorPool().connect();
    try {
      await client.query('BEGIN');
      const repository = new InstagramMediaRepository(
        drizzle({
          client: client as unknown as pg.Pool,
        }) as unknown as RequestScopedPostgresDatabase,
      );
      for (;;) {
        const rows = await repository.listCommentChecksDue({ after, limit: 500 });
        const groups = groupScanRowsByOrganization(
          rows.map((row) => ({
            organizationId: row.organizationId,
            organizationPublicId: row.organizationPublicId,
            rowId: row.id,
          })),
        );
        for (const group of groups.values()) {
          const claimed = await repository.claimCommentChecks({
            organizationId: group.organizationId,
            accountIds: group.rowIds,
            cadenceMinutes: INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES,
          });
          claimedCount += claimed.length;
        }
        const last = rows.at(-1);
        if (rows.length < 500 || last === undefined) break;
        after = { dueAt: last.dueAt, id: last.id };
      }
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    const roundMilliseconds = performance.now() - startedAt;

    // The sweep load accounts, and the first organization's demo account beside them.
    expect(claimedCount).toBeGreaterThanOrEqual(SWEEP_ACCOUNT_COUNT);
    // Well inside the repair duty's 40 s budget (D53: two 500-row pieces failed under load).
    expect(roundMilliseconds).toBeLessThan(20_000);
  });
});
