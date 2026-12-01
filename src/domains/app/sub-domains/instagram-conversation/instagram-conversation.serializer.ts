import { contactChatWindowEndsAt } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import type {
  InstagramConversationSenderType,
  InstagramConversationState,
  InstagramConversationTakenBy,
} from './instagram-conversation.constants.js';
import type { InstagramConversationViewRow } from './instagram-conversation.repository.js';
import type {
  InstagramConversationCountsOutput,
  InstagramConversationOutput,
  InstagramConversationWindowOutput,
} from './instagram-conversation.types.js';

/** An optional time as ISO 8601, or `null`. */
function isoOrNull(value: Date | null): string | null {
  return value?.toISOString() ?? null;
}

/**
 * The 24-hour messaging window at `now` (I-D12): open while her last DM, story reply or tap plus
 * 23 h 45 m is ahead, or her ad-started first message plus 7 days less 15 minutes — the contact's one
 * rule (`contactChatWindowEndsAt`, feat-automation-health AW3).
 */
export function serializeInstagramConversationWindow({
  last_direct_message_received_at,
  ad_conversation_started_at = null,
  now,
}: {
  last_direct_message_received_at: Date | null;
  /** Her ad-started first message: the window then lasts up to 7 days (feat-automation-health AW5). */
  ad_conversation_started_at?: Date | null;
  now: Date;
}): InstagramConversationWindowOutput {
  const endsAt = contactChatWindowEndsAt({
    lastDirectMessageReceivedAt: last_direct_message_received_at,
    adConversationStartedAt: ad_conversation_started_at,
  });
  if (endsAt === null) return { is_open: false, ends_at: null, kind: 'standard' };
  return {
    is_open: endsAt.getTime() > now.getTime(),
    ends_at: endsAt.toISOString(),
    kind: 'standard',
  };
}

/**
 * Maps a conversation view row to the Instagram conversation object (routes-final § 2.A.6).
 *
 * @remarks
 * - **Algorithm:** public ids only (`igcv_`, `con_`, `cha_`, `mem_`); the window from the contact's
 *   last DM at `now`; the newest message's sender type, kind, preview and time.
 * - **Failure modes:** none. **Side effects:** none. The preview is message text the team already
 *   sees; it never reaches a log (K2).
 */
export function serializeInstagramConversation({
  row,
  now,
}: {
  row: InstagramConversationViewRow;
  now: Date;
}): InstagramConversationOutput {
  return {
    id: row.public_id,
    contact: {
      id: row.contact_public_id,
      username: row.contact_username,
      full_name: row.contact_full_name,
      profile_picture_url: row.contact_profile_picture_url,
    },
    channel_account_id: row.channel_account_public_id,
    state: row.state as InstagramConversationState,
    taken_by: row.taken_by as InstagramConversationTakenBy | null,
    taken_by_member_id: row.taken_by_membership_public_id,
    taken_at: isoOrNull(row.taken_at),
    snoozed_until: isoOrNull(row.snoozed_until),
    unread_count: row.unread_count,
    last_message: {
      sender_type: row.last_message_sender_type as InstagramConversationSenderType,
      kind: row.last_message_kind,
      preview: row.last_message_preview,
      at: row.last_message_at.toISOString(),
    },
    window: serializeInstagramConversationWindow({
      last_direct_message_received_at: row.last_direct_message_received_at,
      ad_conversation_started_at: row.ad_conversation_started_at,
      now,
    }),
    first_response_at: isoOrNull(row.first_response_at),
    last_response_at: isoOrNull(row.last_response_at),
    updated_at: row.updated_at.toISOString(),
  };
}

/** Route 156's counts as the API shows them. Pure; never fails. */
export function serializeInstagramConversationCounts(
  counts: InstagramConversationCountsOutput,
): InstagramConversationCountsOutput {
  return {
    unread: counts.unread,
    mine: counts.mine,
    unassigned: counts.unassigned,
    waiting_on_us: counts.waiting_on_us,
  };
}
