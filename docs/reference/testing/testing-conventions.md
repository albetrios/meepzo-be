# Testing conventions (meepzo-be)

Vitest, `fastify.inject()`, domain co-located tests, and naming tiers. For manual smoke after seed, see [api-testing.md](../../getting-started/api-testing.md).

---

## HTTP test stack

- **Vitest** — runner, assertions, coverage (`pnpm test`, `pnpm test:unit`, `pnpm test:e2e`, …)
- **`fastify.inject()`** — in-process HTTP via `injectRoute` / `injectAuthenticated` in `src/tests/helpers/test-http-inject.helper.ts` and `createTestApp()` in `src/tests/helpers/test-app.ts`
- **Smoke** — native `fetch()` against `SMOKE_BASE_URL` under `src/tests/smoke/*.smoke.test.ts`

Use `injectWithCookies` when session cookies matter.

**Mutation testing:** Stryker on auth/billing/tenancy services and security middleware — see [mutation-testing.md](mutation-testing.md). Run `pnpm test:mutation` locally before changing `stryker.config.json` thresholds.

**Property-based tests:** `*.property.unit.test.ts` under `src/tests/unit/validators/` and `src/tests/unit/property-based/` using [fast-check](https://fast-check.dev/). Run `pnpm test:property` (CI uses `FAST_CHECK_NUM_RUNS=50` and shared shrink budget via `propertyAssertOptions()` in `src/tests/helpers/fast-check-property.util.ts`).

---

## Tests vs routes

**With routes vs without routes decides HTTP registration only — not test placement.**

| Sub-domain kind    | Routes                      | Tests live at                              |
| ------------------ | --------------------------- | ------------------------------------------ |
| **With routes**    | Own `<resource>.routes.ts`  | `sub-domains/<resource>/__tests__/`        |
| **Without routes** | Parent/domain `*.routes.ts` | `sub-domains/<resource>/__tests__/` (same) |

Bundled suites (`billing/__tests__/integration/`) and parent **e2e** (`tenancy/__tests__/e2e/`) are additive — they do not replace sub-domain `__tests__/`.

---

## Test layout

Vitest tests live under `src/` in **two places only**.

### 1. `src/tests/` — cross-cutting

```text
src/tests/
  helpers/          # test-app, test-auth, test-database, test-organization
  factories/        # shared factories
  unit/             # shared utils, errors, event-bus only
  integration/      # cross-domain HTTP contracts
  security/         # auth, CORS, JWT, RLS, rate limits
  performance/      # N+1, concurrency
  global/           # route catalog, domain consistency
  chaos/            # Toxiproxy (see chaos-testing.md)
  contract/         # outbound HTTP contracts
  smoke/            # deployed URL fetch tests
```

Do not put full domain route suites here.

### 2. `src/domains/<domain>/` — domain-owned

Never place `*.test.ts` directly under `__tests__/` — use `integration/`, `unit/`, or `e2e/`.

```text
src/domains/<domain>/__tests__/
  integration/<domain>.integration.test.ts
  e2e/<flow>.e2e.test.ts
  unit/
  factories/

src/domains/<domain>/sub-domains/<resource>/__tests__/
  integration/<resource>.integration.test.ts
  unit/<resource>.<layer>.unit.test.ts
  unit/events/                    # handlers, emit, worker mocks
```

### k6 load

`src/tests/load/k6/` (`.js` only). See [load-testing.md](../testing/load-testing.md).

---

## Testing pyramid

| Layer                  | Command                 | Use for                                   |
| ---------------------- | ----------------------- | ----------------------------------------- |
| **Unit**               | `pnpm test:unit`        | Pure logic, no DB/Redis                   |
| **Integration**        | `pnpm test:integration` | Cross-domain in-process contracts         |
| **Domain integration** | `pnpm test:e2e`         | `src/domains/**/__tests__/integration/**` |
| **Security**           | `pnpm test:security`    | Auth, CORS, JWT, RLS                      |
| **RLS application role** | `pnpm test:rls-role`  | The e2e + integration lanes, on an RLS-subject connection |
| **Performance**        | `pnpm test:performance` | N+1, concurrency                          |
| **Load**               | `pnpm load:*`           | k6 against running API                    |
| **Smoke**              | `pnpm test:api-smoke`   | Live API after seed                       |
| **Global**             | `pnpm test:global`      | Route catalog, consistency                |
| **Coverage**           | `pnpm test:coverage`    | Full suite + Stage 5 thresholds           |

### The organization filter audit

The e2e and integration projects load `src/tests/helpers/organization-filter-audit.setup.ts`. It
watches the statements node-postgres sends and fails a test file when one, run inside an
organization context, reads or changes a tenant table without naming the organization or an
internal id. RLS returns the same rows either way, so without it a repository that lost its
`organization_id` filter passed every database test (planted-bug drill, 20 Oct 2026: A3-2 and
A3-10, 608 tenancy and security tests green). A failure prints the statement and its fingerprint:
add the filter, or list the fingerprint in `organization-filter-audit.allowlist.ts` with where it
comes from and why.

### Why `pnpm test:rls-role` exists

Every other lane connects with a role that **bypasses** row-level security: Compose creates
`POSTGRES_USER: meepzo` as a superuser, and the local operator role carries `rolbypassrls`. So a
path that reaches a FORCE RLS table **without a database context** matches no policy arm, reads
zero rows, and reports success — and looks green everywhere it is tested. That is not
hypothetical: organization and account deletion tombstoned no uploads for months that way.

The `RLS security (non-superuser)` job covers the other half. It asserts what the *policies*
permit, using helpers that opt into `meepzo_be_app` per statement. What it cannot see is whether
the *application* obeys them, because the connection underneath is still the superuser.

`pnpm test:rls-role` opens the pool under test as `meepzo_be_app` for the whole connection, so the
role applies to every statement — including ones inside the application's own transactions.

**Fixtures use the operator connection.** `src/tests/helpers/operator-database.ts` exists
because the harness does things the application never does: `TRUNCATE`ing every table between
suites, and seeding deliberately cross-tenant rows. Without the split the suites die on
`permission denied for table users` inside `cleanupDatabase` before asserting anything. The two
root factories (`user.factory.ts`, `organization.factory.ts`) deliberately do **not** use it —
they insert through the same context the application uses, because "can this row be created the
way production creates it" is worth asserting for the two tables every other fixture hangs off.

**Raw SQL in a test** goes through Drizzle, as in the application: ``database.execute(sql`…`)``
(`sql` from `drizzle-orm`), or ``getOperatorDatabase().execute(sql`…`)`` for work the application role
may not do. node-postgres returns a result object, so read the rows with the file's local
`rowsOf<T>(result)` helper (the `Array.isArray(result) ? result : result.rows` normalizer the
repositories use). A test that needs a raw client — holding a lock across statements, terminating a
backend — takes one from `getOperatorPool()`.

A test that passes normally and fails under this runner is depending on an RLS bypass — either
the code is missing a context, or the fixture is writing somewhere it should not. Both are worth
knowing. When it is the fixture, the symptom is a silent zero-row write, which reads as an
application bug: a soft-delete that updated nothing made a switch-organization test look like an
authorization hole until the fixture was moved onto the operator connection.

`e2e` and `integration` are covered. `security` is deliberately not: its RLS suites switch roles
themselves — per statement into `meepzo_be_app`, or into `meepzo_be_owner` to run a migration the way
the migrator does — and a connection that already *is* `meepzo_be_app` cannot `SET ROLE` to
anything else. That half belongs to the `RLS security (non-superuser)` job.

```bash
pnpm test:rls-role
```

---

## Filename suffixes (CI: `pnpm validate:test-naming`)

| Suffix                  | Example                               |
| ----------------------- | ------------------------------------- |
| `*.unit.test.ts`        | `subscription.validator.unit.test.ts` |
| `*.integration.test.ts` | `auth.integration.test.ts`            |
| `*.e2e.test.ts`         | `email-login-flow.e2e.test.ts`        |
| `*.smoke.test.ts`       | `health.smoke.test.ts`                |

The suffix decides the folder, and the folder decides whether the suite runs at all: each Vitest
project collects only its own folders (`tooling/vitest/projects.ts`). A `*.unit.test.ts` lives under
`__tests__/unit/` or `src/tests/unit/`; a `*.integration.test.ts` under `__tests__/integration/` or
`src/tests/integration/`; `*.db.unit` and `*.property.unit` suites may live anywhere under `src/`
(their projects collect them anywhere). `pnpm validate:test-naming` fails on any other placement — a
file outside every project's folders is collected by none and never runs, which is how seven unit
suites (the mail worker and DLQ auto-retry worker among them) went unexecuted.

---

## API version in tests (CI: `pnpm validate:test-api-prefix`)

Vitest `inject()` URLs must not hardcode `/api/v1/` (or any `/api/vN/`). Use `testApiPath()` from `src/tests/helpers/test-api-prefix.helper.ts`, which builds paths from `buildPublicApiPrefix()` / `PUBLIC_API_VERSION_SEGMENT_V1` (same as production routing).

| Location                                                    | Literal `/api/v1/...`                    |
| ----------------------------------------------------------- | ---------------------------------------- |
| `inject({ url: ... })` and inject helpers                   | **No** — use `testApiPath('/users/me')`  |
| `describe` / `it` titles                                    | **Yes** — labels only                    |
| Route registration in unit tests (`app.get('/api/v1/...')`) | **Yes** — mirrors real plugin paths      |
| Smoke `fetch()` / manual curl in docs                       | **Yes** — external callers use full URLs |

```typescript
import { testApiPath } from "@/tests/helpers/test-api-prefix.helper.js";

await injectAuthenticated(app, {
  method: "GET",
  url: testApiPath(
    `/tenancy/organizations/${organizationPublicId}/memberships`,
  ),
  token,
  organizationPublicId,
});
```

See also [api-versioning.md](../api/api-versioning.md).

---

## What to unit-test vs not

### Always unit-test when adding/changing

| Artifact           | Location                               |
| ------------------ | -------------------------------------- |
| `*.validator.ts`   | Domain or sub-domain `__tests__/unit/` |
| `*.serializer.ts`  | Same                                   |
| `shared/utils/**`  | `src/tests/unit/utils/`                |
| `shared/errors/**` | `src/tests/unit/errors/`               |

### Prefer integration (not unit) for

| Artifact     | Why                    |
| ------------ | ---------------------- |
| Services     | DB, RLS, cross-domain  |
| Repositories | Drizzle + Postgres     |
| Controllers  | Covered by route tests |

### Workers

- **Unit**: extracted pure logic only (`__tests__/unit/events/worker/*.worker.unit.test.ts`)
- **Integration**: optional with test DB for critical jobs (`__tests__/integration/worker/`)
- **Concurrency / exactly-once**: cross-cutting race suite at `src/tests/integration/worker-race/*.integration.test.ts` (processor races, atomic claim races, stale-state reclaim; stripe-webhook, webhook-delivery, mail) — real Postgres; run with `pnpm test:integration` (serial workers — do not colocate DB race tests under `*.unit.test.ts`)
- Do not unit-test BullMQ wiring alone
- **Coverage**: worker processors are included in `pnpm test:coverage` when they live under `src/domains/**/workers/`; prioritize branch coverage on organization scoping and retry/DLQ paths over line coverage on queue registration boilerplate

### The DM engine hardening flags

`src/tests/setup.ts` turns the seven DM engine hardening flags on (`BACKLOG_ALERTS_ENABLED`, `BILLING_PERIOD_COUNTERS_ENABLED`, `SEND_FENCE_ENABLED`, `RESUME_SWEEPS_ENABLED`, `SCALED_SWEEPS_ENABLED`, `FAIR_SENDING_ENABLED`, `META_CALLBACK_VERIFY_ENABLED`), while production defaults them off. A fix that must work whatever the flags say is tested both ways with [`src/tests/helpers/hardening-flags.helper.ts`](../../../src/tests/helpers/hardening-flags.helper.ts): `describeWithHardeningFlags({ title, body })` declares a block once with every flag at its schema default (off) and once with every flag on, `withHardeningFlags({ isOn, run })` does the same inside one test, and `setHardeningFlags({ isOn })` answers a restore for a hook. Never copy the flag list into a test.

---

## Domain integration test steps

1. Read the routes file — endpoints, middleware, access control.
2. `beforeAll`: `createTestApp()`; `afterAll`: `await app.close()`.
3. `beforeEach`: `cleanupDatabase()`; seed permissions if needed.
4. Per route: 401, 403 (if gated), 200 (204 for DELETE), 400 validation.
5. Run targeted `pnpm test:*`. `pnpm dev` can keep running: local test runs use their own database (`<project>_test`, prepared by the global setup and cloned once per worker — see **Worker databases** below and `src/tests/helpers/local-test-database.ts`), never the one `pnpm dev` serves. A remote `DATABASE_*URL` in your env files is replaced (main and migration logins) or dropped (operator and maintenance logins), every wipe checks `current_database()` first, and Redis cleanup only ever touches the worker's `<product>:worker-<n>:test:` namespace. Provider keys are fakes forced by `src/tests/helpers/harness-provider-env.ts`, which also makes nock refuse every HTTP(S) and `fetch` connection to a non-loopback host — no suite can reach the real Stripe, Resend or S3, even by accident. Stub the client module in a suite that needs a provider call (a call that slips through fails at once with nock's `NetConnectNotAllowedError`).

