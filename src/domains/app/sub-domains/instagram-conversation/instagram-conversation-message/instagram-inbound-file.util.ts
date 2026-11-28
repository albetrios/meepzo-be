import {
  buildOutboundFetchOptions,
  outboundFetchBytes,
} from '@/infrastructure/outbound/outbound-fetch.js';
import {
  INSTAGRAM_INBOUND_FILE_HOST_SUFFIXES,
  INSTAGRAM_INBOUND_FILE_MAX_BYTES,
} from './instagram-conversation-message.constants.js';

/** What one download of a DM file's Meta link gave (WC-6). */
export type InstagramInboundFileDownload =
  | { kind: 'downloaded'; contentType: string; body: Buffer }
  | { kind: 'refused'; reason: 'host' | 'size' };

/** Whether `url` is an `https` link on one of Meta's file hosts. */
export function isInstagramInboundFileUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return INSTAGRAM_INBOUND_FILE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Downloads one DM file from Meta's link for the inbox's copy (feat-instagram-inbox WC-6 — ROUTE
 * row R11).
 *
 * @remarks
 * - **Algorithm:** refuses a link off Meta's file hosts (`host`); one GET through the outbound
 *   layer (`meta-cdn`: 30 s, no circuit, redirects never followed) with the body streamed under a
 *   byte cap ({@link INSTAGRAM_INBOUND_FILE_MAX_BYTES}, `size` — cancelled the moment it is passed,
 *   never buffered whole); answers the type Meta declared and the bytes.
 * - **Failure modes:** a non-200 answer, a timeout or a network error is an `ExternalServiceError`
 *   (`http_4xx` — the link expired — or `http_5xx` / a timeout, retried by the copy job).
 * - **Side effects:** one HTTPS request; nothing stored. Never logs the link (it carries a token).
 */
export async function downloadInstagramInboundFile({
  url,
}: {
  url: string;
}): Promise<InstagramInboundFileDownload> {
  if (!isInstagramInboundFileUrl(url)) return { kind: 'refused', reason: 'host' };
  const answer = await outboundFetchBytes({
    ...buildOutboundFetchOptions({
      name: 'meta-cdn',
      url,
      // A redirect is never followed: a 3xx answers outside the expected 200 (a final 4xx), so a
      // Meta link can never lead the copy to another host.
      init: { method: 'GET', redirect: 'manual' },
      expectedStatus: 200,
    }),
    maxBytes: INSTAGRAM_INBOUND_FILE_MAX_BYTES,
  });
  if (answer.kind === 'too_large') return { kind: 'refused', reason: 'size' };
  return {
    kind: 'downloaded',
    contentType: answer.headers.get('content-type') ?? '',
    body: answer.body,
  };
}
