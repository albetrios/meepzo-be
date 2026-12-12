import { readInstagramTapPayload } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-dispatch.util.js';
import { INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES } from './instagram-conversation-message.constants.js';
import type { InstagramConversationMessageSentContent } from './instagram-conversation-message.schema.js';

/**
 * The newest message's preview the conversation list shows (2.A.3): its text cut to `maxCharacters`
 * (whole characters), or `null` for a file or an empty text.
 */
export function conversationMessagePreview({
  text,
  maxCharacters,
}: {
  text: string | null;
  maxCharacters: number;
}): string | null {
  if (text === null || text.length === 0) return null;
  const characters = Array.from(text);
  return characters.length <= maxCharacters ? text : characters.slice(0, maxCharacters).join('');
}

/**
 * What we sent (`sent_content`, A4 IX2) as the result save may store it: the content, or `null` when
 * there is none or it would pass the 16 KB check (`INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES`).
 *
 * @remarks
 * Algorithm: the JSON text's bytes plus one per `:` and `,` — Postgres writes `jsonb` back with a
 * space after each separator, so the count never falls short of the check's `octet_length`. Pure;
 * never fails. Notes: a dropped content loses only the buttons' view in the inbox — the result save
 * (and the send's outcome) never fails on it.
 */
export function boundedSentContent(
  content: InstagramConversationMessageSentContent | null | undefined,
): InstagramConversationMessageSentContent | null {
  if (content === null || content === undefined) return null;
  const json = JSON.stringify(content);
  const separators = json.match(/[:,]/g)?.length ?? 0;
  return Buffer.byteLength(json, 'utf8') + separators <=
    INSTAGRAM_CONVERSATION_MESSAGE_SENT_CONTENT_MAX_BYTES
    ? content
    : null;
}

/**
 * The automation and broadcast public ids a page's taps name (A4 IX5) — what the service reads the
 * names of before it serializes the page.
 *
 * @remarks
 * Pure; reads each row's `tap_payload` with the dispatcher's parser. Never fails.
 */
export function tapPublicIdsOf(rows: readonly { tap_payload: string | null }[]): {
  automationPublicIds: string[];
  broadcastPublicIds: string[];
} {
  const automationPublicIds = new Set<string>();
  const broadcastPublicIds = new Set<string>();
  for (const row of rows) {
    if (row.tap_payload === null) continue;
    const reading = readInstagramTapPayload(row.tap_payload);
    if (reading.automationButton !== null) {
      automationPublicIds.add(reading.automationButton.automationPublicId);
    }
    if (reading.broadcastButton !== null) {
      broadcastPublicIds.add(reading.broadcastButton.broadcastPublicId);
    }
  }
  return {
    automationPublicIds: [...automationPublicIds],
    broadcastPublicIds: [...broadcastPublicIds],
  };
}
