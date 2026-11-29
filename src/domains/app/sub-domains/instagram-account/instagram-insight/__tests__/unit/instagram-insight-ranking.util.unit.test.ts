import { describe, expect, it } from 'vitest';
import { rankInstagramMediaInsights } from '@/domains/app/sub-domains/instagram-account/instagram-insight/instagram-insight-ranking.util.js';

const candidates = [
  { instagramMediaId: '17900000000000001', latestMetrics: { reach: 50 }, dmsStarted: 4 },
  { instagramMediaId: '17900000000000002', latestMetrics: { reach: 90 }, dmsStarted: 4 },
  { instagramMediaId: '17900000000000003', latestMetrics: null, dmsStarted: 9 },
];
const filters = { channel_account_id: 7, from: '2026-11-01', to: '2026-11-29' };

describe('rankInstagramMediaInsights (route 186)', () => {
  it('ranks by the sort high to low, a missing value last, then the newer post first', () => {
    const byDms = rankInstagramMediaInsights({
      candidates,
      sort: 'dms_started',
      limit: 10,
      after: undefined,
      filters,
    });
    const byReach = rankInstagramMediaInsights({
      candidates,
      sort: 'reach',
      limit: 10,
      after: undefined,
      filters,
    });

    expect(byDms.items.map((item) => item.instagramMediaId)).toEqual([
      '17900000000000003',
      '17900000000000002',
      '17900000000000001',
    ]);
    expect(byReach.items.map((item) => [item.instagramMediaId, item.rankValue])).toEqual([
      ['17900000000000002', 90],
      ['17900000000000001', 50],
      ['17900000000000003', null],
    ]);
    expect(byReach.has_more).toBe(false);
    expect(byReach.next_cursor).toBeNull();
  });

  it('pages by keyset: the next page starts after the last item, a cursor of other filters restarts', () => {
    const first = rankInstagramMediaInsights({
      candidates,
      sort: 'reach',
      limit: 2,
      after: undefined,
      filters,
    });
    const second = rankInstagramMediaInsights({
      candidates,
      sort: 'reach',
      limit: 2,
      after: first.next_cursor ?? undefined,
      filters,
    });
    const otherRange = rankInstagramMediaInsights({
      candidates,
      sort: 'reach',
      limit: 2,
      after: first.next_cursor ?? undefined,
      filters: { ...filters, from: '2026-10-01' },
    });

    expect(first.has_more).toBe(true);
    expect(second.items.map((item) => item.instagramMediaId)).toEqual(['17900000000000003']);
    expect(second.has_more).toBe(false);
    expect(otherRange.items.map((item) => item.instagramMediaId)).toEqual([
      '17900000000000002',
      '17900000000000001',
    ]);
  });
});
