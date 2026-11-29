import { describe, expect, it } from 'vitest';
import { serializeInstagramAnalytics } from '@/domains/app/sub-domains/instagram-analytics/instagram-analytics.serializer.js';

const ZERO = {
  dms_sent: 0,
  replies_received: 0,
  links_tapped: 0,
  emails_collected: 0,
  phones_collected: 0,
  new_contacts: 0,
  responses: 0,
  response_seconds_total: 0,
};

describe('serializeInstagramAnalytics (1.6)', () => {
  it('sums the periods, keeps the zero ones and rounds the average response', () => {
    const output = serializeInstagramAnalytics({
      periods: [
        {
          ...ZERO,
          periodStart: '2026-11-23',
          dms_sent: 2,
          responses: 1,
          response_seconds_total: 100,
        },
        { ...ZERO, periodStart: '2026-11-24' },
        {
          ...ZERO,
          periodStart: '2026-11-25',
          dms_sent: 1,
          responses: 2,
          response_seconds_total: 201,
        },
      ],
      from: '2026-11-23',
      to: '2026-11-25',
      time_zone: 'Asia/Kolkata',
      group_by: 'day',
    });
    expect(output.range).toEqual({
      from: '2026-11-23',
      to: '2026-11-25',
      time_zone: 'Asia/Kolkata',
      group_by: 'day',
    });
    expect(output.totals).toMatchObject({
      dms_sent: 3,
      responses: 3,
      average_response_seconds: 100,
    });
    expect(output.series.map((period) => period.average_response_seconds)).toEqual([
      100,
      null,
      101,
    ]);
    expect(Object.keys(output.series[0] ?? {})).not.toContain('response_seconds_total');
  });
});
