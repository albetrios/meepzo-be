import { beforeEach, describe, expect, it } from 'vitest';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import {
  AUTOMATION_HIDE_SKIP_REASONS,
  AUTOMATION_PUBLIC_REPLY_SKIP_REASONS,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { insertAutomationCommentLog } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** The constraint a refused statement named, or `null` when it was not refused. */
async function constraintRefusing(statement: () => Promise<unknown>): Promise<string | null> {
  try {
    await statement();
    return null;
  } catch (error) {
    return getPostgresConstraintName(error) ?? 'unknown';
  }
}

/**
 * `app.automation_comment_logs`' skip reasons against the database (fix-instagram-automation-test-run
 * routes-final § 2 AR3, ROUTE row R1): every listed public-reply and hide skip reason is stored, an
 * unknown one is refused, a reason sits only on a skipped step — the hide's rule one-way, so a
 * skipped hide with no reason (the release before AR3) is still taken.
 */
describe('app.automation_comment_logs skip reasons (database)', () => {
  let organizationId: number;
  let automationId: number;
  let contactId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: owner.id })).id;
    const account = await insertInstagramAccount({ organizationId });
    automationId = (await insertAutomation({ organizationId, instagramAccountId: account.id })).id;
    contactId = (await insertContact({ organizationId, instagramAccountId: account.id })).id;
  });

  /** Inserts one log with the given columns. */
  function insertLog(
    overrides: Omit<
      Parameters<typeof insertAutomationCommentLog>[0],
      'organizationId' | 'automationId' | 'contactId'
    >,
  ) {
    return insertAutomationCommentLog({ organizationId, automationId, contactId, ...overrides });
  }

  it('stores every public-reply skip reason on a skipped reply', async () => {
    for (const reason of AUTOMATION_PUBLIC_REPLY_SKIP_REASONS) {
      await insertLog({ public_reply_status: 'skipped', public_reply_skip_reason: reason });
    }
    const rows = await operatorQuery<Array<{ public_reply_skip_reason: string }>>`
      SELECT public_reply_skip_reason FROM app.automation_comment_logs ORDER BY id`;
    expect(rows.map((row) => row.public_reply_skip_reason)).toEqual([
      ...AUTOMATION_PUBLIC_REPLY_SKIP_REASONS,
    ]);
  });

  it('stores every hide skip reason on a skipped hide, and a skipped hide without one', async () => {
    for (const reason of AUTOMATION_HIDE_SKIP_REASONS) {
      await insertLog({ hide_status: 'skipped', hide_skip_reason: reason });
    }
    await insertLog({ hide_status: 'skipped', hide_skip_reason: null });
    const rows = await operatorQuery<Array<{ hide_skip_reason: string | null }>>`
      SELECT hide_skip_reason FROM app.automation_comment_logs ORDER BY id`;
    expect(rows.map((row) => row.hide_skip_reason)).toEqual([
      ...AUTOMATION_HIDE_SKIP_REASONS,
      null,
    ]);
  });

  it('refuses an unknown reason and a reason on a step that was not skipped', async () => {
    expect(
      await constraintRefusing(() =>
        insertLog({ public_reply_status: 'skipped', public_reply_skip_reason: 'expired' }),
      ),
    ).toBe('chk_automation_comment_logs_public_reply_skip_reason');
    expect(
      await constraintRefusing(() =>
        insertLog({ public_reply_status: 'failed', public_reply_skip_reason: 'contact_deleted' }),
      ),
    ).toBe('chk_automation_comment_logs_public_reply_skipped');
    expect(
      await constraintRefusing(() =>
        insertLog({ hide_status: 'skipped', hide_skip_reason: 'random' }),
      ),
    ).toBe('chk_automation_comment_logs_hide_skip_reason');
    expect(
      await constraintRefusing(() =>
        insertLog({ hide_status: 'sent', hide_skip_reason: 'deleted_comment' }),
      ),
    ).toBe('chk_automation_comment_logs_hide_skipped');
  });
});
