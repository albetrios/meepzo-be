import { and, desc, eq, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { QueryBuilder, alias } from 'drizzle-orm/pg-core';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { automation_run_open_keys } from '@/domains/app/sub-domains/automation/automation-run/automation-run-open-key.schema.js';
import { contacts } from './contact.schema.js';

// "In a flow" — the one definition of an open run as the contact list, the condition language and
// the broadcast skip read it (feat-audience routes-final § 1.A CT7, CT8, CTC8): a row in
// `app.automation_run_open_keys` (written in the commit that starts a run, deleted in the one that
// ends it), probed on `idx_automation_run_open_keys_contact_started_run (organization_id, contact_id,
// automation_run_started_at DESC, automation_run_id DESC)`. Read
// only — join-only use of the automation folder's tables inside the app domain.

/**
 * The automation table under its own name inside the lateral subquery, so it never reads as the
 * outer query's `app.automations` (the contact list joins it for her first automation).
 */
const openRunAutomations = alias(automations, 'open_run_automations');

/**
 * Whether she holds an open run of any automation, in SQL (feat-audience CT7): `EXISTS` over her open
 * keys — never `NULL`, so `NOT` reads as "holds none".
 *
 * @remarks
 * - **Algorithm:** one index probe on `idx_automation_run_open_keys_contact_started_run`; the keys are kept one
 *   per open run (the run engine writes and deletes them, a repair duty removes leftovers), so a key
 *   is an open run and a contact with none is not in a flow.
 * - **Failure modes:** none — a SQL fragment.
 * - **Side effects:** none.
 * - **Notes:** `organizationId` and `contactId` are either the outer row's columns (the condition
 *   builder passes `contacts.organization_id` / `contacts.id` — a correlated probe per row) or
 *   internal ids (a one-contact check, as the broadcast skip makes).
 */
export function contactHoldsOpenRunSql({
  organizationId,
  contactId,
}: {
  organizationId: SQLWrapper | number;
  contactId: SQLWrapper | number;
}): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${automation_run_open_keys}
    WHERE ${automation_run_open_keys.organization_id} = ${organizationId}
      AND ${automation_run_open_keys.contact_id} = ${contactId}
  )`;
}

/**
 * The automation of her newest open run, as a subquery to left-join laterally beside
 * `app.contacts` (feat-audience CT8, AU-A4): `public_id` and `name` of the automation whose open run
 * started last (`automation_run_started_at DESC, automation_run_id DESC`), or no row — `null` once
 * joined — when she holds none.
 *
 * @remarks
 * - **Algorithm:** correlated on the outer `app.contacts` row; one probe of
 *   `idx_automation_run_open_keys_contact_started_run` per row the outer query reads (a page of the
 *   list, or the one detail row) — the index holds her keys newest first, so the first entry is the
 *   answer with no sort — then the automation by its key. Join it with
 *   `.leftJoinLateral(newestOpenRunAutomationJoin, sql\`true\`)` and select
 *   `newestOpenRunAutomationJoin.public_id` / `.name`.
 * - **Failure modes:** none — a subquery.
 * - **Side effects:** none.
 * - **Notes:** the automation row is read whatever its `deleted_at`, as her first automation is —
 *   the open key, not the automation, says the run is open; the keys go with the automation row
 *   (`ON DELETE CASCADE`).
 */
export const newestOpenRunAutomationJoin = new QueryBuilder()
  .select({ public_id: openRunAutomations.public_id, name: openRunAutomations.name })
  .from(automation_run_open_keys)
  .innerJoin(
    openRunAutomations,
    and(
      eq(openRunAutomations.organization_id, automation_run_open_keys.organization_id),
      eq(openRunAutomations.id, automation_run_open_keys.automation_id),
    ),
  )
  .where(
    and(
      eq(automation_run_open_keys.organization_id, contacts.organization_id),
      eq(automation_run_open_keys.contact_id, contacts.id),
    ),
  )
  .orderBy(
    desc(automation_run_open_keys.automation_run_started_at),
    desc(automation_run_open_keys.automation_run_id),
  )
  .limit(1)
  .as('newest_open_run_automation');
