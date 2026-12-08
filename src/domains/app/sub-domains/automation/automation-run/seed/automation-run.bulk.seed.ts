/**
 * Automation-run bulk seeder — gives every demo team organization's automations a few runs for its
 * contacts (`app.automation_runs`), each with its status history (`app.automation_run_events`), the
 * comment logs of the comment runs (`app.automation_comment_logs`) and the open-run key of each open
 * run (`app.automation_run_open_keys`) — feat-instagram-dm-sending routes-final § 4.B.3 (AUC9,
 * AUC14, AUC15): a run in every status, a once key per way to start, picked versions, an answered
 * comment, a skipped public reply and a failed step.
 *
 * Idempotency: count-and-resume — an organization that already has a run is skipped, so a re-run
 * writes nothing twice. No reference data: runs are tenant rows only.
 */
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { getRequestDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { automation_runs } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { automation_run_events } from '@/domains/app/sub-domains/automation/automation-run/automation-run-event.schema.js';
import { automation_comment_logs } from '@/domains/app/sub-domains/automation/automation-run/automation-comment-log.schema.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  MILLISECONDS_PER_DAY,
  MILLISECONDS_PER_HOUR,
  MILLISECONDS_PER_MINUTE,
} from '@/shared/constants/ttl.constants.js';
import type { SeedContext, SeededOrg } from '@/scripts/seed/seed-contract.js';
import { splitIntoSeedBatches } from '@/scripts/seed/helpers.js';
import { SWEEP_LOAD_AUTOMATION_NAME } from '@/domains/app/sub-domains/automation/seed/automation.bulk.seed.js';
import {
  listSweepLoadContacts,
  SWEEP_LOAD_CONTACTS_PER_ACCOUNT,
} from '@/domains/app/sub-domains/contact/seed/contact.bulk.seed.js';
import { AUTOMATION_RUN_WAIT_MAX_MILLISECONDS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';

/** A seeded run before the ids every row shares. */
type SeededRunShape = Omit<
  typeof automation_runs.$inferInsert,
  'public_id' | 'organization_id' | 'automation_id' | 'contact_id'
>;

/** A digits-only Instagram id for a seeded comment or post, unique per organization and slot. */
function seededInstagramId({
  organizationId,
  slot,
}: {
  organizationId: number;
  slot: number;
}): string {
  return `6${String(organizationId).padStart(12, '0')}${String(slot).padStart(3, '0')}`;
}

/** The status history a seeded run of `status` went through (AU27). */
function statusHistory(status: string): string[] {
  switch (status) {
    case 'running':
      return ['running'];
    case 'waiting':
      return ['running', 'waiting'];
    default:
      return ['running', status];
  }
}

/** The demo runs of one organization: one per status, the open ones on distinct pairs (AU37). */
function buildSeededRuns({
  organizationId,
  now,
}: {
  organizationId: number;
  now: number;
}): SeededRunShape[] {
  const hoursAgo = (hourCount: number) => new Date(now - hourCount * MILLISECONDS_PER_HOUR);
  const daysAgo = (dayCount: number) => new Date(now - dayCount * MILLISECONDS_PER_DAY);
  const mediaId = seededInstagramId({ organizationId, slot: 0 });
  const comment = (slot: number) => ({
    trigger_type: 'comment',
    trigger_instagram_media_id: mediaId,
    trigger_instagram_comment_id: seededInstagramId({ organizationId, slot }),
    once_key: mediaId,
    version_numbers: { hello: 1 },
    last_instagram_event_key: `comment:${seededInstagramId({ organizationId, slot })}`,
  });
  return [
    {
      ...comment(1),
      status: 'completed',
      current_step: 'messages',
      trigger_occurred_at: daysAgo(3),
      direct_message_sent_at: daysAgo(3),
      last_message_number: 1,
      started_at: daysAgo(3),
      completed_at: daysAgo(3),
    },
    {
      ...comment(2),
      status: 'waiting',
      current_step: 'comment_reply',
      waiting_for: 'opening_message_button',
      trigger_occurred_at: hoursAgo(2),
      direct_message_sent_at: hoursAgo(2),
      started_at: hoursAgo(2),
      waiting_since_at: hoursAgo(2),
    },
    {
      ...comment(3),
      status: 'failed',
      current_step: 'comment_reply',
      error_message: 'hello:failed:user_not_found',
      trigger_occurred_at: daysAgo(1),
      started_at: daysAgo(1),
      failed_at: daysAgo(1),
    },
    {
      trigger_type: 'dm_keyword',
      once_key: `dm:${daysAgo(0).toISOString().slice(0, 10)}`,
      version_numbers: { email: 1, email_asks: 1 },
      last_instagram_event_key: `message:seed-${organizationId}-dm`,
      status: 'waiting',
      current_step: 'email_collect',
      waiting_for: 'email',
      trigger_occurred_at: hoursAgo(5),
      direct_message_sent_at: hoursAgo(5),
      started_at: hoursAgo(5),
      waiting_since_at: hoursAgo(5),
    },
    {
      trigger_type: 'dm_keyword',
      once_key: `dm:${daysAgo(10).toISOString().slice(0, 10)}`,
      last_instagram_event_key: `message:seed-${organizationId}-cancelled`,
      status: 'cancelled',
      current_step: 'email_collect',
      cancel_reason: 'wait_expired',
      trigger_occurred_at: daysAgo(10),
      direct_message_sent_at: daysAgo(10),
      started_at: daysAgo(10),
      cancelled_at: daysAgo(3),
    },
    {
      trigger_type: 'story_reply',
      trigger_instagram_story_id: seededInstagramId({ organizationId, slot: 9 }),
      once_key: `story:${seededInstagramId({ organizationId, slot: 9 })}`,
      version_numbers: { hello: 1, follow: 1 },
      last_instagram_event_key: `message:seed-${organizationId}-story`,
      status: 'running',
      current_step: 'follow_check',
      trigger_occurred_at: hoursAgo(1),
      direct_message_sent_at: hoursAgo(1),
      started_at: hoursAgo(1),
    },
  ];
}

/** The comment log of a seeded comment run (AU28) — its steps as the run left them. */
function seededCommentLog({
  run,
  automationName,
}: {
  run: typeof automation_runs.$inferSelect;
  automationName: string;
}): typeof automation_comment_logs.$inferInsert {
  const base = {
    public_id: generatePublicId('automationCommentLog'),
    organization_id: run.organization_id,
    automation_id: run.automation_id,
    automation_name: automationName,
    automation_run_id: run.id,
    automation_run_started_at: run.started_at,
    contact_id: run.contact_id,
    instagram_media_id: run.trigger_instagram_media_id ?? '0',
    instagram_comment_id: run.trigger_instagram_comment_id ?? '0',
    comment_occurred_at: run.trigger_occurred_at,
    comment_text: 'link please',
    created_at: run.started_at,
    updated_at: run.started_at,
  };
  switch (run.status) {
    case 'completed':
      return {
        ...base,
        public_reply_status: 'sent',
        public_reply_text: 'Check your DMs!',
        public_reply_at: run.started_at,
        opening_dm_status: 'done',
        opening_dm_at: run.started_at,
        button_clicked_at: run.started_at,
        messages_status: 'sent',
        messages_at: run.completed_at,
        overall_status: 'completed',
        current_step: 'messages',
      };
    case 'waiting':
      return {
        ...base,
        public_reply_status: 'skipped',
        public_reply_skip_reason: 'random',
        opening_dm_status: 'waiting',
        opening_dm_at: run.started_at,
        overall_status: 'waiting',
        current_step: 'opening_dm',
        waiting_for: 'opening_message_button',
      };
    default:
      return {
        ...base,
        opening_dm_status: 'failed',
        overall_status: 'failed',
        current_step: 'opening_dm',
        failed_step: 'opening_dm',
        error_type: 'instagram_api',
        error_message: 'hello:user_not_found',
        error_reason: 'user_not_found',
        error_at: run.failed_at,
      };
  }
}

/** Seeds one organization's runs, their events and comment logs; returns how many runs. */
async function seedRunsForOrganization(organization: SeededOrg): Promise<number> {
  const database = getRequestDatabase();
  const [existing] = await database
    .select({ total: count() })
    .from(automation_runs)
    .where(eq(automation_runs.organization_id, organization.id));
  if ((existing?.total ?? 0) > 0) return 0;
  const [account] = await database
    .select({ channel_account_id: channel_accounts.id })
    .from(channel_accounts)
    .where(
      and(
        eq(channel_accounts.organization_id, organization.id),
        ne(channel_accounts.connection_status, 'revoked'),
      ),
    )
    .orderBy(asc(channel_accounts.id))
    .limit(1);
  if (account === undefined) return 0;
  const [automation] = await database
    .select({ id: automations.id, name: automations.name })
    .from(automations)
    .where(
      and(
        eq(automations.organization_id, organization.id),
        eq(automations.channel_account_id, account.channel_account_id),
        isNull(automations.deleted_at),
      ),
    )
    .orderBy(asc(automations.id))
    .limit(1);
  const contactRows = await database
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.organization_id, organization.id),
        eq(contacts.channel_account_id, account.channel_account_id),
        isNull(contacts.deleted_at),
      ),
    )
    .orderBy(asc(contacts.id))
    .limit(6);
  if (automation === undefined || contactRows.length === 0) return 0;

  // One automation, one contact per run: every open run is its own automation × contact pair.
  const shapes = buildSeededRuns({ organizationId: organization.id, now: Date.now() }).slice(
    0,
    contactRows.length,
  );
  const runs = await database
    .insert(automation_runs)
    .values(
      shapes.map((shape, index) => ({
        ...shape,
        public_id: generatePublicId('automationRun'),
        organization_id: organization.id,
        automation_id: automation.id,
        contact_id: (contactRows[index] as { id: number }).id,
      })),
    )
    .returning();
  await database.insert(automation_run_events).values(
    runs.flatMap((run) =>
      statusHistory(run.status).map((status) => ({
        organization_id: organization.id,
        automation_run_id: run.id,
        automation_run_started_at: run.started_at,
        event_type: 'status_changed',
        status,
        created_at: run.started_at,
      })),
    ),
  );
  const openRuns = runs.filter((run) => run.status === 'running' || run.status === 'waiting');
  if (openRuns.length > 0) {
    await database.insert(automation_run_open_keys).values(
      openRuns.map((run) => ({
        organization_id: organization.id,
        automation_id: run.automation_id,
        contact_id: run.contact_id,
        automation_run_id: run.id,
        automation_run_started_at: run.started_at,
      })),
    );
  }
  const commentRuns = runs.filter((run) => run.trigger_type === 'comment');
  if (commentRuns.length > 0) {
    await database
      .insert(automation_comment_logs)
      .values(commentRuns.map((run) => seededCommentLog({ run, automationName: automation.name })));
  }
  return runs.length;
}

