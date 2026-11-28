#!/usr/bin/env bash
#
# The sweep load proof (fix-dm-engine-hardening D13, acceptance AC-9): the 7-day expiry and the
# missed-comment sweep keep up with ten thousand Instagram accounts, their backlog-age gauges under
# the D14 thresholds.
#
#   pnpm load:sweeps            # seed (idempotent, re-arms the due times), start, run k6, stop
#   SKIP_SEED=true pnpm load:sweeps
#
# What it does, against the LOCAL dev database and Redis only — it first refuses any
# `DATABASE_*_URL` / `REDIS_URL` (the environment or the machine-local env file) not on this machine:
#   1. seeds through the bulk seed's contract — `BULK_SWEEP_LOAD_ACCOUNTS` (default 10000) extra
#      accounts over `SWEEP_LOAD_ORGANIZATIONS` (default 2000) bulk organizations, each with a watched
#      post, a live comment automation and three contacts whose runs wait for the 7-day expiry;
#   2. starts its own worker (Meta faked in-process by `sweep-load/meta-graph-fake.preload.ts` — no
#      request reaches a Meta host), its own API on :3002 and the database probe, all with the seven
#      hardening flags on, in their own Redis key namespace (`meepzo:sweep-load:`) so a running
#      `pnpm dev:worker` neither takes their jobs nor gives them its own;
#   3. runs `scenarios/sweep-load.js` (DURATION, default 45m: one full 30-minute cadence plus the 10-minute grace);
#   4. stops exactly the processes it started (by PID).
#
# Your env files are never read or edited here: every setting below reaches only the processes this
# script starts, as their environment (NODE_ENV=local: the machine-local file is the primary file,
# which never overrides the process environment). The scrape token and the fake Meta app secret are
# generated per run and never printed.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

K6_DATA=src/tests/load/k6/data
WORKER_LOG="$K6_DATA/sweep-load-worker.log"
API_LOG="$K6_DATA/sweep-load-api.log"
PROBE_LOG="$K6_DATA/sweep-load-probe.log"
SUMMARY="$K6_DATA/sweep-load-summary.json"
API_PORT="${SWEEP_LOAD_API_PORT:-3002}"
WORKER_HEALTH_PORT="${SWEEP_LOAD_WORKER_HEALTH_PORT:-9191}"
META_GRAPH_FAKE_PORT="${META_GRAPH_FAKE_PORT:-4991}"
SWEEP_LOAD_PROBE_PORT="${SWEEP_LOAD_PROBE_PORT:-4992}"
mkdir -p "$K6_DATA"

command -v k6 >/dev/null || { echo "k6 is not installed" >&2; exit 1; }

# Before any process starts (the seed's own guard is skipped with SKIP_SEED=true): every
# DATABASE_*_URL and REDIS_URL these processes would use — the process environment over the
# machine-local env file, as they load them — must be on this machine (`pnpm setup:local`'s guard).
echo "[0/4] local database and Redis only"
NODE_ENV=local node --import tsx src/tests/load/k6/sweep-load/sweep-load-local-guard.ts || {
  echo "      ✗ refusing to run the sweep load proof against a remote database or Redis" >&2
  exit 1
}

if [ "${SKIP_SEED:-false}" != "true" ]; then
  echo "[1/4] seed: ${BULK_SWEEP_LOAD_ACCOUNTS:-10000} sweep load accounts over ${SWEEP_LOAD_ORGANIZATIONS:-2000} organizations"
  # The bulk seeder refuses a non-local DATABASE_URL — never override that here.
  BULK_PROFILE=demo BULK_ORGS="${SWEEP_LOAD_ORGANIZATIONS:-2000}" BULK_USERS_PER_ORG=1 \
    BULK_SWEEP_LOAD_ACCOUNTS="${BULK_SWEEP_LOAD_ACCOUNTS:-10000}" pnpm --silent db:seed:bulk >/dev/null
else
  echo "[1/4] seed skipped (SKIP_SEED=true)"
fi

METRICS_SCRAPE_TOKEN="$(openssl rand -hex 32)"
FAKE_META_APP_SECRET="$(openssl rand -hex 32)"
export METRICS_SCRAPE_TOKEN