---

## Vitest projects

All tiers share one root **`vitest.config.ts`**. Named projects live in **`tooling/vitest/projects.ts`**. Scripts filter with **`--project <name>`** (for example `default`, `unit`, `e2e`, `contract`, `chaos`). Default **`pnpm test`** runs the **`default`** project only (excludes contract, chaos, and smoke).

### Selecting the affected tests

`pnpm test:select` names the test files a change can affect (`--why` says why each was picked,
`--run` runs them lane by lane). The rules live in `tooling/vitest/test-selection.util.ts`:

| Rule | Selects |
| --- | --- |
| Next to the code | every test under the folder that owns the changed file's tests (the nearest folder above it with `__tests__/`) |
| Imports | a test whose imports reach the changed file — not through the test harness (`src/tests/helpers/`) or a wiring file (outside every sub-domain, importing three or more areas: `worker-containers.ts`) |
| Domain map | a test that boots the app (reaches `src/app.ts`), by its area: the changed file's domain and every area whose code imports it |
| Containers | a test that loads a container wiring file (`worker-containers.ts`), directly or through the harness, for any change the container wires: it fails as soon as anything it wires fails to load. Found by the 18 Oct planted-break proof (a top-level throw in one service failed 41 unit test files of other sub-domains the selection had skipped); only containers, because following every wiring file would select about half the unit suite |
| Mentions | a test that names the changed path, its file name, a folder above it (also as `join('agent-os', 'hooks')`) or a glob over it |
| Always run | on any source change under `src/`: the security project (RLS, the permission matrix), `src/tests/e2e/`, the global scans, every test that imports nothing from the repository, and every **unreachable** test — one a change it depends on would not select: an app-booting test outside every domain (the API contract and OpenAPI response suites, the cross-cutting integration and performance suites), or one that reaches non-escalating code only through the harness or a wiring file (63 today) |

