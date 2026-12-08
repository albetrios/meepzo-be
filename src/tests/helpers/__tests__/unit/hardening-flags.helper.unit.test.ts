import { describe, expect, it } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { ENV_VAR_REGISTRY, envSchemaDefaults } from '@/shared/config/env-schema.js';
import {
  HARDENING_FLAGS,
  describeWithHardeningFlags,
  setHardeningFlags,
  withHardeningFlags,
} from '@/tests/helpers/hardening-flags.helper.js';

describe('HARDENING_FLAGS', () => {
  it('lists exactly the DM engine hardening steps of the env schema, each off by default and on in the harness', () => {
    const schemaSteps = Object.entries(ENV_VAR_REGISTRY)
      .filter(([, spec]) => spec.description.includes('of the DM engine hardening'))
      .map(([name]) => name);
    expect([...HARDENING_FLAGS].sort()).toEqual(schemaSteps.sort());
    for (const flag of HARDENING_FLAGS) {
      expect(envSchemaDefaults[flag], flag).toBe('false');
      expect(env[flag], flag).toBe(true);
    }
  });
});

describe('setHardeningFlags / withHardeningFlags', () => {
  it('sets every flag off (the schema default) or on and restores the values before', async () => {
    const restore = setHardeningFlags({ isOn: false });
    expect(HARDENING_FLAGS.map((flag) => env[flag])).toEqual(HARDENING_FLAGS.map(() => false));
    restore();
    expect(HARDENING_FLAGS.map((flag) => env[flag])).toEqual(HARDENING_FLAGS.map(() => true));

    await expect(
      withHardeningFlags({
        isOn: false,
        run: () => {
          throw new Error('inside');
        },
      }),
    ).rejects.toThrow('inside');
    expect(env.SEND_FENCE_ENABLED).toBe(true);
    expect(
      await withHardeningFlags({ isOn: false, run: async () => env.RESUME_SWEEPS_ENABLED }),
    ).toBe(false);
  });
});

const seen: boolean[] = [];

describeWithHardeningFlags({
  title: 'describeWithHardeningFlags',
  body: (isOn) => {
    it('runs the block with every flag at the given state', () => {
      seen.push(isOn);
      expect(HARDENING_FLAGS.map((flag) => env[flag])).toEqual(HARDENING_FLAGS.map(() => isOn));
    });
  },
});

describe('describeWithHardeningFlags afterwards', () => {
  it('ran the block off then on, and left the flags as the harness set them', () => {
    expect(seen).toEqual([false, true]);
    expect(HARDENING_FLAGS.map((flag) => env[flag])).toEqual(HARDENING_FLAGS.map(() => true));
  });
});
