import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, type Mocked, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import {
  getOrganizationRequestDatabaseSession,
  setLocalApplicationRole,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  createMembership,
  createRoleWithPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';
import { CONTACT_EXPORT_KEEP_HOURS } from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import { ContactExportRepository } from '@/domains/app/sub-domains/contact/contact-export/contact-export.repository.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
import { ContactExportService } from '@/domains/app/sub-domains/contact/contact-export/contact-export.service.js';
import {
  CONTACT_EXPORT_JOB_NAME,
  contactExportJobId,
  contactExportTaskInputSchema,
} from '@/domains/app/sub-domains/contact/contact-export/queues/contact-export.job.schema.js';
import { runContactExportBuild } from '@/domains/app/sub-domains/contact/contact-export/workers/contact-export.processor.js';
import type { InstagramSendTicketContext } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { grantMeepzoBeAppRoleForTests } from '@/tests/helpers/rls-matrix.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createDomainContainers } from '@/worker-containers.js';

/**
 * The `contact-export` task (feat-audience WC-5, CE4–CE7 — ROUTE row R11): its strict input and
 * per-attempt job id, the processor running every unit in the ticket's database slot, and the
 * handler the app container registers on the shared `instagram-database-tasks` queue (AU-A20) —
 * a duplicated job builds nothing twice. Every statement runs in the job's scope: the organization
 * and the requester, so her saved `assignee=me` export reads her membership under the RLS-subject
 * `meepzo_be_app` role.
 */
const storage: Mocked<ObjectStoragePort> = createObjectStoragePortMock();
const containers = createDomainContainers(storage);

describe('contact-export task (database)', () => {
  let organization: { id: number; public_id: string };
  let owner: { id: number; public_id: string };
  let account: { id: number; public_id: string; channel_account_id: number };

  beforeEach(async () => {
    await cleanupDatabase();
    storage.putObject.mockClear();
    owner = await createTestUser();
    organization = await createTestOrganization({ ownerUserId: owner.id });
    account = await insertInstagramAccount({ organizationId: organization.id });
  });

  /**
   * A `pending` export of the Owner's, as RC-7 leaves it (attempt 1), inserted as the operator: the
   * whole account unless `selection` narrows it.
   */
  async function insertPendingExport(
    selection: ContactSelection = { contactPublicIds: null, filter: null },
  ): Promise<string> {
    const contactExportPublicId = generatePublicId('contactExport');
    await getOperatorDatabase()
      .insert(contact_exports)
      .values({
        public_id: contactExportPublicId,
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        requested_by_user_id: owner.id,
        selection,
        status: 'pending',
        attempt_count: 1,
        s3_key: `contact-export/${organization.public_id}/${contactExportPublicId}.csv`,
        expires_at: new Date(Date.now() + CONTACT_EXPORT_KEEP_HOURS * 60 * 60 * 1000),
      });
    return contactExportPublicId;
  }

  async function readExportRow(contactExportPublicId: string) {
    const [row] = await getOperatorDatabase()
      .select()
      .from(contact_exports)
      .where(eq(contact_exports.public_id, contactExportPublicId));
    return row;
  }

  describe('the job (WC-5)', () => {
    it('takes the export public id and its requester, strictly', () => {
      const contactExportPublicId = generatePublicId('contactExport');
      const requesterUserPublicId = owner.public_id;

      expect(
        contactExportTaskInputSchema.parse({ contactExportPublicId, requesterUserPublicId }),
      ).toEqual({ contactExportPublicId, requesterUserPublicId });
      expect(() => contactExportTaskInputSchema.parse({ contactExportPublicId })).toThrow();
      expect(() =>
        contactExportTaskInputSchema.parse({
          contactExportPublicId,
          requesterUserPublicId,
          organizationPublicId: organization.public_id,
        }),
      ).toThrow();
      expect(() =>
        contactExportTaskInputSchema.parse({
          contactExportPublicId: generatePublicId('contact'),
          requesterUserPublicId,
        }),
      ).toThrow();
      expect(() =>
        contactExportTaskInputSchema.parse({
          contactExportPublicId,
          requesterUserPublicId: organization.public_id,
        }),
      ).toThrow();
    });

    it('names one job per queued attempt: contact-export-<cexp_…>-<attempt>', () => {
      const contactExportPublicId = generatePublicId('contactExport');

      expect(contactExportJobId({ contactExportPublicId, attemptNumber: 2 })).toBe(
        `contact-export-${contactExportPublicId}-2`,
      );
    });
  });

  describe('runContactExportBuild', () => {
    it("builds the export with every unit in the ticket's database slot and logs the outcome", async () => {
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'jordan.lee',
      });
      const contactExportPublicId = await insertPendingExport();
      const info = vi.spyOn(logger, 'info');
      let slotCount = 0;

      const outcome = await runContactExportBuild({
        contactExportService: containers.appDomain.contactExportService,
        organizationPublicId: organization.public_id,
        taskInput: { contactExportPublicId, requesterUserPublicId: owner.public_id },
        runInDatabaseSlot: (callback) => {
          slotCount += 1;
          return callback();
        },
      });

      expect(outcome).toMatchObject({ kind: 'completed', rowCount: 1, isTruncated: false });
      // The claim, the one page and the completion.
      expect(slotCount).toBe(3);
      expect(await readExportRow(contactExportPublicId)).toMatchObject({
        status: 'completed',
        row_count: 1,
      });
      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({ contactExportPublicId, outcome: 'completed', rowCount: 1 }),
        'app.contact_export.build_done',
      );
      info.mockRestore();
    });
  });

  describe('the requester in the job scope (RLS)', () => {
    beforeAll(async () => {
      await grantMeepzoBeAppRoleForTests();
    });

    /**
     * The container's export service with each page's unit switched to the RLS-subject
     * `meepzo_be_app` role before its read — the local and CI superuser is RLS-exempt, so only this
     * role shows what production reads.
     */
    function exportServiceReadingPagesAsApplicationRole(): ContactExportService {
      const { contactService, contactPropertyService } = containers.appDomain;
      return new ContactExportService({
        contactExportRepository: new ContactExportRepository(),
        organizationService: containers.tenancyDomain.organizationService,
        contactService: {
          checkExportFilter: (input) => contactService.checkExportFilter(input),
          readExportPage: async (input) => {
            const session = getOrganizationRequestDatabaseSession();
            if (session === undefined) throw new Error('the page read ran outside its unit');
            await setLocalApplicationRole(session.databaseHandle);
            return contactService.readExportPage(input);
          },
        },
        contactPropertyService,
        objectStorage: storage,
        exportQueue: { enqueueContactExport: async () => undefined },
      });
    }

    /** The first cell (the username) of each data line of the `index`-th stored file. */
    function storedUsernames(index: number): string[] {
      const stored = storage.putObject.mock.calls[index]?.[0];
      if (stored === undefined) throw new Error(`no file #${index} was stored`);
      return stored.body
        .toString('utf8')
        .split('\r\n')
        .slice(1, -1)
        .map((line) => line.split(',')[0] ?? '');
    }

    it('builds her saved assignee=me export as her: exactly the contacts whose conversation she took, under meepzo_be_app (a scope without her selects nobody)', async () => {
      const role = await createRoleWithPermissions({
        organizationId: organization.id,
        permissionCodes: [],
      });
      const ownerMembership = await createMembership({
        userId: owner.id,
        organizationId: organization.id,
        roleId: role.id,
      });
      const colleague = await createTestUser();
      const colleagueMembership = await createMembership({
        userId: colleague.id,
        organizationId: organization.id,
        roleId: role.id,
      });
      const contactWithConversation = async ({
        username,
        takenByMembershipId,
      }: {
        username: string;
        takenByMembershipId: number | null;
      }) => {
        const contact = await insertContact({
          organizationId: organization.id,
          instagramAccountId: account.id,
          username,
        });
        await insertInstagramConversation({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          contactId: contact.id,
          ...(takenByMembershipId === null
            ? {}
            : {
                taken_by: 'team_member',
                taken_by_membership_id: takenByMembershipId,
                taken_at: new Date(),
              }),
        });
      };
      await contactWithConversation({
        username: 'hers.first',
        takenByMembershipId: ownerMembership.id,
      });
      await contactWithConversation({
        username: 'colleagues',
        takenByMembershipId: colleagueMembership.id,
      });
      await contactWithConversation({ username: 'untaken', takenByMembershipId: null });
      await contactWithConversation({
        username: 'hers.second',
        takenByMembershipId: ownerMembership.id,
      });
      await insertContact({
        organizationId: organization.id,
        instagramAccountId: account.id,
        username: 'never.wrote',
      });
      const assignedToMe: ContactSelection = {
        contactPublicIds: null,
        filter: { assignee: 'me' },
      };
      const service = exportServiceReadingPagesAsApplicationRole();
      const runInDatabaseSlot = <T>(callback: () => Promise<T>) => callback();

      // The bug: the organization alone in the scope — `auth.users` hides her row, so nobody.
      const withoutHer = await service.buildExport({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id }),
        contactExportPublicId: await insertPendingExport(assignedToMe),
        runInDatabaseSlot,
      });
      // The job as the processor runs it: the requester rides the payload into the scope.
      const asHer = await runContactExportBuild({
        contactExportService: service,
        organizationPublicId: organization.public_id,
        taskInput: {
          contactExportPublicId: await insertPendingExport(assignedToMe),
          requesterUserPublicId: owner.public_id,
        },
        runInDatabaseSlot,
      });

      expect(withoutHer).toMatchObject({ kind: 'completed', rowCount: 0 });
      expect(storedUsernames(0)).toEqual([]);
      expect(asHer).toMatchObject({ kind: 'completed', rowCount: 2 });
      expect(storedUsernames(1)).toEqual(['hers.first', 'hers.second']);
    });
  });

  describe('the registered task handler (AU-A20)', () => {
    it('is registered under contact-export without Meta, and a duplicated job builds nothing twice', async () => {
      const contactExportPublicId = await insertPendingExport();
      const handler = containers.appDomain.instagramSendWork.taskHandlers[CONTACT_EXPORT_JOB_NAME];
      const context: InstagramSendTicketContext = {
        jobId: contactExportJobId({ contactExportPublicId, attemptNumber: 1 }),
        runInDatabaseSlot: (callback) => callback(),
        returnTicket: async () => {
          throw new Error('not returned');
        },
      };
      expect(handler?.callsMeta).toBe(false);

      for (let run = 0; run < 2; run += 1) {
        await handler?.run({
          organizationPublicId: organization.public_id,
          taskInput: handler.inputSchema.parse({
            contactExportPublicId,
            requesterUserPublicId: owner.public_id,
          }),
          context,
        });
      }

      expect(await readExportRow(contactExportPublicId)).toMatchObject({
        status: 'completed',
        row_count: 0,
      });
      expect(storage.putObject).toHaveBeenCalledTimes(1);
    });
  });
});