Everything runs when a change touches the escalation list (dependencies, Vitest config and
`tooling/vitest/`, the test harness, auth, audit, `src/shared/` — every folder but
`src/shared/constants/` —, `src/core/`, `src/infrastructure/`, the app entry files), a path outside
the known roots, a deleted file nothing imports any more, or when the selector fails. So an app
sub-domain change gets a small selection and a core-domain change runs everything — by design. A
shared constants file is imported like domain code, so it is judged by its importers
(fix-selection-and-debt S-D6: one list added to `instagram.constants.ts` had run all 1,533 files); a
unit test keeps every other `src/shared/` folder on the list.

**Migrations are judged by their tables** (`tooling/vitest/migration-selection.util.ts`,
`fix-gate-test-reuse` G1). Each statement is read on its own: one that changes a schema-qualified
table — `CREATE` / `ALTER` / `DROP TABLE` (a `PARTITION OF` part counts as its parent), an index,
policy, trigger or comment on it, a grant on it or its sequence, rows written to it — maps to the
`*.schema.ts` that declares the table, and that schema file counts as changed; the tests that read
the migrations and the tests that name a changed table (partition upkeep, query plans, clean-up)
are added. Every `schema.name` a statement mentions outside its strings must be such a table, so a
second table, a foreign key's target or a function default is judged too. Everything runs for the
baseline, a dollar-quoted body (a `DO` block, a function — shared code such as
`fn_manage_time_partitions`), a schema, role, extension or `SELECT` statement, a statement that moves
or renames a table, a table no schema file declares, or a core table (the `auth`, `audit` and
`tenancy` schemas — `auth` holds the users too). Measured on 1 Dec 2026: 47 of the 203 migrations
map to one domain set (app 29, billing 14, notify 6, upload 2); most of the rest add a table with a
partition `DO` block or a foreign key to `tenancy.organizations` / `auth.users`. The
`app.instagram_comments` checks migration selects 412 of 1,511 test files instead of all.

