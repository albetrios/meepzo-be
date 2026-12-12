import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { NotFoundError, ValidationError } from '@/shared/errors/index.js';
import type { BroadcastSegmentRepository } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.repository.js';
import { BroadcastSegmentService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.service.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import type { SegmentFeatureCheck } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.types.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.dto.js';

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

const conditionLookup = vi.hoisted(() => ({
  findAccountAutomationIds: vi.fn(async () => new Map<string, number>()),
  findAccountBroadcastIds: vi.fn(async () => new Map<string, number>()),
  findAccountProperties: vi.fn(async () => new Map()),
}));
vi.mock(
  '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      BroadcastSegmentConditionRepository: class {
        findAccountAutomationIds = conditionLookup.findAccountAutomationIds;
        findAccountBroadcastIds = conditionLookup.findAccountBroadcastIds;
        findAccountProperties = conditionLookup.findAccountProperties;
      },
    };
  },
);

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const ACCOUNT_PUBLIC_ID = 'cha_a1b2c3d4e5f6g7h8i9j0k';
const AUTOMATION_PUBLIC_ID = 'aut_a1b2c3d4e5f6g7h8i9j0k';
const BROADCAST_PUBLIC_ID = 'brc_a1b2c3d4e5f6g7h8i9j0k';
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });
const caller = { scope, userPublicId: 'usr_a1b2c3d4e5f6g7h8i9j0k' };

/** A one-condition tree. */
function only(condition: SegmentConditions['items'][number]): SegmentConditions {
  return { op: 'and', items: [condition] };
}

/**
 * The segment service's resolution of a `clicked_link` condition's ids
 * (feat-notifications-links-tags-and-inbox routes-final § 5, BT2, § 5.9) with the repository mocked:
 * `404 automation_not_found` / `broadcast_not_found` when not the account's, the `automation`
 * field's `400` kept, and the resolved broadcast handed to the count in the one id map.
 */
describe('BroadcastSegmentService — clicked_link ids', () => {
  let repository: {
    findChannelAccount: ReturnType<typeof vi.fn>;
    countAudience: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
  };
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({ id: 7, type: 'TEAM' })),
    resolveUserInternalIdByPublicId: vi.fn(async () => 11),
    resolveUserPublicIdsByInternalIds: vi.fn(async () => new Map([[11, caller.userPublicId]])),
  } as unknown as OrganizationService;
  const featureCheck = vi.fn(async () => ({ isAllowed: true }));

  beforeEach(() => {
    conditionLookup.findAccountAutomationIds.mockReset();
    conditionLookup.findAccountAutomationIds.mockResolvedValue(new Map());
    conditionLookup.findAccountBroadcastIds.mockReset();
    conditionLookup.findAccountBroadcastIds.mockResolvedValue(new Map());
    conditionLookup.findAccountProperties.mockReset();
    conditionLookup.findAccountProperties.mockResolvedValue(new Map());
    repository = {
      findChannelAccount: vi.fn(async () => ({
        id: 3,
        public_id: ACCOUNT_PUBLIC_ID,
        channel: 'instagram',
      })),
      countAudience: vi.fn(async () => ({
        matched: 4,
        canReceiveNow: 1,
        skippedInAutomation: 0,
        countedAt: new Date('2026-12-11T10:00:00.000Z'),
      })),
      insert: vi.fn(),
    };
  });

  function service(): BroadcastSegmentService {
    return new BroadcastSegmentService(
      repository as unknown as BroadcastSegmentRepository,
      new BroadcastSegmentConditionService(),
      organizationService,
      featureCheck as unknown as SegmentFeatureCheck,
    );
  }

  function create(conditions: SegmentConditions): Promise<unknown> {
    return service().createSegment({
      caller,
      input: { channelAccountPublicId: ACCOUNT_PUBLIC_ID, name: 'Clicked', conditions },
    });
  }

  it("answers 404 automation_not_found for a clicked_link automation that is not the account's", async () => {
    const refused = create(
      only({ field: 'clicked_link', state: 'clicked', automation_id: AUTOMATION_PUBLIC_ID }),
    );
    await expect(refused).rejects.toBeInstanceOf(NotFoundError);
    await expect(refused).rejects.toMatchObject({ reason: 'automation_not_found' });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it("answers 404 broadcast_not_found for a clicked_link broadcast that is not the account's", async () => {
    const refused = create(
      only({ field: 'clicked_link', state: 'not_clicked', broadcast_id: BROADCAST_PUBLIC_ID }),
    );
    await expect(refused).rejects.toBeInstanceOf(NotFoundError);
    await expect(refused).rejects.toMatchObject({ reason: 'broadcast_not_found' });
    expect(conditionLookup.findAccountBroadcastIds).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 3,
      broadcastPublicIds: [BROADCAST_PUBLIC_ID],
    });
    expect(repository.insert).not.toHaveBeenCalled();
  });

  it('keeps 400 on conditions for an automation-field id, ahead of a clicked_link one (BC12)', async () => {
    const refused = create({
      op: 'and',
      items: [
        { field: 'automation', automation_id: AUTOMATION_PUBLIC_ID, state: 'started' },
        { field: 'clicked_link', state: 'clicked', broadcast_id: BROADCAST_PUBLIC_ID },
      ],
    });
    await expect(refused).rejects.toBeInstanceOf(ValidationError);
  });

  it('reads no broadcast when the tree names none', async () => {
    await service().countAudience({
      caller,
      input: {
        channelAccountPublicId: ACCOUNT_PUBLIC_ID,
        conditions: only({ field: 'clicked_link', state: 'clicked' }),
      },
    });
    expect(conditionLookup.findAccountBroadcastIds).toHaveBeenCalledWith({
      organizationId: 7,
      channelAccountId: 3,
      broadcastPublicIds: [],
    });
    expect(repository.countAudience).toHaveBeenCalledTimes(1);
  });

  it('counts with the resolved automation and broadcast in one id map (BT2)', async () => {
    conditionLookup.findAccountAutomationIds.mockResolvedValueOnce(
      new Map([[AUTOMATION_PUBLIC_ID, 21]]),
    );
    conditionLookup.findAccountBroadcastIds.mockResolvedValueOnce(
      new Map([[BROADCAST_PUBLIC_ID, 34]]),
    );
    const conditions: SegmentConditions = {
      op: 'or',
      items: [
        { field: 'clicked_link', state: 'clicked', automation_id: AUTOMATION_PUBLIC_ID },
        { field: 'clicked_link', state: 'not_clicked', broadcast_id: BROADCAST_PUBLIC_ID },
      ],
    };
    const answer = await service().countAudience({
      caller,
      input: { channelAccountPublicId: ACCOUNT_PUBLIC_ID, conditions },
    });
    expect(answer.matched).toBe(4);
    expect(repository.countAudience).toHaveBeenCalledTimes(1);
    expect(repository.countAudience.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ where: expect.anything() }),
    );
  });
});
