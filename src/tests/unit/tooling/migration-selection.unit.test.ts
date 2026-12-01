import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  mapMigrations,
  splitStatements,
  statementTables,
  unreadableSql,
} from '@tooling/vitest/migration-selection.util.js';
import { selectTests } from '@tooling/vitest/test-selection.util.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PLAN = 'src/domains/billing/sub-domains/plan';
const WEBHOOK = 'src/domains/notify/sub-domains/webhook';
const MEMBERSHIP = 'src/domains/tenancy/sub-domains/membership';
const from = (path: string): string => `from '${path}'`;
const migration = (name: string) => `migrations/2026120100000${name}.sql`;

const FIXTURE: Record<string, string> = {
  'src/infrastructure/database/pg-schemas.ts': [
    "export const billingSchema = pgSchema('billing');",
    "export const notifySchema = pgSchema('notify');",
    "export const tenancySchema = pgSchema('tenancy');",
  ].join('\n'),
  [`${PLAN}/plan.schema.ts`]:
    "export const plans = billingSchema\n  .table('plans', {});\nexport const planPrices = billingSchema.table('plan_prices', {});",
  [`${PLAN}/plan.service.ts`]: `import { plans } ${from('@/domains/billing/sub-domains/plan/plan.schema.js')};\nexport const planService = plans;`,
  [`${PLAN}/__tests__/unit/plan.service.unit.test.ts`]: `import { planService } ${from('@/domains/billing/sub-domains/plan/plan.service.js')};`,
  [`${WEBHOOK}/webhook.schema.ts`]: "export const webhooks = notifySchema.table('webhooks', {});",
  [`${WEBHOOK}/__tests__/unit/webhook.schema.unit.test.ts`]: `import { webhooks } ${from('@/domains/notify/sub-domains/webhook/webhook.schema.js')};`,
  [`${MEMBERSHIP}/membership.schema.ts`]:
    "export const memberships = tenancySchema.table('memberships', {});",
  'src/tests/unit/migration-lint.unit.test.ts':
    "import { join } from 'node:path';\nconst folder = join(process.cwd(), 'migrations');",
  'src/tests/unit/partition-upkeep.unit.test.ts': "const parts = ['plan_prices'];",
  // Another domain's test: neither imports the plan schema nor names its tables.
  'src/tests/unit/unrelated.unit.test.ts': `import { webhooks } ${from('@/domains/notify/sub-domains/webhook/webhook.schema.js')};\nconst nothing = 'webhook_events';`,
  'migrations/00000000000000_init.sql': 'CREATE TABLE billing.plans ();',
  [migration('1_plan_column')]: [
    '-- a column and its index',
    'ALTER TABLE billing.plans ADD COLUMN IF NOT EXISTS tier TEXT;',
    '--> statement-breakpoint',
    'CREATE INDEX IF NOT EXISTS idx_plans_tier ON billing.plans (tier);',
    'GRANT SELECT, INSERT ON billing.plan_prices TO meepzo_be_app;',
    'COMMENT ON COLUMN billing.plans.tier IS $q$ignored$q$;',
  ]
    .filter((line) => !line.startsWith('COMMENT'))
    .join('\n'),
  [migration('2_two_domains')]:
    'ALTER TABLE billing.plans ADD COLUMN a INT;\nALTER TABLE notify.webhooks ADD COLUMN b INT;',
  [migration('3_shared_function')]:
    'CREATE OR REPLACE FUNCTION app.fn_manage_time_partitions() RETURNS void AS $$ BEGIN END; $$ LANGUAGE plpgsql;',
  [migration('4_do_block')]: 'DO $$ BEGIN EXECUTE format($f$SELECT 1$f$); END $$;',
  [migration('5_core_table')]: 'ALTER TABLE tenancy.memberships ADD COLUMN c INT;',
  [migration('6_unknown_table')]: 'ALTER TABLE billing.gone_table ADD COLUMN d INT;',
  [migration('7_role')]: 'GRANT meepzo_be_app TO meepzo_be_operator;',
  [migration('8_core_reference')]:
    'ALTER TABLE billing.plans ADD CONSTRAINT fk FOREIGN KEY (m) REFERENCES tenancy.memberships(id);',
  [migration('9_two_tables_one_core')]:
    'DROP TABLE IF EXISTS billing.plan_prices, tenancy.memberships;',
  [migration('10_function_default')]:
    'ALTER TABLE billing.plans ALTER COLUMN tier SET DEFAULT billing.fn_default_tier();',
};

let repositoryRoot = '';

beforeAll(() => {
  repositoryRoot = mkdtempSync(join(tmpdir(), 'migration-selection-'));
  for (const [path, content] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(repositoryRoot, path)), { recursive: true });
    writeFileSync(join(repositoryRoot, path), content);
  }
});

afterAll(() => {
  rmSync(repositoryRoot, { recursive: true, force: true });
});

const map = (...migrations: string[]) => mapMigrations({ migrations, repositoryRoot });

/**
 * Rule T-3 (`fix-gate-test-reuse`): a migration selects the tests of the domain that owns the tables
 * it changes; shared objects, unreadable SQL and core tables run everything.
 */