Tenancy and user left the list on 21 Oct 2026: they are judged by the import graph like any other
domain, since a change there reaches far fewer tests than "everything". Measured on the real graph,
a tenancy service change (`organization.service.ts`) selects 232 of the 747 unit files and a user
one (`user-settings.service.ts`) 122. A planted break in each was caught by the narrowed selection
(the team-organization cap off by one; a missing-user check disabled).

At push, a migration is the one exception (`unitLevel` in `tooling/vitest/pre-push-tests.ts`):
pre-push runs only the unit project, and a unit-level test sees a migration only by reading the
`migrations` folder, so a migration selects every test whose source names it (18 unit files
today: the migration lints, the role and login policy scans, `db-prepare`) instead of the whole
unit project — 15 s instead of about 7 minutes for a migration-only push. A database test sees a
migration through the schema, so everything else — the early signal below, `pnpm test:select` —
judges it by its tables (above), and PR CI's matrix runs every suite. Proven on 20 Oct 2026 with four
planted migration breaks against the full unit project: all 3 failing files were in the
selection (0 misses).

PR CI uses the selection as an **early signal**: the `Affected database tests (early signal)` job
runs `pnpm test:select --changed-only --exclude 'src/tests/security/rls/**' --lane db-bound --run`
beside the database matrix. `--changed-only` keeps only the tests picked for the change — the
always-run set is the matrix's — and selects nothing when the change selects everything, so a
core-domain change skips it. For an app sub-domain change it is a fraction of the matrix (a
`leads` service change: 13 database files, about 3 minutes locally), so a red result arrives
first. It is not a gate: the matrix still decides the merge.

