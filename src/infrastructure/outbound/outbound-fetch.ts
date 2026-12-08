import {
  classifyOutboundError,
  ExternalServiceError,
} from '@/infrastructure/outbound/outbound-error.js';
import { buildOutboundCallOptions, outboundCall } from '@/infrastructure/outbound/outbound-call.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  resolveOutboundDefaults,
  type OutboundIntegrationName,
} from '@/infrastructure/outbound/outbound-defaults.js';

import type { CircuitBreaker } from '@/infrastructure/resilience/circuit-breaker.js';

const REQUEST_ID_HEADER = 'X-Request-Id';

/** Fetch-compatible callable; defaults to `globalThis.fetch` and is overridden in tests. */
export type OutboundFetchImplementation = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Resolved options accepted by {@link outboundFetch}. Use {@link buildOutboundFetchOptions}
 * to construct one from a partial {@link OutboundFetchOptionsInput} value.
 */
export interface OutboundFetchOptions {
  name: OutboundIntegrationName;
  url: string;
  init?: RequestInit;
  requestId?: string;
  fetchImplementation?: OutboundFetchImplementation;
  expectedStatus?: number | number[];
  classifyResponseError?: (response: Response, body: string) => Error | undefined;
  /**
   * The circuit this call checks instead of the integration's default (`null` = none) — one
   * integration with a circuit per call class (Meta's send, read and token, fix-dm-engine-hardening K8).
   */
  circuit?: CircuitBreaker | null;
}

/**
 * Loose form of {@link OutboundFetchOptions} that permits explicit `undefined` on each
 * optional field so callers can spread partial values without violating
 * `exactOptionalPropertyTypes`.
 */
export type OutboundFetchOptionsInput = {
  name: OutboundIntegrationName;
  url: string;
  init?: RequestInit | undefined;
  requestId?: string | undefined;
  fetchImplementation?: OutboundFetchImplementation | undefined;
  expectedStatus?: number | number[] | undefined;
  classifyResponseError?: ((response: Response, body: string) => Error | undefined) | undefined;
  circuit?: CircuitBreaker | null | undefined;
};

/** Strips `undefined` keys from {@link OutboundFetchOptionsInput} to produce {@link OutboundFetchOptions}. */
export function buildOutboundFetchOptions(
  options: OutboundFetchOptionsInput,
): OutboundFetchOptions {
  return omitUndefined(options) as OutboundFetchOptions;
}

function buildHeaders(options: {
  init?: RequestInit | undefined;
  requestId?: string | undefined;
}): Headers {
  const headers = new Headers(options.init?.headers);
  const requestId = options.requestId;
  if (requestId) {
    headers.set(REQUEST_ID_HEADER, requestId);
  }
  return headers;
}

function isExpectedStatus({
  status,
  expected,
}: {
  status: number;
  expected: number | number[];
}): boolean {
  if (Array.isArray(expected)) {
    return expected.includes(status);
  }
  return status === expected;
}

