import type { ContactSelection } from '@/domains/app/sub-domains/contact/contact.types.js';

/** The states of a bulk action row (fix-dm-engine-hardening R11, routes-final § 4.3). */
export const CONTACT_BULK_ACTION_STATUSES = ['running', 'done', 'failed'] as const;

/** One of {@link CONTACT_BULK_ACTION_STATUSES}. */
export type ContactBulkActionStatus = (typeof CONTACT_BULK_ACTION_STATUSES)[number];

/**
 * How long a running action's last piece may be old before the resume duty re-enqueues it (CT2):
 * 2 minutes — except a delete that never started past `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS`
 * (15 minutes, `contact.constants.ts`), which the duty fails instead (feat-audience AU-D34).
 */
export const CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS = 120;

/**
 * What `app.contact_bulk_actions.selection` holds (feat-audience CBC2): the contact selection —
 * exactly one of the ids or the request's `filter` as sent (the wire shape), re-read strictly by
 * every tag or pause piece — and, for a `delete`, `selectedAt`: the click, when its snapshot
 * (`selected_contact_ids`) was taken (CB5, AU-A21, AU-D34). A delete's pieces never read the
 * selection: they erase the snapshot's ids. A row written before feat-audience R1 (the old
 * camelCase filter) no longer reads and fails (AU-A25).
 */
export type ContactBulkActionSelection = ContactSelection;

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
  /**
   * True for a `delete` that never started — no cursor, nothing done — and began more than
   * `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS` ago: the duty fails it instead of re-queuing it
   * (feat-audience AU-D34), on the database clock.
   */
  is_delete_past_start_deadline: boolean;
}