The selection is checked against the full suite: when a PR's unit job or database matrix fails,
the `Selector miss check` job (`pnpm test:selector-misses`, not a gate) lists every failed file the
selection would have skipped — a miss, or a flake. A real miss becomes an entry in
`tooling/vitest/selector-fixtures.json` (its fixture line is printed), so the next selection
includes it. `pnpm agent-os:check` holds the selection to those entries and to one generated
fixture per sub-domain and nested sub-domain, tenancy and user included (its main file selects
every test in its folder), checks that auth and audit run everything and that every unreachable
test is always run (`tooling/vitest/selector-fixtures.check.ts`).

### Green-run stamps: never re-test unchanged code

A check that passes is stamped: `<git-dir>/<project>-test-stamps/<tree>.json`
(`tooling/vitest/test-stamp.util.ts`), per clone and worktree, never committed. The tree is the
working tree's hash — tracked and untracked files — taken when the run **starts**. The checks:
`tests:fast`, `tests:db-bound` (written by `pnpm test` per green lane, and by `pnpm test:select --run`
per lane — `full` when everything was selected, else `selected` with its merge base), `rls-role`
(`pnpm test:rls-role` full, `pnpm test:rls-role:changed` selected) and `sonar` (`pnpm sonar:scan`).

A later run of the same check — `test:select --run` per lane, `test:pre-push` (`tests:fast`),
`test:rls-role:changed`, `sonar:scan` — first looks for a stamp that still covers the working tree:
the files changed since the stamped tree go through the selector, and the check is reused when that
selection picks nothing in its projects (SonarQube: when no code file, `package.json` or lockfile
changed). A `selected` stamp counts only for the same merge base, and only when it ran every test
file the new run needs (it records them) — a filtered run (`--changed-only`, `--exclude`, `--files`)
writes no stamp. It prints `reused — <why>` or `run — <why>`; anything uncertain reruns. `--fresh`
(`test:select`, `sonar:scan`) ignores the stamps, and is the answer after a change to an ignored file
the tests read (the machine-local env file). So the push after a green Close reruns nothing; after a
docs-only commit, only a check whose tests read those docs reruns — usually the fast lane, whose
docs and agent-os policy tests name them.

