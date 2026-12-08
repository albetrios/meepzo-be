/**
 * Migration-aware test selection (rule T-3, `fix-gate-test-reuse`): a changed migration selects the
 * tests of the domain that owns the tables it changes, instead of everything.
 *
 * Each statement of the migration is read on its own. A statement that changes one schema-qualified
 * table — `CREATE` / `ALTER` / `DROP TABLE`, an index on it, a policy on it, a grant on it or its
 * sequence, a comment on it, rows written to it, `ANALYZE` — names that table; the table maps to the
 * `*.schema.ts` that declares it (`<x>Schema.table('<name>', …)`), and the selector treats that schema
 * file as changed. Everything else runs every test (fails closed), with the reason:
 *
 * - the baseline migration, a file that is not `.sql`, a deleted or unreadable file;
 * - a dollar-quoted body (`DO` blocks, `CREATE FUNCTION` — shared code such as
 *   `fn_manage_time_partitions`, or dynamic SQL), a role, a schema, an extension, a `SELECT` call;
 * - a table no `*.schema.ts` declares (a dropped or a raw-SQL table), an index name no table owns;
 * - a table of a core domain ({@link CORE_DOMAINS}) or schema ({@link CORE_SCHEMAS}) — auth and audit
 *   are on the escalation list, tenancy's tables back every organization-scoped query, and `auth`
 *   holds the users every login reaches;
 * - a statement that names any other `schema.name` outside its strings (a second table, a foreign
 *   key's target, a function), moves or renames a table, or a `--` that may sit inside a string.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

/** Domains whose tables every test depends on: a migration touching them runs everything. */
export const CORE_DOMAINS = ['auth', 'audit', 'tenancy'];

/**
 * Postgres schemas whose every table counts as core (the brief's "the `auth` / `tenancy` core
 * tables"): `auth` also holds the user domain's tables (`auth.users`), which every login reaches.
 */
export const CORE_SCHEMAS = ['auth', 'audit', 'tenancy'];

/** The consolidated baseline: it defines the shared roles, functions and every original table. */
export const BASELINE_MIGRATION = 'migrations/00000000000000_init.sql';

/** What a set of changed migrations selects: the owning schema files, or everything and why. */
export type MigrationMapping =
  | { kind: 'mapped'; schemaFiles: string[]; tables: string[] }
  | { kind: 'all'; reason: string };

const IDENTIFIER = `"?([a-z_][a-z0-9_]*)"?`;
const QUALIFIED = String.raw`${IDENTIFIER}\.${IDENTIFIER}`;

/** Statement shapes that name one table (group 1 schema, group 2 table). */
const TABLE_STATEMENTS: readonly RegExp[] = [
  new RegExp(`^(?:create|alter|drop) table (?:if (?:not )?exists )?(?:only )?${QUALIFIED}`),
  new RegExp(
    `^create (?:unique )?index (?:concurrently )?(?:if not exists )?(?:"?[a-z0-9_]+"? )?on (?:only )?${QUALIFIED}`,
  ),
  new RegExp(`^(?:create|alter|drop) policy (?:if exists )?"?[a-z0-9_ ]+"? on ${QUALIFIED}`),
  new RegExp(`^(?:create|drop) trigger (?:if exists )?"?[a-z0-9_]+"? (?:.* )?on ${QUALIFIED}`),
  new RegExp(`^comment on (?:table|column) ${QUALIFIED}`),
  new RegExp(`^(?:insert into|update|delete from) (?:only )?${QUALIFIED}`),
  new RegExp(`^(?:analyze|vacuum(?: analyze)?) ${QUALIFIED}`),
  new RegExp(`^lock table (?:only )?${QUALIFIED}`),
];

/** `GRANT|REVOKE … ON [TABLE|SEQUENCE] <list> TO|FROM …` — the objects in group 2, the kind in 1. */
const GRANT_STATEMENT = /^(?:grant|revoke) .*? on (table |sequence )?(.+?) (?:to|from) /;
/** An index statement that names the index, not the table: `DROP INDEX` / `ALTER INDEX`. */
const INDEX_STATEMENT = new RegExp(
  `^(?:drop index (?:concurrently )?(?:if exists )?|alter index (?:if exists )?)${QUALIFIED}`,
);
/** `CREATE TABLE … PARTITION OF <parent>` — the part maps to its parent's schema file. */
const PARTITION_OF = new RegExp(` partition of ${QUALIFIED}`);
/** Statements that change nothing a test can see. */
const NEUTRAL_STATEMENTS = /^(?:set |reset |begin$|commit$|start transaction)/;

