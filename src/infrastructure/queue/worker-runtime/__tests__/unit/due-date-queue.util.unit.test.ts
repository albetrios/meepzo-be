import { describe, expect, it, vi } from 'vitest';

const { loggerWarn } = vi.hoisted(() => ({ loggerWarn: vi.fn() }));

vi.mock('@/shared/utils/infrastructure/logger.util.js', () => ({
  logger: { info: vi.fn(), warn: loggerWarn, error: vi.fn(), debug: vi.fn() },
}));

import {
  type DueDateCursor,
  type DueDateRow,
  runDueDateQueue,
} from '@/infrastructure/queue/worker-runtime/due-date-queue.util.js';

/**
 * The due-date queue (fix-dm-engine-hardening K11, R13 / R14): pieces listed oldest due first after a
 * `(dueAt, id)` cursor, each worked one organization at a time, until a short piece or the budget;
 * an organization's failure is logged and skipped.
 */
describe('runDueDateQueue', () => {
  /** `count` due rows, alternating between two organizations, oldest first. */
  function dueRows(count: number): DueDateRow[] {
    return Array.from({ length: count }, (_, index) => ({
      id: index + 1,
      dueAt: new Date(1_000 + index),
      organizationId: index % 2 === 0 ? 1 : 2,
      organizationPublicId: index % 2 === 0 ? 'org_first' : 'org_second',
    }));
  }

  /** A listing over `rows` that honours the cursor. */
  function listing(rows: DueDateRow[]) {
    return vi.fn(async ({ after, limit }: { after: DueDateCursor | null; limit: number }) =>
      rows
        .filter(
          (row) =>
            after === null ||
            row.dueAt.getTime() > after.dueAt.getTime() ||
            (row.dueAt.getTime() === after.dueAt.getTime() && row.id > after.id),
        )
        .slice(0, limit),
    );
  }

  it('drains every piece in order, grouping each by organization, until a short one', async () => {
    const listDue = listing(dueRows(7));
    const worked: Array<[string, number[]]> = [];
    const outcome = await runDueDateQueue({
      context: { now: new Date(0), isBudgetSpent: () => false },
      pieceSize: 3,
      listDue,
      workOrganization: async ({ organizationPublicId, rows }) => {
        worked.push([organizationPublicId, rows.map((row) => row.id)]);
        return rows.length;
      },
      failureLogEvent: 'test.failed',
    });
    expect(outcome).toEqual({ done: 7, backlog: 0 });
    expect(listDue).toHaveBeenCalledTimes(3);
    expect(listDue.mock.calls[1]?.[0]).toEqual({
      after: { dueAt: new Date(1_002), id: 3 },
      limit: 3,
    });
    expect(worked).toEqual([
      ['org_first', [1, 3]],
      ['org_second', [2]],
      ['org_second', [4, 6]],
      ['org_first', [5]],
      ['org_first', [7]],
    ]);
  });

  it('stops when the budget is spent and reports the last full piece as backlog', async () => {
    const outcome = await runDueDateQueue({
      context: { now: new Date(0), isBudgetSpent: () => true },
      pieceSize: 3,
      listDue: listing(dueRows(7)),
      workOrganization: async ({ rows }) => rows.length,
      failureLogEvent: 'test.failed',
    });
    expect(outcome).toEqual({ done: 3, backlog: 3 });
  });

  it('logs and skips an organization that fails; the others are worked', async () => {
    const outcome = await runDueDateQueue({
      context: { now: new Date(0), isBudgetSpent: () => false },
      pieceSize: 10,
      listDue: listing(dueRows(4)),
      workOrganization: async ({ organizationPublicId, rows }) => {
        if (organizationPublicId === 'org_first') throw new Error('boom');
        return rows.length;
      },
      failureLogEvent: 'test.failed',
    });
    expect(outcome).toEqual({ done: 2, backlog: 0 });
    expect(loggerWarn).toHaveBeenCalledWith(
      expect.objectContaining({ organizationPublicId: 'org_first', rowCount: 2 }),
      'test.failed',
    );
  });
});
