import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { ConflictError, NotFoundError } from '@/shared/errors/index.js';
import { SAVED_REPLIES_MAX_PER_ORGANIZATION } from '@/domains/app/sub-domains/saved-reply/saved-reply.constants.js';
import type { SavedReplyRepository } from '@/domains/app/sub-domains/saved-reply/saved-reply.repository.js';
import { SavedReplyService } from '@/domains/app/sub-domains/saved-reply/saved-reply.service.js';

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

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const SAVED_REPLY_PUBLIC_ID = 'svr_a1b2c3d4e5f6g7h8i9j0k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };
const createdAt = new Date('2026-11-27T09:00:00.000Z');

/** One saved reply row as the repository reads it. */
function savedReplyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 4,
    public_id: SAVED_REPLY_PUBLIC_ID,
    organization_id: 7,
    title: 'Shipping',
    text: 'We ship in 2 days.',
    use_count: 0,
    last_used_at: null,
    created_by_user_id: 11,
    updated_by_user_id: 11,
    created_at: createdAt,
    updated_at: createdAt,
    ...overrides,
  };
}

/** A unique violation of the title index as the driver throws it, wrapped as Drizzle does. */
function titleIndexViolation(): Error {
  return Object.assign(new Error('Failed query'), {
    cause: Object.assign(new Error('duplicate key value'), {
      code: '23505',
      constraint: 'idx_saved_replies_organization_title',
    }),
  });
}

/**
 * The saved-reply service's own decisions (feat-instagram-inbox routes-final § 3, SR3, the row cap)
 * with the repository mocked: the cap under the add lock, a title taken in any case before the
 * write and a lost race on the index, the team check, a change that changes nothing, the delete.
 */
describe('SavedReplyService', () => {
  let repository: {
    lockOrganizationAdds: ReturnType<typeof vi.fn>;
    countForOrganization: ReturnType<typeof vi.fn>;
    isTitleTaken: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    findByPublicId: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let organizationType: string;
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: organizationType })),
    resolveUserInternalIdByPublicId: vi.fn(async () => 11),
    resolveUserPublicIdByInternalId: vi.fn(async () => caller.userPublicId),
  } as unknown as OrganizationService;

  beforeEach(() => {
    organizationType = 'TEAM';
    repository = {
      lockOrganizationAdds: vi.fn(async () => undefined),
      countForOrganization: vi.fn(async () => 3),
      isTitleTaken: vi.fn(async () => false),
      insert: vi.fn(async () => savedReplyRow()),
      findByPublicId: vi.fn(async () => savedReplyRow()),
      update: vi.fn(async () => savedReplyRow({ title: 'Delivery' })),
      delete: vi.fn(async () => true),
    };
  });

  function service(): SavedReplyService {
    return new SavedReplyService(
      repository as unknown as SavedReplyRepository,
      organizationService,
    );
  }

  it('adds a reply under the organization’s add lock and answers the object', async () => {
    const answer = await service().createSavedReply({
      caller,
      input: { title: 'Shipping', text: 'We ship in 2 days.' },
    });
    expect(repository.lockOrganizationAdds).toHaveBeenCalledWith(7);
    expect(repository.insert).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 7, title: 'Shipping', createdByUserId: 11 }),
    );
    expect(answer).toMatchObject({ id: SAVED_REPLY_PUBLIC_ID, use_count: 0, last_used_at: null });
  });

  it('refuses an add at the cap with 409 resource_limit_reached before writing', async () => {
    repository.countForOrganization.mockResolvedValueOnce(SAVED_REPLIES_MAX_PER_ORGANIZATION);
    const refused = service().createSavedReply({
      caller,
      input: { title: 'One more', text: 'Hi' },
    });
    await expect(refused).rejects.toBeInstanceOf(ConflictError);
    await expect(refused).rejects.toMatchObject({ reason: 'resource_limit_reached' });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('refuses a title taken in any case with 409 saved_reply_title_taken (SR3)', async () => {
    repository.isTitleTaken.mockResolvedValueOnce(true);
    const refused = service().createSavedReply({
      caller,
      input: { title: 'SHIPPING', text: 'Hi' },
    });
    await expect(refused).rejects.toMatchObject({ reason: 'saved_reply_title_taken' });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('turns a lost race on the title index into 409 saved_reply_title_taken', async () => {
    repository.insert.mockRejectedValueOnce(titleIndexViolation());
    const refused = service().createSavedReply({
      caller,
      input: { title: 'Shipping', text: 'Hi' },
    });
    await expect(refused).rejects.toMatchObject({ reason: 'saved_reply_title_taken' });
  });

  it('answers 422 on a write and 404 team_organization_required on a read for a personal organization', async () => {
    organizationType = 'PERSONAL';
    await expect(
      service().createSavedReply({ caller, input: { title: 'Shipping', text: 'Hi' } }),
    ).rejects.toMatchObject({ statusCode: 422 });
    await expect(
      service().getSavedReply({ scope, savedReplyPublicId: SAVED_REPLY_PUBLIC_ID }),
    ).rejects.toMatchObject({ reason: 'team_organization_required' });
  });

  it('changes nothing and reports no field when the body repeats what is stored', async () => {
    const result = await service().updateSavedReply({
      caller,
      savedReplyPublicId: SAVED_REPLY_PUBLIC_ID,
      input: { title: 'Shipping', text: undefined, expectedUpdatedAt: undefined },
    });
    expect(result.changedFields).toEqual([]);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('checks a new title against the others, not itself, and reports the changed fields', async () => {
    const result = await service().updateSavedReply({
      caller,
      savedReplyPublicId: SAVED_REPLY_PUBLIC_ID,
      input: { title: 'Delivery', text: 'New text', expectedUpdatedAt: undefined },
    });
    expect(repository.isTitleTaken).toHaveBeenCalledWith({
      organizationId: 7,
      title: 'Delivery',
      exceptSavedReplyId: 4,
    });
    expect(result.changedFields).toEqual(['title', 'text']);
  });

  it('answers 409 record_changed for a stale expected_updated_at', async () => {
    const refused = service().updateSavedReply({
      caller,
      savedReplyPublicId: SAVED_REPLY_PUBLIC_ID,
      input: { title: 'Delivery', text: undefined, expectedUpdatedAt: '2026-11-27T08:00:00.000Z' },
    });
    await expect(refused).rejects.toMatchObject({ reason: 'record_changed' });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('answers 404 saved_reply_not_found for a reply that is not the organization’s', async () => {
    repository.findByPublicId.mockResolvedValue(null);
    await expect(
      service().getSavedReply({ scope, savedReplyPublicId: SAVED_REPLY_PUBLIC_ID }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      service().deleteSavedReply({ caller, savedReplyPublicId: SAVED_REPLY_PUBLIC_ID }),
    ).rejects.toMatchObject({ reason: 'saved_reply_not_found' });
    expect(repository.delete).not.toHaveBeenCalled();
  });
});
