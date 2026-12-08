/**
 * Instagram account sub-domain seed contribution — a connected account (through its seeded
 * channel connection) for every demo team organization, then the nested settings and stored-posts contributions, so the
 * default settings and the posts seed strictly after the accounts they belong to. Composed up into
 * the app domain's seed module. No reference data: the app permission codes and the Editor and
 * Viewer roles are tenancy's.
 */
import { instagramAccountSettingsSeedContribution } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/seed/index.js';
import {
  instagramMediaSeedContribution,
  instagramMediaSweepLoadSeedContribution,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/seed/index.js';
import { composeContributions, type SeedContribution } from '@/scripts/seed/seed-contract.js';
import {
  seedInstagramAccountsBulk,
  seedSweepLoadInstagramAccounts,
} from './instagram-account.bulk.seed.js';

/** The accounts first, then their settings and posts (ordered by {@link composeContributions}). */
const instagramAccountOwnContribution: SeedContribution = {
  seedBulk: seedInstagramAccountsBulk,
};

/** Bulk contribution: connected accounts, followed by their default settings and stored posts. */
export const instagramAccountSeedContribution: SeedContribution = composeContributions(
  instagramAccountOwnContribution,
  instagramAccountSettingsSeedContribution,
  instagramMediaSeedContribution,
);

/**
 * The sweep load proof's Instagram extensions, then their watched posts (fix-dm-engine-hardening
 * D13): a no-op unless `BULK_SWEEP_LOAD_ACCOUNTS` is set.
 */
export const instagramAccountSweepLoadSeedContribution: SeedContribution = composeContributions(
  { seedBulk: seedSweepLoadInstagramAccounts },
  instagramMediaSweepLoadSeedContribution,
);
