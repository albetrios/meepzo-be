`src/domains/app/sub-domains/contact/contact-export/`

# Contact export

Parent: [Contact](../contact.overview.md)

## Purpose

One channel account's contacts as a CSV file (feat-audience routes-final § 1.D, CE1–CE11, CEC1–CEC12, ROUTE row
R11): `app.contact_exports` holds what an Owner or Admin asked to export — the named contacts, a list filter, or the
whole account — the build's progress and the stored file. RC-7 (`POST /api/v1/app/contact-exports`) starts one (or
answers the requester's running one of that account); RC-8 (`GET …/{contact_export_id}`) reads it back with a fresh
15-minute download link once it is completed. The `contact-export` job builds the file in the background on the
shared `instagram-database-tasks` queue (AU-A20); the hourly app table clean-up deletes the file and then the row
24 hours later.

## Layout

- `contact-export.schema.ts` — the table: the organization (`CASCADE`), the channel account
  `(organization_id, channel_account_id)` (`CASCADE`), the requester (`SET NULL`); the status, selection,
  completed, failed, error-code, row-count, attempt and byte-size checks; one running export per requester and
  account (the partial unique index); RLS
- `contact-export.constants.ts` — the statuses and error codes, the 100,000-row cap, the 1,000-contact page, the
  24 hours kept, the 15-minute link, the stale ages (2 minutes `pending`, 15 minutes `processing`), the 3 builds,
  the object key prefix, the content type and byte-order mark, and the fixed CSV columns (the contact property
  module's reserved keys, CP2)
- `contact-export.routes.ts` / `.controller.ts` — RC-7 and RC-8: `contact:export` (Owner, Admin), a signed-in user
  (an API key answers `401`), plan-open as `CONTACT`, the GDPR export's expensive budget on RC-7 keyed per
  organization + actor (`EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT` — it counts before the `401`, so an
  API key never shares an IP bucket with another tenant's, audit #14) and `MODERATE_AUTHED_RATE_LIMIT` on RC-8; audit
  `app.contact_export.create` (a new export) and `app.contact_export.url_minted` (every minted link)
- `contact-export.service.ts` — `requestExport`, `getExport` (the re-queue, the link) and `buildExport` (claim →
  pages → CSV → one upload → complete)
- `contact-export.repository.ts` — the insert, the running read, the requester's read, the stale re-queue and
  give-up, the claim, complete and fail (guarded by the claimed attempt), and the clean-up's reads and deletes
  (`createRetentionContactExportRepository`)
- `contact-export.dto.ts` / `.validator.ts` — the strict create body (`filter` is the contact list's bulk filter)
  and the path id; `contact-export.serializer.ts` / `.types.ts` — the Contact export object and the queue port
- `queues/contact-export.job.schema.ts` — the job name, its input (the export's public id and the requester's
  `usr_…`) and job id `contact-export-<cexp_…>-<attempt>`; `workers/contact-export.processor.ts` — the build in
  the job's scope (the organization and the requester). The app container wires the queue port and the task
  handler (`app.tasks.ts`), so `contact/` imports no channel
- `__tests__/unit/` — the service and the processor against the database; `__tests__/integration/` — RC-7 and RC-8

## Key invariants

- **Only the requester reads an export** (CE2): RC-8 looks it up by public id, organization and requester; another
  member's, another organization's or a purged one answers `404 contact_export_not_found`. Both routes need
  `contact:export` (Owner and Admin; Editor and Viewer `403`).
- **One running export per requester and account** (CE3, AU-A19): a second RC-7 answers the running one; a race on
  the partial unique index reads the winner back.
- **The selection is checked at the request and read again at the build** (CE1, AU-A22): the filter as the bulk
  routes check theirs (`400` at `body.filter…`); a stored filter that no longer reads ends the build `failed`
  `selection_invalid`; neither ids nor filter means the whole account.
- **The build runs as the requester** (RLS): both enqueue paths (RC-7's create, RC-8's re-queue) put her `usr_…` on
  the task, and the processor mints the job's scope with it — `assignee=me` reads her membership through
  `auth.users`, whose row-level security shows a user only her own row, so a scope without her selects nobody.
- **The file** (CE4, CE5, AU-D16, AU-A14): pages of 1,000 contacts in internal-key order, each its own unit of work
  (the page, her engagement counts, her property values); at most 100,000 rows, then cut with `is_truncated`; a
  UTF-8 CSV with a byte-order mark, the fixed columns then one per custom property (a one-of value as its label);
  one `putObject` outside any unit of work, then the row completed in a final unit (the object deleted, best effort,
  if that unit fails).
- **A lost build is re-queued by the requester's status read** (CE9, AU-A15): `pending` for over 2 minutes or
  `processing` for over 15, on the database clock → back to `pending` with one more attempt and a new job; at 3
  attempts → `failed` `export_stuck`. A build whose claim was lost writes nothing (complete and fail match the
  claimed attempt).
- **The download link is never stored** (CE6): every read of a completed, unexpired export mints a presigned GET
  valid 15 minutes, named `file_name`.
- **Lifecycle** (CE7, CE10): kept 24 hours after the request, reset to 24 hours after completion; then the hourly
  clean-up deletes the file and only then the row (a failed delete keeps the row for the next hour). The file is
  never rewritten, so a contact erased after the build can stay in it until the purge. The row also goes with its
  channel account or organization (`CASCADE`); an organization is hard-deleted only long after its tombstone, by
  when the hourly purge has removed every export of it, file first.
- **RLS:** the organization policy (`USING` + `WITH CHECK`) and the retention sweep arm in `USING` only.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: RC-7 (attempt 1, job queued after commit)
  pending --> processing: the build claims it
  processing --> completed: file stored, row completed
  processing --> failed: selection_invalid / storage_failed / build_failed
  pending --> pending: RC-8 re-queues after 2 min (attempt + 1)
  processing --> pending: RC-8 re-queues after 15 min (attempt + 1)
  pending --> failed: RC-8 at 3 attempts (export_stuck)
  processing --> failed: RC-8 at 3 attempts (export_stuck)
  completed --> [*]: purged at expires_at (file, then row)
  failed --> [*]: purged at expires_at
```

## Failure modes

- A failed enqueue after RC-7's commit is logged (`app.contact_export.enqueue_failed`), never thrown — RC-8
  re-queues it after 2 minutes.
- A storage error ends the build `failed` `storage_failed`; any other build error ends it `failed` `build_failed`
  and is rethrown (the task's one attempt, then the dead letter).
- An open storage circuit stops the hourly purge for that hour; the rows wait for the next run.