/**
 * Why a migration's SQL cannot be read statement by statement, or null when it can: a dollar-quoted
 * body (a `DO` block, a function), an escape string (`E'…'`, `\\'`), or a string left open.
 */
export function unreadableSql(sql: string): string | null {
  if (/\$[a-z0-9_]*\$/i.test(sql)) return 'a dollar-quoted body (a DO block or a function)';
  if (/(?:^|[^a-z0-9_])e'/i.test(sql) || sql.includes("\\'")) {
    return 'an escape string literal';
  }
  return scanStatements(sql) === null ? 'a string literal left open' : null;
}

/**
 * The statements of the SQL, scanned once across lines: `--` comments dropped and `;` split only
 * outside string literals (`''` is an escaped quote), so a string that holds either — also one
 * spanning lines — stays whole. Null when a string is left open.
 */
function scanStatements(sql: string): string[] | null {
  const statements: string[] = [];
  let current = '';
  let inString = false;
  for (let index = 0; index < sql.length; index += 1) {
    const character = sql[index] ?? '';
    if (inString) {
      current += character;
      if (character === "'" && sql[index + 1] === "'") {
        current += "'";
        index += 1;
      } else if (character === "'") {
        inString = false;
      }
    } else if (character === '-' && sql[index + 1] === '-') {
      while (index < sql.length && sql[index] !== '\n') index += 1;
      current += '\n';
    } else if (character === ';') {
      statements.push(current);
      current = '';
    } else {
      if (character === "'") inString = true;
      current += character;
    }
  }
  if (inString) return null;
  statements.push(current);
  return statements;
}

/**
 * Strip `--` comments and split on `;`. `null` when the SQL is unreadable ({@link unreadableSql}).
 */
export function splitStatements(sql: string): string[] | null {
  if (unreadableSql(sql) !== null) return null;
  const statements = scanStatements(sql);
  if (statements === null) return null;
  return statements
    .map((statement) => statement.replace(/\s+/g, ' ').trim().toLowerCase())
    .filter((statement) => statement !== '');
}

/** A statement that moves or renames a table: it changes more than the table it names. */
const MOVES_TABLE = / (?:set schema|rename to|inherit|no inherit) /;

/**
 * Every `schema.name` a statement mentions outside its string literals (a policy's
 * `current_setting('app.…')` is a value, not a table). Every one must be a declared table, so a
 * statement that also touches another table, a function or a core table runs everything.
 */
function qualifiedNames(statement: string): string[] {
  const outsideStrings = statement.replace(/'(?:[^']|'')*'/g, "''");
  return [...outsideStrings.matchAll(new RegExp(QUALIFIED, 'g'))].map(
    (match) => `${match[1]}.${match[2]}`,
  );
}

/**
 * The tables one statement changes, as `schema.table` — `[]` for a neutral statement, `null` when
 * the statement is not one a single domain owns. A table statement returns every qualified name in
 * it (a `PARTITION OF` part is replaced by its parent), so `DROP TABLE app.a, auth.b` or a foreign
 * key to `tenancy.organizations` is judged by all of them.
 */
export function statementTables(statement: string): string[] | null {
  if (NEUTRAL_STATEMENTS.test(statement)) return [];
  const grant = GRANT_STATEMENT.exec(statement);
  if (grant) {
    const objects = (grant[2] ?? '').split(',').map((object) => object.trim());
    const tables: string[] = [];
    for (const object of objects) {
      const match = new RegExp(`^${QUALIFIED}$`).exec(object);
      if (!match) return null;
      const table =
        grant[1] === 'sequence ' ? (match[2] ?? '').replace(/(?:_id)?_seq$/, '') : match[2];
      tables.push(`${match[1]}.${table}`);
    }
    return tables;
  }
  const index = INDEX_STATEMENT.exec(statement);
  if (index) return [`${index[1]}.index:${index[2]}`];
  for (const pattern of TABLE_STATEMENTS) {
    const match = pattern.exec(statement);
    if (!match) continue;
    if (MOVES_TABLE.test(statement)) return null;
    const names = qualifiedNames(statement);
    const parent = PARTITION_OF.exec(statement);
    const part = `${match[1]}.${match[2]}`;
    const tables = parent ? names.filter((name) => name !== part) : names;
    return [...new Set(tables)];
  }
  return null;
}

function listSchemaFiles(directory: string, repositoryRoot: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(repositoryRoot, directory))) {
    const path = posix.join(directory, entry);
    if (statSync(join(repositoryRoot, path)).isDirectory()) {
      if (entry !== '__tests__' && entry !== 'node_modules') {
        found.push(...listSchemaFiles(path, repositoryRoot));
      }
    } else if (entry.endsWith('.schema.ts')) {
      found.push(path);
    }
  }
  return found;
}

