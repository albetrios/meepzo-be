import { describe, expect, it } from 'vitest';
import { trackRepairDutySecondsBehind } from '@/infrastructure/observability/metrics/prometheus-metrics.js';

describe('trackRepairDutySecondsBehind (fix-dm-engine-hardening R1)', () => {
  it('answers 0 while a duty keeps catching up', () => {
    expect(
      trackRepairDutySecondsBehind({ duty: 'keeps-up', backlog: 0, nowMilliseconds: 1_000 }),
    ).toBe(0);
    expect(
      trackRepairDutySecondsBehind({ duty: 'keeps-up', backlog: 0, nowMilliseconds: 61_000 }),
    ).toBe(0);
  });

  it('counts the seconds since the last round that caught up', () => {
    trackRepairDutySecondsBehind({ duty: 'falls-behind', backlog: 0, nowMilliseconds: 0 });
    expect(
      trackRepairDutySecondsBehind({ duty: 'falls-behind', backlog: 500, nowMilliseconds: 60_000 }),
    ).toBe(60);
    expect(
      trackRepairDutySecondsBehind({
        duty: 'falls-behind',
        backlog: 500,
        nowMilliseconds: 300_000,
      }),
    ).toBe(300);
  });

  it('resets to 0 when the duty catches up again', () => {
    trackRepairDutySecondsBehind({ duty: 'recovers', backlog: 0, nowMilliseconds: 0 });
    trackRepairDutySecondsBehind({ duty: 'recovers', backlog: 10, nowMilliseconds: 120_000 });
    expect(
      trackRepairDutySecondsBehind({ duty: 'recovers', backlog: 0, nowMilliseconds: 180_000 }),
    ).toBe(0);
    expect(
      trackRepairDutySecondsBehind({ duty: 'recovers', backlog: 10, nowMilliseconds: 240_000 }),
    ).toBe(60);
  });

  it('starts counting from its first round when it has never caught up in this process', () => {
    expect(
      trackRepairDutySecondsBehind({
        duty: 'never-caught-up',
        backlog: 7,
        nowMilliseconds: 10_000,
      }),
    ).toBe(0);
    expect(
      trackRepairDutySecondsBehind({
        duty: 'never-caught-up',
        backlog: 7,
        nowMilliseconds: 40_000,
      }),
    ).toBe(30);
  });
});
