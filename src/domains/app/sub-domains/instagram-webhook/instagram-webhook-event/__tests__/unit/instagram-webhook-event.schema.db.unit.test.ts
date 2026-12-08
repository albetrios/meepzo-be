import { beforeEach, describe, expect, it } from 'vitest';
import { getPostgresConstraintName } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { AUTOMATION_RUN_IGNORED_REASONS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import {
  insertTestInstagramAccount,
  insertTestInstagramWebhookEvent,
  type TestInstagramAccount,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event/__tests__/factories/instagram-webhook-event.factory.js';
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

/** Sets one event's `ignored_reason`, as the operator. */
function setIgnoredReason({ eventId, reason }: { eventId: number; reason: string | null }) {
  return operatorQuery`
    UPDATE app.instagram_webhook_events SET ignored_reason = ${reason} WHERE id = ${eventId}`;
}

/**
 * `app.instagram_webhook_events.ignored_reason` against the database (fix-instagram-automation-test-run
 * routes-final § 3 WH1, WHC1, ROUTE row R2): every reason of the engine's list is stored on a
 * processed event in its day part, an unknown one is refused, and a reason sits on a `processed`
 * event only; a new row has none.
 */
describe('app.instagram_webhook_events ignored_reason (database)', () => {
  let organizationId: number;
  let account: TestInstagramAccount;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    organizationId = (await createTestOrganization({ ownerUserId: owner.id })).id;
    account = await insertTestInstagramAccount(organizationId);
  });

  it('stores every reason of the list on a processed event, and none by default', async () => {
    const { id: plainId } = await insertTestInstagramWebhookEvent({
      organizationId,
      account,
      status: 'processed',
    });
    for (const reason of AUTOMATION_RUN_IGNORED_REASONS) {
      const { id } = await insertTestInstagramWebhookEvent({
        organizationId,
        account,
        status: 'processed',
      });
      await setIgnoredReason({ eventId: id, reason });
    }
    const rows = await operatorQuery<
      Array<{ id: string; ignored_reason: string | null; part: string }>
    >`
      SELECT id, ignored_reason, tableoid::regclass::text AS part
      FROM app.instagram_webhook_events ORDER BY id`;
    expect(rows.find((row) => Number(row.id) === plainId)?.ignored_reason).toBeNull();
    expect(
      rows.flatMap((row) => (row.ignored_reason === null ? [] : [row.ignored_reason])),
    ).toEqual([...AUTOMATION_RUN_IGNORED_REASONS]);
    expect(rows.every((row) => row.part !== 'app.instagram_webhook_events')).toBe(true);
  });

  it('refuses an unknown reason and a reason on an event that is not processed', async () => {
    const { id: processedId } = await insertTestInstagramWebhookEvent({
      organizationId,
      account,
      status: 'processed',
    });
    expect(
      await constraintRefusing(() =>
        setIgnoredReason({ eventId: processedId, reason: 'nothing_matched' }),
      ),
    ).toBe('chk_instagram_webhook_events_ignored_reason');
    for (const status of ['received', 'skipped', 'failed']) {
      const { id } = await insertTestInstagramWebhookEvent({ organizationId, account, status });
      expect(
        await constraintRefusing(() => setIgnoredReason({ eventId: id, reason: 'once_per_day' })),
      ).toBe('chk_instagram_webhook_events_ignored');
    }
  });
});
