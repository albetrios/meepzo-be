`src/domains/app/sub-domains/contact/contact-bulk-action/`

# Contact bulk action

Parent: [Contact](../contact.overview.md)

## Purpose

One bulk contact change of route 21 (`POST /app/contacts/bulk-actions`) as a row it can resume from
(`app.contact_bulk_actions`; fix-dm-engine-hardening R11, routes-final § 4 CT1–CT2, D16, D21, D23,
WC-12). Before it, a bulk action lived only in its chained jobs: a lost piece left it half-done. With
`RESUME_SWEEPS_ENABLED` the row is the outbox: route 21 writes it in its commit, each piece commits
its contacts and the row's cursor together, and a repair duty re-adds a stalled action from the
cursor. No routes and no public id: the row is never returned (the route's answer is unchanged, D29);
its random `token` is the handle its jobs carry.

## Layout

- `contact-bulk-action.schema.ts` — `app.contact_bulk_actions`: the account key (`CASCADE`), the
  unique token, the checks (action, tag only for the tag actions, status, `finished_at` exactly when
  not running), the running / finished / account indexes and RLS
- `contact-bulk-action.repository.ts` — `insert` (route 21's commit), `lockByToken` (`FOR UPDATE`,
  the piece's first statement), `commitPiece`, `markFailed`, `listStalled` (retention handle, the
  database clock); `createWorkerContactBulkActionRepository` / `createRetentionContactBulkActionRepository`
- `contact-bulk-action.types.ts` — the statuses, the 2-minute resume cutoff, the selection's shape
  (`ContactSelection`: the named ids, or route 21's `filter` as sent — the wire shape, snake_case,
  `conditions` included; feat-audience CB1, CBC2), the stalled row
- The writers live in the parent: `ContactService.startBulkAction` / `applyBulkActionPiece`, and
  `workers/contact-bulk-action-resume.processor.ts` (the `repair-bulk-action-resume` duty)

## Key invariants

- A piece locks its row before it reads the cursor, so two jobs of one action (a stalled one and its
  resume) take turns, and the second starts where the first's commit ended — no contact is changed
  twice, and a piece's contacts and cursor commit or roll back together.
- A job with no row (added before the flag) follows its own cursor, as before; a row that is no
  longer `running` makes any later job of it an empty last piece.
- Every statement names `organization_id`; the cross-organization scan runs only on the retention
  arm, every write in the organization's own scope (`WITH CHECK` without the bypass).
- The stored filter is never widened (feat-audience CB1, CBC1–CBC3): each piece re-reads it with the
  strict route schema and builds it through the one condition language. A filter that no longer
  reads (an unknown key or condition field after a rollback, a tree that is not JSON) or names an
  automation that is gone ends the row `failed` in the piece's commit, touches nobody and chains no
  next piece. The job carries the filter as a plain object, so a filter the piece cannot read still
  reaches the piece (the task dispatcher would otherwise dead-letter it and the resume duty re-add it
  forever).

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> running: route 21's commit
  running --> running: a piece commits (cursor, done_count, last_piece_at)
  running --> done: the last piece
  running --> failed: resume duty, organization no longer active (K12)
  running --> failed: a piece, the stored filter no longer reads (feat-audience CBC3)
  done --> [*]: clean-up 90 days after finished_at (WC-23, R16)
  failed --> [*]: clean-up 90 days after finished_at (WC-23, R16)
```

## Events

None. Log lines: `app.contact.bulk_action.enqueue_failed` (route 21's first add refused — the row
waits for the resume duty), `app.contact.bulk_action.resume_failed`,
`app.contact.bulk_action.failed_organization_inactive`, `app.contact.bulk_action.filter_unreadable`
(a piece found its stored filter unreadable — the row ended `failed`).

## Failure modes

- A piece's database error rolls the piece back, cursor included; the job's one attempt ends, and the
  resume duty re-adds the piece from the committed cursor within about 2 minutes.
- A soft-deleted organization's rows are never listed (its scope can no longer see them); they go
  with its hard delete.

## Policy constants

- `CONTACT_BULK_ACTION_RESUME_AFTER_SECONDS` (120) — how old a running action's last piece may be.
