import { describe, expect, it } from 'vitest';
import {
  endRepairDutyRound,
  readRepairDutySecondsBehind,
  startRepairDutyRound,
} from '@/infrastructure/observability/metrics/prometheus-metrics.js';

/** One round of `duty` from `startedAt` to `endedAt` (ms), caught up or not. */
function round({
  duty,
  startedAt,
  endedAt,
  isCaughtUp,
}: {
  duty: string;
  startedAt: number;
  endedAt: number;
  isCaughtUp: boolean;
}): void {
  startRepairDutyRound({ duty, nowMilliseconds: startedAt });
  endRepairDutyRound({ duty, isCaughtUp, nowMilliseconds: endedAt });
}

/** `repair_duty_seconds_behind{duty}` as a scrape at `nowMilliseconds` reads it. */
function behindAt({ duty, nowMilliseconds }: { duty: string; nowMilliseconds: number }) {
  return readRepairDutySecondsBehind({ nowMilliseconds }).get(duty);
}

describe('repair_duty_seconds_behind — computed at the scrape (fix-dm-engine-hardening R1)', () => {
  it('reads 0 while a duty keeps catching up, between rounds too', () => {
    round({ duty: 'keeps-up', startedAt: 0, endedAt: 1_000, isCaughtUp: true });
    expect(behindAt({ duty: 'keeps-up', nowMilliseconds: 30_000 })).toBe(0);
    round({ duty: 'keeps-up', startedAt: 60_000, endedAt: 61_000, isCaughtUp: true });
    expect(behindAt({ duty: 'keeps-up', nowMilliseconds: 90_000 })).toBe(0);
  });

  it('grows while a round hangs, even though the duty was caught up before it', () => {
    round({ duty: 'hangs', startedAt: 0, endedAt: 1_000, isCaughtUp: true });
    startRepairDutyRound({ duty: 'hangs', nowMilliseconds: 60_000 });
    expect(behindAt({ duty: 'hangs', nowMilliseconds: 90_000 })).toBe(30);
    // Past the sends tier's page threshold (5 min) with no round ever finishing.
    expect(behindAt({ duty: 'hangs', nowMilliseconds: 60_000 + 400_000 })).toBe(400);
    endRepairDutyRound({ duty: 'hangs', isCaughtUp: true, nowMilliseconds: 470_000 });
    expect(behindAt({ duty: 'hangs', nowMilliseconds: 480_000 })).toBe(0);
  });

  it('a fresh process with a backlog never reports 0: from its first round’s start, growing while the next runs', () => {
    round({ duty: 'fresh-backlog', startedAt: 10_000, endedAt: 50_000, isCaughtUp: false });
    expect(behindAt({ duty: 'fresh-backlog', nowMilliseconds: 55_000 })).toBe(40);
    startRepairDutyRound({ duty: 'fresh-backlog', nowMilliseconds: 70_000 });
    expect(behindAt({ duty: 'fresh-backlog', nowMilliseconds: 100_000 })).toBe(90);
    endRepairDutyRound({ duty: 'fresh-backlog', isCaughtUp: false, nowMilliseconds: 110_000 });
    expect(behindAt({ duty: 'fresh-backlog', nowMilliseconds: 115_000 })).toBe(100);
  });

  it('a failed round counts as behind until a round catches up again', () => {
    startRepairDutyRound({ duty: 'fails', nowMilliseconds: 0 });
    endRepairDutyRound({
      duty: 'fails',
      isCaughtUp: false,
      roundStartedAtMilliseconds: 0,
      nowMilliseconds: 5_000,
    });
    expect(behindAt({ duty: 'fails', nowMilliseconds: 6_000 })).toBe(5);
    round({ duty: 'fails', startedAt: 60_000, endedAt: 61_000, isCaughtUp: true });
    expect(behindAt({ duty: 'fails', nowMilliseconds: 62_000 })).toBe(0);
  });

  it('does not drift between rounds — a process whose duty another instance runs keeps its last value', () => {
    round({ duty: 'moved-away', startedAt: 0, endedAt: 40_000, isCaughtUp: false });
    expect(behindAt({ duty: 'moved-away', nowMilliseconds: 41_000 })).toBe(40);
    expect(behindAt({ duty: 'moved-away', nowMilliseconds: 3_600_000 })).toBe(40);
  });

  it('reports only the duties this process has run', () => {
    expect(behindAt({ duty: 'never-run', nowMilliseconds: 1_000 })).toBeUndefined();
  });
});
