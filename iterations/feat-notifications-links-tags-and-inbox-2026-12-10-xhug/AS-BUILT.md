# feat-notifications-links-tags-and-inbox-2026-12-10-xhug — as built

Baseline: none · KICKOFF.md approved 2026-12-10 · built under the user's standing go (L-D38): rows run on without a per-row stop; every row is reviewed at Close.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Schema: `app.tracked_links`, `app.tracked_link_clicks` (monthly), resolver + grants, RLS, upkeep row, env `LINK_REDIRECT_BASE_URL` | Migration `20261210171041_app_tracked_links.sql` (both tables, FORCE RLS + USING/WITH CHECK, retention arm in USING only, month parts + DEFAULT, `app.resolve_organization_public_id_for_tracked_link(text)` SECURITY DEFINER, EXECUTE to app + maintenance only, `fn_manage_time_partitions` CASE + `tracked_link_clicks` month); Drizzle `tracked-link/tracked-link.schema.ts`, `tracked-link/tracked-link-click/tracked-link-click.schema.ts` + constants; `APP_PARTITION_UPKEEP_SPECS` + clicks (396 days); env `LINK_REDIRECT_BASE_URL` (optional URL, production https refine, `.env.example` commented, env catalog); registries: `EXPECTED_FORCE_RLS_TABLES`, RLS matrix seed, scope map, WITH CHECK retention list, composite-key list, definer list | Composite keys on account + contact; clicks' organization FK; extra CHECKs and two key indexes; `contact_id` NOT NULL. The stale "fourteen time-split tables" wording (15 already) now says sixteen | be-rls-tenant-isolation-guard (composite keys), be-sql-design-guard (format CHECKs), data lifecycle (organization delete) | L-D39 | `41ceb77` | — |
| R2 | Tracked-link sub-domain — `GET /l/{tracked_link_code}` (302, root path), open/record service, crawler list, soft/hard limits, fail-open | `tracked-link.routes.ts` / `.controller.ts` / `.dto.ts` / `.service.ts` / `.repository.ts` / `.types.ts`, `tracked-link-click/tracked-link-click-record-limiter.ts` (Redis per-IP minute count, fail-open), crawler list + limits in `tracked-link-click.constants.ts`; `appRootRoutesPlugin` mounted in `src/routes.ts` outside `/api/v1`; `TRACKED_LINK_REDIRECT_RATE_LIMIT` (3,000 / min / IP); `PLAN_GATE_OPEN_REASON.TRACKED_LINK`; status exceptions `GET`/`HEAD /l/:tracked_link_code` → 302; i18n `trackedLinkUnavailable`, OpenAPI tag; param exemption `tracked_link_code` (coverage helper, permission matrix, smoke, OpenAPI enricher); verified-scope ledger; public-route allowlist; route catalog + OpenAPI extractor learn root-mounted files (`ROOT_MOUNTED_ROUTE_FILES`); overview doc | `HEAD` is Fastify's automatic sibling of the `GET` (also 302, stored as `crawler`). The link read filters on the organization through a `tenancy.organizations` subselect (the harness's unscoped-statement guard). The catalog/OpenAPI tooling needed a root-mount list | ditto routes-final § 1; harness guard | — | `bd63f76` | — |
| R3 | URL rewrite at send — `ensureTrackedLinks` upsert per (message, slot), compose util swap for automation + broadcast sends, every version | Compose util: `linkFor` hook per owner URL (`button_<n>` for the hello's link buttons and text buttons, `card_<n>` for a card's link; never the follow ask's profile button) + `listTrackableInstagramLinks` (http(s), ≤ 2,048 chars); compose service: `trackOwnerLinks` lists the URLs, calls `TrackedLinkService.ensureTrackedLinks` before the Meta call and swaps in `<LINK_REDIRECT_BASE_URL>/l/<code>`, for `composeDirectMessage` and `composeBroadcastMessage`; `TrackedLinkRepository.upsertLinks` (insert … `ON CONFLICT (organization, message, slot) DO UPDATE SET target_url`, returning the codes); container passes the port only when `LINK_REDIRECT_BASE_URL` is set | A retry keeps the code and takes the URL composed now (a live edit between retries sends the new URL through the same link). A code collision retries in a fresh unit (a failed statement ends its transaction), up to 3. A link-write error propagates like any compose read (the send is retried; no message goes out with a link that has no row). Cards: a card has one link (its `url` button), so `card_<n>` — the `card_<n>_button_<n>` shape stays allowed for later | ditto TL4, TL5; Postgres aborts a transaction on a failed statement | — | `535f6c7` | — |
| R4 | Schema — `app.contact_tags` (+ RLS, backfill), `contact_bulk_actions.target_tag` + `rename_tag` CHECK — CGC1 | Migration `20261210175925_app_contact_tags.sql`: `app.contact_tags` (public id `ctag_`, organization FK CASCADE, composite account key CASCADE, `name` varchar(50), `color` varchar(8) default `gray`, unique (organization, account, name), CHECKs on public id / name / colour, FORCE RLS + USING / WITH CHECK, no retention arm); backfill one gray row per `app.contact_tag_counts` row (WC-3) inside a NO FORCE / FORCE bracket, before the table's RLS; `contact_bulk_actions.target_tag` + its CHECK, `rename_tag` in the action CHECK. Drizzle `contact-tag/contact-tag.schema.ts` + constants; public id `contactTag: 'ctag'`, param `contact_tag_id`; `CONTACT_ROUTE_BULK_ACTIONS` (route 21 keeps 4) vs `CONTACT_BULK_ACTIONS` (+ `rename_tag`); registries: force-RLS list, scope map, composite-key list + fixture, RLS matrix seed, data-lifecycle row | **Name case kept** (L-D42 — routes-final said lowercase; contacts keep case): CHECK = trimmed, no comma, 1–50. Backfill public ids from uuid hex (L-D40). The no-op `NO FORCE` on the new table closes the migration lint's bracket. The CHECK was swapped in place on local dev / test databases (filename-tracked runner) | L-D42 (user), L-D40; be-db-migration-maintainer bracket rule | L-D40, L-D42 | R4 commit | — |

### Verification — R1

`pnpm db:migrate:lint` 0 violations; `pnpm db:migrate` applied; `pnpm typecheck`, `pnpm lint` clean; `pnpm tool:sync-env-example` in sync; `pnpm validate:domain` ✅. Vitest (narrow set, rule 6): RLS matrix, WITH CHECK retention, scope map, composite keys, index hygiene, migrations forward, force-RLS restrict, config units, partition upkeep (db + processor), definer resolvers, role taxonomy, `src/tests/global` — all green on the final state (568 + 219 tests; the upkeep and definer lists updated for the new table and function).

### Verification — R2

`pnpm typecheck`, `pnpm lint`, `pnpm docs:lint`, `pnpm tsdoc:check` (0/0), `pnpm routes:catalog:check`, `pnpm validate:domain`, `pnpm validate:route-http-coverage` / `-success-statuses` / `-schema-docs` / `-param-schemas` / `-organization-scope`, `pnpm validate:rls-policies` — clean; `pnpm docs:all` regenerated. Vitest (rule 6, final state): `tracked-link/**` (service unit 7, integration 4 — 302 + headers + first counted once, crawler UA / HEAD stored as crawler, 404 malformed / unknown, resolver), `src/tests/global` (177), `src/tests/security/infrastructure`, `src/tests/unit/infrastructure/database`, `src/tests/unit/api`, `src/tests/unit/shared/middlewares`, `src/tests/unit/tooling` (604) — green. `validate:route-success-coverage` reads a full run's observations — left to Close.

### Verification — R3

`pnpm typecheck`, `pnpm lint` — clean. Vitest (rule 6, final state): compose util (23, of which 6 new for the owner links — slots, http(s) only, profile button never tracked, 2,048 cap), the compose service's tracked-link db unit (2 — a broadcast with https / mailto / https buttons writes `button_1` + `button_3` and sends `/l/<code>`; a retry keeps the codes and takes the new URL; no base URL → no rows), and the wider set `instagram-sending/**`, `tracked-link/**`, `broadcast/**`, `src/tests/global` — 130 files, 905 tests green.

### Verification — R4

`pnpm typecheck`, `pnpm lint`, `pnpm db:migrate:lint` (0 violations), `pnpm db:migrate` — clean. Vitest (rule 6): `src/tests/security/rls`, `src/tests/unit/infrastructure/database` (scope map), `src/tests/integration/database` (composite keys, index hygiene, migrations forward / backward), `src/tests/global`, `contact/**` — 138 files, 1,250 tests green.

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
