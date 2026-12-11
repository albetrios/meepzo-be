import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ContactTagRepository } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.repository.js';
import {
  type ContactTagJobPort,
  type ContactTagPreparedJob,
  ContactTagService,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.service.js';
import type { ContactTagRow } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.types.js';

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

const ORGANIZATION_PUBLIC_ID = 'org_aaaaaaaaaaaaaaaaaaaaa';
const TAG_PUBLIC_ID = 'ctag_aaaaaaaaaaaaaaaaaaaaa';

function tagRow(overrides: Partial<ContactTagRow> = {}): ContactTagRow {
  return {
    id: 31,
    public_id: TAG_PUBLIC_ID,
    organization_id: 7,
    channel_account_id: 11,
    channel_account_public_id: 'cha_aaaaaaaaaaaaaaaaaaaaa',
    name: 'vip',
    color: 'gray',
    created_at: new Date('2026-12-01T00:00:00Z'),
    updated_at: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
  };
}

/**
 * The tag delete (feat-notifications-links-tags-and-inbox routes-final § 2, route 5, CG7, CG10) with
 * the repository, the organization read and the bulk-action port mocked: a team organization only,
 * the tag locked inside the caller's organization, a running change on the same name refused, the
 * row deleted and the `remove_tag` job recorded in the unit — and queued only after it commits.
 */
describe('ContactTagService.deleteTag', () => {
  let repository: {
    lockByPublicIds: ReturnType<typeof vi.fn>;
    findNamesWithRunningChange: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let organizationService: { requireOrganizationByPublicId: ReturnType<typeof vi.fn> };
  let jobPort: { recordTagJob: ReturnType<typeof vi.fn>; enqueueTagJob: ReturnType<typeof vi.fn> };
  let service: ContactTagService;
  const caller = {
    scope: { organizationPublicId: ORGANIZATION_PUBLIC_ID } as OrganizationPrincipalDatabaseScope,
    userPublicId: 'usr_aaaaaaaaaaaaaaaaaaaaa',
  };
  const preparedJob = { matchedCount: 3 } as unknown as ContactTagPreparedJob;

  beforeEach(() => {
    repository = {
      lockByPublicIds: vi.fn(async () => [tagRow()]),
      findNamesWithRunningChange: vi.fn(async () => new Set<string>()),
      delete: vi.fn(async () => undefined),
    };
    organizationService = {
      requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: 'TEAM' })),
    };
    jobPort = {
      recordTagJob: vi.fn(async () => preparedJob),
      enqueueTagJob: vi.fn(async () => undefined),
    };
    service = new ContactTagService({
      repository: repository as unknown as ContactTagRepository,
      organizationService: organizationService as never,
      jobPort: () => jobPort as unknown as ContactTagJobPort,
    });
  });

  it('deletes the row, records the remove_tag job in the unit, then queues it', async () => {
    await service.deleteTag({ caller, contactTagPublicId: TAG_PUBLIC_ID });
    expect(repository.lockByPublicIds).toHaveBeenCalledWith({
      organizationId: 7,
      publicIds: [TAG_PUBLIC_ID],
    });
    expect(repository.delete).toHaveBeenCalledWith({ organizationId: 7, contactTagId: 31 });
    expect(jobPort.recordTagJob).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 7,
        organizationPublicId: ORGANIZATION_PUBLIC_ID,
        channelAccountId: 11,
        action: 'remove_tag',
        tag: 'vip',
        targetTag: null,
        actorUserPublicId: caller.userPublicId,
      }),
    );
    expect(jobPort.enqueueTagJob).toHaveBeenCalledWith(preparedJob);
    expect(jobPort.recordTagJob.mock.invocationCallOrder[0]).toBeLessThan(
      jobPort.enqueueTagJob.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it('queues nothing when no contact holds the tag (the port records no job)', async () => {
    jobPort.recordTagJob.mockResolvedValueOnce(null);
    await service.deleteTag({ caller, contactTagPublicId: TAG_PUBLIC_ID });
    expect(repository.delete).toHaveBeenCalledOnce();
    expect(jobPort.enqueueTagJob).not.toHaveBeenCalled();
  });

  it('answers 404 for a tag not in the organization, and changes nothing', async () => {
    repository.lockByPublicIds.mockResolvedValueOnce([]);
    await expect(
      service.deleteTag({ caller, contactTagPublicId: TAG_PUBLIC_ID }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(repository.delete).not.toHaveBeenCalled();
    expect(jobPort.recordTagJob).not.toHaveBeenCalled();
  });

  it('answers 409 while a tag job is changing the same name (CG7)', async () => {
    repository.findNamesWithRunningChange.mockResolvedValueOnce(new Set(['vip']));
    await expect(
      service.deleteTag({ caller, contactTagPublicId: TAG_PUBLIC_ID }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('answers 422 for a personal organization before reading any tag', async () => {
    organizationService.requireOrganizationByPublicId.mockResolvedValueOnce({
      id: 7,
      type: 'PERSONAL',
    });
    await expect(
      service.deleteTag({ caller, contactTagPublicId: TAG_PUBLIC_ID }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(repository.lockByPublicIds).not.toHaveBeenCalled();
  });
});
