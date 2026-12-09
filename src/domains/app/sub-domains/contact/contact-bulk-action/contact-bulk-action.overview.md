`src/domains/app/sub-domains/contact/contact-bulk-action/`

# Contact bulk action

Parent: [Contact](../contact.overview.md)

## Purpose

One bulk contact change of route 21 (`POST /app/contacts/bulk-actions`) — or one bulk erase of
`POST /app/contacts/bulk-deletions` (action `delete`, feat-audience CB3–CB9, AU-D15) — as a row it
can resume from (`app.contact_bulk_actions`; fix-dm-engine-hardening R11, routes-final § 4 CT1–CT2,
D16, D21, D23, WC-12). Both routes are registered in the parent's `contact.routes.ts`. Before it, a bulk action lived only in its chained jobs: a lost piece left it half-done. With
`RESUME_SWEEPS_ENABLED` the row is the outbox: route 21 writes it in its commit, each piece commits
its contacts and the row's cursor together, and a repair duty re-adds a stalled action from the
cursor. No routes and no public id: the row is never returned (the route's answer is unchanged, D29);
its random `token` is the handle its jobs carry.

## Layout

- `contact-bulk-action.schema.ts` — `app.contact_bulk_actions`: the account key (`CASCADE`), the
  unique token, the checks (action one of `CONTACT_BULK_ACTION_KINDS` — route 21's four and
  `delete`; tag only for the tag actions — none for the pause actions and `delete`; status,
  `finished_at` exactly when not running — migration `20261209084408_app_contact_bulk_actions_delete.sql`
  for `delete`), the running / finished / account indexes and RLS
- `contact-bulk-action.repository.ts` — `insert` (the route's commit, any kind), `lockByToken` (`FOR UPDATE`,
  the piece's first statement), `commitPiece`, `markFailed`, `listStalled` (retention handle, the
  database clock); `createWorkerContactBulkActionRepository` / `createRetentionContactBulkActionRepository`
- `contact-bulk-action.types.ts` — the statuses, the 2-minute resume cutoff, the selection's shape
  (`ContactSelection`: the named ids, or the request's `filter` as sent — the wire shape, snake_case,
  `conditions` included; feat-audience CB1, CBC2 — and a delete's click time `selectedAt`, CB5), the
  stalled row
- The writers live in the parent: `ContactService.startBulkAction` / `applyBulkActionPiece`, and
  `workers/contact-bulk-action-resume.processor.ts` (the `repair-bulk-action-resume` duty — it resumes
  a stalled `delete` too, with its click time; its registration in the sending folder is unchanged,
  WC-4)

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
- A delete (feat-audience CB3, CB5, CB6, AU-A21) works in pieces of 100
  (`CONTACT_BULK_DELETE_PIECE_SIZE`), the named ids too: each piece locks live contacts created by the
  click's `selectedAt` `FOR UPDATE` (the single erase's lock), erases each through the single erase's
  own body (`eraseLockedContact`) and lowers the tag counts once by the summed held tags. A contact
  who arrives after the click is never erased; an erased one is never picked again, so a repeated
  piece erases nobody twice. A delete without its `selectedAt` erases nobody and fails. The tag and
  pause actions keep their pieces of 500 and today's rules.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> running: route 21's or the bulk-deletions route's commit
  running --> running: a piece commits (cursor, done_count, last_piece_at)
  running --> done: the last piece
  running --> failed: resume duty, organization no longer active (K12)
  running --> failed: a piece, the stored filter no longer reads (feat-audience CBC3) or a delete has no click time
  done --> [*]: clean-up 90 days after finished_at (WC-23, R16)
  failed --> [*]: clean-up 90 days after finished_at (WC-23, R16)
```

## Events

None. Audit: route 21's `app.contact.bulk_action`, the bulk erase's one `app.contact.bulk_delete`
(WARNING — the account, `matched_count`, `selection`; CB8), both the parent controller's. Log lines:
`app.contact.bulk_action.enqueue_failed` (the route's first add refused — the row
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
- `CONTACT_BULK_DELETE_PIECE_SIZE` (100, `contact.constants.ts`) — a delete's piece;
  `CONTACT_BULK_ACTION_PIECE_SIZE` (500) — a tag or pause piece.
