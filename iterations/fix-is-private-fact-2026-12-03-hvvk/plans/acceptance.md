# Acceptance — fix-is-private-fact-2026-12-03-hvvk

Filled at Close: Result `pass` (Evidence: test file › test name), `partial`, `open` or `deferred`. Source: `intake-files/BRIEF.md`.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 The OpenAPI `is_private` description and every TSDoc that described it say "always false for a connected account — a professional account cannot be private", not "not served" | BRIEF.md | pass | `tooling/openapi/response-map/schemas/app.ts` › `is_private` ("Always false for a connected account…"), in `docs/openapi/openapi.json`, `.en`, `.es` (`pnpm docs:check` in sync); TSDoc in `instagram-account.types.ts`, `instagram-account.repository.ts`, `instagram-account-extension.service.ts`, `channel-account.types.ts`; no `is_private` note says "not served" any more — `account_type` keeps its "not served" note, out of scope (R1) |
| AC-2 B and its owner test are recorded in `plans/pending-and-deferred.md` | BRIEF.md | pass | `plans/pending-and-deferred.md` › §1 PT-1 (switch to personal, note the error), §2 B and the help-page check (R1) |
