/**
 * Contact sub-domain seed contribution — demo contacts for every seeded live Instagram account,
 * then their tag events (the nested `contact-tag-event/` contribution), then the accounts' custom
 * properties and their values (the nested `contact-property/` contribution, feat-audience R7).
 * Composed up into the app domain's seed module after the Instagram account contribution, whose
 * accounts it reads. No reference data.
 */
import { type SeedContribution, composeContributions } from '@/scripts/seed/seed-contract.js';
import { contactTagEventSeedContribution } from '@/domains/app/sub-domains/contact/contact-tag-event/seed/index.js';
import { contactPropertySeedContribution } from '@/domains/app/sub-domains/contact/contact-property/seed/index.js';
import { seedContactsBulk, seedSweepLoadContacts } from './contact.bulk.seed.js';

/** Bulk-only contribution: each live account's contacts, their tag events, then their properties. */
export const contactSeedContribution: SeedContribution = composeContributions(
  { seedBulk: seedContactsBulk },
  contactTagEventSeedContribution,
  contactPropertySeedContribution,
);

/** The sweep load proof's contacts (fix-dm-engine-hardening D13): a no-op unless asked for. */
export const contactSweepLoadSeedContribution: SeedContribution = {
  seedBulk: seedSweepLoadContacts,
};
