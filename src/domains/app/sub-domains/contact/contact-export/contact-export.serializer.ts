import type { ContactExportErrorCode, ContactExportStatus } from './contact-export.constants.js';
import type { ContactExportOutput } from './contact-export.types.js';

/** The columns the Contact export object reads. */
export interface ContactExportSerializableRow {
  public_id: string;
  status: ContactExportStatus;
  row_count: number | null;
  is_truncated: boolean;
  file_name: string | null;
  byte_size: number | null;
  error_code: ContactExportErrorCode | null;
  expires_at: Date;
  created_at: Date;
  completed_at: Date | null;
  failed_at: Date | null;
}

/** An optional time as ISO 8601, or `null`. */
function isoOrNull(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

/**
 * The Contact export object (routes-final § 1.D.6): `id`, `channel_account_id`, `status`, the
 * counts and the file, the download link and its end (both `null` unless a link was minted on this
 * read), `expires_at`, `error_code` and the three times — never the selection, the requester, the
 * attempt count or the object key.
 *
 * @remarks
 * Failure modes: none — a pure mapping. Side effects: none.
 */
export function serializeContactExport({
  row,
  channel_account_public_id,
  download,
}: {
  row: ContactExportSerializableRow;
  /** `cha_…` of the export's account. */
  channel_account_public_id: string;
  /** The link minted on this read and its end; absent = none. */
  download?: { url: string; expiresAt: Date } | undefined;
}): ContactExportOutput {
  return {
    id: row.public_id,
    channel_account_id: channel_account_public_id,
    status: row.status,
    row_count: row.row_count,
    is_truncated: row.is_truncated,
    file_name: row.file_name,
    byte_size: row.byte_size,
    download_url: download?.url ?? null,
    download_url_expires_at: download?.expiresAt.toISOString() ?? null,
    expires_at: row.expires_at.toISOString(),
    error_code: row.error_code,
    created_at: row.created_at.toISOString(),
    completed_at: isoOrNull(row.completed_at),
    failed_at: isoOrNull(row.failed_at),
  };
}