/**
 * Seeds the runs of every registry organization's first automation.
 *
 * @remarks
 * Parents read: `context.registry.organizations` — the tenancy seeder's bulk team organizations —
 * each one's first not-revoked `app.channel_accounts` row, its first automation (`app.automations`) and its
 * first contacts (`app.contacts`), which the contact and automation seeders wrote just before (the
 * automation contribution composes this one after its own). Algorithm: per organization, skip when
 * it already has runs or lacks an automation or a contact; then one run per status — each on its
 * own contact, so no two open runs share an automation × contact pair (AU37) — with its status
 * events, its open key when open and, for the comment runs, a comment log. Side effects: inserts
 * into the four tables.
 * Failure modes: warns and returns early when the registry has no organizations; otherwise
 * propagates database errors.
 */
export async function seedAutomationRunsBulk(context: SeedContext): Promise<void> {
  const organizations = context.registry.organizations;
  if (organizations.length === 0) {
    context.logger.warn(
      'seed.bulk.automation_run: empty organization pool; run the tenancy seeder first',
    );
    return;
  }
  let created = 0;
  for (const organization of organizations) {
    created += await seedRunsForOrganization(organization);
  }
  context.logger.info(
    { organizations: organizations.length, created },
    'seed.bulk.automation_run: automation runs seeded',
  );
}

