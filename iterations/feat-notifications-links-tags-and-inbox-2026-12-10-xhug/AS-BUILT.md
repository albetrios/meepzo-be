# feat-notifications-links-tags-and-inbox-2026-12-10-xhug — as built

Baseline: none · KICKOFF.md approved 2026-12-10 · built under the user's standing go (L-D38): rows run on without a per-row stop; every row is reviewed at Close.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema: `app.tracked_links`, `app.tracked_link_clicks` (monthly), resolver + grants, RLS, upkeep row, env `LINK_REDIRECT_BASE_URL` | Migration `20261210171041_app_tracked_links.sql` (both tables, FORCE RLS + USING/WITH CHECK, retention arm in USING only, month parts + DEFAULT, `app.resolve_organization_public_id_for_tracked_link(text)` SECURITY DEFINER, EXECUTE to app + maintenance only, `fn_manage_time_partitions` CASE + `tracked_link_clicks` month); Drizzle `tracked-link/tracked-link.schema.ts`, `tracked-link/tracked-link-click/tracked-link-click.schema.ts` + constants; `APP_PARTITION_UPKEEP_SPECS` + clicks (396 days); env `LINK_REDIRECT_BASE_URL` (optional URL, production https refine, `.env.example` commented, env catalog); registries: `EXPECTED_FORCE_RLS_TABLES`, RLS matrix seed, scope map, WITH CHECK retention list, composite-key list, definer list | Composite keys on account + contact; clicks' organization FK; extra CHECKs and two key indexes; `contact_id` NOT NULL. The stale "fourteen time-split tables" wording (15 already) now says sixteen | be-rls-tenant-isolation-guard (composite keys), be-sql-design-guard (format CHECKs), data lifecycle (organization delete) | L-D39 | `41ceb77` | — |
| R2 | Tracked-link sub-domain — `GET /l/{tracked_link_code}` (302, root path), open/record service, crawler list, soft/hard limits, fail-open | `tracked-link.routes.ts` / `.controller.ts` / `.dto.ts` / `.service.ts` / `.repository.ts` / `.types.ts`, `tracked-link-click/tracked-link-click-record-limiter.ts` (Redis per-IP minute count, fail-open), crawler list + limits in `tracked-link-click.constants.ts`; `appRootRoutesPlugin` mounted in `src/routes.ts` outside `/api/v1`; `TRACKED_LINK_REDIRECT_RATE_LIMIT` (3,000 / min / IP); `PLAN_GATE_OPEN_REASON.TRACKED_LINK`; status exceptions `GET`/`HEAD /l/:tracked_link_code` → 302; i18n `trackedLinkUnavailable`, OpenAPI tag; param exemption `tracked_link_code` (coverage helper, permission matrix, smoke, OpenAPI enricher); verified-scope ledger; public-route allowlist; route catalog + OpenAPI extractor learn root-mounted files (`ROOT_MOUNTED_ROUTE_FILES`); overview doc | `HEAD` is Fastify's automatic sibling of the `GET` (also 302, stored as `crawler`). The link read filters on the organization through a `tenancy.organizations` subselect (the harness's unscoped-statement guard). The catalog/OpenAPI tooling needed a root-mount list | ditto routes-final § 1; harness guard | — | R2 commit | — |

### Verification — R1

`pnpm db:migrate:lint` 0 violations; `pnpm db:migrate` applied; `pnpm typecheck`, `pnpm lint` clean; `pnpm tool:sync-env-example` in sync; `pnpm validate:domain` ✅. Vitest (narrow set, rule 6): RLS matrix, WITH CHECK retention, scope map, composite keys, index hygiene, migrations forward, force-RLS restrict, config units, partition upkeep (db + processor), definer resolvers, role taxonomy, `src/tests/global` — all green on the final state (568 + 219 tests; the upkeep and definer lists updated for the new table and function).

### Verification — R2

`pnpm typecheck`, `pnpm lint`, `pnpm docs:lint`, `pnpm tsdoc:check` (0/0), `pnpm routes:catalog:check`, `pnpm validate:domain`, `pnpm validate:route-http-coverage` / `-success-statuses` / `-schema-docs` / `-param-schemas` / `-organization-scope`, `pnpm validate:rls-policies` — clean; `pnpm docs:all` regenerated. Vitest (rule 6, final state): `tracked-link/**` (service unit 7, integration 4 — 302 + headers + first counted once, crawler UA / HEAD stored as crawler, 404 malformed / unknown, resolver), `src/tests/global` (177), `src/tests/security/infrastructure`, `src/tests/unit/infrastructure/database`, `src/tests/unit/api`, `src/tests/unit/shared/middlewares`, `src/tests/unit/tooling` (604) — green. `validate:route-success-coverage` reads a full run's observations — left to Close.

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