async function readResponseBodyForClassification(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

/** Inputs for {@link runOutboundFetch}: the fetch to make and how to read its response. */
interface RunOutboundFetchOptions<T> {
  fetchOptions: OutboundFetchOptions;
  readResponse: (response: Response) => Promise<T>;
}

/**
 * One outbound fetch with the integration's timeout and circuit; `readResponse` runs inside the
 * same call, so the timeout and the error classification cover reading the body too.
 */
async function runOutboundFetch<T>({
  fetchOptions,
  readResponse,
}: RunOutboundFetchOptions<T>): Promise<T> {
  const defaults = resolveOutboundDefaults(fetchOptions.name);
  const fetchImplementation = fetchOptions.fetchImplementation ?? globalThis.fetch.bind(globalThis);
  const headers = buildHeaders({
    ...(fetchOptions.init !== undefined ? { init: fetchOptions.init } : {}),
    ...(fetchOptions.requestId !== undefined ? { requestId: fetchOptions.requestId } : {}),
  });

  return outboundCall(
    buildOutboundCallOptions({
      name: fetchOptions.name,
      timeoutMs: defaults.timeoutMs,
      circuit:
        fetchOptions.circuit !== undefined ? fetchOptions.circuit : (defaults.circuit ?? null),
      requestId: fetchOptions.requestId,
      operation: async (signal) => {
        const response = await fetchImplementation(fetchOptions.url, {
          ...fetchOptions.init,
          headers,
          signal,
        });

        const expectedStatus = fetchOptions.expectedStatus;
        if (
          expectedStatus !== undefined &&
          !isExpectedStatus({ status: response.status, expected: expectedStatus })
        ) {
          const body = await readResponseBodyForClassification(response);
          const customError = fetchOptions.classifyResponseError?.(response, body);
          if (customError) {
            throw customError;
          }

          const category = response.status >= 500 ? 'http_5xx' : 'http_4xx';
          const upstreamRequestId = response.headers.get(REQUEST_ID_HEADER);
          throw new ExternalServiceError({
            integration: fetchOptions.name,
            category,
            status: response.status,
            ...(upstreamRequestId ? { upstreamRequestId } : {}),
            fallbackMessage: `Outbound fetch to ${fetchOptions.name} returned HTTP ${response.status}`,
          });
        }

        return readResponse(response);
      },
    }),
  ).catch((error) => {
    if (error instanceof ExternalServiceError) {
      throw error;
    }
    throw classifyOutboundError({ error, integration: fetchOptions.name });
  });
}

/**
 * HTTP outbound helper: timeout, optional circuit/retry via {@link outboundCall}, request-id header,
 * and status-based {@link ExternalServiceError} classification.
 *
 * @remarks
 * - **Algorithm:** fetches with the integration's timeout and circuit; a status outside
 *   `expectedStatus` throws `ExternalServiceError` (`http_4xx` / `http_5xx`).
 * - **Failure modes:** every failure is an `ExternalServiceError` (503 at the HTTP layer).
 * - **Side effects:** one HTTP request; adds `X-Request-Id` when a request id is given.
 * - **Notes:** the timeout does not cover reading the body afterwards — read JSON with
 *   {@link outboundFetchJson}.
 */
export async function outboundFetch(options: OutboundFetchOptions): Promise<Response> {
  return runOutboundFetch({ fetchOptions: options, readResponse: async (response) => response });
}

/**
 * {@link outboundFetch} that also reads the JSON body inside the outbound call.
 *
 * @remarks
 * - **Algorithm:** the same fetch, then `response.json()` under the same timeout.
 * - **Failure modes:** a body that times out or is not JSON is the integration failing — an
 *   `ExternalServiceError` like any other outbound failure, never a raw `SyntaxError` /
 *   `TimeoutError` that would surface as a 500.
 * - **Side effects:** one HTTP request.
 * - **Notes:** the payload is cast, not validated — check the fields you rely on.
 */
export async function outboundFetchJson<T>(options: OutboundFetchOptions): Promise<T> {
  return runOutboundFetch({
    fetchOptions: options,
    readResponse: async (response) => (await response.json()) as T,
  });
}

/** What {@link outboundFetchBytes} read: the body and its headers, or `too_large` past the cap. */
export type OutboundBytesAnswer =
  | { kind: 'read'; body: Buffer; headers: Headers }
  | { kind: 'too_large'; headers: Headers };

/**
 * {@link outboundFetch} that reads the body as bytes inside the outbound call, at most `maxBytes`.
 *
 * @remarks
 * - **Algorithm:** the same fetch, then the body streamed through a byte counter under the same
 *   timeout: a declared `content-length` over `maxBytes`, or a stream that grows past it, is
 *   cancelled at once and answers `too_large` — the whole body is never held when it is too big.
 * - **Failure modes:** a body that times out or breaks mid-stream is an `ExternalServiceError` of
 *   the integration (never a raw `TimeoutError`).
 * - **Side effects:** one HTTP request.
 * - **Notes:** for downloads from a third party (feat-instagram-inbox WC-6, the inbound DM file
 *   copy), where an unbounded body could exhaust the worker's memory.
 */
export async function outboundFetchBytes({
  maxBytes,
  ...options
}: OutboundFetchOptions & { maxBytes: number }): Promise<OutboundBytesAnswer> {
  return runOutboundFetch({
    fetchOptions: options,
    readResponse: async (response): Promise<OutboundBytesAnswer> => {
      const headers = response.headers;
      const declaredLength = Number(headers.get('content-length') ?? '0');
      if (declaredLength > maxBytes) {
        await response.body?.cancel();
        return { kind: 'too_large', headers };
      }
      const reader = response.body?.getReader();
      if (reader === undefined) return { kind: 'read', body: Buffer.alloc(0), headers };
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          return { kind: 'too_large', headers };
        }
        chunks.push(value);
      }
      return { kind: 'read', body: Buffer.concat(chunks, total), headers };
    },
  });
}

/** A JSON answer and its response headers — for a client that reads headers on success too. */
export interface OutboundJsonAnswer<T> {
  body: T;
  headers: Headers;
}

/**
 * {@link outboundFetchJson} that also returns the response headers — for an integration whose
 * headers carry state the caller keeps (Meta's usage headers, routes-final § 1 MC19).
 *
 * @remarks
 * - **Algorithm:** the same fetch, then `response.json()` under the same timeout; the headers are
 *   returned beside the body.
 * - **Failure modes:** as {@link outboundFetchJson}; an error answer's headers reach the caller
 *   through `classifyResponseError`, which receives the response.
 * - **Side effects:** one HTTP request.
 * - **Notes:** the payload is cast, not validated — check the fields you rely on.
 */
export async function outboundFetchJsonWithHeaders<T>(
  options: OutboundFetchOptions,
): Promise<OutboundJsonAnswer<T>> {
  return runOutboundFetch({
    fetchOptions: options,
    readResponse: async (response) => ({
      body: (await response.json()) as T,
      headers: response.headers,
    }),
  });
}
