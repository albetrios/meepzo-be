import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { BASE_URL } from '../helpers/config.js';

/**
 * k6 Scenario: the two sweeps keep up at ten thousand accounts (fix-dm-engine-hardening D13,
 * acceptance AC-9, thresholds D14).
 *
 * Not a request-rate test: the load is the seeded set (`BULK_SWEEP_LOAD_ACCOUNTS`, see
 * `run-sweep-load.sh`) and the worker's every-minute repair duties working it — the missed-comment
 * sweep (`repair-missed-comment-sweep`, each account due every 30 minutes, its look reading Meta's
 * fake) and the 7-day expiry (`repair-run-wait-expiry`). One VU polls, every `POLL_SECONDS`:
 *   - the worker's `/metrics` — `repair_duty_seconds_behind` and `repair_duty_backlog` per duty;
 *   - the database probe (`sweep-load-probe.ts`) — how late the most overdue account, watched post
 *     and expired run are by the database's clock;
 *   - the API's `/livez`, so a dead API fails the run too.
 *
 * Thresholds (D14 — warn tiers, stricter than the page tiers):
 *   - sweep (repairs and sweeps tier, warn 10 min): seconds behind, the most overdue account and the
 *     most overdue watched post each stay under 600 s; no account is ever a whole cadence late;
 *   - expiry (expiry and clean-ups tier, warn 1 h): seconds behind and the oldest expired run's
 *     lateness stay under 3600 s;
 *   - at the end, after at least one full cadence, every sweep post was read in the last cadence plus
 *     `GRACE_SECONDS` (10 min) — every account checked within its cadence.
 *
 * Time: the 30-minute cadence is the product's (no compression), so `DURATION` (default 45m) covers
 * one full cadence plus the start; the 7-day wait is compressed by the seed instead — the runs'
 * waits were back-dated so their deadlines fall from 10 minutes before the seed to 210 after it
 * (about 136 a minute at ten thousand accounts, some 20 per account a day).
 *
 * Env: `WORKER_HEALTH_URL` (default http://127.0.0.1:9191), `METRICS_SCRAPE_TOKEN` (the worker's
 * scrape token), `SWEEP_LOAD_PROBE_URL` (default http://127.0.0.1:4992), `META_GRAPH_FAKE_URL`
 * (default http://127.0.0.1:4991), `BASE_URL` (the API), `DURATION`, `POLL_SECONDS` (default 15),
 * `GRACE_SECONDS` (default 600, the sweep's D14 warn tier).
 */
const WORKER_HEALTH_URL = __ENV.WORKER_HEALTH_URL || 'http://127.0.0.1:9191';
const SWEEP_LOAD_PROBE_URL = __ENV.SWEEP_LOAD_PROBE_URL || 'http://127.0.0.1:4992';
const META_GRAPH_FAKE_URL = __ENV.META_GRAPH_FAKE_URL || 'http://127.0.0.1:4991';
const METRICS_SCRAPE_TOKEN = __ENV.METRICS_SCRAPE_TOKEN || '';
const DURATION = __ENV.DURATION || '45m';
const POLL_SECONDS = Number(__ENV.POLL_SECONDS || 15);
// The sweep's D14 warn tier: a post read again within its cadence plus 10 minutes is on time.
const GRACE_SECONDS = Number(__ENV.GRACE_SECONDS || 600);
const CADENCE_SECONDS = 30 * 60;
// The account checks are judged after this warm-up: accounts outside the sweep load set (the demo
// rows a re-seed does not re-arm) may start overdue, and the first rounds clearing that backlog
// are the start state, not the steady pace (fix-dm-engine-hardening R21, D62).
const WARM_UP_SECONDS = Number(__ENV.WARM_UP_SECONDS || 300);

const SWEEP_DUTY = 'repair-missed-comment-sweep';
const EXPIRY_DUTY = 'repair-run-wait-expiry';
const SWEEP_WARN_SECONDS = 600;
const EXPIRY_WARN_SECONDS = 3600;

const sweepSecondsBehind = new Trend('sweep_seconds_behind');
const sweepBacklogRows = new Trend('sweep_backlog_rows');
const expirySecondsBehind = new Trend('expiry_seconds_behind');
const expiryBacklogRows = new Trend('expiry_backlog_rows');
const accountCheckOverdueSeconds = new Trend('account_check_overdue_seconds');
const accountsOverdueBeyondCadence = new Trend('accounts_overdue_beyond_cadence');
const postCheckOverdueSeconds = new Trend('post_check_overdue_seconds');
const expiryOverdueSeconds = new Trend('expiry_overdue_seconds');
const expiryDueRuns = new Trend('expiry_due_runs');
const postsNotCheckedInLastCadence = new Trend('sweep_posts_not_checked_in_last_cadence');

export const options = {
  scenarios: {
    sweep_watch: {
      executor: 'constant-vus',
      vus: 1,
      duration: DURATION,
      exec: 'watchSweeps',
    },
  },
  setupTimeout: '60s',
  teardownTimeout: '60s',
  thresholds: {
    checks: ['rate==1'],
    sweep_seconds_behind: [`max<${SWEEP_WARN_SECONDS}`],
    'account_check_overdue_seconds{phase:steady}': [`max<${SWEEP_WARN_SECONDS}`],
    post_check_overdue_seconds: [`max<${SWEEP_WARN_SECONDS}`],
    'accounts_overdue_beyond_cadence{phase:steady}': ['max==0'],
    expiry_seconds_behind: [`max<${EXPIRY_WARN_SECONDS}`],
    expiry_overdue_seconds: [`max<${EXPIRY_WARN_SECONDS}`],
    sweep_posts_not_checked_in_last_cadence: ['max==0'],
  },
};

