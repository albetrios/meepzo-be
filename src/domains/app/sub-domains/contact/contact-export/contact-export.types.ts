import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ContactFilterBody } from '@/domains/app/sub-domains/contact/contact.dto.js';
import type { ContactExportErrorCode, ContactExportStatus } from './contact-export.constants.js';

/**
 * The caller of an export route (CE2): the verified organization scope and the signed-in user — the
 * export's requester and only reader.
 */
export interface ContactExportCaller {
  scope: OrganizationPrincipalDatabaseScope;
  /** `usr_…` of the signed-in user (never an API key — both routes need a user). */
  userPublicId: string;
}

/** RC-7's parsed body (CE1): the account and at most one of the named ids or the filter. */
export interface ContactExportCreateInput {
  channelAccountPublicId: string;
  /** 1–500 distinct `con_…` (CEQ1), or `null`. */
  contactPublicIds: readonly string[] | null;
  /** The contact list's filter as sent (snake_case), or `null`. */
  filter: ContactFilterBody | null;
}

/** The Contact export object (routes-final § 1.D.6). */
export interface ContactExportOutput {
  /** `cexp_…`. */
  id: string;
  /** `cha_…` — the account whose contacts are exported. */
  channel_account_id: string;
  status: ContactExportStatus;
  /** Rows written; `null` until completed. */
  row_count: number | null;
  /** The 100,000-row cap cut the file (CE4). */
  is_truncated: boolean;
  /** The download name; `null` until completed. */
  file_name: string | null;
  /** The file's size in bytes; `null` until completed. */
  byte_size: number | null;
  /** A fresh 15-minute link (CE6); `null` unless completed and unexpired. */
  download_url: string | null;
  /** When `download_url` stops working; `null` with it. */
  download_url_expires_at: string | null;
  /** When the file and the export are deleted (CE7). */
  expires_at: string;
  /** Why the build failed; `null` unless failed. */
  error_code: ContactExportErrorCode | null;
  created_at: string;
  completed_at: string | null;
  failed_at: string | null;
}

/** RC-7's answer for the controller (CE3): the export, and whether this call created it. */
export interface ContactExportRequestResult {
  contactExport: ContactExportOutput;
  /** `false` when the caller's running export of that account was answered instead. */
  isCreated: boolean;
}

/** RC-8's answer for the controller (CE6): the export, and whether a download link was minted. */
export interface ContactExportReadResult {
  contactExport: ContactExportOutput;
  /** A link was minted on this read — the controller writes `app.contact_export.url_minted`. */
  isDownloadUrlMinted: boolean;
}

/**
 * The export job's port (WC-5): adds one `contact-export` build after the caller's commit — the
 * app container wires the shared `instagram-database-tasks` queue (AU-A20), so `contact/` imports no
 * channel.
 */
export interface ContactExportQueuePort {
  enqueueContactExport(input: {
    organizationPublicId: string;
    contactExportPublicId: string;
    /** `usr_…` of the requester — the build's scope names her (`assignee=me` under RLS). */
    requesterUserPublicId: string;
    /** The export's `attempt_count` after this queue — part of the job id. */
    attemptNumber: number;
  }): Promise<void>;
}

/** How one build ended (WC-5), for the job's log line. */
export type ContactExportBuildOutcome =
  | { kind: 'completed'; rowCount: number; isTruncated: boolean; byteSize: number }
  | { kind: 'failed'; errorCode: ContactExportErrorCode }
  /** Not `pending` any more (another build claimed it, or it ended), or the row is gone. */
  | { kind: 'skipped' }
  /** The claim was lost mid-build (the status read re-queued a stale build): nothing written. */
  | { kind: 'superseded' };
