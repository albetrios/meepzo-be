import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ContactTagColor } from './contact-tag.constants.js';

/** One `app.contact_tags` row with its account's public id (routes-final § 2.A.3). */
export interface ContactTagRow {
  id: number;
  public_id: string;
  organization_id: number;
  channel_account_id: number;
  channel_account_public_id: string;
  name: string;
  color: ContactTagColor;
  created_at: Date;
  updated_at: Date;
}

/** How many live automations and segments of the account name a tag (§ 2.10's `used_by`). */
export interface ContactTagUsage {
  automation_count: number;
  segment_count: number;
}

/** One automation or segment that names a tag, for CG8's warnings: its public id and name. */
export interface ContactTagUser {
  id: string;
  name: string;
}

/** The caller of a tag route: the organization scope and the acting user's public id. */
export interface ContactTagCaller {
  scope: OrganizationPrincipalDatabaseScope;
  userPublicId: string;
}

/** The job a tag change started (§ 2.5): whether it was queued and how many contacts it matched. */
export interface ContactTagJobOutput {
  is_queued: boolean;
  matched_count: number;
}

/** CG8's in-use warning: the automations and segments still naming the old name, unchanged. */
export interface ContactTagWarning {
  code: 'contact_tag_in_use';
  tag: string;
  automations: ContactTagUser[];
  segments: ContactTagUser[];
}

/** A rename / recolour / merge answer: the tag, the job it started (if any) and the warnings. */
export interface ContactTagChangeResult {
  tag: ContactTagRow;
  contactCount: number;
  job: ContactTagJobOutput | null;
  warnings: ContactTagWarning[];
}