/**
 * How long before the seed the earliest sweep load run's 7-day wait ran out, in minutes: the first
 * expiry rounds start with a backlog to clear (D14's "keeps up" from a standing start).
 */
const SWEEP_LOAD_RUN_DEADLINE_MINUTES_BEFORE = 10;

/**
 * How long after the seed the last sweep load run's wait runs out, in minutes: three runs per
 * account over 220 minutes is about 136 expiries a minute at ten thousand accounts — some 200,000
 * a day, about 20 per account a day.
 */
const SWEEP_LOAD_RUN_DEADLINE_MINUTES_AFTER = 210;

/** The `once_key` every sweep load run carries — how the re-arm finds them. */
const SWEEP_LOAD_RUN_ONCE_KEY = 'dm:sweep-load';

/**
 * Seeds one waiting run on the sweep load automation for every sweep load contact that has no open
 * run there (fix-dm-engine-hardening D13), then re-arms every open sweep load run: its 7-day wait
 * runs out between 10 minutes before and 210 minutes after the seed, spread evenly by the contact's
 * place — so the every-minute expiry starts with a backlog to clear and a steady stream after it.
 *
 * @remarks
 * Parents read: the sweep load contacts and automations (composed after both). Algorithm:
 * count-and-resume on the open-run key — a contact whose sweep load run is still open keeps it; one
 * whose run the expiry ended gets a fresh one (a waiting `dm_keyword` run on the email step, its
 * `running` → `waiting` status events and its open-run key, in batched inserts). Then one update
 * sets every open sweep load run's `waiting_since_at` from its contact's place (the one spread
 * formula), so a repeat right away re-arms to the same shape and a repeat after a k6 run tops the
 * set up. Side effects: inserts into `app.automation_runs`, `app.automation_run_events`,
 * `app.automation_run_open_keys`; updates the sweep load runs' wait start. Failure modes:
 * propagates database errors.
 */
