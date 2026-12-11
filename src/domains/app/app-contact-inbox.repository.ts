import { and, count, eq, gt, inArray, isNotNull, not, or, type SQL, sql } from 'drizzle-orm';
import { resolveRepositoryDatabaseHandle } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import type {
  ContactInboxAssignee,
  ContactInboxConditionPort,
} from '@/domains/app/sub-domains/contact/contact.types.js';
import type { InstagramConversationSenderType } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import { instagram_conversations } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.schema.js';
import type { InstagramConversationMessageSendStatus } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';

// The app-level inbox reader (feat-audience routes-final § 1.A, AU-A9): join-only reads of the
// conversation tables, correlated to the outer `app.contacts` row, for the condition language and
// the contact list — `has_unread` / `is_unread` and `assignee` — and the contact detail's
// `messages_sent` (R6, CT10). `contact/` and `broadcast/` stay channel-neutral: they reach these
// reads only through the ports the app container wires (`ContactInboxConditionPort` into the
// condition service, `ContactMessagesSentCounter` into the contact service), so neither imports an
// `instagram-*` folder. Read only.

/**
 * Whether she has a conversation (that also passes `extra`), in SQL: `EXISTS` over
 * `app.instagram_conversations` on its unique `(organization_id, contact_id)` index — one
 * conversation per contact — correlated to the outer contact row. Never `NULL`, so `NOT` reads as
 * "none, or no conversation" (feat-audience CT9).
 */
function contactConversationExistsSql(extra?: SQL): SQL {
  return sql`EXISTS (
    SELECT 1 FROM ${instagram_conversations}
    WHERE ${instagram_conversations.organization_id} = ${contacts.organization_id}
      AND ${instagram_conversations.contact_id} = ${contacts.id}
      ${extra === undefined ? sql`` : sql`AND ${extra}`}
  )`;
}

/**
 * Her conversation has unread messages (`true`) or not (`false` — none unread, or no conversation)
 * in SQL — the `has_unread` condition and the list's `is_unread` (feat-audience CT4, CT9).
 */
export function contactHasUnreadSql(value: boolean): SQL {
  const hasUnread = contactConversationExistsSql(gt(instagram_conversations.unread_count, 0));
  return value ? hasUnread : not(hasUnread);
}

/**
 * Who took her conversation, in SQL — the list's `assignee` (feat-audience CT4, CT9): a membership
 * (`me`, resolved to the caller's active membership) — `taken_by_membership_id` is it; `none` —
 * nobody took it (`taken_by` empty), or she has no conversation. The conversation list reads the
 * two the same way.
 */
export function contactAssigneeSql(assignee: ContactInboxAssignee): SQL {
  if (assignee === 'none') {
    return not(contactConversationExistsSql(isNotNull(instagram_conversations.taken_by)));
  }
  return contactConversationExistsSql(
    eq(instagram_conversations.taken_by_membership_id, assignee.membershipId),
  );
}

/**
 * The inbox's condition fragments as the condition service's `inbox` port (feat-audience AU-A9,
 * BSC6) — wired by the app container.
 */
export const appContactInboxConditions: ContactInboxConditionPort = {
  hasUnreadSql: contactHasUnreadSql,
  assigneeSql: contactAssigneeSql,
};

/**
 * The senders whose every stored message counts as sent (feat-audience CT10, AU-D13, AU-A13): an
 * automation's and a broadcast's are stored only once Meta accepted them (the sender's one result
 * save), and the Instagram app's — what the team typed in the Instagram app itself, stored from
 * Meta's echo — are counted as team replies.
 */
const ALWAYS_SENT_SENDER_TYPES = [
  'automation',
  'broadcast',
  'instagram_app',
] as const satisfies readonly InstagramConversationSenderType[];

/** A team-inbox reply counts once it reached this send status — never `sending` or `failed`. */
const TEAM_REPLY_SENT_STATUS: InstagramConversationMessageSendStatus = 'sent';

/**
 * How many messages were sent to each contact (feat-audience CT10, CTC13, AU-D13) — the contact
 * detail's and the export's `messages_sent`, through the `messagesSentCounter` port: automation,
 * broadcast and team replies that reached `sent`, the Instagram app's messages counted as team
 * replies (AU-A13), never her own. Contact id → count; a contact with none (or no conversation) is
 * absent. Runs inside the caller's unit of work; the app container wires it as the contact
 * service's `messagesSentCounter` port (`ContactMessagesSentCounter`, AU-A9).
 *
 * @remarks
 * One grouped count: her conversation by its unique `(organization_id, contact_id)` index (one
 * conversation per contact), then its messages on every month part through
 * `idx_instagram_conversation_messages_conversation (organization_id, instagram_conversation_id)`,
 * the sender read as a row filter. Read at request time from the stored rows, so the count shrinks
 * as message parts are dropped (12 months, AU-D13).
 */
export async function countContactMessagesSent({
  organizationId,
  contactIds,
}: {
  organizationId: number;
  contactIds: readonly number[];
}): Promise<ReadonlyMap<number, number>> {
  if (contactIds.length === 0) return new Map();
  const rows = await resolveRepositoryDatabaseHandle(undefined)
    .select({ contactId: instagram_conversations.contact_id, messageCount: count() })
    .from(instagram_conversations)
    .innerJoin(
      instagram_conversation_messages,
      and(
        eq(
          instagram_conversation_messages.organization_id,
          instagram_conversations.organization_id,
        ),
        eq(instagram_conversation_messages.instagram_conversation_id, instagram_conversations.id),
      ),
    )
    .where(
      and(
        eq(instagram_conversations.organization_id, organizationId),
        inArray(instagram_conversations.contact_id, [...contactIds]),
        or(
          inArray(instagram_conversation_messages.sender_type, [...ALWAYS_SENT_SENDER_TYPES]),
          and(
            eq(instagram_conversation_messages.sender_type, 'team_member'),
            eq(instagram_conversation_messages.send_status, TEAM_REPLY_SENT_STATUS),
          ),
        ),
      ),
    )
    .groupBy(instagram_conversations.contact_id);
  return new Map(rows.map((row) => [row.contactId, row.messageCount]));
}