`pnpm test:select --run --lane <lane>` runs only that lane, also when everything is selected (its
projects whole); without `--lane`, everything selected hands over to `pnpm test`.

### Tests in an iteration

Inside a design iteration nobody picks tests and nobody is asked (be-kickoff-iteration › How tests are
chosen): rows and fix rounds run the selection, and Close runs `pnpm ci:local --selected` — every
static step of `tooling/validate/gates.ts`, with `pnpm test:select --run` in place of the full suite
and the route success coverage only when everything is selected. At Close,
`pnpm iteration:test-report <iteration>` writes `plans/test-report.md` (what changed, how the tests were
chosen and by which rule, the areas that ran without a change and why, the areas skipped, the
results from the stamps, where to tune) and the iteration's row in the
[test selection log](test-selection-log.md); `pnpm iteration:freeze-check` refuses a frozen
iteration (opened from 1 Dec 2026) without both. The log is where the rules get corrected: a miss
becomes a fixture and a rule, a wasted full run a narrower rule.

### Selected tests at push

`.husky/pre-push` runs its unit tests through `pnpm test:pre-push`
(`tooling/vitest/pre-push-tests.ts`): only the unit-project files the selection picks for the
pushed commits, always-run files included. A core-domain change (auth, audit,
`src/shared/` but its `constants/`, `src/core/`, `src/infrastructure/`) escalates, so it runs the whole unit project
(`pnpm test:unit`), as does a selection that cannot be built. A fast lane already green on a tree
the pushed changes since cannot reach is reused (green-run stamps, above), and so are the
application-role tests and SonarQube. CI still runs every suite. `pnpm test:affected` previews it.

Pushed code under `src/domains/` (a unit test aside) also runs its e2e and integration tests as the
application role, `meepzo_be_app`, through `pnpm test:rls-role:changed`
(`tooling/vitest/changed-as-application-role.ts`): the e2e and integration files of the selection's
changed-only part, and for a change in a core domain (tenancy, user, auth or audit,
`OWN_TESTS_DOMAINS`), that domain's own. For auth and audit the selection escalates; for tenancy
and user it reaches far more than a push can afford: an `organization.service.ts` change selects
132 e2e and integration files (644.5 s locally, 21 Oct 2026), against tenancy's own 21 (134.6 s).
albetrios/meepzo-be#125 pushed an organization lookup outside its database context through a
green pre-push; every local lane bypasses RLS, and the PR's application-role lane caught it 5.4
minutes into CI. A one-file app change selects about 25 files (136 s locally). Code outside
`src/domains/` reaches every test, so CI's four application-role shards cover it.

A changed test also selects the policies that read every test's source (`TEST_SOURCE_POLICIES`:
no test starts git outside the throwaway-repository fixture), since nothing imports a test. They
run first and alone, so a new test that builds a git repository by hand fails the push before it
runs inside the hook and rewrites the developer's repository (planted-bug drill, 20 Oct).
Likewise a changed code file under `src/` or `tooling/` selects the policies that read every source
file (`SOURCE_SCAN_POLICIES`: one `docs/routes.txt` parser), so a new second parser fails at push.

Proven before it became the default (18 Oct): eight planted breaks, one at a time, each run
against the whole unit project — a top-level throw in four domain services (billing plan, webhook and upload among them) and in the early failure alert script, a workflow without its `actions: read`, a route
dropped from `docs/routes.txt`, and a changed step in a record's rules (the last two
fail no unit test; CI's route catalog check catches the dropped route). After the container rule
above, every failing test was in the selection (0 misses). The `Selector miss check` keeps
watching every PR.

### Run one database suite at a time

`fileParallelism: false` on the database-backed projects (`unit-db`, `e2e`, `integration`,
`security`, `performance`, `smoke`) serialises files **within** a run — it says nothing about two
runs. Start a second one against the same Postgres and each will `TRUNCATE ... RESTART IDENTITY`
between the other's fixture inserts.

