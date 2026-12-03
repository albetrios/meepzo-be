# Brief — narrower test selection for shared constants, a selector fixture, Instagram k6 reads, a debt sweep

Backend only (meepzo-fe mirrors noted in AS-BUILT for a later sibling). Lite fix. Agent hooks left out (user's choice).

## What changes

1. **Narrow the test-selection escalation for shared constants.** Today any change under `src/shared/**` runs all
   ~1,533 test files (`ESCALATION_GLOBS`, `tooling/vitest/test-selection.util.ts`). In feat-never-silent a one-list change to
   `src/shared/constants/instagram.constants.ts` escalated to everything. After: `src/shared/constants/**` is judged by the import
   graph like domain code (its importers and their tests), still failing closed on anything the graph cannot place. Locales and the
   rest of `src/shared/**` stay on the escalation list.
2. **Record today's miss as a selector fixture.** feat-never-silent's R1 change to the run engine's comment handling broke
   `src/domains/app/__tests__/e2e/instagram-next-post-flow.e2e.test.ts`, which a hand-picked "affected" set left out. Add fixtures to
   `tooling/vitest/selector-fixtures.json` so the selector must pick that flow for that change, and must pick a constants file's
   readers after item 1.
3. **k6 load scenario for the new read routes.** No k6 scenario covers Instagram yet. Add one for the comment trace, the contact
   trace, the account diagnostics and the account health reads (discovering ids through the list routes), with p95 thresholds,
   wired into the k6 docs; run it once locally at low load.
4. **Tech-debt sweep.** Split `createAppContainer` (`src/domains/app/app.container.ts`, 144 lines) and
   `InstagramAccountHealthService.getAccountHealth` (115 lines) under Biome's 100-line limit with no behaviour change; correct the
   false "partitioned (no NOT VALID CHECK)" premise where the migration guidance teaches it (docs / lint message — the old migration
   files stay as history).

## Why

The push gate and the Close escalate to all ~1,533 test files for a one-line constants change, which cost about 40 minutes per
push in feat-never-silent; a hand-picked "affected" set then missed a flow test the change reached; the new Instagram read routes
have no load check; two functions grew past Biome's limit; the migration guidance teaches a false premise. For the team that
pushes and reviews this backend.

## Affected screens, entities and routes

- Screens: none
- Entities: none
- Routes: none changed — the k6 scenario reads `GET /social/instagram/accounts/{channel_account_id}/comments/{instagram_comment_id}/trace`,
  `GET /contacts/{contact_id}/trace`, `GET /social/instagram/accounts/{channel_account_id}/diagnostics`,
  `GET /social/instagram/accounts/{channel_account_id}/health`

## Rules

- The selection keeps failing closed: a file the import graph cannot place still selects everything.
- No behaviour change in the split functions; affected tests only (N-D21 carried over); one push after the freeze.
- Old migration files are history and are not edited.

## Out of scope

The two silent hooks (`be-push-ci-watch`, `be-injection-scan`) — left out by the user. meepzo-fe changes.

## Acceptance criteria

- [ ] A change to `src/shared/constants/instagram.constants.ts` alone selects its readers, not everything; a change to
  `src/shared/locales/**` or another `src/shared/**` path still selects everything; the selector's own tests cover both.
- [ ] The fixtures pass under `pnpm test:select` checks.
- [ ] The k6 scenario runs green locally at low load and is documented.
- [ ] The two functions are under 100 lines; Biome shows no new warning; affected tests green.
- [ ] The migration guidance no longer says a partitioned table cannot take a NOT VALID CHECK.
