# feat-audience-2026-12-09-fqns — as built

Baseline: none · KICKOFF.md approved 2026-12-09

Tests run only with the owner's yes and only the changed code's own files (AU-D5); the git hooks run with the owner's
yes, named before each commit / push (AU-O2). Lanes: A R9 → R1 → R10 → R2 → R3 → R5 → R6 → R8 → R7; B R4 (after R3)
→ R11 (after R6, R7, R8) (AU-O4).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R9 | The six segment routes move to `contact:read` (list, open, count) / `contact:update` (save, change, delete) — routes-final § 2.B BS1, BSC7, BSC9 | `broadcast-segment.routes.ts`: the six gates, their descriptions and the TSDoc; `docs/routes.txt` (6 lines); `broadcast-segment.overview.md` access note; `broadcast-segment.integration.test.ts`: an Editor saves, changes, deletes; a member with only the four `automation:*` codes is refused (403 `missing_permission`) on all six; the personal-organization guard test now holds the contact codes. Verified (owner's yes, AU-D5): `broadcast-segment.integration.test.ts` + unchanged `permission-route-matrix.security.test.ts` — 2 files, 331 tests passed; Biome, typecheck clean | BSC7's "API key holding only `automation:*`" is tested with a team member on a custom role holding only those codes; the 403 carries `reason: missing_permission` but not the code's name (the shared error shape has no such field — the route description names it) | the app tests have no API-key factory; both callers pass the same `requireOrganizationPermission` check; the error shape is shared and out of scope | AU-D14 | `82ccbb6` | — |
| R1 | One filter language (job 1) — routes-final § 1.A CT1–CT3, CT13, CT14 (CTC1–CTC7), § 1.C CB1, CB2, CB10 (CBC1–CBC3, CBC6), § 2.A BC4, BC5 (BCC1, BCC2, BCC4), § 2.B BS2–BS4, BS6, BS7 (BSC1–BSC5), § 2.C BRC1, BRC3; WC-1, WC-3, WC-8 | The shared condition tree (15 fields) in `broadcast-segment/broadcast-segment-condition.{constants,dto,repository,service}.ts` — `BroadcastSegmentConditionService` implements the contact folder's `ContactAudienceFilterPort`; `conditions` on the contact list (RC-9) and in the bulk filter (RC-12); every stored tree (segments, broadcasts, bulk jobs) re-read strictly; the 4,000-character cap on writes; `audience_invalid` cancel reason + migration `20261209070810_app_broadcasts_cancel_reason_audience_invalid.sql` (`cancelForAutomationGone` → `cancelForAudienceProblem`, new `cancelBroadcastForInvalidAudience`); `capped-count.util.ts` takes joins; locale keys `conditionsNotJson`, `conditionsTooLong`, `broadcastProblems.conditions_invalid` (en, es); one shared condition service wired in `app.container.ts`. Verified (owner's yes, AU-D5): 23 files — first run 18 passed / 5 failed (26 tests: a schema-qualified `FOR NO KEY UPDATE OF`, refused by Postgres; a test fixture missing `follow_checked_at`); fix round 1, the 5 re-run: 5 files, 123 tests passed; typecheck, Biome, `tsdoc:check`, `validate:domain`, `db:migrate:lint`, `docs:all` clean | (1) CBC1: the bulk job stores the filter as sent (a plain record) and the processor re-reads it strictly — not through `contactBulkFilterSchema` at enqueue; an unreadable filter logs `filter_unreadable` and stops the action. (2) `lockBulkPiece` picks the piece in a joined subquery and locks `app.contacts` alone (`FOR NO KEY UPDATE`, no `OF`). (3) Twin automation references resolve per channel account (same answer: an empty page). (4) Repositories export `AudienceWhere` / `ContactFilterWhere` and small builders, since services and types may not import drizzle-orm. (5) Locale keys `conditionsForeignProperty`, `conditionsPropertyOperator` left for R7 | (1) the strict schema at enqueue would make Developer A's task dispatcher dead-letter an unreadable filter and the resume step re-add it forever (CBC3); (2) Postgres refuses a schema-qualified `FOR … OF` with a join (the conversation repository's pattern); (3) a segment is one account's; (4) the no-drizzle-in-services policy; (5) R7 owns properties | AU-D6, AU-D7, AU-D9, AU-A2, AU-A9–AU-A12, AU-A27 | (R1 commit — filled at R10) | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration:
  - R1: route 82's inline count of a saved segment whose stored conditions no longer read answers 500 (the exhaustive switch) — unreachable while every write is checked; a typed answer needs a routes-final row.
  - R1: the TSDoc on `contactHadRunOfAutomation` in `automation/automation-run/automation-run.schema.ts` is out of date — Developer A's folder, left for them.

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
