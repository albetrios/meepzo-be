import { afterEach, beforeEach, describe } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { envSchemaDefaults } from '@/shared/config/env-schema.js';

/**
 * The seven DM engine hardening flags (fix-dm-engine-hardening D9, D22): the `DIRECT_MESSAGE_ENGINE_STEP_VARS`
 * group of `src/shared/config/env-schema.ts`, each defaulting to `false`. `src/tests/setup.ts` turns
 * every one on, so a test that must also prove the production default runs its block through
 * {@link describeWithHardeningFlags} or {@link withHardeningFlags}.
 */
export const HARDENING_FLAGS = [
  'BACKLOG_ALERTS_ENABLED',
  'BILLING_PERIOD_COUNTERS_ENABLED',
  'SEND_FENCE_ENABLED',
  'RESUME_SWEEPS_ENABLED',
  'SCALED_SWEEPS_ENABLED',
  'FAIR_SENDING_ENABLED',
  'META_CALLBACK_VERIFY_ENABLED',
] as const;

/** One of the {@link HARDENING_FLAGS}. */
export type HardeningFlag = (typeof HARDENING_FLAGS)[number];

/**
 * The value a flag takes in a run: on is `true`; off is its schema default (`false` for every
 * hardening flag), read from {@link envSchemaDefaults} so "off" always means what production gets.
 */
function flagValue(options: { flag: HardeningFlag; isOn: boolean }): boolean {
  return options.isOn || envSchemaDefaults[options.flag] === 'true';
}

/**
 * Sets every hardening flag on, or every one to its schema default (off), and answers the function
 * that puts back the values they had before.
 *
 * @remarks
 * - **Algorithm:** snapshot the seven `env` values, write the run's value to each, return a restore
 *   closure over the snapshot.
 * - **Notes:** `env` is the process-wide parsed config, so a caller must always call the restore
 *   (the two wrappers below do it in `afterEach` / `finally`).
 */
export function setHardeningFlags(options: { isOn: boolean }): () => void {
  const before = HARDENING_FLAGS.map((flag) => [flag, env[flag]] as const);
  for (const flag of HARDENING_FLAGS) env[flag] = flagValue({ flag, isOn: options.isOn });
  return () => {
    for (const [flag, value] of before) env[flag] = value;
  };
}

/**
 * Runs `run` with every hardening flag on or at its schema default (off), then restores the flags,
 * whether `run` resolved or threw. For a flag state chosen inside one test (an `it.each` row).
 */
export async function withHardeningFlags<Result>(options: {
  isOn: boolean;
  run: () => Promise<Result> | Result;
}): Promise<Result> {
  const restore = setHardeningFlags({ isOn: options.isOn });
  try {
    return await options.run();
  } finally {
    restore();
  }
}

/**
 * Declares the `body` block twice: once with every hardening flag at its schema default (off), once
 * with every flag on — each test of the block runs under that state and the flags are restored after
 * it. The block is named `<title> — hardening flags on: false|true`.
 *
 * @remarks
 * - **Algorithm:** for each state, a `describe` whose first `beforeEach` sets the flags (so the
 *   body's own `beforeEach` hooks already see them) and whose `afterEach` restores them (the hooks
 *   unwind as a stack, so it runs after the body's own `afterEach`).
 * - **Notes:** `body` receives the state, so a test can expect a flag-gated difference. Biome does
 *   not see the `describe` this declares, so a body hook that repeats one of the enclosing block's
 *   (`beforeEach` in both) needs a `biome-ignore lint/suspicious/noDuplicateTestHooks` naming it.
 */
export function describeWithHardeningFlags(options: {
  title: string;
  body: (isOn: boolean) => void;
}): void {
  for (const isOn of [false, true]) {
    describe(`${options.title} — hardening flags on: ${isOn}`, () => {
      let restore: () => void = () => undefined;
      beforeEach(() => {
        restore = setHardeningFlags({ isOn });
      });
      afterEach(() => {
        restore();
      });
      options.body(isOn);
    });
  }
}