export async function seedSweepLoadAutomationRuns(context: SeedContext): Promise<void> {
  const contactRows = await listSweepLoadContacts(context);
  if (contactRows.length === 0) return;
  const database = getRequestDatabase();
  const organizationIds = context.registry.organizations.map((organization) => organization.id);
  const sweepAutomations = await database
    .select({ id: automations.id, channelAccountId: automations.channel_account_id })
    .from(automations)
    .where(
      and(
        inArray(automations.organization_id, organizationIds),
        eq(automations.name, SWEEP_LOAD_AUTOMATION_NAME),
        isNull(automations.deleted_at),
      ),
    );
  const automationByAccount = new Map(
    sweepAutomations.map((automation) => [automation.channelAccountId, automation.id]),
  );
  const openKeys = await database
    .select({
      automationId: automation_run_open_keys.automation_id,
      contactId: automation_run_open_keys.contact_id,
    })
    .from(automation_run_open_keys)
    .where(
      and(
        inArray(automation_run_open_keys.organization_id, organizationIds),
        inArray(
          automation_run_open_keys.automation_id,
          sweepAutomations.map((automation) => automation.id),
        ),
      ),
    );
  const open = new Set(openKeys.map((key) => `${key.automationId}:${key.contactId}`));
  // Every run starts at the earliest wait start of the spread; the re-arm below sets each wait.
  const startedAt = new Date(
    Date.now() -
      AUTOMATION_RUN_WAIT_MAX_MILLISECONDS -
      SWEEP_LOAD_RUN_DEADLINE_MINUTES_BEFORE * MILLISECONDS_PER_MINUTE,
  );
  const rows = contactRows.flatMap((contact) => {
    const automationId = automationByAccount.get(contact.channelAccountId);
    if (automationId === undefined || open.has(`${automationId}:${contact.contactId}`)) return [];
    return [
      {
        public_id: generatePublicId('automationRun'),
        organization_id: contact.organizationId,
        automation_id: automationId,
        contact_id: contact.contactId,
        trigger_type: 'dm_keyword',
        once_key: SWEEP_LOAD_RUN_ONCE_KEY,
        version_numbers: { email: 1, email_asks: 1 },
        last_instagram_event_key: `message:sweep-load-${contact.contactId}-${startedAt.getTime()}`,
        status: 'waiting',
        current_step: 'email_collect',
        waiting_for: 'email',
        trigger_occurred_at: startedAt,
        direct_message_sent_at: startedAt,
        started_at: startedAt,
        last_step_at: startedAt,
        waiting_since_at: startedAt,
        created_at: startedAt,
        updated_at: startedAt,
      },
    ];
  });
  let created = 0;
  for (const batch of splitIntoSeedBatches({ rows })) {
    const runs = await database.insert(automation_runs).values(batch).returning();
    await database.insert(automation_run_events).values(
      runs.flatMap((run) =>
        statusHistory(run.status).map((status) => ({
          organization_id: run.organization_id,
          automation_run_id: run.id,
          automation_run_started_at: run.started_at,
          event_type: 'status_changed',
          status,
          created_at: run.started_at,
        })),
      ),
    );
    await database.insert(automation_run_open_keys).values(
      runs.map((run) => ({
        organization_id: run.organization_id,
        automation_id: run.automation_id,
        contact_id: run.contact_id,
        automation_run_id: run.id,
        automation_run_started_at: run.started_at,
      })),
    );
    created += runs.length;
  }
  const rearmed = await rearmSweepLoadRuns({
    organizationIds,
    total: context.counts.sweepLoadAccounts * SWEEP_LOAD_CONTACTS_PER_ACCOUNT,
  });
  context.logger.info(
    { contacts: contactRows.length, created, rearmed },
    'seed.bulk.automation_run: sweep load waiting runs seeded and armed',
  );
}

