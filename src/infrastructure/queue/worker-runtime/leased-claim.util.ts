/**
 * Thrown by {@link LeasedClaim.assertLeaseHeld} when a claim's lease ran out before its outside
 * call began: the repair may already own the claimed row, so the call must not happen.
 */
export class LeaseLostError extends Error {
  constructor(readonly expiredAtMilliseconds: number) {
    super('leased claim: the lease ran out before the call');
    this.name = 'LeaseLostError';
  }
}

/**
 * A claim held for a limited time (fix-dm-engine-hardening K11, SNM1): the token the claim's commit
 * wrote (an attempt's key) and the local deadline of its lease.
 *
 * @remarks
 * Notes: the deadline is measured from **before** the claim's commit, so it ends no later than the
 * lease the database records (the repair reads its own clock, never this one).
 */
export interface LeasedClaim<TToken> {
  /** What the claim's commit wrote — the fence a later save is checked against. */
  readonly token: TToken;
  /** The local time (epoch milliseconds) the lease ends. */
  readonly expiresAtMilliseconds: number;
  /** Whether the lease still holds now. */
  isLeaseHeld(): boolean;
  /** Throws {@link LeaseLostError} when the lease no longer holds. */
  assertLeaseHeld(): void;
}

/**
 * Runs one leased claim (fix-dm-engine-hardening K11, SNM1): starts the lease clock, commits the
 * claim, and answers the claim's token with its lease — or `null` when nothing was claimed.
 *
 * @remarks
 * - **Algorithm:** reads the clock, then runs `claim`; the lease ends `leaseMilliseconds` after
 *   that first reading, so a slow commit only shortens it. The caller checks
 *   {@link LeasedClaim.assertLeaseHeld} right before its outside call (a provider call that cannot
 *   be taken back) and never after: facts the call returns are recorded unfenced.
 * - **Failure modes:** `claim`'s errors propagate (nothing was claimed).
 * - **Side effects:** none of its own; `claim` commits.
 * - **Notes:** the one shared helper of the fenced send; the database's lease (the claimed row's
 *   time) is what a repair settles by, so this local deadline is the stricter of the two.
 */
export async function runLeasedClaim<TClaim, TToken>({
  leaseMilliseconds,
  claim,
  tokenOf,
  clock = Date.now,
}: {
  leaseMilliseconds: number;
  /** The claim's one commit; `null` when nothing was claimed. */
  claim: () => Promise<TClaim>;
  /** The token of a claim, or `null` when the claim answered a refusal. */
  tokenOf: (claimed: TClaim) => TToken | null;
  clock?: () => number;
}): Promise<{ claimed: TClaim; lease: LeasedClaim<TToken> | null }> {
  const startedAtMilliseconds = clock();
  const claimed = await claim();
  const token = tokenOf(claimed);
  if (token === null) return { claimed, lease: null };
  const expiresAtMilliseconds = startedAtMilliseconds + leaseMilliseconds;
  const isLeaseHeld = () => clock() < expiresAtMilliseconds;
  return {
    claimed,
    lease: {
      token,
      expiresAtMilliseconds,
      isLeaseHeld,
      assertLeaseHeld: () => {
        if (!isLeaseHeld()) throw new LeaseLostError(expiresAtMilliseconds);
      },
    },
  };
}
