import { describe, expect, it } from 'vitest';
import {
  buildOutboundFetchOptions,
  outboundFetchBytes,
} from '@/infrastructure/outbound/outbound-fetch.js';

/** A response whose body streams `chunks` with no `content-length` (a chunked answer). */
function streamedResponse(chunks: Uint8Array[], headers: Record<string, string> = {}): Response {
  let index = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (cancelled || index >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(chunks[index] ?? new Uint8Array());
      index += 1;
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(body, { status: 200, headers });
}

function fetchOf(response: Response) {
  return async () => response;
}

/**
 * `outboundFetchBytes` (feat-instagram-inbox Close, production hardening): the body read inside the
 * outbound call under a byte cap — never held whole when it is too big.
 */
describe('outboundFetchBytes', () => {
  it('reads a body within the cap, with its headers', async () => {
    const answer = await outboundFetchBytes({
      ...buildOutboundFetchOptions({
        name: 'meta-cdn',
        url: 'https://lookaside.fbsbx.com/file',
        expectedStatus: 200,
        fetchImplementation: fetchOf(
          streamedResponse([new Uint8Array([1, 2]), new Uint8Array([3])], {
            'content-type': 'image/png',
          }),
        ),
      }),
      maxBytes: 10,
    });

    expect(answer.kind).toBe('read');
    if (answer.kind !== 'read') return;
    expect([...answer.body]).toEqual([1, 2, 3]);
    expect(answer.headers.get('content-type')).toBe('image/png');
  });

  it('stops a chunked body the moment it passes the cap (no content-length)', async () => {
    const answer = await outboundFetchBytes({
      ...buildOutboundFetchOptions({
        name: 'meta-cdn',
        url: 'https://lookaside.fbsbx.com/file',
        expectedStatus: 200,
        fetchImplementation: fetchOf(
          streamedResponse([new Uint8Array(6), new Uint8Array(6), new Uint8Array(6)]),
        ),
      }),
      maxBytes: 10,
    });

    expect(answer.kind).toBe('too_large');
  });

  it('refuses a declared content-length over the cap without reading the body', async () => {
    const answer = await outboundFetchBytes({
      ...buildOutboundFetchOptions({
        name: 'meta-cdn',
        url: 'https://lookaside.fbsbx.com/file',
        expectedStatus: 200,
        fetchImplementation: fetchOf(
          streamedResponse([new Uint8Array(4)], { 'content-length': '999' }),
        ),
      }),
      maxBytes: 10,
    });

    expect(answer.kind).toBe('too_large');
  });
});