/** Sets every open sweep load run's wait start from its contact's place in the set (the spread). */
async function rearmSweepLoadRuns({
  organizationIds,
  total,
}: {
  organizationIds: number[];
  total: number;
}): Promise<number> {
  const result = await getRequestDatabase().execute(sql`
    UPDATE ${automation_runs} AS run
       SET waiting_since_at = now()
             - make_interval(secs => ${AUTOMATION_RUN_WAIT_MAX_MILLISECONDS / 1000})
             - make_interval(mins => ${SWEEP_LOAD_RUN_DEADLINE_MINUTES_BEFORE})
             + make_interval(secs => (
                 (substring(contact.instagram_user_id from 2 for 13)::bigint - 1)
                   * ${SWEEP_LOAD_CONTACTS_PER_ACCOUNT}
                 + substring(contact.instagram_user_id from 15)::bigint
               ) * ${(SWEEP_LOAD_RUN_DEADLINE_MINUTES_BEFORE + SWEEP_LOAD_RUN_DEADLINE_MINUTES_AFTER) * 60}::double precision
                 / ${total}),
           updated_at = now()
      FROM ${contacts} AS contact
     WHERE contact.organization_id = run.organization_id
       AND contact.id = run.contact_id
       AND run.status = 'waiting'
       AND run.once_key = ${SWEEP_LOAD_RUN_ONCE_KEY}
       AND run.organization_id IN (${sql.join(
         organizationIds.map((organizationId) => sql`${organizationId}`),
         sql`, `,
       )})`);
  return result.rowCount ?? 0;
}
