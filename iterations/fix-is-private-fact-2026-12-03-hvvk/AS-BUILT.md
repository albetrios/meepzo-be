# AS-BUILT — fix-is-private-fact-2026-12-03-hvvk

What each ROUTE row of [KICKOFF.md](KICKOFF.md) actually built.

## Rows

| Row | Requirement | What was built | Deviation from the plan | Why | Decisions | Commits | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | `pnpm docs:all` + `pnpm docs:check` (in sync); typecheck; Biome; the OpenAPI response-map and route-status units, the account serializer unit, the automation units (11 files, 94 tests) | all green |
| R1 | A: `is_private` as a fact | OpenAPI `is_private` description (`tooling/openapi/response-map/schemas/app.ts`, `pnpm docs:all` — the text in `openapi.json`, `.en`, `.es`); the TSDoc in `instagram-account.types.ts`, `instagram-account.repository.ts`, `instagram-account-extension.service.ts`, `channel-account.types.ts`; the `account_private` warning's comment in `automation.service.ts` points at owner test PT-1 and B; `plans/pending-and-deferred.md` holds PT-1, B and the help-page check | none | — | H-D1 | (this row's commit) | — |

## Verification

| Row | Ran | Result |
| --- | --- | --- |

## Revisions to upcoming rows

none

## Summary

`is_private` is now described as what it is for our login: `false` by construction, because only professional accounts connect
and Instagram does not let one be private. No code behaviour, route or answer changed. The real risk — an owner switching the
account to personal — is recorded as owner test PT-1 and deferred item B (a "no longer a professional account" health problem
replacing the editor's dead `account_private` warning).

## Standing deviations

- **Full suite not run (H-D3):** only the tests the docs change reaches ran (11 files, 94 tests), plus the static gates.
- **The professional-account rule is unverified by Meta:** it rests on third-party guides; Instagram's help page was not reachable
  on 2026-12-03 (pending list, help-page check).
- **The `account_private` warning still exists** and never fires, until B replaces it after PT-1.
- **meepzo-fe (backend only):** it may show `is_private` as a fact (`false`); no sibling PR needed.
