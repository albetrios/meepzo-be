import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { resolveBroadcastAutomationsOrCancel } from '@/domains/app/sub-domains/broadcast/broadcast-automation-check.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const { notifyOrganizationKindMock } = vi.hoisted(() => ({
  notifyOrganizationKindMock: vi.fn(async () => ({
    created: 1,
    deduplicated: false,
    recipientCount: 1,
  })),
}));
vi.mock('@/domains/notify/sub-domains/notification/notification-notice.service.js', () => ({
  notifyOrganizationKind: notifyOrganizationKindMock,
}));

const HOUR = 60 * 60 * 1000;

/**
 * A sent broadcast's `clicked_link` ids at its build (feat-notifications-links-tags-and-inbox
 * routes-final § 5, BT2 — "broadcast send reads segments too"): the automation and the broadcast it
 * names resolve into the one id map the audience SQL reads; a named broadcast purged since the send
 * cancels it as a gone automation does (fix-broadcast-missing-automation B-08), never matching
 * everyone under `not_clicked`.
 */
describe('resolveBroadcastAutomationsOrCancel — clicked_link ids', () => {
  let organization: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  beforeEach(async () => {
    await cleanupDatabase();
    notifyOrganizationKindMock.mockClear();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  async function insertBroadcast(
    values: { conditions?: SegmentConditions; status?: string; mode?: string } = {},
  ): Promise<{ id: number; public_id: string }> {
    const [row] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        public_id: generatePublicId('broadcast'),
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        name: 'Drop',
        status: values.status ?? 'done',
        mode: values.mode ?? 'now',
        conditions: values.conditions ?? { op: 'and', items: [{ field: 'details', has: 'email' }] },
        messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
        started_at: new Date(Date.now() - HOUR),
      })
      .returning({ id: broadcasts.id, public_id: broadcasts.public_id });
    return row!;
  }

  function resolve(broadcastId: number, conditions: SegmentConditions) {
    return withAppDatabaseContext({
      scope: scope(),
      callback: (databaseHandle) =>
        resolveBroadcastAutomationsOrCancel({
          databaseHandle,
          scope: scope(),
          conditionService: new BroadcastSegmentConditionService(),
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          broadcastId,
          conditions,
        }),
    });
  }

  it('resolves the named automation and broadcast into one map', async () => {
    const automation = await insertAutomation({
      organizationId: organization.id,
      instagramAccountId: account.id,
    });
    const earlier = await insertBroadcast();
    const conditions: SegmentConditions = {
      op: 'or',
      items: [
        { field: 'clicked_link', state: 'clicked', automation_id: automation.public_id },
        { field: 'clicked_link', state: 'not_clicked', broadcast_id: earlier.public_id },
      ],
    };
    const sending = await insertBroadcast({ conditions, status: 'sending', mode: 'now' });
    expect((await resolve(sending.id, conditions))?.automationIds).toEqual(
      new Map([
        [automation.public_id, automation.id],
        [earlier.public_id, earlier.id],
      ]),
    );
    expect(notifyOrganizationKindMock).not.toHaveBeenCalled();
  });

  it('cancels the broadcast when the broadcast it names was purged (B-08 rule)', async () => {
    const earlier = await insertBroadcast();
    const conditions: SegmentConditions = {
      op: 'and',
      items: [{ field: 'clicked_link', state: 'not_clicked', broadcast_id: earlier.public_id }],
    };
    const sending = await insertBroadcast({ conditions, status: 'sending', mode: 'now' });
    await getOperatorDatabase().delete(broadcasts).where(eq(broadcasts.id, earlier.id));
    expect(await resolve(sending.id, conditions)).toBeNull();
    const [row] = await getOperatorDatabase()
      .select({ status: broadcasts.status, cancel_reason: broadcasts.cancel_reason })
      .from(broadcasts)
      .where(eq(broadcasts.id, sending.id));
    expect(row).toEqual({ status: 'cancelled', cancel_reason: 'automation_gone' });
    expect(notifyOrganizationKindMock).toHaveBeenCalledTimes(1);
  });
});
