import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { InstagramSendGateService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-gate.service.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';

/**
 * Gate 1 as an atomic semaphore on the real Redis (fix-dm-engine-hardening R17 § 6 SN7, SNC4, K9,
 * F17, AC-17; `FAIR_SENDING_ENABLED` on in the harness): `redis-semaphore.util.ts` prunes, counts
 * and adds in one step, so a burst never passes the hour limit; a given-back place frees its slot.
 */
describe('InstagramSendGateService gate 1 — integration (SN7)', () => {
  let app: FastifyInstance;
  const gate = new InstagramSendGateService({
    laneService: new InstagramSendLaneService(
      new InstagramSendLaneRepository(),
      new InstagramSendStopRepository(),
    ),
  });
  const scope = PRINCIPAL_SCOPE.JOB({ organizationPublicId: 'org_gateonegateonegateone' });
  const input = {
    scope,
    channelAccountPublicId: 'cha_gateonegateonegateone',
    countGroup: 'fast' as const,
    hourLimit: 3,
  };

  // The app connects the shared Redis client (gate 1's).
  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  it('a burst of claims passes at most the hour limit; the rest are refused (Postgres decides them)', async () => {
    const answers = await Promise.all(Array.from({ length: 10 }, () => gate.claimGateOne(input)));
    const passed = answers.filter((answer) => answer.kind === 'passed');
    expect(passed).toHaveLength(3);
    expect(answers.filter((answer) => answer.kind === 'refused')).toHaveLength(7);
    expect(await gate.readGateOneCount(input)).toBe(3);

    // A give-back (a sure "not sent", a refused claim) frees the place at once.
    const first = passed[0];
    if (first?.kind !== 'passed') throw new Error('expected a place');
    await gate.giveBackGateOne(first.slot);
    expect(await gate.readGateOneCount(input)).toBe(2);
    expect((await gate.claimGateOne(input)).kind).toBe('passed');
    expect((await gate.claimGateOne(input)).kind).toBe('refused');
  });

  it('a follow check or a hide (no count group) passes with no place to give back', async () => {
    expect(await gate.claimGateOne({ ...input, countGroup: 'none' })).toEqual({
      kind: 'passed',
      slot: null,
    });
    await gate.giveBackGateOne(null);
  });
});
