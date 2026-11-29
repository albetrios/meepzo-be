/**
 * Read-only database probe for the sweep load proof (fix-dm-engine-hardening D13, D14;
 * `pnpm load:sweeps`): serves, as JSON on `http://127.0.0.1:<SWEEP_LOAD_PROBE_PORT>/probe`
 * (default 4992), how far behind the two sweeps are by the database's own clock — what the k6
 * scenario cannot read from the worker's gauges alone.
 *
 * - **Missed-comment sweep:** the connected accounts, how late the most overdue account's
 *   `next_comment_check_at` is, and how many are more than one cadence (30 min) late; for the
 *   sweep load posts (media id `5…`, 16 digits) how late the most overdue `comments_next_check_at`
 *   is — a post moves on only after its comments were read from the Meta fake, so this is the
 *   end-to-end "checked within its cadence" — and, with `?since=<epoch seconds>`, how many of them
 *   were not read since then.
 * - **7-day expiry:** the waiting runs, how many are past their 7-day wait by `now()`, and how late
 *   the oldest of those is.
 *
 * It connects as the seed does (`DATABASE_OPERATOR_URL` when set — a local login that may read
 * across organizations) and only reads. Local development tool: it listens on 127.0.0.1 only.
 */
import '@/shared/config/load-env-files.js';
import '@/scripts/seed/seed-runtime-url.js';
import http from 'node:http';
import { closeDatabase, pool } from '@/infrastructure/database/connection.js';
import { INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.constants.js';
import { AUTOMATION_RUN_WAIT_MAX_DAYS } from '@/domains/app/sub-domains/automation/automation-run/automation-run.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';

const DEFAULT_PROBE_PORT = 4992;

const PROBE_SQL = `
WITH connected AS (
  SELECT ia.next_comment_check_at
    FROM app.instagram_accounts ia
    JOIN app.channel_accounts ca
      ON ca.organization_id = ia.organization_id AND ca.id = ia.channel_account_id
    JOIN tenancy.organizations o ON o.id = ia.organization_id
   WHERE ca.channel = 'instagram' AND ca.connection_status = 'connected' AND o.deleted_at IS NULL
), sweep_posts AS (
  SELECT comments_next_check_at, comments_checked_at
    FROM app.instagram_media
   WHERE instagram_media_id LIKE '5%' AND length(instagram_media_id) = 16
     AND comments_next_check_at IS NOT NULL
)
SELECT
  (SELECT count(*) FROM connected)::int AS connected_accounts,
  (SELECT coalesce(extract(epoch FROM now() - min(next_comment_check_at)), 0)
     FROM connected WHERE next_comment_check_at <= now())::float AS account_check_overdue_max_seconds,
  (SELECT count(*) FROM connected
    WHERE next_comment_check_at <= now() - make_interval(mins => $1))::int AS accounts_overdue_beyond_cadence,
  (SELECT count(*) FROM sweep_posts)::int AS sweep_posts,
  (SELECT count(*) FROM sweep_posts WHERE comments_checked_at IS NOT NULL)::int AS sweep_posts_checked,
  (SELECT coalesce(extract(epoch FROM now() - min(comments_next_check_at)), 0)
     FROM sweep_posts WHERE comments_next_check_at <= now())::float AS post_check_overdue_max_seconds,
  (SELECT count(*) FROM sweep_posts
    WHERE $3::double precision IS NOT NULL
      AND (comments_checked_at IS NULL OR comments_checked_at < to_timestamp($3)))::int
    AS sweep_posts_not_checked_since,
  (SELECT count(*) FROM app.automation_runs WHERE status = 'waiting')::int AS waiting_runs,
  (SELECT count(*) FROM app.automation_runs
    WHERE status = 'waiting' AND waiting_since_at <= now() - make_interval(days => $2))::int
    AS expiry_due_runs,
  (SELECT coalesce(extract(epoch FROM now() - (min(waiting_since_at) + make_interval(days => $2))), 0)
     FROM app.automation_runs
    WHERE status = 'waiting' AND waiting_since_at <= now() - make_interval(days => $2))::float
    AS expiry_overdue_max_seconds,
  extract(epoch FROM now())::float AS database_now_seconds
`;

async function readProbe(sinceSeconds: number | null): Promise<Record<string, number>> {
  const result = await pool.query(PROBE_SQL, [
    INSTAGRAM_MISSED_COMMENT_ROUND_MINUTES,
    AUTOMATION_RUN_WAIT_MAX_DAYS,
    sinceSeconds,
  ]);
  return result.rows[0] as Record<string, number>;
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (request.method !== 'GET' || url.pathname !== '/probe') {
    response.writeHead(404);
    response.end();
    return;
  }
  const since = url.searchParams.get('since');
  const sinceSeconds = since === null || Number.isNaN(Number(since)) ? null : Number(since);
  readProbe(sinceSeconds)
    .then((probe) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(probe));
    })
    .catch((error: unknown) => {
      logger.warn(
        { errorName: error instanceof Error ? error.name : typeof error },
        'load.sweep_probe.read_failed',
      );
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: 'probe_read_failed' }));
    });
});

const port = Number(process.env.SWEEP_LOAD_PROBE_PORT ?? DEFAULT_PROBE_PORT);
server.listen(port, '127.0.0.1', () => {
  logger.info({ port }, 'load.sweep_probe.listening');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    void closeDatabase().finally(() => process.exit(0));
  });
}
