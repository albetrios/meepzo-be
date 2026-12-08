/**
 * The sweep load proof's first step (`pnpm load:sweeps`, fix-dm-engine-hardening D13): refuses to
 * go on when a database or Redis URL the processes it starts would use is not on this machine.
 *
 * The script starts a worker and an API with every hardening flag on and Meta faked; with
 * `SKIP_SEED=true` the bulk seed — whose own guard refuses a non-local database — never runs, so
 * this check stands in front of every process. It reads the URLs exactly as those processes will:
 * the env-file loader with `NODE_ENV=local` (`.env.local`, the process environment winning), then
 * `pnpm setup:local`'s guard (`environmentConnectionUrlProblems`) over every `DATABASE_*_URL` and
 * `REDIS_URL` — host only, no login check. Prints each problem (the variable and the host, never a
 * password) and exits 1; exits 0 when all are local.
 */
import { environmentConnectionUrlProblems } from '@tooling/dev/local-database-logins.js';
import { isMain } from '@tooling/setup/common/script.js';

/**
 * The database and Redis URLs in `environment` that do not point at this machine — the sweep load
 * proof runs only against the local stack.
 *
 * @remarks
 * Algorithm: `setup:local`'s guard with no `.env.local` to excuse a value and no logins to check,
 * so every set `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `DATABASE_MAINTENANCE_URL`,
 * `DATABASE_OPERATOR_URL` and `REDIS_URL` must name a loopback host. Failure modes: none (an
 * unparseable URL is a problem). Side effects: none.
 */
export function findSweepLoadRemoteConnectionUrls(
  environment: Readonly<Record<string, string | undefined>>,
): { envKey: string; problem: string }[] {
  return environmentConnectionUrlProblems({ envLocal: '', environment, logins: [] });
}

if (isMain(import.meta.url)) {
  // Loaded here, not at the top, so a test importing the check loads no env file.
  await import('@/shared/config/load-env-files.js');
  const problems = findSweepLoadRemoteConnectionUrls(process.env);
  for (const { envKey, problem } of problems) {
    process.stderr.write(`      ✗ ${envKey} ${problem} — the sweep load proof runs locally only\n`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}