describe('migration-aware selection', () => {
  it('reads table statements, grants, sequences and parts; refuses dollar-quoted bodies', () => {
    expect(splitStatements('DO $$ BEGIN END $$;')).toBeNull();
    expect(splitStatements('-- note\nSET lock_timeout = 1;\nALTER TABLE a.b ADD c INT;')).toEqual([
      'set lock_timeout = 1',
      'alter table a.b add c int',
    ]);
    expect(statementTables('set lock_timeout = 1')).toEqual([]);
    expect(statementTables('grant usage, select on sequence billing.plans_id_seq to x')).toEqual([
      'billing.plans',
    ]);
    expect(
      statementTables(
        'create table if not exists billing.plans_p1 partition of billing.plans for values in (1)',
      ),
    ).toEqual(['billing.plans']);
    expect(statementTables('drop policy if exists "plans_x" on billing.plans')).toEqual([
      'billing.plans',
    ]);
    expect(statementTables('create schema if not exists app')).toBeNull();
    expect(statementTables('select app.fn_manage_time_partitions()')).toBeNull();
  });

  it('judges a statement by every table it names, outside its strings (review findings)', () => {
    // Every qualified name counts: a second table, a foreign key's target, a function.
    expect(statementTables('drop table billing.plans, notify.webhooks')).toEqual([
      'billing.plans',
      'notify.webhooks',
    ]);
    expect(
      statementTables(
        'alter table billing.plans add constraint fk foreign key (o) references tenancy.memberships(id) on delete cascade',
      ),
    ).toEqual(['billing.plans', 'tenancy.memberships']);
    expect(statementTables('analyze billing.plans, tenancy.memberships')).toContain(
      'tenancy.memberships',
    );
    expect(
      statementTables('alter table billing.plans alter column x set default app.fn_x()'),
    ).toEqual(['billing.plans', 'app.fn_x']);
    // A policy's GUC name is a string, not a table.
    expect(
      statementTables(
        "create policy p on billing.plans using (o = current_setting('app.current_organization_public_id'))",
      ),
    ).toEqual(['billing.plans']);
    // Moving or renaming a table, and a `--` inside a string, fail closed.
    expect(statementTables('alter table billing.plans set schema auth')).toBeNull();
    expect(statementTables('alter table billing.plans rename to tiers')).toBeNull();
    expect(statementTables('alter table billing.plans inherit notify.webhooks')).toBeNull();
    // A `--` inside a string stays (the string scanned across lines); escape strings are unreadable.
    expect(
      splitStatements("insert into billing.plans (x) values ('a--b'); drop table auth.users;"),
    ).toEqual(["insert into billing.plans (x) values ('a--b')", 'drop table auth.users']);
    expect(
      splitStatements(
        "insert into billing.plans (x) values ('line one\n-- ; drop table auth.users;\n');",
      ),
    ).toEqual(["insert into billing.plans (x) values ('line one -- ; drop table auth.users; ')"]);
    expect(
      splitStatements(
        "insert into billing.plans (x) values (E'it\\'s -- x'); drop table auth.users;",
      ),
    ).toBeNull();
    expect(unreadableSql("insert into billing.plans (x) values ('open")).toBe(
      'a string literal left open',
    );
    expect(unreadableSql('DO $$ BEGIN END $$;')).toContain('dollar-quoted');
  });

  it('maps a one-domain migration to the schema file that declares its tables', () => {
    expect(map(migration('1_plan_column'))).toEqual({
      kind: 'mapped',
      schemaFiles: [`${PLAN}/plan.schema.ts`],
      tables: ['billing.plan_prices', 'billing.plans'],
    });
    expect(map(migration('2_two_domains'))).toMatchObject({
      kind: 'mapped',
      schemaFiles: [`${PLAN}/plan.schema.ts`, `${WEBHOOK}/webhook.schema.ts`],
    });
  });

  it('runs everything for the baseline, a function, a DO block, a core, unknown or role statement', () => {
    expect(map('migrations/00000000000000_init.sql')).toMatchObject({ kind: 'all' });
    expect(map(migration('3_shared_function'))).toMatchObject({ kind: 'all' });
    expect(map(migration('4_do_block'))).toMatchObject({ kind: 'all' });
    expect(
      map(migration('5_core_table')).kind === 'all' && map(migration('5_core_table')),
    ).toMatchObject({
      reason: expect.stringContaining('core tenancy table'),
    });
    expect(map(migration('6_unknown_table'))).toMatchObject({
      reason: expect.stringContaining('which no *.schema.ts declares'),
    });
    expect(map(migration('7_role'))).toMatchObject({ kind: 'all' });
    expect(map('migrations/20261201000000_missing.sql')).toMatchObject({ kind: 'all' });
    expect(map(migration('8_core_reference'))).toMatchObject({
      reason: expect.stringContaining('core tenancy table'),
    });
    expect(map(migration('9_two_tables_one_core'))).toMatchObject({
      reason: expect.stringContaining('core tenancy table'),
    });
    expect(map(migration('10_function_default'))).toMatchObject({
      reason: expect.stringContaining('billing.fn_default_tier, which no *.schema.ts declares'),
    });
  });

  it('selects the owning domain’s tests, the migration readers and the table namers — not everything', () => {
    const selection = selectTests({ changedFiles: [migration('1_plan_column')], repositoryRoot });
    expect(selection.mode).toBe('selected');
    const tests = Object.values(selection.projects).flat().sort();
    expect(tests).toEqual([
      `${PLAN}/__tests__/unit/plan.service.unit.test.ts`,
      'src/tests/unit/migration-lint.unit.test.ts',
      'src/tests/unit/partition-upkeep.unit.test.ts',
    ]);
    expect(selection.why['src/tests/unit/partition-upkeep.unit.test.ts']).toContain(
      'names table billing.plan_prices',
    );
    expect(selection.reasons[1]).toContain('migrations by domain');
  });

  it('runs everything when any changed migration cannot be placed', () => {
    const selection = selectTests({
      changedFiles: [migration('1_plan_column'), migration('4_do_block')],
      repositoryRoot,
    });
    expect(selection.mode).toBe('all');
    expect(selection.reasons[0]).toContain('dollar-quoted');
  });
});
