import { describe, expect, it } from 'vitest';
import {
  ChannelConnectionUsageMeter,
  USAGE_METER_FLUSH_MILLISECONDS,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-usage-meter.js';

describe('ChannelConnectionUsageMeter (fix-dm-engine-hardening R6, CC5, CC6)', () => {
  it('flushes the first reading, then at most every 10 s while no line is crossed', () => {
    const meter = new ChannelConnectionUsageMeter();
    expect(meter.shouldFlush({ key: 'k', highestPercent: 10, nowMilliseconds: 0 })).toBe(true);
    expect(meter.shouldFlush({ key: 'k', highestPercent: 30, nowMilliseconds: 5_000 })).toBe(false);
    expect(
      meter.shouldFlush({
        key: 'k',
        highestPercent: 40,
        nowMilliseconds: USAGE_METER_FLUSH_MILLISECONDS,
      }),
    ).toBe(true);
  });

  it('flushes at once when a reading crosses 80 % or 95 %, either way', () => {
    const meter = new ChannelConnectionUsageMeter();
    meter.shouldFlush({ key: 'k', highestPercent: 50, nowMilliseconds: 0 });
    expect(meter.shouldFlush({ key: 'k', highestPercent: 81, nowMilliseconds: 100 })).toBe(true);
    expect(meter.shouldFlush({ key: 'k', highestPercent: 96, nowMilliseconds: 200 })).toBe(true);
    expect(meter.shouldFlush({ key: 'k', highestPercent: 97, nowMilliseconds: 300 })).toBe(false);
    expect(meter.shouldFlush({ key: 'k', highestPercent: 60, nowMilliseconds: 400 })).toBe(true);
  });

  it('keeps each key apart', () => {
    const meter = new ChannelConnectionUsageMeter();
    expect(meter.shouldFlush({ key: 'a', highestPercent: 10, nowMilliseconds: 0 })).toBe(true);
    expect(meter.shouldFlush({ key: 'b', highestPercent: 10, nowMilliseconds: 1 })).toBe(true);
  });

  it('brakes only the top callers from 80 % app usage, and everyone from 95 %', () => {
    const meter = new ChannelConnectionUsageMeter();
    const now = 10 * 60_000;
    for (let call = 0; call < 90; call += 1) {
      meter.recordCall({ organizationPublicId: 'org_heavy', nowMilliseconds: now });
    }
    for (let call = 0; call < 10; call += 1) {
      meter.recordCall({ organizationPublicId: 'org_light', nowMilliseconds: now });
    }
    expect(meter.isBraked({ organizationPublicId: 'org_heavy', nowMilliseconds: now })).toBe(false);
    meter.recordAppUsage(85);
    expect(meter.isBraked({ organizationPublicId: 'org_heavy', nowMilliseconds: now })).toBe(true);
    expect(meter.isBraked({ organizationPublicId: 'org_light', nowMilliseconds: now })).toBe(false);
    meter.recordAppUsage(96);
    expect(meter.isBraked({ organizationPublicId: 'org_light', nowMilliseconds: now })).toBe(true);
  });

  it('forgets calls older than the 5-minute window', () => {
    const meter = new ChannelConnectionUsageMeter();
    meter.recordCall({ organizationPublicId: 'org_old', nowMilliseconds: 0 });
    meter.recordCall({ organizationPublicId: 'org_new', nowMilliseconds: 10 * 60_000 });
    expect(
      meter.readCallShare({ organizationPublicId: 'org_old', nowMilliseconds: 10 * 60_000 }),
    ).toBe(0);
    expect(
      meter.readCallShare({ organizationPublicId: 'org_new', nowMilliseconds: 10 * 60_000 }),
    ).toBe(1);
  });
});
