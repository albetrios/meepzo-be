import { describe, expect, it } from 'vitest';
import { findSweepLoadRemoteConnectionUrls } from '@/tests/load/k6/sweep-load/sweep-load-local-guard.js';

/**
 * The sweep load proof's local-only guard (`pnpm load:sweeps`, fix-dm-engine-hardening D13): with
 * `SKIP_SEED=true` nothing else stops a full worker and API with every flag on from starting
 * against a remote database or Redis, so the script refuses any URL that is not on this machine.
 */
describe('findSweepLoadRemoteConnectionUrls', () => {
  it('passes the local stack', () => {
    expect(
      findSweepLoadRemoteConnectionUrls({
        DATABASE_URL: 'postgresql://meepzo_be_app:secret@localhost:5432/meepzo',
        DATABASE_MIGRATION_URL: 'postgresql://meepzo:meepzo@127.0.0.1:5432/meepzo',
        DATABASE_MAINTENANCE_URL: 'postgresql://meepzo_be_maintenance:secret@[::1]:5432/meepzo',
        DATABASE_OPERATOR_URL: 'postgresql://meepzo_be_operator:secret@localhost:5432/meepzo',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toEqual([]);
  });

  it('refuses every remote database or Redis URL, naming the host and never the password', () => {
    const problems = findSweepLoadRemoteConnectionUrls({
      DATABASE_URL: 'postgresql://meepzo_be_app:secret@localhost:5432/meepzo',
      DATABASE_OPERATOR_URL: 'postgresql://operator:hunter2@db.example.com:5432/meepzo',
      REDIS_URL: 'rediss://default:hunter2@cache.example.com:6380',
    });
    expect(problems.map((problem) => problem.envKey)).toEqual([
      'DATABASE_OPERATOR_URL',
      'REDIS_URL',
    ]);
    expect(problems[0]?.problem).toContain('db.example.com');
    expect(problems[1]?.problem).toContain('cache.example.com');
    expect(JSON.stringify(problems)).not.toContain('hunter2');
  });

  it('refuses a URL it cannot read', () => {
    expect(findSweepLoadRemoteConnectionUrls({ DATABASE_URL: 'not a url' })).toEqual([
      { envKey: 'DATABASE_URL', problem: 'points at an unparseable URL, not the local Postgres' },
    ]);
  });
});
