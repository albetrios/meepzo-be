import { sql } from 'drizzle-orm';

/**
 * Whether an organization may be worked by the app's duties (fix-dm-engine-hardening K12, SN13):
 * active and not being erased — the one SQL condition every cross-organization read uses.
 *
 * @remarks
 * Written against the alias `o` for `tenancy.organizations`; a Drizzle query joins
 * `alias(organizations, 'o')`. A soft-deleted organization is filtered by each caller where its read
 * needs it (`o.deleted_at IS NULL`), since some reads report an inactive organization rather than
 * skip it. Used by the broadcast and contact-bulk-action duties and the sending lanes and repair.
 */
export const ORGANIZATION_ACTIVE_CONDITION = sql`(o.status = 'ACTIVE' AND o.deletion_started_at IS NULL)`;
