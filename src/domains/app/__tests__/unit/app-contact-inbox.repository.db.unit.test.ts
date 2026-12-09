import { and, eq, isNull, type SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  appContactInboxConditions,
  contactAssigneeSql,
  contactHasUnreadSql,
} from '@/domains/app/app-contact-inbox.repository.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/**
 * The app-level inbox reader (feat-audience routes-final § 1.A CT4, CT9; AU-A9) against the
 * database: `has_unread` selects the contacts whose conversation has unread messages, and its
 * `false` includes the contacts with no conversation; `assignee` names the conversations a
 * membership took, and `none` the ones nobody took plus the contacts with no conversation.
 */
describe('app contact inbox reader (database)', () => {
  let organizationId: number;
  let channelAccountId: number;
  let holderMembershipId: number;
  let otherMembershipId: number;

  beforeEach(async () => {
    await cleanupDatabase();
    const owner = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    const role = await createRoleWithPermissions({ organizationId, permissionCodes: [] });
    holderMembershipId = (
      await createMembership({
        userId: (await createTestUser()).id,
        organizationId,
        roleId: role.id,
      })
    ).id;
    otherMembershipId = (
      await createMembership({
        userId: (await createTestUser()).id,
        organizationId,
        roleId: role.id,
      })
    ).id;
    const contact = (username: string) =>
      insertContact({ organizationId, instagramAccountId: account.id, username });
    const conversation = async (
      username: string,
      overrides: Omit<
        Parameters<typeof insertInstagramConversation>[0],
        'organizationId' | 'channelAccountId' | 'contactId'
      >,
    ) => {
      const { id } = await contact(username);
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: id,
        ...overrides,
      });
    };

    // Nadia never wrote: no conversation.
    await contact('nadia');
    // Olive: three unread, taken by the holder.
    await conversation('olive', {
      unread_count: 3,
      taken_by: 'team_member',
      taken_by_membership_id: holderMembershipId,
      taken_at: new Date(),
    });
    // Piper: all read, nobody took it.
    await conversation('piper', { unread_count: 0 });
    // Quinn: all read, taken by another member.
    await conversation('quinn', {
      unread_count: 0,
      taken_by: 'team_member',
      taken_by_membership_id: otherMembershipId,
      taken_at: new Date(),
    });
    // Rowan: one unread, held by the Instagram app (no member).
    await conversation('rowan', {
      unread_count: 1,
      taken_by: 'instagram_app',
      taken_at: new Date(),
    });
  });

  /** The live contacts of the account a `WHERE` part selects, by username. */
  async function select(where: SQL): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ username: contacts.username })
      .from(contacts)
      .innerJoin(
        contact_activities,
        and(
          eq(contact_activities.organization_id, contacts.organization_id),
          eq(contact_activities.contact_id, contacts.id),
        ),
      )
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          isNull(contacts.deleted_at),
          where,
        ),
      );
    return rows.map((row) => row.username ?? '').sort();
  }

  it('has_unread true: the conversations with unread messages, whoever holds them', async () => {
    expect(await select(contactHasUnreadSql(true))).toEqual(['olive', 'rowan']);
  });

  it('has_unread false: none unread, and a contact with no conversation (CT9)', async () => {
    expect(await select(contactHasUnreadSql(false))).toEqual(['nadia', 'piper', 'quinn']);
  });

  it("assignee me: the conversations the membership took, never another member's", async () => {
    expect(await select(contactAssigneeSql({ membershipId: holderMembershipId }))).toEqual([
      'olive',
    ]);
    expect(await select(contactAssigneeSql({ membershipId: otherMembershipId }))).toEqual([
      'quinn',
    ]);
  });

  it('assignee none: nobody took it, or no conversation — a member or the Instagram app holding it is not none (CT9)', async () => {
    expect(await select(contactAssigneeSql('none'))).toEqual(['nadia', 'piper']);
  });

  it('is the inbox port the condition service takes (AU-A9)', () => {
    expect(appContactInboxConditions.hasUnreadSql).toBe(contactHasUnreadSql);
    expect(appContactInboxConditions.assigneeSql).toBe(contactAssigneeSql);
  });
});