/** The value of `name{duty="<duty>"}` in a Prometheus text body, or null when absent. */
function readDutyGauge({ body, name, duty }) {
  const label = `duty="${duty}"`;
  for (const line of body.split('\n')) {
    if (!line.startsWith(`${name}{`)) continue;
    const labelsEnd = line.indexOf('} ');
    if (
      labelsEnd === -1 ||
      !line
        .slice(name.length + 1, labelsEnd)
        .split(',')
        .includes(label)
    )
      continue;
    const value = Number(line.slice(labelsEnd + 2).trim());
    return Number.isNaN(value) ? null : value;
  }
  return null;
}

function readProbe(sinceSeconds) {
  const query = sinceSeconds === null ? '' : `?since=${sinceSeconds}`;
  const response = http.get(`${SWEEP_LOAD_PROBE_URL}/probe${query}`, { tags: { name: 'probe' } });
  const isRead = check(response, { 'probe answered 200': (r) => r.status === 200 });
  return isRead ? JSON.parse(response.body) : null;
}

export function setup() {
  const probe = readProbe(null);
  check(probe, {
    'sweep load set seeded (posts present)': (p) => p !== null && p.sweep_posts > 0,
  });
  return { startedAtSeconds: Date.now() / 1000, sweepPosts: probe ? probe.sweep_posts : 0 };
}

export function watchSweeps(data) {
  const metrics = http.get(`${WORKER_HEALTH_URL}/metrics`, {
    headers: { Authorization: `Bearer ${METRICS_SCRAPE_TOKEN}` },
    tags: { name: 'worker_metrics' },
  });
  if (check(metrics, { 'worker metrics answered 200': (r) => r.status === 200 })) {
    const sweepBehind = readDutyGauge({
      body: metrics.body,
      name: 'repair_duty_seconds_behind',
      duty: SWEEP_DUTY,
    });
    const expiryBehind = readDutyGauge({
      body: metrics.body,
      name: 'repair_duty_seconds_behind',
      duty: EXPIRY_DUTY,
    });
    // A duty's series appears after its first round (within a minute of the worker's start).
    if (sweepBehind !== null) sweepSecondsBehind.add(sweepBehind);
    if (expiryBehind !== null) expirySecondsBehind.add(expiryBehind);
    const sweepBacklog = readDutyGauge({
      body: metrics.body,
      name: 'repair_duty_backlog',
      duty: SWEEP_DUTY,
    });
    const expiryBacklog = readDutyGauge({
      body: metrics.body,
      name: 'repair_duty_backlog',
      duty: EXPIRY_DUTY,
    });
    if (sweepBacklog !== null) sweepBacklogRows.add(sweepBacklog);
    if (expiryBacklog !== null) expiryBacklogRows.add(expiryBacklog);
  }

  const probe = readProbe(null);
  if (probe !== null) {
    const phase =
      Date.now() / 1000 - data.startedAtSeconds < WARM_UP_SECONDS ? 'warm_up' : 'steady';
    accountCheckOverdueSeconds.add(probe.account_check_overdue_max_seconds, { phase });
    accountsOverdueBeyondCadence.add(probe.accounts_overdue_beyond_cadence, { phase });
    postCheckOverdueSeconds.add(probe.post_check_overdue_max_seconds);
    expiryOverdueSeconds.add(probe.expiry_overdue_max_seconds);
    expiryDueRuns.add(probe.expiry_due_runs);
  }

  const api = http.get(`${BASE_URL}/livez`, { tags: { name: 'api_livez' } });
  check(api, { 'api livez 200': (r) => r.status === 200 });
  sleep(POLL_SECONDS);
}

export function teardown(data) {
  const elapsedSeconds = Date.now() / 1000 - data.startedAtSeconds;
  const isFullCadence = elapsedSeconds >= CADENCE_SECONDS + GRACE_SECONDS;
  check(elapsedSeconds, {
    'the run covered at least one full cadence plus the grace': () => isFullCadence,
  });
  const probe = readProbe(Math.floor(Date.now() / 1000 - CADENCE_SECONDS - GRACE_SECONDS));
  if (probe !== null) {
    postsNotCheckedInLastCadence.add(probe.sweep_posts_not_checked_since);
    // biome-ignore lint/suspicious/noConsole: the end state is the run report, emitted to stdout.
    console.log(`sweep load probe at the end: ${JSON.stringify(probe)}`);
  }
  const fake = http.get(`${META_GRAPH_FAKE_URL}/stats`, { tags: { name: 'meta_fake_stats' } });
  if (check(fake, { 'meta fake stats answered 200': (r) => r.status === 200 })) {
    // biome-ignore lint/suspicious/noConsole: the fake's counts belong in the run report.
    console.log(`meta graph fake at the end: ${fake.body}`);
  }
}
