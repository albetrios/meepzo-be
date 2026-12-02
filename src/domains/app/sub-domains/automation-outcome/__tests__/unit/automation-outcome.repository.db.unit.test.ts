import { beforeEach, describe, expect, it } from 'vitest';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { AutomationOutcomeRepository } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.repository.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationCommentLog,
  insertAutomationRun,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramOutgoingMessage } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/__tests__/factories/instagram-outgoing-message.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The operator pool as the repository's handle — the suite reads past RLS. */
function operatorHandle(): RequestScopedPostgresDatabase {
  return getOperatorDatabase() as unknown as RequestScopedPostgresDatabase;
}

/**
 * `app.automation_outcome_day_counts` (feat-automation-health routes-final § 1.3, ROUTE row R1)
 * against the database: the add's upsert (one row per account × automation × day × outcome × reason
 * × slot), the reason CHECK, the rollback with the source commit (K1), the one-time fill's rebuild
 * (a rerun writes the same rows, AO8) and the lookup's merge (AO6).
 */
describe('app.automation_outcome_day_counts (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let instagramAccountId: number;
  let contactId: number;
  let automationId: number;
  const repository = () => new AutomationOutcomeRepository(operatorHandle());

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    contactId = (await insertContact({ organizationId, instagramAccountId })).id;
    automationId = (await insertAutomation({ organizationId, channelAccountId, status: 'live' }))
      .id;
  });

  async function rows() {
    return operatorQuery<{ outcome: string; reason: string; slot: number; count: number }[]>`
      SELECT outcome, reason, slot, count FROM app.automation_outcome_day_counts
      WHERE organization_id = ${organizationId} ORDER BY outcome, reason`;
  }

  it("adds to one row per outcome and reason of the organization's today, in the contact's slot", async () => {
    const add = () =>
      repository().addToToday({
        organizationId,
        channelAccountId,
        automationId,
        contactId,
        outcomes: [
          { outcome: 'triggered', reason: '' },
          { outcome: 'failed', reason: 'too_fast', count: 2 },
        ],
      });
    await expect(add()).resolves.toBe(true);
    await add();
    expect(await rows()).toEqual([
      { outcome: 'failed', reason: 'too_fast', slot: contactId % 8, count: 4 },
      { outcome: 'triggered', reason: '', slot: contactId % 8, count: 2 },
    ]);
  });

  it('refuses a reason its outcome does not take (the CHECK) and an outcome off the list', async () => {
    await expect(
      repository().addToToday({
        organizationId,
        channelAccountId,
        automationId,
        contactId,
        outcomes: [{ outcome: 'sent', reason: 'too_fast' }],
      }),
    ).rejects.toThrow();
    await expect(
      operatorQuery`INSERT INTO app.automation_outcome_day_counts
        (organization_id, channel_account_id, automation_id, day_date, outcome, reason, slot, count)
        VALUES (${organizationId}, ${channelAccountId}, ${automationId}, current_date, 'ignored', 'too_fast', 0, 1)`,
    ).rejects.toThrow(/chk_automation_outcome_day_counts_reason/);
  });

  it('rolls back with the source commit — a count never outlives its event (K1)', async () => {
    await expect(
      getOperatorDatabase().transaction(async (transaction) => {
        await new AutomationOutcomeRepository(
          transaction as unknown as RequestScopedPostgresDatabase,
        ).addToToday({
          organizationId,
          channelAccountId,
          automationId,
          contactId,
          outcomes: [{ outcome: 'sent', reason: '' }],
        });
        throw new Error('the source commit failed');
      }),
    ).rejects.toThrow('the source commit failed');
    expect(await rows()).toEqual([]);
  });

  it("is removed with its automation (the deleted-automation purge's CASCADE)", async () => {
    await repository().addToToday({
      organizationId,
      channelAccountId,
      automationId,
      contactId,
      outcomes: [{ outcome: 'replied', reason: '' }],
    });
    await operatorQuery`DELETE FROM app.automations WHERE id = ${automationId}`;
    expect(await rows()).toEqual([]);
  });

  it("rebuilds an account's days from the runs, comment logs and messages — a rerun writes the same rows", async () => {
    const run = await insertAutomationRun({
      organizationId,
      automationId,
      contactId,
    });
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      status: 'skipped',
      reason: 'window_closed',
    });
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      message_number: 2,
      status: 'sent',
      reason: null,
      sent_at: new Date(),
    });
    await insertAutomationCommentLog({
      organizationId,
      automationId,
      contactId,
      overall_status: 'ignored',
      ignored_reason: 'run_in_progress',
    });
    // A comment-log reason the run-ignored list does not take is left out.
    await insertAutomationCommentLog({
      organizationId,
      automationId,
      contactId,
      overall_status: 'ignored',
      ignored_reason: 'comment_already_answered',
    });
    const [bounds] = await operatorQuery<{ from_day: string; to_day: string }[]>`
      SELECT ((now() AT TIME ZONE o.timezone)::date - 1)::text AS from_day,
             ((now() AT TIME ZONE o.timezone)::date + 1)::text AS to_day
      FROM tenancy.organizations o WHERE o.id = ${organizationId}`;
    const days = {
      organizationId,
      channelAccountId,
      fromDay: bounds?.from_day ?? '',
      toDay: bounds?.to_day ?? '',
    };
    const written = await repository().rebuildAccountDays(days);
    const first = await rows();
    expect(first.map((row) => [row.outcome, row.reason, row.count])).toEqual([
      ['ignored', 'run_in_progress', 1],
      ['sent', '', 1],
      ['skipped', 'window_closed', 1],
      ['triggered', '', 1],
    ]);
    expect(written).toBe(4);
    await repository().rebuildAccountDays(days);
    expect(await rows()).toEqual(first);
  });

  it("merges a contact's runs, messages and comment logs newest first, with a failure's verdict", async () => {
    const run = await insertAutomationRun({
      organizationId,
      automationId,
      contactId,
      started_at: new Date(Date.now() - 60_000),
    });
    await insertInstagramOutgoingMessage({
      run,
      channelAccountId,
      status: 'failed',
      reason: 'person_error',
      error_code: 551,
      error_subcode: 1545041,
    });
    await insertAutomationCommentLog({
      organizationId,
      automationId,
      contactId,
      overall_status: 'ignored',
      ignored_reason: 'already_waiting',
      created_at: new Date(Date.now() - 120_000),
    });
    const lookup = await repository().listLookupRows({
      organizationId,
      target: { kind: 'contact', contactId, channelAccountId, instagramUserId: null },
      limit: 10,
    });
    expect(lookup.map((row) => [row.source, row.outcome])).toEqual([
      ['message', 'failed'],
      ['run', 'triggered'],
      ['comment_log', 'ignored'],
    ]);
    expect(lookup[0]).toMatchObject({
      reason: 'person_error',
      errorCode: 551,
      errorSubcode: 1545041,
      runPublicId: run.public_id,
      verdict: 'final_for_person',
    });
    const otherAutomation = await repository().listLookupRows({
      organizationId,
      target: {
        kind: 'contact',
        contactId,
        channelAccountId,
        instagramUserId: null,
        automationId: 0,
      },
      limit: 10,
    });
    expect(otherAutomation).toEqual([]);
  });
});