The result does not look like what it is. You get a foreign-key violation (SQLSTATE 23503) inside
some unrelated suite, which reads as a regression in the code under test, plus a wall clock several
times the usual one. It has cost more than one debugging round.

`src/tests/global-setup.ts` now claims a lock keyed on `DATABASE_URL`, so the second run **fails
immediately** with the holder's pid and command instead of producing a confusing result. A crashed
run's lock is taken over automatically (dead pid), and two runs against two different databases do
not block each other. If a suite refuses to start and the named process is genuinely gone, delete
the lock file the message points at.

### Worker databases

Every Vitest worker that reaches Postgres runs on its own database — there is one layout, with
nothing to set. The global setup prepares the test database the one way every database is set up
(`prepareDatabase`, `src/scripts/ops/db-prepare.ts`: create, migrate, the permission catalog), then
clones it once per pool slot with `CREATE DATABASE … TEMPLATE` (`<test database>_worker_<n>`; roles
are cluster-wide, so every login works in a clone). Each worker points its `DATABASE_*URL`s at its
clone and its Redis prefix at `<stem>:worker-<n>:test:` (`src/tests/helpers/local-test-database.ts`).
The base test database is only the template: the wipe guard accepts a worker's own clone and nothing
else. The same holds on CI (`<service container database>_worker_<n>`) and in the chaos suite.

How many workers (`tooling/vitest/worker-databases.ts`):

| Project | Files at once | Why |
| --- | --- | --- |
| `e2e`, `integration` | one per core, at most 4 (one under `--coverage`), in their own `sequence.groupOrder` | proven equal to one at a time; coverage slows the API past its statement timeout |
| `unit-db`, `security`, `performance` | one | parallel not yet proven for them; performance timings must be a file's own |

The clone count covers every pool id a run can hand out: the largest of the machine's cores, the
run's `--maxWorkers` and every selected project's `maxWorkers` (Vitest 5.0.3 never hands out a
pool id above the pool size, measured 19 Oct). One clone of the 32 MB test database takes
130–150 ms. A hosted test database (`ALLOW_HOSTED_TEST_DATABASE=true`) needs `CREATEDB` for the
clones.

Proven before it became the default (18 Oct): three parallel runs and one serial run (e2e, then
integration) of the same 199 files gave the same 1,671 test ids with the same status, 1,670 passed
and 1 skipped by design (it runs only under `pnpm test:rls-role`). The serial run took 3,743 s; the
parallel runs 1,087–1,376 s, with at most 19 Postgres connections seen. Under coverage, four
parallel workers on a 4-core machine pushed one API query past its 5 s statement timeout
(`DATABASE_HTTP_STATEMENT_TIMEOUT_MS`), a 500 in one test of 1,671 (18 Oct), while every plain
parallel run stayed green — so `--coverage` runs those files one at a time, on the same clones.

### Lanes: several checkouts at once

Two checkouts (worktrees) of this repository on one machine would otherwise share
`<project>_test`, its clones and the one suite lock, so the second run refused to start. Two
harness-only variables give each checkout its own test stack (default: both unset — the single
stack above; decision P139 of `feat-instagram-dm-sending-2026-11-23-oxak`):

