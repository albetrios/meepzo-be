/**
 * Saved-reply sub-domain seed contribution — three saved replies for every seeded team organization.
 * Composed up into the app domain's seed module; it reads no other app row. No reference data.
 */
import type { SeedContribution } from '@/scripts/seed/seed-contract.js';
import { seedSavedRepliesBulk } from './saved-reply.bulk.seed.js';

/** Bulk-only contribution that seeds each team organization's saved replies (no reference data). */
export const savedReplySeedContribution: SeedContribution = {
  seedBulk: seedSavedRepliesBulk,
};
