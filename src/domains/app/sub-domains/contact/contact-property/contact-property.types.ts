import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ContactPropertyType } from './contact-property.constants.js';

/** The caller of a property route: the verified organization scope and the acting user. */
export interface ContactPropertyCaller {
  scope: OrganizationPrincipalDatabaseScope;
  /** `usr_…` of the signed-in user; empty for an API key. */
  userPublicId: string;
}

/** One option of a `one_of` property (CP5). */
export interface ContactPropertyOption {
  value: string;
  label: string;
}

/** RC-2's parsed body. */
export interface ContactPropertyCreateInput {
  channelAccountPublicId: string;
  key: string;
  label: string;
  type: ContactPropertyType;
  /** Set exactly for `one_of`. */
  options: readonly ContactPropertyOption[] | null;
}

/** RC-4's parsed body: at least one of `label` and `options`. */
export interface ContactPropertyUpdateInput {
  label: string | undefined;
  /** The full new list — an option left out is removed (CP9); `undefined` = unchanged. */
  options: readonly ContactPropertyOption[] | undefined;
  /** ISO 8601 — older than the row → `409 record_changed` (CP11). */
  expectedUpdatedAt: string | undefined;
}

/**
 * One property as the contact CSV export writes it (feat-audience CE5, AU-A14): its key (the column
 * header), its type and, for `one_of`, its options (a cell shows the option's label).
 */
export interface ContactPropertyColumn {
  key: string;
  type: ContactPropertyType;
  options: readonly ContactPropertyOption[] | null;
}

/** The Contact property object (routes-final § 1.B.6). */
export interface ContactPropertyOutput {
  /** `cprop_…`. */
  id: string;
  /** `cha_…` — the account whose contacts carry it. */
  channel_account_id: string;
  key: string;
  label: string;
  type: ContactPropertyType;
  /** `[{ value, label }]` for `one_of`, else `null`. */
  options: ContactPropertyOption[] | null;
  created_at: string;
  updated_at: string;
}

/**
 * What the saved trees say about one property (CP8, CP9, AU-A16, AU-A17): whether a saved segment or
 * a broadcast that is not done or cancelled names it, and the option values those trees name.
 */
export interface ContactPropertyUsage {
  isNamed: boolean;
  /** The option values the naming trees' `is_any_of` / `is_none_of` conditions list. */
  namedOptionValues: readonly string[];
}

/**
 * Reads where a property is named (CP8, CPC5) — implemented by the condition service's
 * `findPropertyUsage` and wired by the app container, so the property folder imports none of the
 * broadcast folder's code. Runs inside the caller's unit of work.
 */
export interface ContactPropertyUsageReader {
  findPropertyUsage(input: {
    databaseHandle?: RequestScopedPostgresDatabase | undefined;
    organizationId: number;
    channelAccountId: number;
    contactPropertyPublicId: string;
  }): Promise<ContactPropertyUsage>;
}

/**
 * The property service's ports (CPC5): `usageReader` — the condition service, wired by the app
 * container.
 *
 * @remarks
 * Notes: optional so a test that never deletes a property or removes an option needs none; a delete
 * or an option removal without it throws (a wiring error) — never reads as "not used".
 */
export interface ContactPropertyServicePorts {
  usageReader?: ContactPropertyUsageReader;
}

/** One stored value as the API speaks it (CT15): text, number, boolean or `YYYY-MM-DD`. */
export type ContactPropertyValue = string | number | boolean;

/**
 * `readContactPropertyValue`'s answer (the validator): the value as it is stored (a `text` trimmed),
 * or the message key of why it does not fit its definition (CP6).
 */
export type ContactPropertyValueReading =
  | { isValid: true; value: string | number | boolean }
  | { isValid: false; messageKey: string; messageParams?: Record<string, string | number> };
