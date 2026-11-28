/**
 * Meta Graph fake for the sweep load proof (fix-dm-engine-hardening D13, `pnpm load:sweeps`) —
 * preloaded into the worker process (`node --import tsx --import <this file> src/worker.ts`), never imported by
 * application code.
 *
 * It replaces `globalThis.fetch` (the one the outbound helper calls at request time) so that every
 * request to a Meta host is answered here, in-process — no packet leaves for `graph.facebook.com`
 * or `graph.instagram.com`. Any other host goes to the real fetch unchanged. Answers are the
 * smallest shapes the worker reads as success: a post's comments are an empty page, the webhook
 * subscription carries every field the app needs, a send gets a message id, anything else an empty
 * list. It never answers an auth error, so no account is ever broken or revoked by the fake.
 *
 * Counts are served as JSON on `http://127.0.0.1:<META_GRAPH_FAKE_PORT>/stats` (default 4991) for
 * the k6 scenario and the run report: calls per kind, the distinct posts whose comments were read,
 * and the requests that went to any other host.
 */
import http from 'node:http';

const META_HOSTS = new Set(['graph.facebook.com', 'graph.instagram.com']);
const DEFAULT_STATS_PORT = 4991;

const realFetch = globalThis.fetch.bind(globalThis);
const callsByKind = new Map<string, number>();
const otherHostRequests = new Map<string, number>();
const commentReadMediaIds = new Set<string>();
const startedAt = new Date().toISOString();
let metaCallCount = 0;
let lastMetaCallAt: string | null = null;

function count({ counts, key }: { counts: Map<string, number>; key: string }): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * The fields the app subscribes, read from the Meta client once the worker has loaded (a static
 * import here would load the client — and the env config — before the worker's env loader runs).
 */
async function readSubscribedFields(): Promise<string[]> {
  const client = await import(
    '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js'
  );
  return [...client.INSTAGRAM_WEBHOOK_SUBSCRIBED_FIELDS];
}

/** The fake answer for one Meta request, by its last path segment and method. */
async function answerMetaRequest({ url, method }: { url: URL; method: string }): Promise<Response> {
  const segments = url.pathname.split('/').filter((segment) => segment.length > 0);
  const edge = segments.at(-1) ?? '';
  const objectId = segments.at(-2) ?? '';
  metaCallCount += 1;
  lastMetaCallAt = new Date().toISOString();
  if (edge === 'comments' && method === 'GET') {
    count({ counts: callsByKind, key: 'comments' });
    commentReadMediaIds.add(objectId);
    return jsonResponse({ data: [] });
  }
  if (edge === 'subscribed_apps') {
    count({ counts: callsByKind, key: `subscribed_apps_${method.toLowerCase()}` });
    if (method !== 'GET') return jsonResponse({ success: true });
    return jsonResponse({
      data: [
        {
          id: process.env.META_APP_ID ?? '',
          name: 'sweep-load-fake',
          subscribed_fields: await readSubscribedFields(),
        },
      ],
    });
  }
  if (edge === 'messages' && method === 'POST') {
    count({ counts: callsByKind, key: 'messages' });
    return jsonResponse({
      recipient_id: 'sweep-load-fake',
      message_id: `mid.sweepload.${metaCallCount}`,
    });
  }
  if (edge === 'messenger_profile') {
    count({ counts: callsByKind, key: 'messenger_profile' });
    return jsonResponse({ result: 'success' });
  }
  // A read of one object by its id (a post, a comment) is counted as `object`, not per id.
  const kind = /^\d+$/.test(edge) ? 'object' : edge;
  count({ counts: callsByKind, key: `other_${method.toLowerCase()}_${kind}` });
  return method === 'GET' ? jsonResponse({ data: [] }) : jsonResponse({ success: true });
}

function requestUrlOf(input: Parameters<typeof fetch>[0]): URL | null {
  try {
    if (input instanceof URL) return input;
    if (typeof input === 'string') return new URL(input);
    return new URL(input.url);
  } catch {
    return null;
  }
}

globalThis.fetch = async (input, init) => {
  const url = requestUrlOf(input);
  if (url !== null && META_HOSTS.has(url.hostname)) {
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    return answerMetaRequest({ url, method });
  }
  count({ counts: otherHostRequests, key: url?.hostname ?? 'unparsed' });
  return realFetch(input, init);
};

const statsServer = http.createServer((request, response) => {
  if (request.method !== 'GET' || request.url?.split('?')[0] !== '/stats') {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(
    JSON.stringify({
      startedAt,
      metaCallCount,
      lastMetaCallAt,
      callsByKind: Object.fromEntries(callsByKind),
      commentReadDistinctMediaCount: commentReadMediaIds.size,
      otherHostRequests: Object.fromEntries(otherHostRequests),
    }),
  );
});
statsServer.unref();
statsServer.listen(Number(process.env.META_GRAPH_FAKE_PORT ?? DEFAULT_STATS_PORT), '127.0.0.1');
