# Acceptance — change-automation-lifecycle-2026-12-08-qvyl

Brief mode: the criteria are `intake-files/BRIEF.md` › Acceptance criteria. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 Delete then restore → 200; live → paused, draft → draft | BRIEF.md:66 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1130` (draft → draft, live → paused, audited) |
| AC-2 Restore of a not-deleted, purged or other organization's automation → 404 | BRIEF.md:67 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1216` (not deleted / unknown — a purged row is gone, so unknown), `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1566` (another organization) |
| AC-3 A taken ref code → a free one + `ref_code_changed` | BRIEF.md:68 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1192` |
| AC-4 A restored automation cannot skip the go-live checks | BRIEF.md:69 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1157` |
| AC-5 The 10 s lock → 409 with `retry_after_seconds`; after 10 s OK; no-op → 200 | BRIEF.md:70 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:958` (409 + `retry_after_seconds`, no-op never 409); unit: `automation.service.unit.test.ts` (409 path); repository caps the wait at 10 s |
| AC-6 The newest published live automation wins a clash | BRIEF.md:72 | pass (P-2 open) | `automation-run/__tests__/unit/automation-run-matching.util.unit.test.ts:168`, `:177`; `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:617` (warning names the newest go-live). Cross-group order: P-2 in `pending-and-deferred.md` |
| AC-7 `keyword_shared` by trigger type, "any" clashes | BRIEF.md:73 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:617` |
| AC-8 Hour limit `0` saves; no per-automation box; 20 s gap kept | BRIEF.md:74 | pass | `automation.validator.unit.test.ts:184`; `instagram-sending/__tests__/unit/instagram-reply-lane.service.db.unit.test.ts:339` (no box, 20 s gap kept) |
| AC-9 Tags cleaned, first spelling kept | BRIEF.md:75 | pass | `automation.validator.unit.test.ts:136` (blank tags skipped — review fix) |
| AC-10 `steps.tags.when` = `sent`, default `sent` | BRIEF.md:76 | pass | `automation.validator.unit.test.ts:136`, `:149`, `:160`; `automation.serializer.unit.test.ts:120` |
| AC-11 Duplicate with `public_reply_texts` | BRIEF.md:77 | pass | `src/domains/app/sub-domains/automation/__tests__/integration/automation.integration.test.ts:1058` |
| AC-12 DELETE text; the 20 % skip documented | BRIEF.md:78 | pass | `automation.routes.ts` delete, create and update descriptions; `automation.overview.md`; AS-BUILT R9 |
| AC-13 Tests, routes catalog, OpenAPI, locales en + es | BRIEF.md:79 | pass | `docs/routes.txt` (254 routes), `pnpm docs:check`, `pnpm tsdoc:check`, `pnpm validate` green; `es` holds no per-route copy (AS-BUILT R9); Close gates — `plans/test-report.md` |
