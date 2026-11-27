import { describe, expect, it } from 'vitest';
import {
  LeaseLostError,
  runLeasedClaim,
} from '@/infrastructure/queue/worker-runtime/leased-claim.util.js';

describe('runLeasedClaim (fix-dm-engine-hardening K11)', () => {
  it('starts the lease before the claim, so a slow commit only shortens it', async () => {
    let now = 1_000;
    const { lease } = await runLeasedClaim({
      leaseMilliseconds: 500,
      clock: () => now,
      claim: async () => {
        now += 400;
        return { attemptId: 7 };
      },
      tokenOf: (claimed) => claimed,
    });
    expect(lease?.token).toEqual({ attemptId: 7 });
    expect(lease?.expiresAtMilliseconds).toBe(1_500);
    expect(lease?.isLeaseHeld()).toBe(true);
    now = 1_500;
    expect(lease?.isLeaseHeld()).toBe(false);
    expect(() => lease?.assertLeaseHeld()).toThrow(LeaseLostError);
  });

  it('answers no lease for a refused claim', async () => {
    const { claimed, lease } = await runLeasedClaim({
      leaseMilliseconds: 500,
      claim: async () => 'refused' as const,
      tokenOf: () => null,
    });
    expect(claimed).toBe('refused');
    expect(lease).toBeNull();
  });
});
