`src/scripts/seed/`

# Seed orchestrator

## Purpose

One configurable, reproducible seeding tool that populates the database from a small coherent demo set up to tens of thousands of rows, exhaustively across every domain — so list/pagination/filter endpoints, `audit.logs` time ranges, and demo/staging tenants all have realistic data. This directory owns the shared orchestrator and the seed contract; the actual row-writing logic lives in each domain's co-located `seed/` directory, never here.

## Three tiers (one code path)

All three share the contract and the per-domain seeders:

- **`pnpm db:seed`** (`minimal.ts`) — reference/bootstrap data only (permission codes, plans). No users or organizations needed for the app to boot.
- **`pnpm db:seed:full`** (`full.ts`) — a small fixed demo set plus the cross-domain flows that exercise the API (add user to organization, send invite).
- **`pnpm db:seed:bulk`** (`bulk.ts`) — scaled volume via profiles, for load/pagination testing and full demo tenants.

Alongside them, **`pnpm db:seed:stripe-catalog`** (`stripe-catalog.ts`, the sync in `stripe-catalog-sync.ts`) prices the paid plans in a Stripe sandbox: their product and one Stripe price per active `billing.plan_prices` row, in the row's currency (INR or USD) and interval, found again by lookup key (`<project>:plan:<plan>:<currency>:<interval>`) on a re-run, with the product id recorded on the plan and each price id on its price row. Test-mode keys only; Free gets no price.

## Contract — `seed-contract.ts`

- **`SeedContribution`** — `{ seedReference?(ctx), seedBulk?(ctx) }`; both hooks optional. Exported by every sub-domain / nested sub-domain `seed/index.ts`.
- **`DomainSeedModule`** — `SeedContribution` + `name` + `dependsOn?` (cross-domain bulk ordering) + required `seedBulk`. Exported only by a top-level domain's `seed/index.ts`; the only unit the orchestrator registers.
- **`composeContributions(...)`** — folds children up the tree (nested sub-domain → sub-domain → domain): runs each part's `seedReference` first, then each part's `seedBulk`.
- **`orderModules(...)`** — topologically orders domain modules by `dependsOn`.
- **`SeedContext`** — `{ counts, faker, registry, logger }` handed to every seeder.
- **`SeedRegistry`** — cross-domain parents. The user and tenancy bulk seeders append created users/organizations; downstream domains (billing, notify, upload, audit, app) read them. Each domain seeds **only its own tables** — cross-domain wiring lives only here, never inside a domain seeder.

## Orchestrator and config

- **`bulk.ts`** — `MODULES` (one `DomainSeedModule` per domain), `runBulkSeed` (guard → resolve config → all `seedReference`, then all `seedBulk` in `dependsOn` order), `closeDatabase()` in `finally`.
- **`bulk-config.ts`** — `PROFILES` (`demo` / `edge` / `load`) and `resolveCounts` (`BULK_PROFILE`, `SCALE` multiplier, per-knob `BULK_ORGS` / `BULK_USERS_PER_ORG` / `BULK_AUDIT_MONTHS` / `BULK_AUDIT_PER_ORG_PER_MONTH`, and `BULK_SWEEP_LOAD_ACCOUNTS` — 0 in every profile, never scaled: the sweep load proof's extra Instagram accounts, spread over the registry organizations, each with a watched post, a live comment automation and three contacts whose runs wait for the 7-day expiry; the app domain seeds them after every demo row with batched inserts, and a re-run re-arms their due times instead of adding rows; fix-dm-engine-hardening D13, `pnpm load:sweeps`). `HARD_CAP` keeps a run in the tens-of-thousands band — exceeding it is a fatal config error (the COPY-based load path is out of scope).
- **`production-guard.ts`** — `assertBulkSeedAllowed`: refuses on a non-loopback `DATABASE_URL` unless `ALLOW_BULK_SEED=1` (a deliberate override; no script passes it). The bulk seed, the full seed, the demo admin and the load-test credential pool call it before any write; the minimal seed every deploy runs does not.
- **`seed-registry.ts`** — in-memory `createSeedRegistry()`.
- **`faker-data.ts`** — `initFakerSeed()` and shared faker helpers. **`helpers.ts`** — re-exports such as `closeDatabase`, and `splitIntoSeedBatches` (batches of 1,000 rows per insert, under Postgres' 65,535 bind parameters — the demo stored-posts seeder failed at about 1,600 accounts without it).

Dependency order: `user` → `tenancy` → `billing` / `notify` / `upload` / `audit` / `app`. `seedReference` runs for all domains before any `seedBulk`.

## Determinism and idempotency

- `SEED` pins faker (`initFakerSeed()`) so a given seed reproduces the same data.
- Re-running any tier is a no-op for existing rows. Two patterns:
  - **`onConflictDoNothing()`** — use when the row is the source of truth and no fields need refreshing (bulk-seeded rows, reference codes, role-permission join rows).
  - **`onConflictDoUpdate({ target, set })`** — use for demo seed helpers where fields must stay current on re-run (e.g. `first_name`, `last_name` in `seedUser`; `name` in `seedOrganization`). For unique indexes with a `WHERE` clause (partial indexes), also supply `targetWhere: sql\`${table.deleted_at} IS NULL\`` so Drizzle can resolve the correct index.
- Natural keys are deterministic (slug/email from faker + index); high-count tables (`audit.logs`, notifications) use batched multi-row inserts with `ON CONFLICT DO NOTHING`.

## Usage

```bash
pnpm db:seed                              # reference only
pnpm db:seed:full                         # fixed demo set
pnpm db:seed:bulk                         # demo profile (default)
BULK_PROFILE=load SCALE=5 pnpm db:seed:bulk
BULK_PROFILE=edge BULK_ORGS=200 pnpm db:seed:bulk
BULK_ORGS=2000 BULK_USERS_PER_ORG=1 BULK_SWEEP_LOAD_ACCOUNTS=10000 pnpm db:seed:bulk   # the sweep load set
pnpm db:seed:stripe-catalog               # sandbox prices for the paid plans (after db:seed)
pnpm db:seed:stripe-catalog --dry-run     # say what it would create; write nothing
```

## Failure modes

- **Hosted / production `DATABASE_URL`** → `assertBulkSeedAllowed` throws before any write (override only with `ALLOW_BULK_SEED=1`), in the bulk seed, `pnpm db:seed:full` and `pnpm db:seed:demo-admin` (H-11). `pnpm db:seed:demo-admin` also enrolls a TOTP factor (`seedTotpFactor`, `DEMO_TOTP_SECRET` or the local default in `tooling/dev/demo-admin-totp.ts`) when `DEMO_EMAIL` is on `GLOBAL_ADMIN_EMAILS` — a platform admin needs one for `super_admin` (A-2) — so this known secret, like the demo password, only ever reaches a local or test database.
- **Counts exceed `HARD_CAP`** → fatal config error pointing at the out-of-scope COPY path.
- **Unknown `BULK_PROFILE` / invalid integer env / dependency cycle in `dependsOn`** → throws during config resolution or `orderModules`.
- **Empty parent pool** (e.g. tenancy runs before user) → the seeder warns and returns early rather than writing orphaned rows.

## Related

- Convention rule: `.cursor/rules/be-seed-conventions.mdc`.
- Skill: `.cursor/skills/be-seed-maintainer/SKILL.md`.
- Canonical per-domain examples: `src/domains/user/seed/`, `src/domains/tenancy/seed/`.
