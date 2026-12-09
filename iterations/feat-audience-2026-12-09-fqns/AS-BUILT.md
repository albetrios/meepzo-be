# feat-audience-2026-12-09-fqns — as built

Baseline: none · KICKOFF.md approved 2026-12-09

Tests run only with the owner's yes and only the changed code's own files (AU-D5); the git hooks run with the owner's
yes, named before each commit / push (AU-O2). Lanes: A R9 → R1 → R10 → R2 → R3 → R5 → R6 → R8 → R7; B R4 (after R3)
→ R11 (after R6, R7, R8) (AU-O4).

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R9 | The six segment routes move to `contact:read` (list, open, count) / `contact:update` (save, change, delete) — routes-final § 2.B BS1, BSC7, BSC9 | `broadcast-segment.routes.ts`: the six gates, their descriptions and the TSDoc; `docs/routes.txt` (6 lines); `broadcast-segment.overview.md` access note; `broadcast-segment.integration.test.ts`: an Editor saves, changes, deletes; a member with only the four `automation:*` codes is refused (403 `missing_permission`) on all six; the personal-organization guard test now holds the contact codes. Verified (owner's yes, AU-D5): `broadcast-segment.integration.test.ts` + unchanged `permission-route-matrix.security.test.ts` — 2 files, 331 tests passed; Biome, typecheck clean | BSC7's "API key holding only `automation:*`" is tested with a team member on a custom role holding only those codes; the 403 carries `reason: missing_permission` but not the code's name (the shared error shape has no such field — the route description names it) | the app tests have no API-key factory; both callers pass the same `requireOrganizationPermission` check; the error shape is shared and out of scope | AU-D14 | (R9 commit — filled at R1) | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: —
- Follow-ups for the next iteration: —

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration),
minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
