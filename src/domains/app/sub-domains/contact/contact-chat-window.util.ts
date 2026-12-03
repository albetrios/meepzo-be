import { CONTACT_AD_CHAT_WINDOW_MS, CONTACT_CHAT_WINDOW_MS } from './contact.constants.js';

/**
 * When her standard window ends (feat-automation-health AW3 — the one rule): the later of her last
 * DM, story reply or tap + 24 h and her ad-started first message + 7 days, each less 15 minutes;
 * `null` when neither is known.
 */
export function contactChatWindowEndsAt({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
}: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
}): Date | null {
  const ends = [
    lastDirectMessageReceivedAt === null
      ? null
      : lastDirectMessageReceivedAt.getTime() + CONTACT_CHAT_WINDOW_MS,
    adConversationStartedAt === null || adConversationStartedAt === undefined
      ? null
      : adConversationStartedAt.getTime() + CONTACT_AD_CHAT_WINDOW_MS,
  ].filter((end): end is number => end !== null);
  return ends.length === 0 ? null : new Date(Math.max(...ends));
}

/** Whether her standard window is open at `now` (AW3) — {@link contactChatWindowEndsAt} is ahead. */
export function isContactChatWindowOpen({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
  now,
}: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
  now: Date;
}): boolean {
  const endsAt = contactChatWindowEndsAt({ lastDirectMessageReceivedAt, adConversationStartedAt });
  return endsAt !== null && endsAt.getTime() > now.getTime();
}

/**
 * When the window that ends last started (fix-automation-leftovers L-D6): her ad-started message when
 * the ad window ends later than her 24-hour one, else her last DM (a tie keeps the last DM) — the
 * window-closing notice's once-per-window key. `null` when neither is known.
 */
export function contactChatWindowStartedAt({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
}: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
}): Date | null {
  const ad = adConversationStartedAt ?? null;
  if (ad === null) return lastDirectMessageReceivedAt;
  if (lastDirectMessageReceivedAt === null) return ad;
  return ad.getTime() + CONTACT_AD_CHAT_WINDOW_MS >
    lastDirectMessageReceivedAt.getTime() + CONTACT_CHAT_WINDOW_MS
    ? ad
    : lastDirectMessageReceivedAt;
}

/** Her activity row's two window times, as the rows name them (the serializers' input). */
export interface ContactChatWindowRow {
  last_direct_message_received_at: Date | null;
  ad_conversation_started_at?: Date | null | undefined;
}

/** {@link contactChatWindowEndsAt} over an activity row (the serializers' form). */
export function contactRowChatWindowEndsAt(row: ContactChatWindowRow): Date | null {
  return contactChatWindowEndsAt({
    lastDirectMessageReceivedAt: row.last_direct_message_received_at,
    adConversationStartedAt: row.ad_conversation_started_at ?? null,
  });
}
