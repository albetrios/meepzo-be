/**
 * Channel account sub-domain seed contribution — one connected Instagram channel account through
 * the seeded connection of every demo team organization, before its Instagram extension and the
 * product rows. Composed up into the app domain's seed module. No reference data.
 */
import type { SeedContribution } from '@/scripts/seed/seed-contract.js';
import {
  seedChannelAccountsBulk,
  seedSweepLoadChannelAccounts,
} from './channel-account.bulk.seed.js';

/** Bulk contribution: the channel accounts. */
export const channelAccountSeedContribution: SeedContribution = {
  seedBulk: seedChannelAccountsBulk,
};

/**
 * The sweep load proof's accounts (fix-dm-engine-hardening D13): a no-op unless
 * `BULK_SWEEP_LOAD_ACCOUNTS` is set. The app domain composes it after every demo contribution.
 */
export const channelAccountSweepLoadSeedContribution: SeedContribution = {
  seedBulk: seedSweepLoadChannelAccounts,
};
