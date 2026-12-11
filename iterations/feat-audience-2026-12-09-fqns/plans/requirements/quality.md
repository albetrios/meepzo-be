# Quality — feat-audience-2026-12-09-fqns

Answers: audit, privacy, retention, limits, idempotency, performance expectations — and the guards that
keep the change inside its scope. Sources: `BRIEF.md:<line>` in `../../intake-files/BRIEF.md`;
`AU-D…` / `AU-A…` rows of [decisions.md](../decisions.md).

Where the cross-cutting rules of this iteration live:

- **Audit** — bulk delete writes one entry per request ([`operations.contact-bulk-delete`](operations.md));
  an export request and every download link handed out are audited
  ([`operations.contact-export`](operations.md)).
- **Privacy** — the export leaves out the private note, the Instagram user identifier and the picture
  link, and is readable by its requester only ([`files.contact-export-csv`](files.md),
  [`access.contact-export`](access.md)); the erase also removes property values and "followed by the
  account" ([`data.contact-erasure`](data.md)).
- **Retention** — export files and rows 24 hours, links 15 minutes ([`files.contact-export-retention`](files.md));
  bulk action rows 90 days, as today ([`data.contact-bulk-action-kinds`](data.md)).
- **Limits** — 20 properties per account, 50 options, 500 chosen or 100,000 filtered contacts per bulk
  delete, 100,000 export rows, 4,000 characters and 20 conditions per tree
  ([data.md](data.md), [operations.md](operations.md)).
- **Idempotency** — creating a property, a bulk delete and an export request need an idempotency key
  ([operations.md](operations.md); `I` column of the route catalog at build).
- **Performance** — a list under a slow tree gets the existing time-out answer, the first page's total
  stays capped as today, the audience preview is up to 60 seconds old
  ([`operations.contact-list-filters`](operations.md), [`background.segment-count`](background.md)).

The requirements:

- `quality.one-filter-definition` — NEW: each filter has one definition, shared by the contact list,
  segments, broadcasts, the bulk actions and the export; a chip means the same thing everywhere. Before any
  old definition goes, each flat list filter is proved to select exactly the set it selected before.
  Sources: BRIEF.md:7, BRIEF.md:34, BRIEF.md:44; AU-A1.
- `quality.condition-unknown-field-guard` — NEW: a stored tree never matches everyone. An unknown field or
  key is refused on every write; no query is ever built for an unknown field; every stored tree is read
  again strictly before it is used — the send is refused, the audience build cancels the broadcast, the
  chat-opened match passes over it (WC-8), the background count fails, the bulk action fails, the export fails —
  never a wider audience. A new field reaching an older worker during a rolling deploy fails the same safe
  way. Sources: BRIEF.md:34; AU-A2.
- `quality.bulk-tag-unchanged` — CHANGED: the bulk tag action keeps exactly its four actions, its
  permission, its answer and its effect on tags, tag counts and pauses, because the other developer's
  "manage tags" calls it; bulk delete is added beside it, never inside it. What changes underneath — the
  filter carried verbatim and read again strictly — is proved by regression tests beside the new bulk
  delete. Sources: BRIEF.md:16, BRIEF.md:37, BRIEF.md:40; AU-D15.
- `quality.sending-lane-untouched` — NEW (a guard; the lane itself does not change): the broadcast sending
  lane, its re-checks and its numbers, the automation areas and the automation validator do not change; the
  inbox, sending, channel-connection and Instagram-account areas are read or joined only. The one
  exception is the Meta profile field of [`integrations.meta-user-profile`](integrations.md), added after
  the other developer is told (AU-D23). The few shared wiring and registration places outside the contact
  and broadcast areas, and one new shared join-only read of the inbox tables, are allowed by default
  (AU-A9, open). Checked at the Close. Sources: BRIEF.md:10, BRIEF.md:33, BRIEF.md:36, BRIEF.md:61;
  AU-D10.
- `quality.tests-per-row` — CHANGED: before every test run Claude asks the owner and names the exact
  test files; only the changed code's own tests run — no unrelated, dependent or reachable suites; the
  Close gates are asked the same way. Where the process's Close and the push hook would run reachable
  suites without asking, the owner decides before that run. Sources: BRIEF.md:54; AU-D5.
- `quality.catalog-and-locales` — CHANGED: every new or changed route keeps the API contract — the
  `contacts` name, snake_case fields and parameters, prefixed public identifiers, the existing
  method-to-status policy and only registered error codes — and the route catalog, the OpenAPI description
  and the locale keys (English and Spanish) move with it in the same work item; all are checked at the
  Close. Sources: BRIEF.md:5, BRIEF.md:39, BRIEF.md:54.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.bulk-tag-unchanged` | the bulk tag action's behaviour rests on its own tests; its job builds the filter from a hand-copied key list | the same four actions, answer and effects, now proved by regression tests while its filter is carried verbatim and bulk delete sits beside it | BRIEF.md:16, BRIEF.md:37, AU-D15 |
| `quality.tests-per-row` | the tests are chosen automatically by what the change can reach | the owner is asked before every run, the files are named, only the changed code's own tests run | BRIEF.md:54, AU-D5 |
| `quality.catalog-and-locales` | the route catalog, the OpenAPI description and the locale keys describe today's routes | they describe the new and changed routes, updated in each work item and checked at the Close | BRIEF.md:39, BRIEF.md:54 |