# Run only as `with_sweep_load_env <command> &`: the background job is a forked subshell, the
# exports stay in it, and `exec` makes the command that very process — so `$!` is its PID and
# stopping it stops the command (a nested `( … )` here would leave the command orphaned).
with_sweep_load_env() {
  {
    export NODE_ENV=local
    export SCALED_SWEEPS_ENABLED=true BACKLOG_ALERTS_ENABLED=true RESUME_SWEEPS_ENABLED=true
    export FAIR_SENDING_ENABLED=true SEND_FENCE_ENABLED=true BILLING_PERIOD_COUNTERS_ENABLED=true
    export META_CALLBACK_VERIFY_ENABLED=true
    export METRICS_ENABLED=true METRICS_SCRAPE_TOKEN
    export REDIS_KEY_PREFIX=meepzo:sweep-load:
    export PORT="$API_PORT" WORKER_HEALTH_PORT
    # Meta is faked in the worker; these only make the app "configured" (none is a real value).
    export META_APP_ID=1000000000000001 META_CONFIG_ID=1000000000000002
    export META_APP_SECRET="$FAKE_META_APP_SECRET"
    export META_REDIRECT_URI=http://localhost:5173/sweep-load/instagram/callback
    export META_GRAPH_FAKE_PORT SWEEP_LOAD_PROBE_PORT
    exec "$@"
  }
}

STARTED_PIDS=()
stop_started() {
  for pid in "${STARTED_PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  for pid in "${STARTED_PIDS[@]}"; do wait "$pid" 2>/dev/null || true; done
}
trap stop_started EXIT

wait_for() {
  local url="$1" label="$2" header="${3:-}"
  for _ in $(seq 1 120); do
    if curl -sf ${header:+-H "$header"} -o /dev/null "$url"; then echo "      $label up"; return 0; fi
    sleep 1
  done
  echo "      ✗ $label did not come up ($url) — see $K6_DATA/sweep-load-*.log" >&2
  return 1
}

for port in "$API_PORT" "$WORKER_HEALTH_PORT" "$META_GRAPH_FAKE_PORT" "$SWEEP_LOAD_PROBE_PORT"; do
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then
    echo "      ✗ :$port is already in use — stop it and re-run" >&2
    exit 1
  fi
done

echo "[2/4] start the worker (Meta faked), the API on :$API_PORT and the probe"
# `node --import tsx` (not the tsx CLI, which forks a child): the PID recorded is the process itself.
with_sweep_load_env node --import tsx --import ./src/tests/load/k6/sweep-load/meta-graph-fake.preload.ts \
  src/worker.ts > "$WORKER_LOG" 2>&1 &
STARTED_PIDS+=("$!")
with_sweep_load_env node --import tsx src/server.ts > "$API_LOG" 2>&1 &
STARTED_PIDS+=("$!")
with_sweep_load_env node --import tsx src/tests/load/k6/sweep-load/sweep-load-probe.ts > "$PROBE_LOG" 2>&1 &
STARTED_PIDS+=("$!")
wait_for "http://127.0.0.1:$WORKER_HEALTH_PORT/livez" "worker"
wait_for "http://127.0.0.1:$META_GRAPH_FAKE_PORT/stats" "meta graph fake"
wait_for "http://127.0.0.1:$API_PORT/livez" "api"
wait_for "http://127.0.0.1:$SWEEP_LOAD_PROBE_PORT/probe" "probe"

echo "[3/4] k6 (DURATION=${DURATION:-45m})"
set +e
BASE_URL="http://127.0.0.1:$API_PORT" WORKER_HEALTH_URL="http://127.0.0.1:$WORKER_HEALTH_PORT" \
  META_GRAPH_FAKE_URL="http://127.0.0.1:$META_GRAPH_FAKE_PORT" \
  SWEEP_LOAD_PROBE_URL="http://127.0.0.1:$SWEEP_LOAD_PROBE_PORT" \
  k6 run --summary-export "$SUMMARY" src/tests/load/k6/scenarios/sweep-load.js
K6_EXIT=$?
set -e

echo "[4/4] stop the worker, the API and the probe (summary: $SUMMARY)"
exit "$K6_EXIT"
