import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, type Mocked, vi } from 'vitest';
import type { ObjectStoragePort } from '@/infrastructure/storage/object-storage.port.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { CONTACT_EXPORT_KEEP_HOURS } from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import { contact_exports } from '@/domains/app/sub-domains/contact/contact-export/contact-export.schema.js';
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
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createObjectStoragePortMock } from '@/tests/helpers/object-storage-mock.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createDomainContainers } from '@/worker-containers.js';

/**
 * The `contact-export` task (feat-audience WC-5, CE4–CE7 — ROUTE row R11): its strict input and
 * per-attempt job id, the processor running every unit in the ticket's database slot, and the
 * handler the app container registers on the shared `instagram-database-tasks` queue (AU-A20) —
 * a duplicated job builds nothing twice. Every statement runs in the job's organization scope.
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

  /** A `pending` export of the whole account, as RC-7 leaves it (attempt 1), inserted as the operator. */
  async function insertPendingExport(): Promise<string> {
    const contactExportPublicId = generatePublicId('contactExport');
    await getOperatorDatabase()
      .insert(contact_exports)
      .values({
        public_id: contactExportPublicId,
        organization_id: organization.id,
        channel_account_id: account.channel_account_id,
        requested_by_user_id: owner.id,
        selection: { contactPublicIds: null, filter: null },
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
    it('takes the export public id only, strictly', () => {
      const contactExportPublicId = generatePublicId('contactExport');

      expect(contactExportTaskInputSchema.parse({ contactExportPublicId })).toEqual({
        contactExportPublicId,
      });
      expect(() =>
        contactExportTaskInputSchema.parse({
          contactExportPublicId,
          organizationPublicId: organization.public_id,
        }),
      ).toThrow();
      expect(() =>
        contactExportTaskInputSchema.parse({ contactExportPublicId: generatePublicId('contact') }),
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
        taskInput: { contactExportPublicId },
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
          taskInput: handler.inputSchema.parse({ contactExportPublicId }),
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
