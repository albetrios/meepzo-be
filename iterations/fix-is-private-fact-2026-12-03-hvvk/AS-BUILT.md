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

(written at Close)

## Standing deviations

(written at Close)