| Variable | Effect |
| --- | --- |
| `TEST_DATABASE_NAME_SUFFIX=lane_b` | test database `<project>_test_lane_b`, clones `<project>_test_lane_b_worker_<n>`; the wipe guard accepts only this lane's clones; the suite lock follows the database, so lanes never block each other; the Redis test namespace becomes `<stem>:lane_b:worker-<n>:test:` (BullMQ's `…bull` prefix moves with it) |
| `TEST_REDIS_DATABASE=2` | the harness points `REDIS_URL` at logical database 2 (applied after the env files load, so a machine-local file cannot put the run back on the dev stack's database 0) |

Set them on the command line: `TEST_DATABASE_NAME_SUFFIX=lane_b TEST_REDIS_DATABASE=2 pnpm vitest
run --project e2e …`. The Redis cleanup (`src/tests/helpers/test-redis.ts`) deletes only keys
under the worker's own `…:test:` prefix — never `FLUSHDB` — so the namespace alone already keeps
lanes apart on one Redis database; the database index keeps test keys out of the dev stack's.

### What global setup prepares

Before any database-backed suite, `src/tests/global-setup.ts` takes the lock above and calls
`prepareDatabase` — the same function behind `pnpm db:migrate`, `pnpm db:seed` and
`pnpm db:seed:full`, and so behind every deploy (`reusable-railway-deploy.yml` runs `pnpm db:seed`):
create, migrate, then the **permission catalog** (`tenancy.permissions`, the `permissions` seed
level), then one database per worker. The catalog is reference data, not a migration, so without
that step it existed only after some suite happened to call `seedAllPermissions()` — and every login
that provisions a personal organization depended on test order. `cleanupDatabase()` truncates
everything **except** `permissions` and `schema_migrations`, so the catalog in the template stays in
place for the whole run. A suite that empties the catalog on purpose must restore it
(`seedAllPermissions()` in `afterEach`). No CI job migrates before a Vitest run: the global setup
does.

---

## Coverage reports

| Rule       | Detail                                       |
| ---------- | -------------------------------------------- |
| Output     | Repo root `coverage/` (gitignored)           |
| Created by | `pnpm test:coverage` only                    |
| Browse     | open `coverage/lcov-report/index.html`       |
| Thresholds | Stage 5 in `vitest.config.ts`; see AGENTS.md |

---

## Templates

### Domain route integration (`fastify.inject`)

```typescript
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createTestApp } from "@/tests/helpers/test-app.js";
import { injectAuthenticated } from "@/tests/helpers/test-http-inject.helper.js";
import { cleanupDatabase } from "@/tests/helpers/test-database.js";
import type { FastifyInstance } from "fastify";

describe("<Domain> — integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp.app;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it("returns 401 without auth", async () => {
    const response = await injectAuthenticated(app, {
      method: "GET",
      url: "/api/v1/...",
      token: "", // or omit auth per helper API
    });
    expect(response.statusCode).toBe(401);
  });
});
```

### Validator unit

```typescript
import { describe, expect, it } from "vitest";
import { ValidationError } from "@/shared/errors/index.js";
import { validateExample } from "@/domains/<domain>/sub-domains/<resource>/<resource>.validator.js";

describe("example.validator", () => {
  it("accepts valid input", () => {
    expect(validateExample({/* valid */})).toMatchObject({/* expected */});
  });

  it("throws ValidationError for invalid input", () => {
    expect(() => validateExample({})).toThrow(ValidationError);
  });
});
```

---

## Anti-patterns

- Domain route tests in `src/tests/` (belong under `src/domains/.../__tests__/integration/`)
- `*.test.ts` directly under `__tests__/` (use `integration/` or `unit/`)
- Validator unit tests in `src/tests/unit/` for domain validators
- Two domains in one `__tests__/` folder
- Unit-testing services with real database or Redis
- Pointing a local test run at the database `pnpm dev` serves (e.g. `ALLOW_HOSTED_TEST_DATABASE=true` with your dev URL) — every suite truncates all tables with `RESTART IDENTITY`
- Vitest files under `src/tests/load/` (k6-only)
- Expecting `coverage/` after `pnpm test` (use `pnpm test:coverage`)

---

## Related

- [SETUP.md](../../../SETUP.md) § 4 Testing → **Running a live server for a frontend / loopback E2E suite** — the `.env.development` env a real `pnpm dev` server needs when an external suite (e.g. meepzo-fe Playwright) hits it over loopback (`RATE_LIMIT_RELAXED_CAPS`, `DATABASE_TLS_ENFORCED`, `DATABASE_RLS_SAFETY_ENFORCED`, organization-mode flags). In-process Vitest tiers and CI self-configure and need none of it.
- [sub-domains-layout.md](../architecture/sub-domains-layout.md) — test placement vs with/without routes
- [api-testing.md](../../getting-started/api-testing.md) — manual smoke checklist
- [documentation-system.md](../architecture/documentation-system.md) — layered docs ownership map
- `src/tests/<suite>/<suite>.overview.md` — per-suite scope (unit, integration, e2e, global, chaos, contract, performance, security, smoke, load, bench)
- `.cursor/skills/be-test-generator/SKILL.md` — orchestration checklist
