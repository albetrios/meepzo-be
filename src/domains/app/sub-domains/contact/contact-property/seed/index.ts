/**
 * Contact property nested sub-domain seed contribution — five custom properties per seeded live
 * channel account, one of each type, and their values on every third live contact. Composed up into
 * the contact sub-domain's contribution after the contacts it reads. No reference data.
 */
import type { SeedContribution } from '@/scripts/seed/seed-contract.js';
import { seedContactPropertiesBulk } from './contact-property.bulk.seed.js';

/** Bulk-only contribution that seeds the accounts' properties and their contacts' values. */
export const contactPropertySeedContribution: SeedContribution = {
  seedBulk: seedContactPropertiesBulk,
};
