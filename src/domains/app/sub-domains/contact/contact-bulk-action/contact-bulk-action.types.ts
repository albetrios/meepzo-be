import type { ContactBulkActionFilter } from '@/domains/app/sub-domains/contact/contact.types.js';

/** The states of a bulk action row (fix-dm-engine-hardening R11, routes-final § 4.3). */
export const CONTACT_BULK_ACTION_STATUSES = ['running', 'done', 'failed'] as const;

/** One of {@link CONTACT_BULK_ACTION_STATUSES}. */
export type ContactBulkActionStatus = (typeof CONTACT_BULK_ACTION_STATUSES)[number];

/**
 * How long a running action's last piece may be old before the resume duty re-enqueues it (CT2):
 * 2 minutes.
 */
export const CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS = 120;

/**
 * What `app.contact_bulk_actions.selection` holds: exactly one of the ids or the filter, as route
 * 21 validated them (dates as ISO text once stored).
 */
export interface ContactBulkActionSelection {
  contactPublicIds: readonly string[] | null;
  filter: ContactBulkActionFilter | null;
}

/**
 * One running action the resume duty found stalled (CT2), with its organization's state (K12) and
 * everything its next piece's job needs — public ids and the token only.
 */
export interface ContactBulkActionStalledRow {
  id: number;
  organization_id: number;
  organization_public_id: string;
  /** False when the organization is suspended, archived or being erased — the duty fails it (K12). */
  organization_is_active: boolean;
  channel_account_public_id: string;
  token: string;
  action: string;
  tag: string | null;
  /** `rename_tag`'s new name (CG6); `null` for every other action. */
  target_tag: string | null;
  selection: ContactBulkActionSelection;
  actor_user_public_id: string | null;
  cursor: string | null;
}