/**
 * Every table a `*.schema.ts` under `src/domains/` declares, as `schema.table` → the file. The
 * `pgSchema` names are read from `src/infrastructure/database/pg-schemas.ts`.
 */
export function buildTableOwners(repositoryRoot: string): Map<string, string> {
  const schemaNames = new Map<string, string>();
  const pgSchemas = join(repositoryRoot, 'src/infrastructure/database/pg-schemas.ts');
  if (existsSync(pgSchemas)) {
    const source = readFileSync(pgSchemas, 'utf8');
    for (const match of source.matchAll(/export const (\w+) = pgSchema\('([a-z_]+)'\)/g)) {
      schemaNames.set(match[1] ?? '', match[2] ?? '');
    }
  }
  const owners = new Map<string, string>();
  if (!existsSync(join(repositoryRoot, 'src/domains'))) return owners;
  for (const file of listSchemaFiles('src/domains', repositoryRoot)) {
    const source = readFileSync(join(repositoryRoot, file), 'utf8');
    for (const match of source.matchAll(/\b(\w+)\s*\.table\(\s*'([a-z_][a-z0-9_]*)'/g)) {
      const schema = schemaNames.get(match[1] ?? '');
      if (schema) owners.set(`${schema}.${match[2]}`, file);
    }
  }
  return owners;
}

/** The domain of a schema file (`src/domains/<domain>/…`). */
function domainOf(file: string): string {
  return file.split('/')[2] ?? '';
}

/** The table an index name belongs to: the longest table of its schema the name starts with. */
function indexOwner(options: { reference: string; owners: Map<string, string> }): string | null {
  const [schema, rest = ''] = options.reference.split('.index:');
  const bare = rest.replace(/^(?:idx|uq|ux|uniq|pk|fk|chk)_/, '');
  // A schema shared by several domains cannot place an index by its name.
  const domains = new Set(
    [...options.owners]
      .filter(([table]) => table.startsWith(`${schema}.`))
      .map(([, file]) => domainOf(file)),
  );
  if (domains.size !== 1) return null;
  let best: string | null = null;
  for (const table of options.owners.keys()) {
    const [tableSchema, name = ''] = table.split('.');
    if (tableSchema !== schema || !bare.startsWith(name)) continue;
    if (!best || name.length > (best.split('.')[1] ?? '').length) best = table;
  }
  return best;
}

/**
 * Map changed migrations to the schema files that own their tables (see the module comment), or
 * everything with the first reason found. Pure apart from reading the repository.
 */
export function mapMigrations(options: {
  migrations: string[];
  repositoryRoot: string;
  owners?: Map<string, string>;
}): MigrationMapping {
  const owners = options.owners ?? buildTableOwners(options.repositoryRoot);
  const schemaFiles = new Set<string>();
  const tables = new Set<string>();
  for (const migration of options.migrations) {
    if (migration === BASELINE_MIGRATION) {
      return { kind: 'all', reason: `${migration} is the baseline, so everything runs` };
    }
    const path = join(options.repositoryRoot, migration);
    if (!(migration.endsWith('.sql') && existsSync(path))) {
      return { kind: 'all', reason: `${migration} cannot be read as SQL, so everything runs` };
    }
    const source = readFileSync(path, 'utf8');
    const statements = splitStatements(source);
    if (statements === null) {
      return {
        kind: 'all',
        reason: `${migration} has ${unreadableSql(source) ?? 'SQL it cannot read'}, so everything runs`,
      };
    }
    for (const statement of statements) {
      const named = statementTables(statement);
      if (named === null) {
        return {
          kind: 'all',
          reason: `${migration} has a statement no single domain owns (${statement.slice(0, 60)}…), so everything runs`,
        };
      }
      for (const reference of named) {
        const table = reference.includes('.index:') ? indexOwner({ reference, owners }) : reference;
        const file = table ? owners.get(table) : undefined;
        if (!(table && file)) {
          return {
            kind: 'all',
            reason: `${migration} changes ${reference.replace('.index:', '.')}, which no *.schema.ts declares, so everything runs`,
          };
        }
        const schema = table.split('.')[0] ?? '';
        if (CORE_DOMAINS.includes(domainOf(file)) || CORE_SCHEMAS.includes(schema)) {
          return {
            kind: 'all',
            reason: `${migration} changes ${table}, a core ${CORE_SCHEMAS.includes(schema) ? schema : domainOf(file)} table, so everything runs`,
          };
        }
        schemaFiles.add(file);
        tables.add(table);
      }
    }
  }
  return { kind: 'mapped', schemaFiles: [...schemaFiles].sort(), tables: [...tables].sort() };
}
