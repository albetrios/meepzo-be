import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import { API_PREFIX } from '../helpers/config.js';
import { authHeaders } from '../helpers/auth.js';

/**
 * Instagram reads load (fix-selection-and-debt R3): the four read routes feat-never-silent added or
 * grew — the comment trace, the contact trace, the account's support diagnostics and its health —
 * under concurrent clients. One authenticated TEAM tenant shared by all VUs (`TEST_TOKEN` scoped to
 * `TEST_ORG_ID`). Setup discovers the ids through the list routes (an Instagram account, one of its
 * comments, one contact); a read whose id is not found is skipped and named in setup's log, never
 * counted as passed. Reads only — nothing is written and Instagram is never called.
 */
const VUS = Number(__ENV.VUS || '5');
const ITERATIONS = Number(__ENV.ITERATIONS || '20');

const completedJourneys = new Counter('completed_instagram_read_journeys');

/** The reads, each with the ids it needs. */
const READS = [
  {
    name: 'account-health',
    needs: ['accountId'],
    path: (ids) => `/app/social/instagram/accounts/${ids.accountId}/health`,
  },
  {
    name: 'account-diagnostics',
    needs: ['accountId'],
    path: (ids) => `/app/social/instagram/accounts/${ids.accountId}/diagnostics`,
  },
  {
    name: 'comment-trace',
    needs: ['accountId', 'commentId'],
    path: (ids) =>
      `/app/social/instagram/accounts/${ids.accountId}/comments/${ids.commentId}/trace`,
  },
  {
    name: 'contact-trace',
    needs: ['contactId'],
    path: (ids) => `/app/contacts/${ids.contactId}/trace`,
  },
];

const perReadThresholds = {};
for (const read of READS) {
  perReadThresholds[`http_req_duration{name:instagram-${read.name}}`] = ['p(95)<800', 'p(99)<1500'];
}

export const options = {
  scenarios: {
    instagram_reads: {
      executor: 'shared-iterations',
      vus: VUS,
      iterations: ITERATIONS,
      maxDuration: '5m',
    },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    completed_instagram_read_journeys: [`count==${ITERATIONS}`],
    ...perReadThresholds,
  },
};

function parseEnvelope(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

/** One list read in setup: its `data` array, or `[]`. */
function listOf(path) {
  const response = http.get(`${API_PREFIX}${path}`, {
    ...authHeaders(__ENV.TEST_TOKEN),
    tags: { name: 'instagram-reads-setup' },
  });
  const data = parseEnvelope(response)?.data;
  return response.status === 200 && Array.isArray(data) ? data : [];
}

export function setup() {
  if (!(__ENV.TEST_TOKEN && __ENV.TEST_ORG_ID)) {
    throw new Error('Instagram reads load requires TEST_TOKEN scoped to TEST_ORG_ID');
  }
  if (![VUS, ITERATIONS].every((value) => Number.isInteger(value) && value > 0)) {
    throw new Error('VUS and ITERATIONS must be positive integers');
  }
  const account = listOf('/app/social/channel-accounts').find((row) => row.channel === 'instagram');
  const ids = { accountId: account?.id };
  if (ids.accountId) {
    ids.commentId = listOf(
      `/app/social/instagram/accounts/${ids.accountId}/comments?limit=1`,
    )[0]?.id;
    ids.contactId = listOf(`/app/contacts?channel_account_id=${ids.accountId}&limit=1`)[0]?.id;
  }
  const reads = READS.filter((read) => read.needs.every((key) => Boolean(ids[key])));
  const skipped = READS.filter((read) => !reads.includes(read)).map((read) => read.name);
  if (reads.length === 0) {
    throw new Error('No Instagram account found for the load actor — seed demo data first');
  }
  if (skipped.length > 0)
    console.warn(`instagram-reads: skipped (no id found): ${skipped.join(', ')}`);
  return { ids, readNames: reads.map((read) => read.name) };
}

export default function instagramReads(setupData) {
  let complete = true;
  for (const read of READS.filter((each) => setupData.readNames.includes(each.name))) {
    const response = http.get(`${API_PREFIX}${read.path(setupData.ids)}`, {
      ...authHeaders(__ENV.TEST_TOKEN),
      tags: { name: `instagram-${read.name}` },
    });
    const envelope = parseEnvelope(response);
    const passed = check(response, {
      [`${read.name} HTTP 200`]: (res) => res.status === 200,
      [`${read.name} success envelope`]: () =>
        envelope !== null && !envelope.error && typeof envelope.meta?.request_id === 'string',
      [`${read.name} data object`]: () =>
        envelope?.data !== null && typeof envelope?.data === 'object',
    });
    complete = passed && complete;
    sleep(0.05 + Math.random() * 0.1);
  }
  if (complete) completedJourneys.add(1);
  sleep(0.3 + Math.random() * 0.5);
}
