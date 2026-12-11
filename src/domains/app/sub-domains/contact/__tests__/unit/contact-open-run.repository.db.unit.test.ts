import { and, asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import {
  contactHoldsOpenRunSql,
  newestOpenRunAutomationJoin,
} from '@/domains/app/sub-domains/contact/contact-open-run.repository.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertAutomationRun } from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** A time `milliseconds` ago. */
function ago(milliseconds: number): Date {
  return new Date(Date.now() - milliseconds);
}

/** One contact as the open-run reader sees her. */
interface OpenRunView {
  username: string | null;
  holdsOpenRun: boolean;
  currentAutomationPublicId: string | null;
  currentAutomationName: string | null;
}

/**
 * The one open-run reader (feat-audience routes-final § 1.A CT7, CT8, CTC8): "holds an open run" is
 * a row in `app.automation_run_open_keys` — true while the key is there, false once it is deleted;
 * the current automation is the one of her newest open run; another contact's runs are never hers.
 */
describe('contact open-run reader (database)', () => {
  let organizationId: number;
  let instagramAccountId: number;
  let firstAutomation: { id: number; public_id: string; name: string };
  let secondAutomation: { id: number; public_id: string; name: string };
  let jordanId: number;
  let samId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    instagramAccountId = account.id;
    firstAutomation = await insertAutomation({
      organizationId,
      instagramAccountId,
      name: 'Price reply',
    });
    secondAutomation = await insertAutomation({
      organizationId,
      instagramAccountId,
      name: 'Spring giveaway',
    });
    jordanId = (await insertContact({ organizationId, instagramAccountId, username: 'jordan' })).id;
    samId = (await insertContact({ organizationId, instagramAccountId, username: 'sam' })).id;
  });

  /** Every contact of the organization through the reader — the correlated form, by username. */
  async function readContacts(): Promise<OpenRunView[]> {
    return getOperatorDatabase()
      .select({
        username: contacts.username,
        holdsOpenRun: sql<boolean>`${contactHoldsOpenRunSql({
          organizationId: contacts.organization_id,
          contactId: contacts.id,
        })}`,
        currentAutomationPublicId: newestOpenRunAutomationJoin.public_id,
        currentAutomationName: newestOpenRunAutomationJoin.name,
      })
      .from(contacts)
      .leftJoinLateral(newestOpenRunAutomationJoin, sql`true`)
      .where(eq(contacts.organization_id, organizationId))
      .orderBy(asc(contacts.username));
  }

  /** The one-contact form (internal ids, as the broadcast skip asks it). */
  async function holdsOpenRun(contactId: number): Promise<boolean> {
    const result = await getOperatorDatabase().execute<{ holds_open_run: boolean }>(
      sql`SELECT ${contactHoldsOpenRunSql({ organizationId, contactId })} AS holds_open_run`,
    );
    return result.rows[0]?.holds_open_run ?? false;
  }

  it('is true with an open key and false once the key is deleted', async () => {
    await insertAutomationRun({
      organizationId,
      automationId: firstAutomation.id,
      contactId: jordanId,
    });

    expect(await holdsOpenRun(jordanId)).toBe(true);
    expect((await readContacts())[0]).toEqual({
      username: 'jordan',
      holdsOpenRun: true,
      currentAutomationPublicId: firstAutomation.public_id,
      currentAutomationName: 'Price reply',
    });

    await getOperatorDatabase()
      .delete(automation_run_open_keys)
      .where(
        and(
          eq(automation_run_open_keys.organization_id, organizationId),
          eq(automation_run_open_keys.contact_id, jordanId),
        ),
      );

    expect(await holdsOpenRun(jordanId)).toBe(false);
    expect((await readContacts())[0]).toEqual({
      username: 'jordan',
      holdsOpenRun: false,
      currentAutomationPublicId: null,
      currentAutomationName: null,
    });
  });

  it('picks the automation of the newest of two open runs; an ended run holds no key', async () => {
    const twoDaysAgo = ago(2 * MILLISECONDS_PER_DAY);
    const anHourAgo = ago(MILLISECONDS_PER_HOUR);
    await insertAutomationRun({
      organizationId,
      automationId: secondAutomation.id,
      contactId: jordanId,
      started_at: twoDaysAgo,
      trigger_occurred_at: twoDaysAgo,
    });
    await insertAutomationRun({
      organizationId,
      automationId: firstAutomation.id,
      contactId: jordanId,
      started_at: anHourAgo,
      trigger_occurred_at: anHourAgo,
    });
    // An ended run of the second automation, newer than both, is not an open run.
    await insertAutomationRun({
      organizationId,
      automationId: secondAutomation.id,
      contactId: samId,
      status: 'completed',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      completed_at: new Date(),
    });

    const [jordan, sam] = await readContacts();
    expect(jordan).toEqual({
      username: 'jordan',
      holdsOpenRun: true,
      currentAutomationPublicId: firstAutomation.public_id,
      currentAutomationName: 'Price reply',
    });
    expect(sam).toEqual({
      username: 'sam',
      holdsOpenRun: false,
      currentAutomationPublicId: null,
      currentAutomationName: null,
    });
  });

  it("never sees another contact's open run", async () => {
    await insertAutomationRun({
      organizationId,
      automationId: firstAutomation.id,
      contactId: jordanId,
    });

    expect(await holdsOpenRun(samId)).toBe(false);
    expect(await readContacts()).toEqual([
      {
        username: 'jordan',
        holdsOpenRun: true,
        currentAutomationPublicId: firstAutomation.public_id,
        currentAutomationName: 'Price reply',
      },
      {
        username: 'sam',
        holdsOpenRun: false,
        currentAutomationPublicId: null,
        currentAutomationName: null,
      },
    ]);
  });
});
