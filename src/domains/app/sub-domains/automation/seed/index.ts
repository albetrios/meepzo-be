/**
 * Automation sub-domain seed contribution — demo automations for every seeded live Instagram
 * account, across every trigger and target scope, then the nested automation-run contribution (the
 * runs, run events and comment logs of those automations) and the automation-backfill one (their
 * past-comments reads). Composed up into the app domain's seed
 * module after the Instagram account and contact contributions, whose accounts, stored posts and
 * contacts it reads. No reference data.
 */
import { composeContributions, type SeedContribution } from '@/scripts/seed/seed-contract.js';
import { automationRunSeedContribution } from '@/domains/app/sub-domains/automation/automation-run/seed/index.js';
import { automationBackfillSeedContribution } from '@/domains/app/sub-domains/automation/automation-backfill/seed/index.js';
import { seedAutomationsBulk, seedSweepLoadAutomations } from './automation.bulk.seed.js';
import { automationRunSweepLoadSeedContribution } from '@/domains/app/sub-domains/automation/automation-run/seed/index.js';

/** Bulk-only contribution: each live account's automations, then their runs and past-comments reads. */
export const automationSeedContribution: SeedContribution = composeContributions(
  { seedBulk: seedAutomationsBulk },
  automationRunSeedContribution,
  automationBackfillSeedContribution,
);

/**
 * The sweep load proof's automations, then their waiting runs (fix-dm-engine-hardening D13): a
 * no-op unless `BULK_SWEEP_LOAD_ACCOUNTS` is set.
 */
export const automationSweepLoadSeedContribution: SeedContribution = composeContributions(
  { seedBulk: seedSweepLoadAutomations },
  automationRunSweepLoadSeedContribution,
);
